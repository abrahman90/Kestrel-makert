package com.kestrel.admin;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.logging.CorrelationIdFilter;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.collector.HistoricalCandleBackfillService;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.CandleReadRepository;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import com.kestrel.user.application.UserAccountService;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalManagementPort;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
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
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
@Testcontainers
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
@TestPropertySource(properties = {
        "spring.autoconfigure.exclude=org.springframework.boot.kafka.autoconfigure.KafkaAutoConfiguration",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.locations=classpath:db/migration",
        "kestrel.security.jwt.secret=admin-ops-it-jwt-secret-key-at-least-32-bytes-long!!",
        "kestrel.security.cors.allowed-origins=http://localhost:5173",
        "kestrel.admin.bootstrap-email=admin@kestrel.test",
        "kestrel.admin.bootstrap-password=AdminBootstrapPass123!",
        "kestrel.marketdata.collector-enabled=false",
        "kestrel.marketdata.backfill-on-startup=false",
        "kestrel.marketdata.simulated.backfill-candle-count=15",
        "kestrel.marketdata.kafka.enabled=false",
        "kestrel.websocket.redis-pubsub-enabled=true",
        "kestrel.websocket.require-origin-header=true",
        "kestrel.rate-limit.auth-requests-per-minute=100",
        "kestrel.rate-limit.ws-ticket-requests-per-minute=100",
        "kestrel.rate-limit.admin-requests-per-minute=300"
})
class AdminAndOpsIT {

    private static final DockerImageName TIMESCALE_IMAGE =
            DockerImageName.parse("timescale/timescaledb:2.20.2-pg16")
                    .asCompatibleSubstituteFor("postgres");

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(TIMESCALE_IMAGE)
            .withDatabaseName("kestrel_admin_it")
            .withUsername("kestrel")
            .withPassword("kestrel_test_pw");

    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>(DockerImageName.parse("redis:7.4.12-alpine"))
            .withExposedPorts(6379);

    @DynamicPropertySource
    static void registerRedisProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
    }

    @LocalServerPort
    private int serverPort;

    @LocalManagementPort
    private int managementPort;

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private SymbolRepository symbolRepository;

    @Autowired
    private CandleReadRepository candleReadRepository;

    @Autowired
    private CandleBatchWriter candleBatchWriter;

    @Autowired
    private HistoricalCandleBackfillService backfillService;

    @Autowired
    private UserAccountService userAccountService;

    @Autowired
    private org.springframework.security.crypto.password.PasswordEncoder passwordEncoder;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    private record AuthTokens(UUID userId, String accessToken, String refreshToken) {
    }

    @Test
    @Order(1)
    void adminEndpointsEnforce401And403And200Matrix() throws Exception {
        AuthTokens normalUser = registerUser("matrix-user@kestrel.test", "NormalUserPass123!");
        AuthTokens admin = loginAdmin();

        List<String> adminGetPaths = List.of(
                "/api/v1/admin/users",
                "/api/v1/admin/symbols",
                "/api/v1/admin/drawing-templates",
                "/api/v1/admin/news/status",
                "/api/v1/admin/stats",
                "/api/v1/admin/audit-log"
        );

        for (String path : adminGetPaths) {
            mockMvc.perform(get(path)).andExpect(status().isUnauthorized());
            mockMvc.perform(get(path).header(HttpHeaders.AUTHORIZATION, "Bearer " + normalUser.accessToken()))
                    .andExpect(status().isForbidden());
            mockMvc.perform(get(path).header(HttpHeaders.AUTHORIZATION, "Bearer " + admin.accessToken()))
                    .andExpect(status().isOk());
        }

        // POST /api/v1/admin/news/sync enforces 401/403 (and returns 409 for admin when provider is database/SEED)
        mockMvc.perform(post("/api/v1/admin/news/sync")).andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/v1/admin/news/sync")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + normalUser.accessToken()))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/admin/news/sync")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + admin.accessToken()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("NEWS_PROVIDER_DISABLED"));

        // Write endpoints also reject normal user with 403
        mockMvc.perform(patch("/api/v1/admin/users/" + normalUser.userId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + normalUser.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("role", "ADMIN"))))
                .andExpect(status().isForbidden());
    }

    @Test
    @Order(2)
    void adminUserSafeguardsAndDisableRevokesTokensAndClosesWebSocket() throws Exception {
        AuthTokens admin = loginAdmin();
        AuthTokens victim = registerUser("ws-victim@kestrel.test", "VictimUserPass123!");

        // 1. Self-disable & self-demote are blocked
        mockMvc.perform(patch("/api/v1/admin/users/" + admin.userId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("enabled", false))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("ADMIN_SELF_MODIFICATION_FORBIDDEN"));

        mockMvc.perform(patch("/api/v1/admin/users/" + admin.userId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("role", "USER"))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("ADMIN_SELF_MODIFICATION_FORBIDDEN"));

        // 2. Last remaining enabled admin cannot be disabled or demoted even by another actor ID
        assertThatThrownBy(() -> userAccountService.updateUserForAdmin(
                UUID.randomUUID(), admin.userId(), false, null))
                .isInstanceOf(KestrelException.class)
                .hasMessageContaining("last remaining enabled admin");

        assertThatThrownBy(() -> userAccountService.updateUserForAdmin(
                UUID.randomUUID(), admin.userId(), null, "USER"))
                .isInstanceOf(KestrelException.class)
                .hasMessageContaining("last remaining enabled admin");

        // 3. Connect victim to WebSocket /ws/market using a single-use ticket
        MvcResult ticketResult = mockMvc.perform(post("/api/v1/ws/ticket")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + victim.accessToken()))
                .andExpect(status().isOk())
                .andReturn();
        String ticket = objectMapper.readTree(ticketResult.getResponse().getContentAsString()).get("ticket").asText();

        CompletableFuture<Integer> closeCodeFuture = new CompletableFuture<>();
        HttpClient wsHttpClient = HttpClient.newHttpClient();
        WebSocket ws = wsHttpClient.newWebSocketBuilder()
                .header("Origin", "http://localhost:5173")
                .buildAsync(URI.create("ws://127.0.0.1:" + serverPort + "/ws/market?ticket=" + ticket),
                        new WebSocket.Listener() {
                            @Override
                            public CompletionStage<?> onClose(WebSocket webSocket, int statusCode, String reason) {
                                closeCodeFuture.complete(statusCode);
                                return WebSocket.Listener.super.onClose(webSocket, statusCode, reason);
                            }
                        })
                .get(5, TimeUnit.SECONDS);

        // 4. Admin disables victim -> revokes all refresh tokens & closes WS immediately with 4403
        mockMvc.perform(patch("/api/v1/admin/users/" + victim.userId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("enabled", false))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(false));

        Integer receivedCloseCode = closeCodeFuture.get(5, TimeUnit.SECONDS);
        assertThat(receivedCloseCode).isEqualTo(4403);
        ws.abort();

        // Victim's refresh token must now be rejected with 401
        mockMvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("refreshToken", victim.refreshToken()))))
                .andExpect(status().isUnauthorized());
    }

    @Test
    @Order(3)
    void adminSymbolCreateTriggersIdempotentBackfillAndDeactivateExpiresActiveAlerts() throws Exception {
        AuthTokens admin = loginAdmin();
        AuthTokens trader = registerUser("alert-trader@kestrel.test", "TraderUserPass123!");

        // Create PLTR via admin endpoint
        MvcResult createRes = mockMvc.perform(post("/api/v1/admin/symbols")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbol", "PLTR",
                                "name", "Palantir Technologies Inc.",
                                "exchange", "NASDAQ",
                                "assetClass", "STOCK",
                                "sector", "Technology",
                                "priceScale", 2
                        ))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.symbol").value("PLTR"))
                .andExpect(jsonPath("$.active").value(true))
                .andReturn();

        long pltrId = objectMapper.readTree(createRes.getResponse().getContentAsString()).get("id").asLong();

        // Verify historical backfill populated candles and running again is idempotent (0 new rows)
        long h1Count = candleReadRepository.countByIdSymbolIdAndIdTimeframe(pltrId, Timeframe.H1);
        assertThat(h1Count).isGreaterThan(0);

        SymbolEntity pltrEntity = symbolRepository.findById(pltrId).orElseThrow();
        int secondPassRows = backfillService.backfillSymbolIfMissing(pltrEntity);
        assertThat(secondPassRows).isZero();

        // Create an active alert on PLTR
        Instant futureExpiry = Instant.now().plus(7, ChronoUnit.DAYS);
        MvcResult alertRes = mockMvc.perform(post("/api/v1/alerts")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + trader.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbol", "PLTR",
                                "condition", "Greater Than",
                                "targetPrice", 105.00,
                                "notificationMethod", List.of("In-App"),
                                "expiresAt", futureExpiry.toString(),
                                "note", "Watch breakout"
                        ))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("Active"))
                .andReturn();
        String alertId = objectMapper.readTree(alertRes.getResponse().getContentAsString()).get("id").asText();

        // Deactivate PLTR -> must expire active alert and prevent new alerts on PLTR
        mockMvc.perform(patch("/api/v1/admin/symbols/" + pltrId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("active", false))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.active").value(false));

        MvcResult alertsAfter = mockMvc.perform(get("/api/v1/alerts")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + trader.accessToken()))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode alertArr = objectMapper.readTree(alertsAfter.getResponse().getContentAsString());
        JsonNode matched = null;
        for (JsonNode n : alertArr) {
            if (alertId.equals(n.get("id").asText())) {
                matched = n;
            }
        }
        assertThat(matched).isNotNull();
        assertThat(matched.get("status").asText()).isEqualTo("Expired");
        assertThat(matched.get("note").asText()).contains("Symbol deactivated by administrator");

        // Creating a new alert on deactivated symbol must be rejected
        mockMvc.perform(post("/api/v1/alerts")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + trader.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbol", "PLTR",
                                "condition", "Greater Than",
                                "targetPrice", 105.00,
                                "notificationMethod", List.of("In-App"),
                                "expiresAt", futureExpiry.toString()
                        ))))
                .andExpect(status().isBadRequest());
    }

    @Test
    @Order(4)
    void adminSystemDrawingTemplatesCrudAndAuditLogAndCorrelationId() throws Exception {
        AuthTokens admin = loginAdmin();
        AuthTokens user = registerUser("tpl-user@kestrel.test", "TemplateUserPass123!");

        // Create system template
        MvcResult createTpl = mockMvc.perform(post("/api/v1/admin/drawing-templates")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + admin.accessToken())
                        .header(CorrelationIdFilter.HEADER_NAME, "req-tpl-create-42")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "name", "Admin Emerald Trendline",
                                "tool", "trendline",
                                "isDefaultForTool", false,
                                "config", Map.of(
                                        "color", "#10B981",
                                        "lineWidth", 2.0,
                                        "lineStyle", "solid",
                                        "opacity", 0.9
                                )
                        ))))
                .andExpect(status().isCreated())
                .andExpect(header().string(CorrelationIdFilter.HEADER_NAME, "req-tpl-create-42"))
                .andExpect(jsonPath("$.isSystemDefault").value(true))
                .andReturn();
        String templateId = objectMapper.readTree(createTpl.getResponse().getContentAsString()).get("id").asText();

        // User sets that system template as their personal default
        mockMvc.perform(post("/api/v1/drawing-templates/" + templateId + "/set-default")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + user.accessToken()))
                .andExpect(status().isOk());

        Integer defaultsBefore = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM user_template_defaults WHERE template_id = ?::uuid",
                Integer.class, templateId);
        assertThat(defaultsBefore).isEqualTo(1);

        // Admin updates & deletes the system template -> clears user_template_defaults
        mockMvc.perform(patch("/api/v1/admin/drawing-templates/" + templateId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("name", "Admin Emerald Trendline v2"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Admin Emerald Trendline v2"));

        mockMvc.perform(delete("/api/v1/admin/drawing-templates/" + templateId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + admin.accessToken()))
                .andExpect(status().isNoContent());

        Integer defaultsAfter = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM user_template_defaults WHERE template_id = ?::uuid",
                Integer.class, templateId);
        assertThat(defaultsAfter).isZero();

        // Correlation ID appears in ApiErrorResponse on errors
        mockMvc.perform(get("/api/v1/admin/users/" + UUID.randomUUID())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + admin.accessToken())
                        .header(CorrelationIdFilter.HEADER_NAME, "req-err-trace-99"))
                .andExpect(status().isNotFound())
                .andExpect(header().string(CorrelationIdFilter.HEADER_NAME, "req-err-trace-99"))
                .andExpect(jsonPath("$.correlationId").value("req-err-trace-99"));

        // Audit log contains recorded admin actions without any secrets
        MvcResult auditRes = mockMvc.perform(get("/api/v1/admin/audit-log?size=50")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + admin.accessToken()))
                .andExpect(status().isOk())
                .andReturn();
        String auditBody = auditRes.getResponse().getContentAsString();
        assertThat(auditBody)
                .contains("USER_UPDATED")
                .contains("SYMBOL_CREATED")
                .contains("SYMBOL_DEACTIVATED")
                .contains("SYSTEM_TEMPLATE_CREATED")
                .contains("SYSTEM_TEMPLATE_DELETED")
                .doesNotContain("AdminBootstrapPass123!")
                .doesNotContain("admin-ops-it-jwt-secret");
    }

    @Test
    @Order(5)
    void adminStatsStaysFastWithManyCandlesAndManagementPortExposesProbesAndPrometheus() throws Exception {
        AuthTokens admin = loginAdmin();

        // Insert 2,500 candles across BTC/USD to verify /admin/stats stays fast (O(1))
        SymbolEntity btc = symbolRepository.findBySymbol("BTC/USD").orElseThrow();
        Instant base = Instant.parse("2025-01-01T00:00:00Z");
        List<CandleBatchWriter.CandleRow> rows = new ArrayList<>(2500);
        for (int i = 0; i < 2500; i++) {
            rows.add(new CandleBatchWriter.CandleRow(
                    btc.getId(),
                    Timeframe.M1,
                    base.plus(i, ChronoUnit.MINUTES),
                    new BigDecimal("94000.00"),
                    new BigDecimal("94050.00"),
                    new BigDecimal("93950.00"),
                    new BigDecimal("94020.00"),
                    new BigDecimal("12.50")
            ));
        }
        candleBatchWriter.upsertBatch(rows);

        long startMs = System.currentTimeMillis();
        MvcResult statsRes = mockMvc.perform(get("/api/v1/admin/stats")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + admin.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalUsers").isNumber())
                .andExpect(jsonPath("$.enabledAdmins").isNumber())
                .andExpect(jsonPath("$.totalSymbols").isNumber())
                .andExpect(jsonPath("$.approxCandlesByTimeframe['1m']").isNumber())
                .andExpect(jsonPath("$.newsProviderState").value("SEED"))
                .andExpect(jsonPath("$.news.provider").value("database"))
                .andExpect(jsonPath("$.news.state").value("SEED"))
                .andExpect(jsonPath("$.news.budgetMinuteRemaining").isNumber())
                .andExpect(jsonPath("$.news.budgetDayRemaining").isNumber())
                .andReturn();
        long elapsedMs = System.currentTimeMillis() - startMs;
        assertThat(elapsedMs).isLessThan(1500L);

        JsonNode statsJson = objectMapper.readTree(statsRes.getResponse().getContentAsString());
        assertThat(statsJson.get("approxCandlesByTimeframe").get("1m").asLong()).isGreaterThanOrEqualTo(2500L);

        // Management port must be distinct from the public API port
        assertThat(managementPort).isPositive().isNotEqualTo(serverPort);

        HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
        String mgmtBase = "http://127.0.0.1:" + managementPort;

        HttpResponse<String> liveness = client.send(
                HttpRequest.newBuilder(URI.create(mgmtBase + "/actuator/health/liveness")).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertThat(liveness.statusCode()).isEqualTo(200);
        assertThat(liveness.body()).contains("\"status\":\"UP\"").doesNotContain("components");

        HttpResponse<String> readiness = client.send(
                HttpRequest.newBuilder(URI.create(mgmtBase + "/actuator/health/readiness")).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertThat(readiness.statusCode())
                .as("readiness body: %s", readiness.body())
                .isEqualTo(200);
        assertThat(readiness.body()).contains("\"status\":\"UP\"");

        HttpResponse<String> prom = client.send(
                HttpRequest.newBuilder(URI.create(mgmtBase + "/actuator/prometheus")).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertThat(prom.statusCode()).isEqualTo(200);
        assertThat(prom.body())
                .contains("kestrel_marketdata_candles_upsert_duration_seconds")
                .contains("jvm_memory_used_bytes");
    }

    @Test
    @Order(99)
    void readinessProbeReturnsDownWhenRedisStops() throws Exception {
        REDIS.stop();

        HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
        URI uri = URI.create("http://127.0.0.1:" + managementPort + "/actuator/health/readiness");

        HttpResponse<String> readiness = null;
        long deadline = System.currentTimeMillis() + 30_000;
        while (System.currentTimeMillis() < deadline) {
            readiness = client.send(
                    HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10)).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            if (readiness.statusCode() == 503) {
                break;
            }
            Thread.sleep(1000);
        }

        assertThat(readiness.statusCode()).isEqualTo(503);
        assertThat(readiness.body()).contains("\"status\":\"DOWN\"");
    }

    private AuthTokens loginAdmin() throws Exception {
        MvcResult res = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", "admin@kestrel.test",
                                "password", "AdminBootstrapPass123!"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode json = objectMapper.readTree(res.getResponse().getContentAsString());
        return new AuthTokens(
                UUID.fromString(json.get("user").get("id").asText()),
                json.get("accessToken").asText(),
                json.get("refreshToken").asText()
        );
    }

    private AuthTokens registerUser(String email, String password) throws Exception {
        var created = userAccountService.createUserAccount(
                email, passwordEncoder.encode(password), "Test User", "Trader", "USER");
        MvcResult res = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", password
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode json = objectMapper.readTree(res.getResponse().getContentAsString());
        return new AuthTokens(
                created.id(),
                json.get("accessToken").asText(),
                json.get("refreshToken").asText()
        );
    }
}
