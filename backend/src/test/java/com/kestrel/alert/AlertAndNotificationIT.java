package com.kestrel.alert;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.alert.domain.AlertEntity;
import com.kestrel.alert.domain.AlertRepository;
import com.kestrel.alert.domain.AlertStatus;
import com.kestrel.alert.engine.AlertClaimService;
import com.kestrel.alert.engine.AlertEvaluationService;
import com.kestrel.alert.engine.AlertExpiryScheduler;
import com.kestrel.alert.engine.AlertIndex;
import com.kestrel.alert.engine.AlertSnapshot;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.NormalizedTickEvent;
import com.kestrel.common.security.RateLimitFilter;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import com.kestrel.notification.channel.WebhookSigner;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.test.context.EmbeddedKafka;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
@Testcontainers
@EmbeddedKafka(
        partitions = 1,
        topics = {
                "market.ticks.raw",
                "market.ticks.normalized",
                "market.candles",
                "alerts.triggered",
                "alerts.triggered.dlt",
                "notifications.out"
        }
)
@TestPropertySource(properties = {
        "spring.kafka.bootstrap-servers=${spring.embedded.kafka.brokers}",
        "spring.kafka.consumer.auto-offset-reset=earliest",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.locations=classpath:db/migration",
        "kestrel.security.jwt.secret=alerts-it-jwt-secret-key-at-least-32-bytes-long-for-hs256!",
        "kestrel.security.cors.allowed-origins=http://localhost:5173",
        "kestrel.marketdata.collector-enabled=false",
        "kestrel.marketdata.backfill-on-startup=false",
        "kestrel.marketdata.kafka.enabled=true",
        "kestrel.websocket.redis-pubsub-enabled=true",
        "kestrel.websocket.require-origin-header=true",
        "kestrel.notifications.mail-enabled=false",
        "kestrel.rate-limit.auth-requests-per-minute=100",
        "kestrel.rate-limit.ws-ticket-requests-per-minute=100"
})
class AlertAndNotificationIT {

    private static final DockerImageName TIMESCALE_IMAGE =
            DockerImageName.parse("timescale/timescaledb:2.20.2-pg16")
                    .asCompatibleSubstituteFor("postgres");

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(TIMESCALE_IMAGE)
            .withDatabaseName("kestrel_alerts_it")
            .withUsername("kestrel")
            .withPassword("kestrel_test_pw");

    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>(DockerImageName.parse("redis:7.4.12-alpine"))
            .withExposedPorts(6379);

    @DynamicPropertySource
    static void registerRedis(DynamicPropertyRegistry registry) {
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
    }

    @LocalServerPort
    private int port;

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private RateLimitFilter rateLimitFilter;

    @Autowired
    private RedisQuoteStore redisQuoteStore;

    @Autowired
    private SymbolRepository symbolRepository;

    @Autowired
    private AlertRepository alertRepository;

    @Autowired
    private AlertIndex alertIndex;

    @Autowired
    private AlertClaimService alertClaimService;

    @Autowired
    private AlertEvaluationService alertEvaluationService;

    @Autowired
    private AlertExpiryScheduler alertExpiryScheduler;

    @Autowired
    private KafkaTemplate<String, String> kafkaTemplate;

    @Autowired
    private KestrelProperties kestrelProperties;

    @Autowired
    private com.kestrel.user.application.UserAccountService userAccountService;

    @Autowired
    private org.springframework.security.crypto.password.PasswordEncoder passwordEncoder;

    @BeforeEach
    void resetState() {
        rateLimitFilter.clearBuckets();
    }

    @Test
    void endToEndKafkaTickTriggersAlertOnceAndDeliversWebSocketOnlyToOwner() throws Exception {
        SymbolEntity btc = symbolRepository.findBySymbol("BTC/USD").orElseThrow();
        redisQuoteStore.seedQuoteIfAbsent(
                "BTC/USD",
                new BigDecimal("94000.00"),
                new BigDecimal("93990.00"),
                new BigDecimal("94010.00"),
                new BigDecimal("50.00"),
                Instant.now()
        );
        alertIndex.updateLastPrice("BTC/USD", new BigDecimal("94000.00"));

        String tokenA = registerAndGetToken("alert-a-" + UUID.randomUUID() + "@kestrel.test");
        String tokenB = registerAndGetToken("alert-b-" + UUID.randomUUID() + "@kestrel.test");

        // Open WebSocket connections for User A and User B
        BlockingQueue<String> messagesA = new LinkedBlockingQueue<>();
        BlockingQueue<String> messagesB = new LinkedBlockingQueue<>();
        WebSocket wsA = openWebSocket(requestWsTicket(tokenA), messagesA);
        WebSocket wsB = openWebSocket(requestWsTicket(tokenB), messagesB);

        try {
            // User A creates alert with bogus client currentPriceAtCreate -> server must ignore it and use 94000.00
            MvcResult createRes = mockMvc.perform(post("/api/v1/alerts")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "symbol", "BTC/USD",
                                    "condition", "Crossing Up",
                                    "targetPrice", 95000.00,
                                    "currentPriceAtCreate", 1.23,
                                    "notificationMethod", List.of("In-App"),
                                    "expiresAt", Instant.now().plus(7, ChronoUnit.DAYS).toString(),
                                    "note", "Breakout <resistance>"
                            ))))
                    .andExpect(status().isCreated())
                    .andExpect(header().string(HttpHeaders.ETAG, "\"0\""))
                    .andExpect(jsonPath("$.status").value("Active"))
                    .andExpect(jsonPath("$.condition").value("Crossing Up"))
                    .andExpect(jsonPath("$.currentPriceAtCreate").value(94000.0))
                    .andReturn();

            String alertId = objectMapper.readTree(createRes.getResponse().getContentAsString()).get("id").asText();

            // Publish non-crossing tick via Kafka
            publishNormalizedTick(btc.getId(), "BTC/USD", new BigDecimal("94500.00"));
            assertThat(messagesA.poll(400, TimeUnit.MILLISECONDS)).isNull();

            // Publish crossing tick via Kafka (94500 -> 95100 crosses 95000)
            publishNormalizedTick(btc.getId(), "BTC/USD", new BigDecimal("95100.00"));

            // Wait for owner A to receive WebSocket alert
            String wsMsgA = messagesA.poll(10, TimeUnit.SECONDS);
            assertThat(wsMsgA).isNotNull();
            JsonNode wsJson = objectMapper.readTree(wsMsgA);
            assertThat(wsJson.get("type").asText()).isEqualTo("alert");
            assertThat(wsJson.get("alertId").asText()).isEqualTo(alertId);
            assertThat(wsJson.get("symbol").asText()).isEqualTo("BTC/USD");
            // HTML note was escaped
            assertThat(wsJson.get("message").asText()).contains("&lt;resistance&gt;");

            // Second crossing tick must NOT trigger again (ONCE)
            publishNormalizedTick(btc.getId(), "BTC/USD", new BigDecimal("94000.00"));
            publishNormalizedTick(btc.getId(), "BTC/USD", new BigDecimal("95200.00"));
            assertThat(messagesA.poll(600, TimeUnit.MILLISECONDS)).isNull();

            // User B must NEVER receive User A's WebSocket alert
            assertThat(messagesB.poll(500, TimeUnit.MILLISECONDS)).isNull();

            // Alert is Triggered and User A has exactly 1 unread notification
            mockMvc.perform(get("/api/v1/alerts").param("status", "Triggered")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.length()").value(1))
                    .andExpect(jsonPath("$[0].id").value(alertId))
                    .andExpect(jsonPath("$[0].triggeredAt").isNotEmpty());

            mockMvc.perform(get("/api/v1/notifications/unread-count")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.unreadCount").value(1));

            MvcResult notifListRes = mockMvc.perform(get("/api/v1/notifications").param("unread", "true")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.items.length()").value(1))
                    .andExpect(jsonPath("$.items[0].alertId").value(alertId))
                    .andExpect(jsonPath("$.items[0].channel").value("In-App"))
                    .andExpect(jsonPath("$.items[0].read").value(false))
                    .andReturn();

            String notifId = objectMapper.readTree(notifListRes.getResponse().getContentAsString())
                    .get("items").get(0).get("id").asText();

            // User B gets 404 when attempting to mark User A's notification read
            mockMvc.perform(post("/api/v1/notifications/" + notifId + "/read")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB))
                    .andExpect(status().isNotFound());

            // User A marks it read -> unread count becomes 0
            mockMvc.perform(post("/api/v1/notifications/" + notifId + "/read")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.read").value(true));

            mockMvc.perform(get("/api/v1/notifications/unread-count")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.unreadCount").value(0));
        } finally {
            wsA.sendClose(WebSocket.NORMAL_CLOSURE, "done").join();
            wsB.sendClose(WebSocket.NORMAL_CLOSURE, "done").join();
        }
    }

    @Test
    void concurrentEvaluatorsClaimOnlyOnceAndCancelledOrExpiredAlertsNeverFire() throws Exception {
        SymbolEntity eur = symbolRepository.findBySymbol("EUR/USD").orElseThrow();
        redisQuoteStore.seedQuoteIfAbsent(
                "EUR/USD",
                new BigDecimal("1.0850"),
                new BigDecimal("1.0849"),
                new BigDecimal("1.0851"),
                new BigDecimal("1000.00"),
                Instant.now()
        );

        String tokenA = registerAndGetToken("conc-a-" + UUID.randomUUID() + "@kestrel.test");
        String tokenB = registerAndGetToken("conc-b-" + UUID.randomUUID() + "@kestrel.test");

        // Create alert for concurrency claim test
        MvcResult createRes = mockMvc.perform(post("/api/v1/alerts")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbol", "EUR/USD",
                                "condition", "Greater Than",
                                "targetPrice", 1.1000,
                                "notificationMethod", List.of("In-App"),
                                "expiresAt", Instant.now().plus(7, ChronoUnit.DAYS).toString()
                        ))))
                .andExpect(status().isCreated())
                .andReturn();

        UUID alertId = UUID.fromString(
                objectMapper.readTree(createRes.getResponse().getContentAsString()).get("id").asText());

        // Ownership isolation: User B gets 404 on PATCH, cancel, reactivate, DELETE
        mockMvc.perform(patch("/api/v1/alerts/" + alertId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("note", "hijack"))))
                .andExpect(status().isNotFound());
        mockMvc.perform(post("/api/v1/alerts/" + alertId + "/cancel")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB))
                .andExpect(status().isNotFound());
        mockMvc.perform(delete("/api/v1/alerts/" + alertId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB))
                .andExpect(status().isNotFound());

        // Optimistic locking conflict on PATCH with stale version
        mockMvc.perform(patch("/api/v1/alerts/" + alertId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .header(HttpHeaders.IF_MATCH, "\"0\"")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("note", "v1"))))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ETAG, "\"1\""));

        mockMvc.perform(patch("/api/v1/alerts/" + alertId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .header(HttpHeaders.IF_MATCH, "\"0\"")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("note", "stale"))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("OPTIMISTIC_LOCK_CONFLICT"));

        // Two concurrent evaluators race to claim the exact same alert version -> ONLY ONE wins
        AlertEntity reloaded = alertRepository.findById(alertId).orElseThrow();
        AlertSnapshot snapshot = AlertSnapshot.fromEntity(reloaded, "EUR/USD");
        CyclicBarrier barrier = new CyclicBarrier(2);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Instant triggerTime = Instant.now();
            Future<Boolean> f1 = pool.submit(() -> {
                barrier.await(5, TimeUnit.SECONDS);
                return alertClaimService.claimTrigger(snapshot, triggerTime, 300);
            });
            Future<Boolean> f2 = pool.submit(() -> {
                barrier.await(5, TimeUnit.SECONDS);
                return alertClaimService.claimTrigger(snapshot, triggerTime, 300);
            });
            List<Boolean> results = List.of(f1.get(10, TimeUnit.SECONDS), f2.get(10, TimeUnit.SECONDS));
            assertThat(results).containsExactlyInAnyOrder(true, false);
        } finally {
            pool.shutdownNow();
        }

        // Cancelled alert does not fire
        MvcResult cancelAlertRes = mockMvc.perform(post("/api/v1/alerts")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbol", "EUR/USD",
                                "condition", "Greater Than",
                                "targetPrice", 1.0900,
                                "notificationMethod", List.of("In-App"),
                                "expiresAt", Instant.now().plus(7, ChronoUnit.DAYS).toString()
                        ))))
                .andExpect(status().isCreated())
                .andReturn();
        String cancelId = objectMapper.readTree(cancelAlertRes.getResponse().getContentAsString()).get("id").asText();

        mockMvc.perform(post("/api/v1/alerts/" + cancelId + "/cancel")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("Cancelled"));

        assertThat(alertEvaluationService.evaluateTick(new NormalizedTickEvent(
                eur.getId(), "EUR/USD", new BigDecimal("1.1200"),
                new BigDecimal("1.1199"), new BigDecimal("1.1201"),
                BigDecimal.TEN, Instant.now(), 5))).isEmpty();

        // Expired alert does not fire, and reactivate restores it to Active
        MvcResult expAlertRes = mockMvc.perform(post("/api/v1/alerts")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbol", "EUR/USD",
                                "condition", "Greater Than",
                                "targetPrice", 1.0950,
                                "notificationMethod", List.of("In-App"),
                                "expiresAt", Instant.now().plus(2, ChronoUnit.SECONDS).toString()
                        ))))
                .andExpect(status().isCreated())
                .andReturn();
        UUID expId = UUID.fromString(
                objectMapper.readTree(expAlertRes.getResponse().getContentAsString()).get("id").asText());

        // Move expiresAt into the past and run expiry scheduler
        AlertEntity expEntity = alertRepository.findById(expId).orElseThrow();
        expEntity.setExpiresAt(Instant.now().minusSeconds(10));
        alertRepository.saveAndFlush(expEntity);
        alertExpiryScheduler.expireDueAlerts();

        assertThat(alertRepository.findById(expId).orElseThrow().getStatus()).isEqualTo(AlertStatus.EXPIRED);
        assertThat(alertEvaluationService.evaluateTick(new NormalizedTickEvent(
                eur.getId(), "EUR/USD", new BigDecimal("1.1300"),
                new BigDecimal("1.1299"), new BigDecimal("1.1301"),
                BigDecimal.TEN, Instant.now(), 5))).isEmpty();

        // Reactivate with future expiresAt -> Active again
        mockMvc.perform(post("/api/v1/alerts/" + expId + "/reactivate")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "expiresAt", Instant.now().plus(14, ChronoUnit.DAYS).toString()
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("Active"));
    }

    @Test
    void webhookRejectsPrivateAddressAndDeliversSignedPayloadToMockServer() throws Exception {
        SymbolEntity nvda = symbolRepository.findBySymbol("NVDA").orElseThrow();
        redisQuoteStore.seedQuoteIfAbsent(
                "NVDA",
                new BigDecimal("140.00"),
                new BigDecimal("139.95"),
                new BigDecimal("140.05"),
                new BigDecimal("100.00"),
                Instant.now()
        );
        alertIndex.updateLastPrice("NVDA", new BigDecimal("140.00"));

        String token = registerAndGetToken("wh-" + UUID.randomUUID() + "@kestrel.test");

        // 1. Private address rejected when saving webhook URL in user settings
        mockMvc.perform(put("/api/v1/users/me/settings")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(settingsBody("https://127.0.0.1/hook"))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("SSRF_BLOCKED"));

        mockMvc.perform(put("/api/v1/users/me/settings")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(settingsBody("https://169.254.169.254/latest/meta-data/"))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("SSRF_BLOCKED"));

        // 2. Start local mock webhook receiver and verify HMAC-SHA256 signed delivery
        BlockingQueue<Map<String, String>> received = new LinkedBlockingQueue<>();
        HttpServer mockServer = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        int mockPort = mockServer.getAddress().getPort();
        mockServer.createContext("/webhook", exchange -> {
            String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            String sig = exchange.getRequestHeaders().getFirst(WebhookSigner.SIGNATURE_HEADER);
            String ts = exchange.getRequestHeaders().getFirst(WebhookSigner.TIMESTAMP_HEADER);
            received.offer(Map.of(
                    "body", body,
                    "sig", sig == null ? "" : sig,
                    "ts", ts == null ? "" : ts
            ));
            byte[] resp = "{\"ok\":true}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, resp.length);
            exchange.getResponseBody().write(resp);
            exchange.close();
        });
        mockServer.start();

        var whProps = kestrelProperties.getNotifications().getWebhook();
        boolean prevAllowHttp = whProps.isAllowInsecureHttp();
        boolean prevAllowPrivate = whProps.isAllowPrivateAddresses();
        List<Integer> prevPorts = new ArrayList<>(whProps.getAllowedPorts());

        try {
            whProps.setAllowInsecureHttp(true);
            whProps.setAllowPrivateAddresses(true);
            whProps.setAllowedPorts(List.of(mockPort));

            // Rotate secret and save mock webhook URL
            MvcResult secretRes = mockMvc.perform(post("/api/v1/users/me/webhook/rotate-secret")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                    .andExpect(status().isOk())
                    .andReturn();
            String secret = objectMapper.readTree(secretRes.getResponse().getContentAsString())
                    .get("webhookSecret").asText();
            assertThat(secret).hasSize(64);

            mockMvc.perform(put("/api/v1/users/me/settings")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(
                                    settingsBody("http://127.0.0.1:" + mockPort + "/webhook"))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.webhookSecretConfigured").value(true));

            // Create Webhook alert and publish crossing tick over Kafka
            mockMvc.perform(post("/api/v1/alerts")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "symbol", "NVDA",
                                    "condition", "Crossing Up",
                                    "targetPrice", 145.00,
                                    "notificationMethod", List.of("Webhook"),
                                    "expiresAt", Instant.now().plus(7, ChronoUnit.DAYS).toString(),
                                    "note", "NVDA breakout"
                            ))))
                    .andExpect(status().isCreated());

            publishNormalizedTick(nvda.getId(), "NVDA", new BigDecimal("146.50"));

            Map<String, String> delivery = received.poll(10, TimeUnit.SECONDS);
            assertThat(delivery).isNotNull();
            long ts = Long.parseLong(delivery.get("ts"));
            String rawBody = delivery.get("body");
            String sig = delivery.get("sig");

            assertThat(WebhookSigner.verify(secret, ts, rawBody, sig)).isTrue();
            JsonNode payload = objectMapper.readTree(rawBody);
            assertThat(payload.get("event").asText()).isEqualTo("alert.triggered");
            assertThat(payload.get("symbol").asText()).isEqualTo("NVDA");
            assertThat(payload.get("triggeredPrice").asDouble()).isEqualTo(146.5);
        } finally {
            whProps.setAllowInsecureHttp(prevAllowHttp);
            whProps.setAllowPrivateAddresses(prevAllowPrivate);
            whProps.setAllowedPorts(prevPorts);
            mockServer.stop(0);
        }
    }

    private void publishNormalizedTick(Long symbolId, String symbol, BigDecimal price) throws Exception {
        NormalizedTickEvent tick = new NormalizedTickEvent(
                symbolId, symbol, price, price, price, BigDecimal.ONE, Instant.now(), 2);
        kafkaTemplate.send("market.ticks.normalized", symbol, objectMapper.writeValueAsString(tick))
                .get(5, TimeUnit.SECONDS);
    }

    private Map<String, Object> settingsBody(String webhookUrl) {
        return Map.ofEntries(
                Map.entry("timezone", "UTC"),
                Map.entry("baseCurrency", "USD"),
                Map.entry("defaultTimeframe", "1h"),
                Map.entry("confirmOrderTicket", true),
                Map.entry("liveTickSimulation", true),
                Map.entry("sessionTimeoutMins", 60),
                Map.entry("notifyInApp", true),
                Map.entry("notifyEmail", true),
                Map.entry("notifySound", false),
                Map.entry("notifyEconomicHigh", true),
                Map.entry("language", "English (US)"),
                Map.entry("webhookUrl", webhookUrl)
        );
    }

    private String registerAndGetToken(String email) throws Exception {
        userAccountService.createUserAccount(
                email, passwordEncoder.encode("StrongPass123"), "Alert Tester", "Trader", "USER");
        MvcResult res = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", "StrongPass123"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(res.getResponse().getContentAsString()).get("accessToken").asText();
    }

    private String requestWsTicket(String accessToken) throws Exception {
        MvcResult res = mockMvc.perform(post("/api/v1/ws/ticket")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(res.getResponse().getContentAsString()).get("ticket").asText();
    }

    private WebSocket openWebSocket(String ticket, BlockingQueue<String> inbox) {
        AtomicReference<StringBuilder> buffer = new AtomicReference<>(new StringBuilder());
        return HttpClient.newHttpClient()
                .newWebSocketBuilder()
                .header("Origin", "http://localhost:5173")
                .buildAsync(
                        URI.create("ws://localhost:" + port + "/ws/market?ticket=" + ticket),
                        new WebSocket.Listener() {
                            @Override
                            public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
                                buffer.get().append(data);
                                if (last) {
                                    inbox.offer(buffer.getAndSet(new StringBuilder()).toString());
                                }
                                webSocket.request(1);
                                return null;
                            }
                        }
                ).join();
    }
}
