package com.kestrel.marketdata;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.events.NormalizedTickEvent;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.collector.HistoricalCandleBackfillService;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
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
import java.time.Instant;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
@Testcontainers
@TestPropertySource(properties = {
        "spring.autoconfigure.exclude=org.springframework.boot.kafka.autoconfigure.KafkaAutoConfiguration",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.locations=classpath:db/migration",
        "kestrel.security.jwt.secret=marketdata-it-jwt-secret-key-at-least-32-bytes-long!",
        "kestrel.marketdata.collector-enabled=false",
        "kestrel.marketdata.backfill-on-startup=false",
        "kestrel.marketdata.kafka.enabled=false",
        "kestrel.marketdata.simulated.backfill-candle-count=30"
})
class MarketDataApiAndRedisIT {

    private static final DockerImageName TIMESCALE_IMAGE =
            DockerImageName.parse("timescale/timescaledb:2.20.2-pg16")
                    .asCompatibleSubstituteFor("postgres");

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(TIMESCALE_IMAGE)
            .withDatabaseName("kestrel_md_it")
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

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private HistoricalCandleBackfillService backfillService;

    @Autowired
    private RedisQuoteStore redisQuoteStore;

    @Autowired
    private SymbolRepository symbolRepository;

    @Autowired
    private com.kestrel.user.application.UserAccountService userAccountService;

    @Autowired
    private org.springframework.security.crypto.password.PasswordEncoder passwordEncoder;

    private String accessToken;

    @BeforeEach
    void setUp() throws Exception {
        backfillService.backfillIfMissing();
        // Second call must be idempotent
        backfillService.backfillIfMissing();

        String email = "md." + UUID.randomUUID() + "@kestrel.test";
        userAccountService.createUserAccount(
                email, passwordEncoder.encode("StrongPass123"), "Market Data Tester", "Trader", "USER");
        MvcResult reg = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", "StrongPass123"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        accessToken = objectMapper.readTree(reg.getResponse().getContentAsString())
                .get("accessToken").asText();
    }

    @Test
    void servesSymbolsQuotesFromRedisAndCandlesAscendingWithValidation() throws Exception {
        SymbolEntity btc = symbolRepository.findBySymbol("BTC/USD").orElseThrow();
        redisQuoteStore.saveQuoteAndPublishTick(new NormalizedTickEvent(
                btc.getId(),
                "BTC/USD",
                new BigDecimal("95123.45"),
                new BigDecimal("95115.45"),
                new BigDecimal("95131.45"),
                new BigDecimal("12.50"),
                Instant.now(),
                2
        ));

        assertThat(redisQuoteStore.getQuote("BTC/USD"))
                .isPresent()
                .get()
                .extracting(q -> q.price().doubleValue())
                .isEqualTo(95123.45);

        // GET /symbols?category=Crypto&q=BTC returns live Redis price and frontend Instrument contract
        mockMvc.perform(get("/api/v1/symbols")
                        .param("category", "Crypto")
                        .param("q", "BTC")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].symbol").value("BTC/USD"))
                .andExpect(jsonPath("$[0].category").value("Crypto"))
                .andExpect(jsonPath("$[0].price").value(95123.45))
                .andExpect(jsonPath("$[0].status").value("24/7"))
                .andExpect(jsonPath("$[0].spread").value("$16.00"))
                .andExpect(jsonPath("$[0].sparkline").isArray());

        // GET /quotes handles slash symbols via query params
        mockMvc.perform(get("/api/v1/quotes")
                        .param("symbols", "BTC/USD,EUR/USD")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].symbol").value("BTC/USD"))
                .andExpect(jsonPath("$[0].price").value(95123.45))
                .andExpect(jsonPath("$[1].symbol").value("EUR/USD"));

        // GET /candles ascending by epoch seconds
        MvcResult candleRes = mockMvc.perform(get("/api/v1/candles")
                        .param("symbol", "EUR/USD")
                        .param("timeframe", "1h")
                        .param("limit", "20")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken))
                .andExpect(status().isOk())
                .andReturn();

        JsonNode candles = objectMapper.readTree(candleRes.getResponse().getContentAsString());
        assertThat(candles.size()).isEqualTo(20);
        for (int i = 1; i < candles.size(); i++) {
            assertThat(candles.get(i).get("time").asLong())
                    .isGreaterThan(candles.get(i - 1).get("time").asLong());
        }

        // Unknown symbol -> 404
        mockMvc.perform(get("/api/v1/candles")
                        .param("symbol", "NOPE/USD")
                        .param("timeframe", "1h")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("SYMBOL_NOT_FOUND"));

        // Wrong-case timeframe ("1d" instead of "1D") -> 400
        mockMvc.perform(get("/api/v1/candles")
                        .param("symbol", "EUR/USD")
                        .param("timeframe", "1d")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken))
                .andExpect(status().isBadRequest());

        // Limit > 5000 -> 400
        mockMvc.perform(get("/api/v1/candles")
                        .param("symbol", "EUR/USD")
                        .param("timeframe", "1h")
                        .param("limit", "5001")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_LIMIT"));
    }
}
