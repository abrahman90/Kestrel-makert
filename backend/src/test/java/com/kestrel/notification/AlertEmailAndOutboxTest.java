package com.kestrel.notification;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.AlertTriggeredEvent;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.notification.application.AlertNotificationProcessor;
import com.kestrel.notification.application.NotificationMessageFormatter;
import com.kestrel.notification.application.NotificationPersistenceHelper;
import com.kestrel.notification.channel.EmailDispatcher;
import com.kestrel.notification.channel.WebhookDispatcher;
import com.kestrel.notification.domain.NotificationChannel;
import com.kestrel.notification.domain.NotificationDeliveryStatus;
import com.kestrel.notification.domain.NotificationEntity;
import com.kestrel.notification.domain.NotificationOutboxEvent;
import com.kestrel.notification.kafka.NotificationOutboxKafkaConsumer;
import com.kestrel.streaming.application.MarketStreamService;
import com.kestrel.user.application.UserAccountService;
import com.kestrel.user.application.UserNotificationTarget;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import jakarta.mail.Session;
import jakarta.mail.internet.MimeMessage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.mail.MailSendException;
import org.springframework.mail.javamail.JavaMailSender;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Properties;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AlertEmailAndOutboxTest {

    private KestrelProperties properties;
    private ObjectMapper objectMapper;
    private SimpleMeterRegistry meterRegistry;

    @BeforeEach
    void setUp() {
        properties = new KestrelProperties();
        properties.getNotifications().setMailEnabled(true);
        properties.getNotifications().setMailFrom("alerts@kestrel.test");
        properties.getNotifications().setAppPublicUrl("https://app.kestrel.test");
        properties.getNotifications().setEmailMaxRetries(2);
        properties.getNotifications().setEmailRetryBackoffMs(50);
        properties.getNotifications().setTestEmailMaxPerHour(3);
        objectMapper = new ObjectMapper().findAndRegisterModules();
        meterRegistry = new SimpleMeterRegistry();
    }

    @Test
    void duplicateTriggerPublishesAndSendsAtMostOneEmail() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID alertId = UUID.randomUUID();
        UUID notifId = UUID.randomUUID();

        NotificationPersistenceHelper persistence = mock(NotificationPersistenceHelper.class);
        UserAccountService userAccountService = mock(UserAccountService.class);
        MarketStreamService marketStreamService = mock(MarketStreamService.class);
        WebhookDispatcher webhookDispatcher = mock(WebhookDispatcher.class);

        JavaMailSender mailSender = mock(JavaMailSender.class);
        when(mailSender.createMimeMessage()).thenAnswer(inv -> new MimeMessage(Session.getInstance(new Properties())));
        @SuppressWarnings("unchecked")
        ObjectProvider<JavaMailSender> mailProvider = mock(ObjectProvider.class);
        when(mailProvider.getIfAvailable()).thenReturn(mailSender);

        EmailDispatcher emailDispatcher = new EmailDispatcher(mailProvider, properties, ms -> {});

        @SuppressWarnings("unchecked")
        KafkaTemplate<String, String> kafkaTemplate = mock(KafkaTemplate.class);
        when(kafkaTemplate.send(anyString(), anyString(), anyString()))
                .thenReturn(CompletableFuture.completedFuture(null));
        @SuppressWarnings("unchecked")
        ObjectProvider<KafkaTemplate<String, String>> kafkaProvider = mock(ObjectProvider.class);
        when(kafkaProvider.getIfAvailable()).thenReturn(kafkaTemplate);

        when(userAccountService.findNotificationTarget(userId)).thenReturn(Optional.of(
                new UserNotificationTarget(userId, "trader@kestrel.test", true, true, true, null, null, "America/New_York")));

        // First insert succeeds, second (duplicate trigger replay) returns empty!
        AtomicInteger emailInserts = new AtomicInteger();
        when(persistence.insertIdempotent(any(NotificationEntity.class))).thenAnswer(inv -> {
            NotificationEntity entity = inv.getArgument(0);
            if (entity.getChannel() == NotificationChannel.EMAIL) {
                if (emailInserts.incrementAndGet() == 1) {
                    entity.setId(notifId);
                    return Optional.of(entity);
                }
                return Optional.empty();
            }
            entity.setId(UUID.randomUUID());
            return Optional.of(entity);
        });

        AlertNotificationProcessor processor = new AlertNotificationProcessor(
                persistence, userAccountService, marketStreamService, emailDispatcher,
                webhookDispatcher, meterRegistry, kafkaProvider, objectMapper, properties);

        AlertTriggeredEvent event = new AlertTriggeredEvent(
                alertId + ":1", alertId, userId, "BTC/USD", "Crossing Up",
                new BigDecimal("95000"), new BigDecimal("95120"), "Breakout",
                List.of("In-App", "Email"), Instant.parse("2026-12-07T03:00:00Z"), 1L);

        // Process the same trigger twice (duplicate Kafka delivery)
        processor.process(event);
        processor.process(event);

        // Exactly ONE message published to notifications.out; SMTP was NEVER called inside AlertNotificationProcessor
        ArgumentCaptor<String> payloadCaptor = ArgumentCaptor.forClass(String.class);
        verify(kafkaTemplate, times(1)).send(eq("notifications.out"), eq(userId.toString()), payloadCaptor.capture());
        verify(mailSender, never()).send(any(MimeMessage.class));

        // Now notifications.out consumer handles it; replay after SENT does not re-send!
        NotificationEntity storedPending = NotificationEntity.builder()
                .id(notifId).userId(userId).channel(NotificationChannel.EMAIL)
                .deliveryStatus(NotificationDeliveryStatus.PENDING).message("msg").build();
        NotificationEntity storedSent = NotificationEntity.builder()
                .id(notifId).userId(userId).channel(NotificationChannel.EMAIL)
                .deliveryStatus(NotificationDeliveryStatus.SENT).message("msg").build();
        when(persistence.findById(notifId))
                .thenReturn(Optional.of(storedPending))
                .thenReturn(Optional.of(storedSent));

        NotificationOutboxKafkaConsumer outboxConsumer = new NotificationOutboxKafkaConsumer(
                persistence, emailDispatcher, objectMapper, meterRegistry);

        outboxConsumer.onNotificationOutbox(payloadCaptor.getValue());
        outboxConsumer.onNotificationOutbox(payloadCaptor.getValue()); // Replay

        verify(mailSender, times(1)).send(any(MimeMessage.class));
        verify(persistence, times(1)).updateDeliveryResult(eq(notifId), eq(NotificationDeliveryStatus.SENT), eq(null));
    }

    @Test
    void transientSmtpFailureRetriesWithBackoffThenMarksFailedWhileInvalidAddressDoesNotRetry() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID notifId = UUID.randomUUID();
        JavaMailSender mailSender = mock(JavaMailSender.class);
        when(mailSender.createMimeMessage()).thenAnswer(inv -> new MimeMessage(Session.getInstance(new Properties())));
        doThrow(new MailSendException("421 temporary connection timeout")).when(mailSender).send(any(MimeMessage.class));

        @SuppressWarnings("unchecked")
        ObjectProvider<JavaMailSender> mailProvider = mock(ObjectProvider.class);
        when(mailProvider.getIfAvailable()).thenReturn(mailSender);

        AtomicInteger sleepCalls = new AtomicInteger();
        EmailDispatcher dispatcher = new EmailDispatcher(mailProvider, properties, ms -> sleepCalls.incrementAndGet());
        NotificationPersistenceHelper persistence = mock(NotificationPersistenceHelper.class);
        when(persistence.findById(notifId)).thenReturn(Optional.of(
                NotificationEntity.builder().id(notifId).deliveryStatus(NotificationDeliveryStatus.PENDING).build()));

        NotificationOutboxKafkaConsumer consumer = new NotificationOutboxKafkaConsumer(
                persistence, dispatcher, objectMapper, meterRegistry);

        NotificationOutboxEvent validAddrEvent = new NotificationOutboxEvent(
                notifId, "a:1", userId, UUID.randomUUID(), "trader@kestrel.test",
                "XAU/USD", "Crossing Up", new BigDecimal("3700"), new BigDecimal("3705"),
                Instant.parse("2026-12-07T03:00:00Z"), "UTC", null, "msg");

        consumer.processOutboxEvent(validAddrEvent);

        // 1 initial + 2 retries = 3 attempts, 2 backoff sleeps, single final FAILED DB write (stayed PENDING during retries)
        verify(mailSender, times(3)).send(any(MimeMessage.class));
        assertThat(sleepCalls.get()).isEqualTo(2);
        ArgumentCaptor<String> reasonCaptor = ArgumentCaptor.forClass(String.class);
        verify(persistence, times(1)).updateDeliveryResult(
                eq(notifId), eq(NotificationDeliveryStatus.FAILED), reasonCaptor.capture());
        assertThat(reasonCaptor.getValue()).contains("3 attempt(s)");

        // Invalid email address fails immediately with ZERO retries and ZERO SMTP calls
        NotificationOutboxEvent badAddrEvent = new NotificationOutboxEvent(
                UUID.randomUUID(), "a:2", userId, UUID.randomUUID(), "not-an-email",
                "XAU/USD", "Crossing Up", new BigDecimal("3700"), new BigDecimal("3705"),
                Instant.now(), "UTC", null, "msg");
        EmailDispatcher.DispatchResult badResult = dispatcher.sendAlertEmailWithRetries(badAddrEvent);
        assertThat(badResult.status()).isEqualTo(NotificationDeliveryStatus.FAILED);
        assertThat(badResult.attempts()).isEqualTo(0);
    }

    @Test
    void emailFailureNeverBlocksInAppWebSocketDelivery() {
        UUID userId = UUID.randomUUID();
        UUID alertId = UUID.randomUUID();
        NotificationPersistenceHelper persistence = mock(NotificationPersistenceHelper.class);
        UserAccountService userAccountService = mock(UserAccountService.class);
        MarketStreamService marketStreamService = mock(MarketStreamService.class);
        EmailDispatcher emailDispatcher = mock(EmailDispatcher.class);
        WebhookDispatcher webhookDispatcher = mock(WebhookDispatcher.class);

        @SuppressWarnings("unchecked")
        KafkaTemplate<String, String> kafkaTemplate = mock(KafkaTemplate.class);
        doThrow(new RuntimeException("Kafka broker unreachable"))
                .when(kafkaTemplate).send(anyString(), anyString(), anyString());
        @SuppressWarnings("unchecked")
        ObjectProvider<KafkaTemplate<String, String>> kafkaProvider = mock(ObjectProvider.class);
        when(kafkaProvider.getIfAvailable()).thenReturn(kafkaTemplate);

        when(userAccountService.findNotificationTarget(userId)).thenReturn(Optional.of(
                new UserNotificationTarget(userId, "trader@kestrel.test", true, true, true, null, null, "UTC")));
        when(persistence.insertIdempotent(any(NotificationEntity.class))).thenAnswer(inv -> {
            NotificationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            return Optional.of(e);
        });

        AlertNotificationProcessor processor = new AlertNotificationProcessor(
                persistence, userAccountService, marketStreamService, emailDispatcher,
                webhookDispatcher, meterRegistry, kafkaProvider, objectMapper, properties);

        AlertTriggeredEvent event = new AlertTriggeredEvent(
                alertId + ":1", alertId, userId, "ETH/USD", "Crossing Down",
                new BigDecimal("3000"), new BigDecimal("2995"), null,
                List.of("Email", "In-App"), Instant.now(), 1L);

        processor.process(event);

        // Even though EMAIL threw while publishing, IN_APP WebSocket delivery still succeeded!
        verify(marketStreamService, times(1)).publishAlertToUser(
                eq(userId), eq(alertId + ":1"), eq(alertId.toString()), eq("ETH/USD"),
                eq("Crossing Down"), eq("3000"), eq("2995"), any(), anyString());
    }

    @Test
    void escapesHtmlInAlertEmailAndBuildsChartUrlStrictlyFromAppPublicUrl() {
        NotificationOutboxEvent xssEvent = new NotificationOutboxEvent(
                UUID.randomUUID(), "t:1", UUID.randomUUID(), UUID.randomUUID(),
                "trader@kestrel.test", "BTC/<script>", "Crossing Up",
                new BigDecimal("100"), new BigDecimal("101"),
                Instant.parse("2026-12-07T03:00:00Z"), "America/New_York (EST)",
                "<img src=x onerror=alert(1)>", "msg");

        String chartUrl = NotificationMessageFormatter.buildChartUrl("https://app.kestrel.test/", "BTC/USD");
        assertThat(chartUrl).isEqualTo("https://app.kestrel.test/?screen=charts&symbol=BTC%2FUSD");
        assertThat(NotificationMessageFormatter.buildChartUrl("javascript:alert(1)", "BTC/USD")).isNull();

        String html = NotificationMessageFormatter.formatAlertEmailHtml(xssEvent, chartUrl);
        assertThat(html).doesNotContain("<script>");
        assertThat(html).doesNotContain("<img src=x");
        assertThat(html).contains("&lt;script&gt;");
        assertThat(html).contains("&lt;img src=x onerror=alert(1)&gt;");
        assertThat(html).contains("2026-12-06 22:00:00 EST");
        assertThat(html).contains("https://app.kestrel.test/?screen=charts&amp;symbol=BTC%2FUSD");
    }

    @Test
    void testEmailEnforcesThreePerHourPerUserRateLimit() {
        UUID userId = UUID.randomUUID();
        JavaMailSender mailSender = mock(JavaMailSender.class);
        when(mailSender.createMimeMessage()).thenAnswer(inv -> new MimeMessage(Session.getInstance(new Properties())));
        doAnswer(inv -> null).when(mailSender).send(any(MimeMessage.class));

        @SuppressWarnings("unchecked")
        ObjectProvider<JavaMailSender> mailProvider = mock(ObjectProvider.class);
        when(mailProvider.getIfAvailable()).thenReturn(mailSender);

        EmailDispatcher dispatcher = new EmailDispatcher(mailProvider, properties, ms -> {});

        for (int i = 0; i < 3; i++) {
            EmailDispatcher.DispatchResult res = dispatcher.sendTestEmail(userId, "trader@kestrel.test", "UTC");
            assertThat(res.status()).isEqualTo(NotificationDeliveryStatus.SENT);
        }

        assertThatThrownBy(() -> dispatcher.sendTestEmail(userId, "trader@kestrel.test", "UTC"))
                .isInstanceOf(KestrelException.class)
                .hasMessageContaining("max 3 per hour");
    }
}
