package com.kestrel.streaming;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.events.NormalizedTickEvent;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import com.kestrel.streaming.application.MarketStreamService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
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
import java.net.http.WebSocket;
import java.net.http.WebSocketHandshakeException;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CompletionException;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
@Testcontainers
@TestPropertySource(properties = {
        "spring.autoconfigure.exclude=org.springframework.boot.kafka.autoconfigure.KafkaAutoConfiguration",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.locations=classpath:db/migration",
        "kestrel.security.jwt.secret=websocket-it-jwt-secret-key-at-least-32-bytes-long!",
        "kestrel.security.cors.allowed-origins=http://localhost:5173",
        "kestrel.marketdata.collector-enabled=false",
        "kestrel.marketdata.backfill-on-startup=false",
        "kestrel.marketdata.kafka.enabled=false",
        "kestrel.websocket.redis-pubsub-enabled=true",
        "kestrel.websocket.require-origin-header=true",
        "kestrel.rate-limit.auth-requests-per-minute=100",
        "kestrel.rate-limit.ws-ticket-requests-per-minute=100"
})
class WebSocketStreamingIT {

    private static final DockerImageName TIMESCALE_IMAGE =
            DockerImageName.parse("timescale/timescaledb:2.20.2-pg16")
                    .asCompatibleSubstituteFor("postgres");

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(TIMESCALE_IMAGE)
            .withDatabaseName("kestrel_ws_it")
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
    private int port;

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private RedisQuoteStore redisQuoteStore;

    @Autowired
    private SymbolRepository symbolRepository;

    @Autowired
    private MarketStreamService marketStreamService;

    @Autowired
    private com.kestrel.user.application.UserAccountService userAccountService;

    @Autowired
    private org.springframework.security.crypto.password.PasswordEncoder passwordEncoder;

    @Test
    void fullWebSocketTicketSubscribeTickUnsubscribeErrorAndAlertIsolationFlow() throws Exception {
        // Seed initial quote in Redis
        SymbolEntity btc = symbolRepository.findBySymbol("BTC/USD").orElseThrow();
        redisQuoteStore.seedQuoteIfAbsent(
                "BTC/USD",
                new BigDecimal("94280.00"),
                new BigDecimal("94272.00"),
                new BigDecimal("94288.00"),
                new BigDecimal("100.00"),
                Instant.now()
        );

        // Register User A and User B
        UserAuth userA = registerUser("wsa." + UUID.randomUUID() + "@kestrel.test");
        UserAuth userB = registerUser("wsb." + UUID.randomUUID() + "@kestrel.test");

        String ticketA = issueTicket(userA.accessToken());
        String ticketB = issueTicket(userB.accessToken());

        HttpClient httpClient = HttpClient.newHttpClient();
        RecordingListener listenerA = new RecordingListener();
        RecordingListener listenerB = new RecordingListener();

        // Wrong origin rejected with 403
        String wrongOriginTicket = issueTicket(userA.accessToken());
        assertThatThrownBy(() -> httpClient.newWebSocketBuilder()
                .header("Origin", "https://evil.example")
                .buildAsync(URI.create("ws://localhost:" + port + "/ws/market?ticket=" + wrongOriginTicket), new RecordingListener())
                .join())
                .isInstanceOf(CompletionException.class)
                .hasCauseInstanceOf(WebSocketHandshakeException.class);

        // Connect User A and User B with valid tickets and allowed Origin
        WebSocket wsA = httpClient.newWebSocketBuilder()
                .header("Origin", "http://localhost:5173")
                .buildAsync(URI.create("ws://localhost:" + port + "/ws/market?ticket=" + ticketA), listenerA)
                .join();

        WebSocket wsB = httpClient.newWebSocketBuilder()
                .header("Origin", "http://localhost:5173")
                .buildAsync(URI.create("ws://localhost:" + port + "/ws/market?ticket=" + ticketB), listenerB)
                .join();

        // Reusing ticketA must fail with 401
        assertThatThrownBy(() -> httpClient.newWebSocketBuilder()
                .header("Origin", "http://localhost:5173")
                .buildAsync(URI.create("ws://localhost:" + port + "/ws/market?ticket=" + ticketA), new RecordingListener())
                .join())
                .isInstanceOf(CompletionException.class)
                .hasCauseInstanceOf(WebSocketHandshakeException.class);

        // Ping / Pong
        wsA.sendText("{\"action\":\"ping\"}", true).join();
        JsonNode pong = objectMapper.readTree(listenerA.awaitMessage(5));
        assertThat(pong.get("type").asText()).isEqualTo("pong");

        // Invalid symbol returns error JSON AND keeps connection open
        wsA.sendText("{\"action\":\"subscribe\",\"symbols\":[\"btc/usd\"]}", true).join();
        JsonNode err = objectMapper.readTree(listenerA.awaitMessage(5));
        assertThat(err.get("type").asText()).isEqualTo("error");
        assertThat(err.get("code").asText()).isEqualTo("UNKNOWN_SYMBOL");

        // Verify connection still open via ping
        wsA.sendText("{\"action\":\"ping\"}", true).join();
        assertThat(objectMapper.readTree(listenerA.awaitMessage(5)).get("type").asText()).isEqualTo("pong");

        // Subscribe User A to BTC/USD -> immediately receives cached Redis quote
        wsA.sendText("{\"action\":\"subscribe\",\"symbols\":[\"BTC/USD\"],\"timeframes\":[\"1m\"]}", true).join();
        JsonNode initialTick = objectMapper.readTree(listenerA.awaitMessage(5));
        assertThat(initialTick.get("type").asText()).isEqualTo("tick");
        assertThat(initialTick.get("symbol").asText()).isEqualTo("BTC/USD");
        assertThat(initialTick.get("price").asDouble()).isEqualTo(94280.0);

        // Publish live tick via Redis pub/sub -> reaches subscribed User A, NOT unsubscribed User B
        redisQuoteStore.saveQuoteAndPublishTick(new NormalizedTickEvent(
                btc.getId(), "BTC/USD",
                new BigDecimal("95010.50"), new BigDecimal("95002.50"), new BigDecimal("95018.50"),
                new BigDecimal("5.00"), Instant.now(), 2));

        JsonNode liveTick = objectMapper.readTree(listenerA.awaitMessage(5));
        assertThat(liveTick.get("type").asText()).isEqualTo("tick");
        assertThat(liveTick.get("price").asDouble()).isEqualTo(95010.50);
        assertThat(listenerB.pollMessage(400)).isNull();

        // Unsubscribe User A -> subsequent tick is NOT received
        wsA.sendText("{\"action\":\"unsubscribe\",\"symbols\":[\"BTC/USD\"]}", true).join();
        Thread.sleep(200);
        redisQuoteStore.saveQuoteAndPublishTick(new NormalizedTickEvent(
                btc.getId(), "BTC/USD",
                new BigDecimal("95100.00"), new BigDecimal("95092.00"), new BigDecimal("95108.00"),
                new BigDecimal("2.00"), Instant.now(), 2));
        assertThat(listenerA.pollMessage(500)).isNull();

        // Alert for User A reaches ONLY User A and NEVER User B
        marketStreamService.publishAlertToUser(userA.userId(), "al-123", "BTC/USD", "BTC/USD crossed 95000");
        JsonNode alertMsg = objectMapper.readTree(listenerA.awaitMessage(5));
        assertThat(alertMsg.get("type").asText()).isEqualTo("alert");
        assertThat(alertMsg.get("alertId").asText()).isEqualTo("al-123");
        assertThat(alertMsg.get("symbol").asText()).isEqualTo("BTC/USD");
        assertThat(listenerB.pollMessage(500)).isNull();

        wsA.sendClose(WebSocket.NORMAL_CLOSURE, "done").join();
        wsB.sendClose(WebSocket.NORMAL_CLOSURE, "done").join();
    }

    private record UserAuth(UUID userId, String accessToken) {
    }

    private UserAuth registerUser(String email) throws Exception {
        var created = userAccountService.createUserAccount(
                email, passwordEncoder.encode("StrongPass123"), "WS Tester", "Trader", "USER");
        MvcResult res = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", "StrongPass123"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode node = objectMapper.readTree(res.getResponse().getContentAsString());
        return new UserAuth(
                created.id(),
                node.get("accessToken").asText()
        );
    }

    private String issueTicket(String accessToken) throws Exception {
        MvcResult res = mockMvc.perform(post("/api/v1/ws/ticket")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(res.getResponse().getContentAsString()).get("ticket").asText();
    }

    private static final class RecordingListener implements WebSocket.Listener {
        private final BlockingQueue<String> messages = new LinkedBlockingQueue<>();
        private final StringBuilder buffer = new StringBuilder();

        @Override
        public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
            buffer.append(data);
            if (last) {
                messages.offer(buffer.toString());
                buffer.setLength(0);
            }
            webSocket.request(1);
            return null;
        }

        String awaitMessage(long timeoutSeconds) throws InterruptedException {
            String msg = messages.poll(timeoutSeconds, TimeUnit.SECONDS);
            assertThat(msg).as("Expected WebSocket message within " + timeoutSeconds + "s").isNotNull();
            return msg;
        }

        String pollMessage(long timeoutMillis) throws InterruptedException {
            return messages.poll(timeoutMillis, TimeUnit.MILLISECONDS);
        }
    }
}
