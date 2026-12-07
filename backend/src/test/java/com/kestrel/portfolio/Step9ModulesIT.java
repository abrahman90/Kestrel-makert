package com.kestrel.portfolio;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.calendar.domain.EconomicEventEntity;
import com.kestrel.calendar.domain.EconomicEventRepository;
import com.kestrel.calendar.domain.EventSurprise;
import com.kestrel.calendar.domain.ImpactLevel;
import com.kestrel.common.security.RateLimitFilter;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import com.kestrel.news.domain.NewsArticleEntity;
import com.kestrel.news.domain.NewsArticleRepository;
import com.kestrel.news.domain.NewsArticleSymbolEntity;
import com.kestrel.news.domain.NewsArticleSymbolId;
import com.kestrel.news.domain.NewsArticleSymbolRepository;
import com.kestrel.news.domain.NewsSentiment;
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
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
@Testcontainers
@TestPropertySource(properties = {
        "spring.autoconfigure.exclude=org.springframework.boot.kafka.autoconfigure.KafkaAutoConfiguration",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.locations=classpath:db/migration",
        "kestrel.security.jwt.secret=step9-it-jwt-secret-key-at-least-32-bytes-long-for-hs256!",
        "kestrel.marketdata.collector-enabled=false",
        "kestrel.marketdata.backfill-on-startup=false",
        "kestrel.marketdata.kafka.enabled=false",
        "kestrel.websocket.redis-pubsub-enabled=false",
        "kestrel.rate-limit.auth-requests-per-minute=100",
        "kestrel.rate-limit.heavy-requests-per-minute=100",
        "kestrel.rate-limit.portfolio-write-requests-per-minute=100"
})
class Step9ModulesIT {

    private static final DockerImageName TIMESCALE_IMAGE =
            DockerImageName.parse("timescale/timescaledb:2.20.2-pg16")
                    .asCompatibleSubstituteFor("postgres");

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(TIMESCALE_IMAGE)
            .withDatabaseName("kestrel_step9_it")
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

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private RateLimitFilter rateLimitFilter;

    @Autowired
    private RedisQuoteStore redisQuoteStore;

    @Autowired
    private MarketDataQueryService marketDataQueryService;

    @Autowired
    private SymbolRepository symbolRepository;

    @Autowired
    private NewsArticleRepository newsArticleRepository;

    @Autowired
    private NewsArticleSymbolRepository newsArticleSymbolRepository;

    @Autowired
    private EconomicEventRepository economicEventRepository;

    @Autowired
    private com.kestrel.user.application.UserAccountService userAccountService;

    @Autowired
    private org.springframework.security.crypto.password.PasswordEncoder passwordEncoder;

    @BeforeEach
    void resetRateLimits() {
        rateLimitFilter.clearBuckets();
    }

    @Test
    void screenerRunsAgainstKnownQuotesReusesCacheAndEnforcesPresetOwnership() throws Exception {
        String tokenA = registerAndGetToken("scr-a-" + UUID.randomUUID() + "@kestrel.test");
        String tokenB = registerAndGetToken("scr-b-" + UUID.randomUUID() + "@kestrel.test");

        Instant now = Instant.now();
        redisQuoteStore.saveQuote("BTC/USD", bd("96000.00"), bd("95990.00"), bd("96010.00"), bd("1000"), now);
        redisQuoteStore.saveQuote("ETH/USD", bd("3400.00"), bd("3399.00"), bd("3401.00"), bd("2000"), now);
        marketDataQueryService.evictStatsCache();

        // First screener run populates statsCache
        mockMvc.perform(post("/api/v1/screener/run")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "category", "Crypto",
                                "minPrice", "3000",
                                "maxPrice", "",
                                "sortBy", "price",
                                "sortDir", "desc",
                                "page", 0,
                                "size", 10
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].symbol").value("BTC/USD"))
                .andExpect(jsonPath("$.items[0].price").value(96000.0))
                .andExpect(jsonPath("$.items[1].symbol").value("ETH/USD"));

        long hitsAfterFirstRun = marketDataQueryService.getStatsCacheHits();

        // Second screener run hits cached indicator stats instead of recomputing from DB
        mockMvc.perform(post("/api/v1/screener/run")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("category", "Crypto"))))
                .andExpect(status().isOk());

        assertThat(marketDataQueryService.getStatsCacheHits()).isGreaterThan(hitsAfterFirstRun);

        // Non-numeric filter bound -> 400
        mockMvc.perform(post("/api/v1/screener/run")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("minRsi", "abc"))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_FILTER_BOUND"));

        // Preset CRUD + ownership 404
        MvcResult createPreset = mockMvc.perform(post("/api/v1/screener-presets")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "name", "Crypto Leaders",
                                "category", "Crypto",
                                "minChangePct", "",
                                "maxChangePct", "",
                                "minRsi", "50",
                                "maxRsi", "",
                                "maFilter", "All",
                                "minPrice", "100",
                                "maxPrice", ""
                        ))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.name").value("Crypto Leaders"))
                .andExpect(jsonPath("$.minRsi").value("50"))
                .andReturn();

        String presetId = objectMapper.readTree(createPreset.getResponse().getContentAsString()).get("id").asText();

        // User B gets 404 (not 403)
        mockMvc.perform(patch("/api/v1/screener-presets/" + presetId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("name", "Stolen"))))
                .andExpect(status().isNotFound());
        mockMvc.perform(delete("/api/v1/screener-presets/" + presetId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB))
                .andExpect(status().isNotFound());

        // User A updates & deletes
        mockMvc.perform(patch("/api/v1/screener-presets/" + presetId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("name", "Updated Leaders", "minRsi", "60"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Updated Leaders"))
                .andExpect(jsonPath("$.minRsi").value("60"));

        mockMvc.perform(delete("/api/v1/screener-presets/" + presetId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isNoContent());
    }

    @Test
    void newsAndEconomicCalendarFilterSanitizeAndRespectRangeLimits() throws Exception {
        String token = registerAndGetToken("news-cal-" + UUID.randomUUID() + "@kestrel.test");
        SymbolEntity btc = symbolRepository.findBySymbol("BTC/USD").orElseThrow();

        NewsArticleEntity pastArticle = newsArticleRepository.saveAndFlush(NewsArticleEntity.builder()
                .title("BTC Breakout <script>alert(1)</script>")
                .summary("Institutional bid strengthens")
                .content(List.of("Paragraph 1", "Paragraph 2"))
                .category("Macro")
                .source("Kestrel Wire")
                .author("Desk")
                .publishedAt(Instant.now().minus(1, ChronoUnit.HOURS))
                .readTime("2 min read")
                .imageUrl("data:image/png;base64,AAAA")
                .sentiment(NewsSentiment.BULLISH)
                .build());
        newsArticleSymbolRepository.saveAndFlush(NewsArticleSymbolEntity.builder()
                .id(new NewsArticleSymbolId(pastArticle.getId(), btc.getId()))
                .build());

        NewsArticleEntity futureArticle = newsArticleRepository.saveAndFlush(NewsArticleEntity.builder()
                .title("Embargoed Future Headline")
                .summary("Must not be visible yet")
                .content(List.of("Secret"))
                .category("Macro")
                .source("Kestrel Wire")
                .author("Desk")
                .publishedAt(Instant.now().plus(2, ChronoUnit.DAYS))
                .readTime("1 min read")
                .sentiment(NewsSentiment.NEUTRAL)
                .build());

        // List filtered by category=Macro and symbol=BTC/USD
        mockMvc.perform(get("/api/v1/news")
                        .param("category", "Macro")
                        .param("symbol", "BTC/USD")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(pastArticle.getId().toString()))
                .andExpect(jsonPath("$.items[0].title").value("BTC Breakout &lt;script&gt;alert(1)&lt;/script&gt;"))
                .andExpect(jsonPath("$.items[0].imageUrl").doesNotExist())
                .andExpect(jsonPath("$.items[0].relatedSymbols[0]").value("BTC/USD"));

        // Future article returns 404 on detail
        mockMvc.perform(get("/api/v1/news/" + futureArticle.getId())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isNotFound());

        // Economic calendar
        economicEventRepository.saveAndFlush(EconomicEventEntity.builder()
                .scheduledAt(Instant.parse("2026-12-01T13:30:00Z"))
                .country("United States")
                .currency("USD")
                .event("Non-Farm Payrolls")
                .impact(ImpactLevel.HIGH)
                .previous("210K")
                .forecast("195K")
                .actual("225K")
                .surprise(EventSurprise.POSITIVE)
                .description("Monthly US employment release")
                .build());

        mockMvc.perform(get("/api/v1/calendar")
                        .param("from", "2026-12-01")
                        .param("to", "2026-12-02")
                        .param("impact", "High")
                        .param("currency", "USD")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].date").value("2026-12-01"))
                .andExpect(jsonPath("$.items[0].time").value("13:30 UTC"))
                .andExpect(jsonPath("$.items[0].impact").value("High"))
                .andExpect(jsonPath("$.items[0].surprise").value("positive"));

        // Span > 90 days rejected
        mockMvc.perform(get("/api/v1/calendar")
                        .param("from", "2026-01-01")
                        .param("to", "2026-06-01")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("DATE_RANGE_TOO_LARGE"));
    }

    @Test
    void portfolioOrderFlowIdempotencyStaleQuoteReal403AndConcurrentLocks() throws Exception {
        String token = registerAndGetToken("port-" + UUID.randomUUID() + "@kestrel.test");
        Instant now = Instant.now();

        // Fresh NVDA quote (bid=140.00, ask=140.50) and stale AAPL quote (120s old)
        redisQuoteStore.saveQuote("NVDA", bd("140.25"), bd("140.00"), bd("140.50"), bd("50000"), now);
        redisQuoteStore.saveQuote("AAPL", bd("230.00"), bd("229.95"), bd("230.05"), bd("10000"), now.minusSeconds(120));

        // Real account order -> 403
        mockMvc.perform(post("/api/v1/portfolio/orders")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbol", "NVDA",
                                "side", "Buy",
                                "quantity", 5,
                                "accountType", "Real"
                        ))))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("REAL_ACCOUNT_READ_ONLY"));

        // Stale quote -> 400 STALE_QUOTE
        mockMvc.perform(post("/api/v1/portfolio/orders")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbol", "AAPL",
                                "side", "Buy",
                                "quantity", 1
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("STALE_QUOTE"));

        // Deposit $10,000 with Idempotency-Key and replay -> same tx ID, cash = $10,000 (not $20,000)
        MvcResult dep1 = mockMvc.perform(post("/api/v1/portfolio/deposits")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .header("Idempotency-Key", "dep-key-001")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("amount", 10000))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.side").value("Deposit"))
                .andExpect(jsonPath("$.totalUsd").value(10000.0))
                .andReturn();
        String depTxId = objectMapper.readTree(dep1.getResponse().getContentAsString()).get("id").asText();

        mockMvc.perform(post("/api/v1/portfolio/deposits")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .header("Idempotency-Key", "dep-key-001")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("amount", 10000))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(depTxId));

        mockMvc.perform(get("/api/v1/portfolio/cash")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.cashUsd").value(10000.0));

        // Buy 10 NVDA (client bogus price=1.00 ignored -> executes at ask=140.50, fee=1.41)
        MvcResult buy1 = mockMvc.perform(post("/api/v1/portfolio/orders")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .header("Idempotency-Key", "buy-key-001")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbol", "NVDA",
                                "side", "Buy",
                                "quantity", 10,
                                "price", 1.00
                        ))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.price").value(140.5))
                .andExpect(jsonPath("$.feeUsd").value(1.41))
                .andExpect(jsonPath("$.status").value("Executed"))
                .andReturn();
        String buyTxId = objectMapper.readTree(buy1.getResponse().getContentAsString()).get("id").asText();

        // Replay buy with same Idempotency-Key -> same tx ID
        mockMvc.perform(post("/api/v1/portfolio/orders")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .header("Idempotency-Key", "buy-key-001")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbol", "NVDA",
                                "side", "Buy",
                                "quantity", 10
                        ))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(buyTxId));

        // No shorting: cannot sell 15 when holding 10
        mockMvc.perform(post("/api/v1/portfolio/orders")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbol", "NVDA",
                                "side", "Sell",
                                "quantity", 15
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INSUFFICIENT_HOLDINGS"));

        // Sell 4 NVDA at bid=140.00 (min fee $1.00) -> qty=6, avgEntryPrice stays 140.50
        mockMvc.perform(post("/api/v1/portfolio/orders")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbol", "NVDA",
                                "side", "Sell",
                                "quantity", 4
                        ))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.price").value(140.0))
                .andExpect(jsonPath("$.feeUsd").value(1.0));

        // Allocation targets validation + persistence
        mockMvc.perform(put("/api/v1/portfolio/allocation-targets")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "accountType", "Simulated",
                                "targets", List.of(
                                        Map.of("symbol", "NVDA", "allocationTargetPct", 60),
                                        Map.of("symbol", "AAPL", "allocationTargetPct", 50)
                                )
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("ALLOCATION_SUM_EXCEEDED"));

        mockMvc.perform(put("/api/v1/portfolio/allocation-targets")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "accountType", "Simulated",
                                "targets", List.of(Map.of("symbol", "NVDA", "allocationTargetPct", 45))
                        ))))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/v1/portfolio/holdings")
                        .param("accountType", "Simulated")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].symbol").value("NVDA"))
                .andExpect(jsonPath("$.items[0].quantity").value(6.0))
                .andExpect(jsonPath("$.items[0].avgEntryPrice").value(140.5))
                .andExpect(jsonPath("$.items[0].allocationTargetPct").value(45.0));

        mockMvc.perform(get("/api/v1/portfolio/summary")
                        .param("accountType", "Simulated")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.cashUsd").value(9152.59))
                .andExpect(jsonPath("$.realizedPnlUsd").value(-3.0));

        // Concurrent orders test on a fresh user: $2,000 cash -> two simultaneous Buy 10 NVDA ($1,406.41 each)
        String concToken = registerAndGetToken("port-conc-" + UUID.randomUUID() + "@kestrel.test");
        mockMvc.perform(post("/api/v1/portfolio/deposits")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + concToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("amount", 2000))))
                .andExpect(status().isCreated());

        CyclicBarrier buyBarrier = new CyclicBarrier(2);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<Integer> b1 = pool.submit(() -> {
                buyBarrier.await(5, TimeUnit.SECONDS);
                return mockMvc.perform(post("/api/v1/portfolio/orders")
                                .header(HttpHeaders.AUTHORIZATION, "Bearer " + concToken)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(objectMapper.writeValueAsString(Map.of(
                                        "symbol", "NVDA", "side", "Buy", "quantity", 10))))
                        .andReturn().getResponse().getStatus();
            });
            Future<Integer> b2 = pool.submit(() -> {
                buyBarrier.await(5, TimeUnit.SECONDS);
                return mockMvc.perform(post("/api/v1/portfolio/orders")
                                .header(HttpHeaders.AUTHORIZATION, "Bearer " + concToken)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(objectMapper.writeValueAsString(Map.of(
                                        "symbol", "NVDA", "side", "Buy", "quantity", 10))))
                        .andReturn().getResponse().getStatus();
            });
            List<Integer> buyStatuses = List.of(b1.get(10, TimeUnit.SECONDS), b2.get(10, TimeUnit.SECONDS));
            assertThat(buyStatuses).containsExactlyInAnyOrder(201, 400);

            // Now holding 10 NVDA: fire two simultaneous Sell 8 NVDA -> only one succeeds, qty never goes negative
            CyclicBarrier sellBarrier = new CyclicBarrier(2);
            Future<Integer> s1 = pool.submit(() -> {
                sellBarrier.await(5, TimeUnit.SECONDS);
                return mockMvc.perform(post("/api/v1/portfolio/orders")
                                .header(HttpHeaders.AUTHORIZATION, "Bearer " + concToken)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(objectMapper.writeValueAsString(Map.of(
                                        "symbol", "NVDA", "side", "Sell", "quantity", 8))))
                        .andReturn().getResponse().getStatus();
            });
            Future<Integer> s2 = pool.submit(() -> {
                sellBarrier.await(5, TimeUnit.SECONDS);
                return mockMvc.perform(post("/api/v1/portfolio/orders")
                                .header(HttpHeaders.AUTHORIZATION, "Bearer " + concToken)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(objectMapper.writeValueAsString(Map.of(
                                        "symbol", "NVDA", "side", "Sell", "quantity", 8))))
                        .andReturn().getResponse().getStatus();
            });
            List<Integer> sellStatuses = List.of(s1.get(10, TimeUnit.SECONDS), s2.get(10, TimeUnit.SECONDS));
            assertThat(sellStatuses).containsExactlyInAnyOrder(201, 400);
        } finally {
            pool.shutdownNow();
        }

        // Remaining holding must be exactly 2 NVDA
        mockMvc.perform(get("/api/v1/portfolio/holdings")
                        .param("accountType", "Simulated")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + concToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].quantity").value(2.0));
    }

    private String registerAndGetToken(String email) throws Exception {
        userAccountService.createUserAccount(
                email, passwordEncoder.encode("StrongPass123"), "Step9 Tester", "Trader", "USER");
        MvcResult res = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", "StrongPass123"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode json = objectMapper.readTree(res.getResponse().getContentAsString());
        return json.get("accessToken").asText();
    }

    private static BigDecimal bd(String value) {
        return new BigDecimal(value);
    }
}
