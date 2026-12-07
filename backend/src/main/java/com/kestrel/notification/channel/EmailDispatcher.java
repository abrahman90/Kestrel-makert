package com.kestrel.notification.channel;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.notification.application.NotificationMessageFormatter;
import com.kestrel.notification.domain.NotificationDeliveryStatus;
import com.kestrel.notification.domain.NotificationOutboxEvent;
import io.github.bucket4j.Bandwidth;
import io.github.bucket4j.Bucket;
import jakarta.mail.internet.AddressException;
import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeMessage;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.MailException;
import org.springframework.mail.MailParseException;
import org.springframework.mail.MailPreparationException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

/**
 * Dispatches alert notifications via Spring Mail ONLY to the owning user's account email.
 *
 * <p>Reliability &amp; Crash Window:
 * <ul>
 *   <li>Bounded exponential-backoff retries execute strictly inside the {@code notifications.out}
 *       consumer (never inside {@code AlertTriggeredKafkaConsumer}), keeping DB status {@code PENDING}
 *       until final {@code SENT}/{@code FAILED}/{@code SKIPPED}.</li>
 *   <li>Invalid or malformed email addresses fail immediately without retrying.</li>
 *   <li>Per-user hourly Bucket4j rate limits guard alert emails (default 20/hr) and test emails (3/hr).</li>
 *   <li><strong>At-least-once crash window</strong>: SMTP does not participate in PostgreSQL transactions.
 *       If the JVM crashes or DB update fails after SMTP accepts the message ({@code 250 OK}) and before
 *       {@code delivery_status = SENT} and the Kafka offset are committed, a consumer replay could deliver
 *       one duplicate email. Once {@code SENT} is persisted, subsequent replays skip delivery.</li>
 * </ul>
 */
@Slf4j
@Component
public class EmailDispatcher {

    private static final int MAX_TRACKED_USERS = 50_000;
    private static final Pattern BASIC_EMAIL_PATTERN =
            Pattern.compile("^[^\\s@<>\"']+@[^\\s@<>\"']+\\.[^\\s@<>\"']{2,}$");

    private final ObjectProvider<JavaMailSender> mailSenderProvider;
    private final KestrelProperties properties;
    private final Sleeper sleeper;
    private final ConcurrentHashMap<UUID, Bucket> perUserHourlyBuckets = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<UUID, Bucket> perUserTestEmailBuckets = new ConcurrentHashMap<>();

    @FunctionalInterface
    public interface Sleeper {
        void sleep(long millis) throws InterruptedException;
    }

    public record DispatchResult(NotificationDeliveryStatus status, String failureReason, int attempts) {
        public DispatchResult(NotificationDeliveryStatus status, String failureReason) {
            this(status, failureReason, 1);
        }
    }

    @Autowired
    public EmailDispatcher(
            ObjectProvider<JavaMailSender> mailSenderProvider,
            KestrelProperties properties) {
        this(mailSenderProvider, properties, Thread::sleep);
    }

    public EmailDispatcher(
            ObjectProvider<JavaMailSender> mailSenderProvider,
            KestrelProperties properties,
            Sleeper sleeper) {
        this.mailSenderProvider = mailSenderProvider;
        this.properties = properties;
        this.sleeper = sleeper != null ? sleeper : Thread::sleep;
    }

    public static boolean isValidEmailAddress(String rawEmail) {
        if (rawEmail == null || rawEmail.isBlank() || rawEmail.length() > 254) {
            return false;
        }
        String trimmed = rawEmail.trim();
        if (!BASIC_EMAIL_PATTERN.matcher(trimmed).matches()) {
            return false;
        }
        try {
            InternetAddress addr = new InternetAddress(trimmed, true);
            addr.validate();
            return true;
        } catch (AddressException ex) {
            return false;
        }
    }

    /**
     * Backward-compatible single-shot helper used by existing callers/tests.
     */
    public DispatchResult sendAlertEmail(UUID userId, String recipientEmail, String symbol, String plainTextBody) {
        NotificationOutboxEvent synthetic = new NotificationOutboxEvent(
                null, null, userId, null, recipientEmail, symbol, "", null, null,
                Instant.now(), "UTC", null, plainTextBody);
        return sendAlertEmailWithRetries(synthetic);
    }

    /**
     * Dispatches a structured alert email (multipart plain + HTML-escaped body + chart link from
     * {@code APP_PUBLIC_URL}) with bounded exponential backoff retries for transient SMTP errors.
     * Invalid email addresses fail immediately with zero retries.
     */
    public DispatchResult sendAlertEmailWithRetries(NotificationOutboxEvent event) {
        if (!properties.getNotifications().isMailEnabled()) {
            return new DispatchResult(
                    NotificationDeliveryStatus.SKIPPED,
                    "Email delivery is disabled (MAIL_ENABLED=false)",
                    0);
        }
        if (event == null || event.recipientEmail() == null || event.recipientEmail().isBlank()) {
            return new DispatchResult(
                    NotificationDeliveryStatus.FAILED,
                    "Invalid recipient email: address is empty",
                    0);
        }
        if (!isValidEmailAddress(event.recipientEmail())) {
            return new DispatchResult(
                    NotificationDeliveryStatus.FAILED,
                    "Invalid recipient email address format",
                    0);
        }
        if (!tryConsumeBucket(perUserHourlyBuckets, event.userId(), properties.getNotifications().getEmailMaxPerHour())) {
            return new DispatchResult(
                    NotificationDeliveryStatus.SKIPPED,
                    "Per-user hourly email rate limit exceeded",
                    0);
        }

        JavaMailSender mailSender = mailSenderProvider.getIfAvailable();
        if (mailSender == null) {
            return new DispatchResult(
                    NotificationDeliveryStatus.SKIPPED,
                    "JavaMailSender bean is not configured",
                    0);
        }

        String chartUrl = NotificationMessageFormatter.buildChartUrl(
                properties.getNotifications().getAppPublicUrl(), event.symbol());
        String subject = "Kestrel Price Alert: " + (event.symbol() != null ? event.symbol().trim() : "Market");
        String plainBody = (event.condition() != null && !event.condition().isBlank() && event.triggeredPrice() != null)
                ? NotificationMessageFormatter.formatAlertEmailPlain(event, chartUrl)
                : (event.plainMessage() != null ? event.plainMessage() : subject);
        String htmlBody = (event.condition() != null && !event.condition().isBlank() && event.triggeredPrice() != null)
                ? NotificationMessageFormatter.formatAlertEmailHtml(event, chartUrl)
                : null;

        int maxRetries = Math.max(0, properties.getNotifications().getEmailMaxRetries());
        long baseBackoffMs = Math.max(50L, properties.getNotifications().getEmailRetryBackoffMs());
        int totalAttempts = maxRetries + 1;
        String lastFailure = "SMTP delivery error";

        for (int attempt = 1; attempt <= totalAttempts; attempt++) {
            try {
                deliverMessage(mailSender, event.recipientEmail().trim(), subject, plainBody, htmlBody);
                return new DispatchResult(NotificationDeliveryStatus.SENT, null, attempt);
            } catch (Exception ex) {
                if (isNonRetryableFailure(ex)) {
                    String reason = "Permanent email failure (not retried): " + summarizeReason(ex);
                    log.warn("Permanent email alert failure for user {} symbol {}: {}",
                            event.userId(), event.symbol(), ex.getClass().getSimpleName());
                    return new DispatchResult(NotificationDeliveryStatus.FAILED, reason, attempt);
                }

                lastFailure = "SMTP delivery error after " + attempt + " attempt(s): " + summarizeReason(ex);
                log.warn("Transient email alert failure (attempt {}/{}) for user {} symbol {}: {}",
                        attempt, totalAttempts, event.userId(), event.symbol(), ex.getClass().getSimpleName());

                if (attempt < totalAttempts) {
                    long delayMs = Math.min(30_000L, baseBackoffMs * (1L << Math.min(attempt - 1, 5)));
                    try {
                        sleeper.sleep(delayMs);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        return new DispatchResult(
                                NotificationDeliveryStatus.FAILED,
                                "Email retry interrupted after " + attempt + " attempt(s)",
                                attempt);
                    }
                }
            }
        }

        return new DispatchResult(NotificationDeliveryStatus.FAILED, lastFailure, totalAttempts);
    }

    /**
     * Sends a single test alert email to the authenticated user's own email address.
     * Rate-limited strictly to {@code testEmailMaxPerHour} (default 3/hour/user).
     */
    public DispatchResult sendTestEmail(UUID userId, String recipientEmail, String userTimezone) {
        if (!tryConsumeBucket(perUserTestEmailBuckets, userId, properties.getNotifications().getTestEmailMaxPerHour())) {
            throw KestrelException.tooManyRequests(
                    "Test email limit reached (max " + properties.getNotifications().getTestEmailMaxPerHour() + " per hour). Please wait before sending another.");
        }
        if (!properties.getNotifications().isMailEnabled()) {
            return new DispatchResult(
                    NotificationDeliveryStatus.SKIPPED,
                    "Email delivery is disabled on server (MAIL_ENABLED=false)",
                    0);
        }
        if (!isValidEmailAddress(recipientEmail)) {
            return new DispatchResult(
                    NotificationDeliveryStatus.FAILED,
                    "Invalid account email address",
                    0);
        }
        JavaMailSender mailSender = mailSenderProvider.getIfAvailable();
        if (mailSender == null) {
            return new DispatchResult(
                    NotificationDeliveryStatus.SKIPPED,
                    "SMTP mail sender is not configured on server",
                    0);
        }

        String timeStr = NotificationMessageFormatter.formatTimestampInUserTimezone(Instant.now(), userTimezone);
        String chartUrl = NotificationMessageFormatter.buildChartUrl(
                properties.getNotifications().getAppPublicUrl(), null);
        String plain = "Kestrel Test Alert Email\n\nYour alert email delivery is configured and working.\nSent at: "
                + timeStr + (chartUrl != null ? "\nOpen Charts: " + chartUrl : "");
        String html = NotificationMessageFormatter.formatTestEmailHtml(timeStr, chartUrl);

        try {
            deliverMessage(mailSender, recipientEmail.trim(), "Kestrel Test Alert Email", plain, html);
            return new DispatchResult(NotificationDeliveryStatus.SENT, null, 1);
        } catch (Exception ex) {
            log.warn("Test email dispatch failed for user {}: {}", userId, ex.getClass().getSimpleName());
            return new DispatchResult(NotificationDeliveryStatus.FAILED, "SMTP error: " + summarizeReason(ex), 1);
        }
    }

    private void deliverMessage(
            JavaMailSender mailSender,
            String recipientEmail,
            String subject,
            String plainBody,
            String htmlBody) throws Exception {
        String from = properties.getNotifications().getMailFrom();
        if (from == null || from.isBlank()) {
            from = "alerts@kestrel.local";
        }
        MimeMessage mime = htmlBody != null ? mailSender.createMimeMessage() : null;
        if (mime != null && htmlBody != null) {
            MimeMessageHelper helper = new MimeMessageHelper(mime, true, StandardCharsets.UTF_8.name());
            helper.setFrom(from);
            helper.setTo(recipientEmail);
            helper.setSubject(subject);
            helper.setText(plainBody, htmlBody);
            mailSender.send(mime);
            return;
        }

        SimpleMailMessage msg = new SimpleMailMessage();
        msg.setFrom(from);
        msg.setTo(recipientEmail);
        msg.setSubject(subject);
        msg.setText(plainBody);
        mailSender.send(msg);
    }

    static boolean isNonRetryableFailure(Throwable ex) {
        Throwable cursor = ex;
        int depth = 0;
        while (cursor != null && depth++ < 8) {
            if (cursor instanceof MailParseException
                    || cursor instanceof MailPreparationException
                    || cursor instanceof MailAuthenticationException
                    || cursor instanceof AddressException) {
                return true;
            }
            String msg = cursor.getMessage();
            if (msg != null) {
                String lower = msg.toLowerCase(Locale.ROOT);
                if (lower.contains("550 ") || lower.contains("551 ") || lower.contains("553 ")
                        || lower.contains("invalid address")
                        || lower.contains("user unknown")
                        || lower.contains("mailbox unavailable")
                        || lower.contains("recipient address rejected")) {
                    return true;
                }
            }
            cursor = cursor.getCause();
        }
        return false;
    }

    private static String summarizeReason(Throwable ex) {
        String simple = ex.getClass().getSimpleName();
        String msg = ex.getMessage();
        if (msg == null || msg.isBlank()) {
            return simple;
        }
        String trimmed = msg.replaceAll("[\\r\\n]+", " ").trim();
        if (trimmed.length() > 140) {
            trimmed = trimmed.substring(0, 140) + "...";
        }
        return simple + ": " + trimmed;
    }

    private boolean tryConsumeBucket(ConcurrentHashMap<UUID, Bucket> map, UUID userId, int configuredMaxPerHour) {
        if (userId == null) {
            return true;
        }
        if (map.size() >= MAX_TRACKED_USERS && !map.containsKey(userId)) {
            map.clear();
        }
        int maxPerHour = Math.max(1, configuredMaxPerHour);
        Bucket bucket = map.computeIfAbsent(userId, ignored ->
                Bucket.builder()
                        .addLimit(Bandwidth.builder()
                                .capacity(maxPerHour)
                                .refillGreedy(maxPerHour, Duration.ofHours(1))
                                .build())
                        .build());
        return bucket.tryConsume(1);
    }

    public void clearRateLimitBuckets() {
        perUserHourlyBuckets.clear();
        perUserTestEmailBuckets.clear();
    }
}
