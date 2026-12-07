package com.kestrel.admin;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.admin.application.AdminAuditService;
import com.kestrel.admin.domain.AdminAuditLogEntity;
import com.kestrel.admin.domain.AdminAuditLogRepository;
import com.kestrel.auth.application.AuthResult;
import com.kestrel.auth.application.AuthService;
import com.kestrel.auth.application.RefreshTokenRevocationService;
import com.kestrel.auth.domain.RefreshTokenEntity;
import com.kestrel.auth.domain.RefreshTokenRepository;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.config.ProdStartupValidator;
import com.kestrel.common.events.AlertTriggeredEvent;
import com.kestrel.common.logging.CorrelationIdFilter;
import com.kestrel.common.security.JwtTokenService;
import com.kestrel.common.security.SsrfUrlValidator;
import com.kestrel.common.security.TokenHashUtil;
import com.kestrel.common.security.UserActiveChecker;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.kafka.KafkaHealthIndicator;
import com.kestrel.news.application.NewsSyncPersistenceHelper;
import com.kestrel.news.application.NewsSyncService;
import com.kestrel.news.domain.NewsProviderState;
import com.kestrel.news.provider.FinnhubCircuitBreaker;
import com.kestrel.news.provider.FinnhubNewsClient;
import com.kestrel.news.provider.FinnhubRequestBudgetManager;
import com.kestrel.notification.channel.EmailDispatcher;
import com.kestrel.notification.channel.WebhookDispatcher;
import com.kestrel.streaming.application.SubscriptionRegistry;
import com.kestrel.streaming.application.WsTicketResult;
import com.kestrel.streaming.application.WsTicketService;
import com.kestrel.streaming.websocket.MarketHandshakeInterceptor;
import com.kestrel.streaming.websocket.MarketWebSocketHandler;
import com.kestrel.streaming.websocket.WsCloseCodes;
import com.kestrel.user.application.UserAccountService;
import com.kestrel.user.application.UserAccountSnapshot;
import com.kestrel.user.application.UserAuthSnapshot;
import com.kestrel.watchlist.application.WatchlistService;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.health.contributor.Health;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.kafka.core.KafkaAdmin;
import org.springframework.mail.MailSendException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.socket.WebSocketSession;

import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ProdStartupAndLoggingTest {

    private static KestrelProperties validProdProps() {
        KestrelProperties props = new KestrelProperties();
        props.getSecurity().getJwt().setSecret("prod-strong-random-jwt-signing-secret-with-more-than-32-bytes!");
        props.getSecurity().getCors().setAllowedOrigins(List.of("https://app.kestrel.example.org"));
        props.getAdmin().setBootstrapEmail("ops-admin@kestrel.finance");
        props.getAdmin().setBootstrapPassword("SuperStrongProdAdminPass!2026");
        props.getMarketdata().setProvider("binance");
        props.getMarketdata().setAllowSimulatedInProd(false);
        return props;
    }

    // --- ProdStartupValidator rules ---

    @Test
    void prodValidatorPassesForValidConfiguration() {
        assertThatCode(() -> ProdStartupValidator.validateConfiguration(
                validProdProps(), "Str0ngProdDbP@ssword!99", 0))
                .doesNotThrowAnyException();
    }

    @Test
    void prodValidatorRejectsMissingJwtSecret() {
        KestrelProperties props = validProdProps();
        props.getSecurity().getJwt().setSecret("   ");
        assertThatThrownBy(() -> ProdStartupValidator.validateConfiguration(props, "Str0ngProdDbP@ssword!99", 1))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("JWT_SECRET");
    }

    @Test
    void prodValidatorRejectsShortJwtSecret() {
        KestrelProperties props = validProdProps();
        props.getSecurity().getJwt().setSecret("too-short-secret");
        assertThatThrownBy(() -> ProdStartupValidator.validateConfiguration(props, "Str0ngProdDbP@ssword!99", 1))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("at least 32 bytes");
    }

    @Test
    void prodValidatorRejectsPlaceholderJwtSecret() {
        KestrelProperties props = validProdProps();
        props.getSecurity().getJwt().setSecret("change_me_local_dev_jwt_secret_at_least_32_bytes_long!");
        assertThatThrownBy(() -> ProdStartupValidator.validateConfiguration(props, "Str0ngProdDbP@ssword!99", 1))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("placeholder");
    }

    @Test
    void prodValidatorRejectsBlankOrPlaceholderDbPassword() {
        KestrelProperties props = validProdProps();
        assertThatThrownBy(() -> ProdStartupValidator.validateConfiguration(props, "", 1))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("DB_PASSWORD");
        assertThatThrownBy(() -> ProdStartupValidator.validateConfiguration(props, "change_me_local_dev_password", 1))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("DB_PASSWORD");
    }

    @Test
    void prodValidatorRequiresAdminBootstrapOnFirstStartOnly() {
        KestrelProperties props = validProdProps();
        props.getAdmin().setBootstrapEmail("");
        props.getAdmin().setBootstrapPassword("weak");

        assertThatThrownBy(() -> ProdStartupValidator.validateConfiguration(props, "Str0ngProdDbP@ssword!99", 0))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("ADMIN_EMAIL");

        assertThatCode(() -> ProdStartupValidator.validateConfiguration(props, "Str0ngProdDbP@ssword!99", 1))
                .doesNotThrowAnyException();
    }

    @Test
    void prodValidatorRejectsEmptyOrWildcardCorsOrigins() {
        KestrelProperties emptyCors = validProdProps();
        emptyCors.getSecurity().getCors().setAllowedOrigins(List.of());
        assertThatThrownBy(() -> ProdStartupValidator.validateConfiguration(emptyCors, "Str0ngProdDbP@ssword!99", 1))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("CORS_ALLOWED_ORIGINS");

        KestrelProperties wildcardCors = validProdProps();
        wildcardCors.getSecurity().getCors().setAllowedOrigins(List.of("https://*.kestrel.finance"));
        assertThatThrownBy(() -> ProdStartupValidator.validateConfiguration(wildcardCors, "Str0ngProdDbP@ssword!99", 1))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Wildcard");
    }

    @Test
    void prodValidatorBlocksSimulatedProviderUnlessExplicitOverrideIsTrue() {
        KestrelProperties props = validProdProps();
        props.getMarketdata().setProvider("simulated");
        props.getMarketdata().setAllowSimulatedInProd(false);

        assertThatThrownBy(() -> ProdStartupValidator.validateConfiguration(props, "Str0ngProdDbP@ssword!99", 1))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("allow-simulated-in-prod");

        props.getMarketdata().setAllowSimulatedInProd(true);
        assertThatCode(() -> ProdStartupValidator.validateConfiguration(props, "Str0ngProdDbP@ssword!99", 1))
                .doesNotThrowAnyException();
    }

    // --- News Eligibility Rules in Dev vs Prod (degrade, never fail startup) ---

    @Test
    void newsEligibilityRulesDegradeGracefullyInProdWithoutCrashing() {
        KestrelProperties.News news = new KestrelProperties.News();

        // Seed/database mode is SEED in dev, DISABLED in prod (seed news is never active in prod)
        news.setProvider("database");
        assertThat(NewsSyncService.evaluateProviderEligibility(news, false).state()).isEqualTo(NewsProviderState.SEED);
        assertThat(NewsSyncService.evaluateProviderEligibility(news, true).state()).isEqualTo(NewsProviderState.DISABLED);

        // Finnhub with missing or placeholder key -> DISABLED
        news.setProvider("finnhub");
        news.setRedistributionAllowed(true);
        news.getFinnhub().setApiKey("");
        assertThat(NewsSyncService.evaluateProviderEligibility(news, true).state()).isEqualTo(NewsProviderState.DISABLED);

        news.getFinnhub().setApiKey("change_me_finnhub_key");
        assertThat(NewsSyncService.evaluateProviderEligibility(news, true).state()).isEqualTo(NewsProviderState.DISABLED);

        // Finnhub with real key in prod but redistribution-allowed=false -> DISABLED
        news.getFinnhub().setApiKey("real-key-abc123");
        news.setRedistributionAllowed(false);
        assertThat(NewsSyncService.evaluateProviderEligibility(news, true).state()).isEqualTo(NewsProviderState.DISABLED);
        assertThat(NewsSyncService.evaluateProviderEligibility(news, false).syncAllowed()).isTrue();

        // Finnhub with real key + redistribution-allowed=true in prod -> ACTIVE eligible
        news.setRedistributionAllowed(true);
        NewsSyncService.EligibilityResult eligible = NewsSyncService.evaluateProviderEligibility(news, true);
        assertThat(eligible.syncAllowed()).isTrue();
        assertThat(eligible.state()).isEqualTo(NewsProviderState.ACTIVE);
    }

    // --- Correlation ID & Audit Detail Sanitization ---

    @Test
    void correlationIdFilterPreservesSafeHeaderAndReplacesUnsafeHeader() {
        assertThat(CorrelationIdFilter.resolveCorrelationId("req-2026_abc.123")).isEqualTo("req-2026_abc.123");

        String fromNewline = CorrelationIdFilter.resolveCorrelationId("evil\r\nInjected-Header: x");
        assertThat(fromNewline).doesNotContain("\r").doesNotContain("\n").matches("^[0-9a-f-]{36}$");

        String fromBlank = CorrelationIdFilter.resolveCorrelationId("   ");
        assertThat(fromBlank).matches("^[0-9a-f-]{36}$");
    }

    @Test
    void adminAuditServiceSanitizesSensitiveKeys() {
        Map<String, Object> raw = new LinkedHashMap<>();
        raw.put("enabled", false);
        raw.put("role", "USER");
        raw.put("password", "canary-pw");
        raw.put("jwtSecret", "canary-jwt");
        raw.put("refreshToken", "canary-rt");
        raw.put("wsTicket", "canary-ticket");
        raw.put("webhookUrl", "https://hooks.secret.test/xyz");
        raw.put("authorization", "Bearer abc");
        raw.put("cookie", "sid=123");

        Map<String, Object> sanitized = AdminAuditService.sanitizeDetails(raw);
        assertThat(sanitized).containsOnlyKeys("enabled", "role");
    }

    // --- Kafka Health Indicator ---

    @Test
    void kafkaHealthIndicatorReportsDownWhenBrokerIsUnreachable() {
        KafkaAdmin unreachableAdmin = new KafkaAdmin(Map.of(
                "bootstrap.servers", "127.0.0.1:19099",
                "request.timeout.ms", 500,
                "default.api.timeout.ms", 1000
        ));
        KafkaHealthIndicator indicator = new KafkaHealthIndicator(unreachableAdmin);
        Health health = indicator.health();
        assertThat(health.getStatus().getCode()).isEqualTo("DOWN");
    }

    // --- Graceful Shutdown (WebSocket 1001 + News Sync) ---

    @Test
    void gracefulShutdownClosesOpenSessionsWithGoingAway1001AndStopsNewsSync() throws Exception {
        KestrelProperties props = new KestrelProperties();
        SimpleMeterRegistry meters = new SimpleMeterRegistry();
        SubscriptionRegistry registry = new SubscriptionRegistry(props, meters);
        MarketDataQueryService mdService = mock(MarketDataQueryService.class);
        UserActiveChecker activeChecker = mock(UserActiveChecker.class);

        MarketWebSocketHandler handler = new MarketWebSocketHandler(
                registry, mdService, activeChecker, new ObjectMapper(), props, meters);

        WebSocketSession session = mock(WebSocketSession.class);
        Map<String, Object> attrs = new HashMap<>();
        attrs.put(MarketHandshakeInterceptor.ATTR_USER_ID, UUID.randomUUID());
        when(session.getId()).thenReturn("ws-shutdown-test-1");
        when(session.getAttributes()).thenReturn(attrs);
        when(session.isOpen()).thenReturn(true);

        handler.afterConnectionEstablished(session);
        assertThat(registry.activeConnectionCount()).isEqualTo(1);

        handler.gracefulShutdown();

        verify(session).close(WsCloseCodes.GOING_AWAY);
        assertThat(WsCloseCodes.GOING_AWAY.getCode()).isEqualTo(1001);
        assertThat(registry.activeConnectionCount()).isZero();

        // NewsSyncService stops cleanly on gracefulShutdown and refuses new sync cycles
        props.getNews().setProvider("finnhub");
        props.getNews().getFinnhub().setApiKey("shutdown-test-key");
        NewsSyncService newsSync = new NewsSyncService(
                props,
                new MockEnvironment(),
                mock(FinnhubNewsClient.class),
                new FinnhubRequestBudgetManager(props, meters),
                new FinnhubCircuitBreaker(props, meters),
                mock(NewsSyncPersistenceHelper.class),
                mdService,
                mock(WatchlistService.class),
                meters);
        newsSync.gracefulShutdown();
        assertThat(newsSync.isShuttingDown()).isTrue();
        assertThat(newsSync.syncOnce().outcome()).isEqualTo("shutting_down");
    }

    // --- Log-Secret Leakage Test (including Finnhub API key against mock HTTP server with DEBUG enabled) ---

    @Test
    void sensitiveFlowsNeverLogSecretsPasswordsTokensTicketsWebhooksFinnhubKeyOrEmailBodies() throws Exception {
        String canaryPassword = "CANARY_PASSWORD_991188Aa";
        String canaryJwtSecret = "CANARY_JWT_SECRET_9911887766554433221100AABBCC";
        String canaryWebhookUrl = "https://127.0.0.1/CANARY_WEBHOOK_PATH_776655";
        String canaryWebhookSecret = "CANARY_WEBHOOK_SECRET_5544332211";
        String canaryEmailBody = "CANARY_EMAIL_BODY_PRIVATE_NOTE_887766";
        String canaryFinnhubKey = "CANARY_FINNHUB_API_KEY_4433221100";

        Logger kestrelLogger = (Logger) LoggerFactory.getLogger("com.kestrel");
        Level previousLevel = kestrelLogger.getLevel();
        kestrelLogger.setLevel(Level.DEBUG);

        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        kestrelLogger.addAppender(appender);

        HttpServer mockFinnhub = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        AtomicInteger callCount = new AtomicInteger(0);
        mockFinnhub.createContext("/api/v1/news", exchange -> {
            int n = callCount.incrementAndGet();
            int status = (n == 1) ? 401 : (n == 2 ? 500 : 200);
            byte[] body = (status == 200 ? "[]" : "{\"error\":\"unauthorized\"}").getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        mockFinnhub.start();

        try {
            KestrelProperties props = new KestrelProperties();
            props.getSecurity().getJwt().setSecret(canaryJwtSecret);
            props.getNotifications().setMailEnabled(true);
            props.getNotifications().getWebhook().setMaxRetries(1);
            props.getNews().getFinnhub().setBaseUrl("http://127.0.0.1:" + mockFinnhub.getAddress().getPort() + "/api/v1");
            props.getNews().getFinnhub().setApiKey(canaryFinnhubKey);
            props.getNews().getFinnhub().setMaxRetries(1);

            PasswordEncoder encoder = new BCryptPasswordEncoder();
            JwtTokenService jwtService = new JwtTokenService(props);

            // 1. AuthService register + login + refresh reuse detection
            UserAccountService userService = mock(UserAccountService.class);
            RefreshTokenRepository refreshRepo = mock(RefreshTokenRepository.class);
            RefreshTokenRevocationService revocationService = mock(RefreshTokenRevocationService.class);
            UUID userId = UUID.randomUUID();
            String encoded = encoder.encode(canaryPassword);
            UserAccountSnapshot snap = new UserAccountSnapshot(
                    userId, "secret-test@kestrel.local", "Secret Tester", "Trader", "USER", true, Instant.now());
            when(userService.createOrRefreshPendingUserAccount(anyString(), anyString(), anyString(), any()))
                    .thenReturn(snap);
            when(userService.activateVerifiedUser(userId))
                    .thenReturn(snap);
            when(userService.findAuthByEmail(anyString())).thenReturn(Optional.of(new UserAuthSnapshot(
                    userId, "secret-test@kestrel.local", encoded, "Secret Tester", "Trader", "USER", true, Instant.now())));
            when(refreshRepo.save(any(RefreshTokenEntity.class))).thenAnswer(inv -> inv.getArgument(0));

            AuthService authService = new AuthService(
                    userService, refreshRepo, revocationService, jwtService, encoder, props);
            authService.registerPendingUser(
                    "secret-test@kestrel.local", canaryPassword, canaryPassword, "Secret Tester", "Trader");
            AuthResult regResult = authService.activateAndIssueTokens(userId);
            AuthResult loginResult = authService.login("secret-test@kestrel.local", canaryPassword);
            String canaryAccessToken = loginResult.accessToken();
            String canaryRefreshToken = loginResult.refreshToken();

            RefreshTokenEntity revokedEntity = RefreshTokenEntity.builder()
                    .id(UUID.randomUUID())
                    .userId(userId)
                    .familyId(UUID.randomUUID())
                    .tokenHash(TokenHashUtil.sha256Hex(canaryRefreshToken))
                    .expiresAt(Instant.now().plusSeconds(3600))
                    .revoked(true)
                    .createdAt(Instant.now())
                    .build();
            when(refreshRepo.findByTokenHash(TokenHashUtil.sha256Hex(canaryRefreshToken)))
                    .thenReturn(Optional.of(revokedEntity));
            assertThatThrownBy(() -> authService.refresh(canaryRefreshToken)).isInstanceOf(RuntimeException.class);

            // 2. WsTicketService issue + consume
            StringRedisTemplate redis = mock(StringRedisTemplate.class);
            @SuppressWarnings("unchecked")
            ValueOperations<String, String> valueOps = mock(ValueOperations.class);
            when(redis.opsForValue()).thenReturn(valueOps);
            @SuppressWarnings("unchecked")
            ObjectProvider<StringRedisTemplate> redisProvider = mock(ObjectProvider.class);
            when(redisProvider.getIfAvailable()).thenReturn(redis);
            UserActiveChecker activeChecker = id -> true;

            WsTicketService wsTicketService = new WsTicketService(
                    redisProvider, activeChecker, props, new SimpleMeterRegistry());
            WsTicketResult ticketResult = wsTicketService.issueTicket(userId);
            String canaryWsTicket = ticketResult.ticket();
            when(valueOps.getAndDelete(anyString())).thenReturn(null);
            wsTicketService.consumeTicket(canaryWsTicket);

            // 3. WebhookDispatcher blocked SSRF path
            WebhookDispatcher webhookDispatcher = new WebhookDispatcher(
                    new SsrfUrlValidator(props), props, new ObjectMapper().findAndRegisterModules(), new SimpleMeterRegistry());
            try {
                AlertTriggeredEvent evt = new AlertTriggeredEvent(
                        "trig-1", UUID.randomUUID(), userId, "BTC/USD", "Greater Than",
                        new BigDecimal("100000"), new BigDecimal("100500"), canaryEmailBody,
                        List.of("Webhook"), Instant.now(), 1L);
                webhookDispatcher.deliverNow(canaryWebhookUrl, canaryWebhookSecret, evt, canaryEmailBody);
            } finally {
                webhookDispatcher.shutdown();
            }

            // 4. EmailDispatcher failure path
            JavaMailSender mailSender = mock(JavaMailSender.class);
            doThrow(new MailSendException("SMTP down")).when(mailSender).send(any(SimpleMailMessage.class));
            @SuppressWarnings("unchecked")
            ObjectProvider<JavaMailSender> mailProvider = mock(ObjectProvider.class);
            when(mailProvider.getIfAvailable()).thenReturn(mailSender);
            EmailDispatcher emailDispatcher = new EmailDispatcher(mailProvider, props);
            emailDispatcher.sendAlertEmail(userId, "secret-test@kestrel.local", "BTC/USD", canaryEmailBody);

            // 5. FinnhubNewsClient 401, 500, and 200 paths with DEBUG logging + exception messages
            FinnhubNewsClient finnhubClient = new FinnhubNewsClient(props, new ObjectMapper());
            assertThatThrownBy(() -> finnhubClient.fetchMarketNews("general", 0))
                    .isInstanceOf(FinnhubNewsClient.FinnhubClientException.class)
                    .hasMessageNotContaining(canaryFinnhubKey);
            assertThatThrownBy(() -> finnhubClient.fetchMarketNews("general", 0))
                    .isInstanceOf(FinnhubNewsClient.FinnhubClientException.class)
                    .hasMessageNotContaining(canaryFinnhubKey);
            finnhubClient.fetchMarketNews("general", 0);

            // 6. AdminAuditService record path
            AdminAuditLogRepository auditRepo = mock(AdminAuditLogRepository.class);
            when(auditRepo.saveAndFlush(any(AdminAuditLogEntity.class))).thenAnswer(inv -> inv.getArgument(0));
            AdminAuditService auditService = new AdminAuditService(auditRepo);
            auditService.record(userId, "USER_UPDATED", "USER", userId.toString(),
                    Map.of("password", canaryPassword, "webhookSecret", canaryWebhookSecret, "enabled", false),
                    "203.0.113.10");

            List<String> canaries = List.of(
                    canaryPassword,
                    canaryJwtSecret,
                    regResult.accessToken(),
                    regResult.refreshToken(),
                    canaryAccessToken,
                    canaryRefreshToken,
                    canaryWsTicket,
                    canaryWebhookUrl,
                    canaryWebhookSecret,
                    canaryEmailBody,
                    canaryFinnhubKey
            );

            assertThat(appender.list).isNotEmpty();
            for (ILoggingEvent event : appender.list) {
                String formatted = event.getFormattedMessage();
                for (String canary : canaries) {
                    assertThat(formatted)
                            .as("Log message must never contain sensitive canary value")
                            .doesNotContain(canary);
                }
            }
        } finally {
            mockFinnhub.stop(0);
            kestrelLogger.detachAppender(appender);
            kestrelLogger.setLevel(previousLevel);
        }
    }
}
