package com.kestrel.news;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import com.kestrel.news.application.NewsSyncPersistenceHelper;
import com.kestrel.news.application.NewsSyncService;
import com.kestrel.news.domain.NewsArticleEntity;
import com.kestrel.news.domain.NewsArticleRepository;
import com.kestrel.news.domain.NewsSentiment;
import com.kestrel.news.provider.FinnhubCircuitBreaker;
import com.kestrel.news.provider.FinnhubNewsClient;
import com.kestrel.news.provider.FinnhubRequestBudgetManager;
import com.kestrel.news.provider.FinnhubTestSupport;
import com.kestrel.watchlist.application.WatchlistService;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalManagementPort;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
@Testcontainers
@TestPropertySource(properties = {
        "spring.autoconfigure.exclude=org.springframework.boot.kafka.autoconfigure.KafkaAutoConfiguration,"
                + "org.springframework.boot.data.redis.autoconfigure.DataRedisAutoConfiguration,"
                + "org.springframework.boot.data.redis.autoconfigure.DataRedisRepositoriesAutoConfiguration",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.locations=classpath:db/migration",
        "kestrel.security.jwt.secret=finnhub-news-it-jwt-secret-key-at-least-32-bytes-long!!",
        "kestrel.admin.bootstrap-email=news-admin@kestrel.test",
        "kestrel.admin.bootstrap-password=NewsAdminPass123!",
        "kestrel.marketdata.collector-enabled=false",
        "kestrel.marketdata.backfill-on-startup=false",
        "kestrel.marketdata.kafka.enabled=false",
        "kestrel.websocket.redis-pubsub-enabled=false",
        "kestrel.news.provider=finnhub",
        "kestrel.news.redistribution-allowed=false",
        "kestrel.news.finnhub.api-key=FINNHUB_CANARY_API_KEY_99887766",
        "kestrel.news.finnhub.sync-enabled=false",
        "kestrel.news.finnhub.categories=general,forex",
        "kestrel.news.finnhub.company-news-enabled=true",
        "kestrel.news.finnhub.company-news-batch-per-cycle=1",
        "kestrel.news.finnhub.budget-per-minute=50",
        "kestrel.news.finnhub.budget-per-day=5000",
        "kestrel.news.finnhub.max-retries=1",
        "kestrel.news.finnhub.retry-backoff-ms=50",
        "kestrel.news.finnhub.circuit-breaker-failure-threshold=2",
        "kestrel.news.finnhub.circuit-breaker-open-seconds=60",
        "kestrel.rate-limit.auth-requests-per-minute=100",
        "kestrel.rate-limit.admin-requests-per-minute=200",
        "kestrel.rate-limit.admin-news-sync-requests-per-minute=50"
})
class FinnhubNewsIT {

    private static final String CANARY_API_KEY = "FINNHUB_CANARY_API_KEY_99887766";

    private static final DockerImageName TIMESCALE_IMAGE =
            DockerImageName.parse("timescale/timescaledb:2.20.2-pg16")
                    .asCompatibleSubstituteFor("postgres");

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(TIMESCALE_IMAGE)
            .withDatabaseName("kestrel_news_it")
            .withUsername("kestrel")
            .withPassword("kestrel_test_pw");

    private static HttpServer mockFinnhub;
    private static final AtomicInteger mockStatus = new AtomicInteger(200);
    private static final AtomicReference<String> mockMarketGeneralBody = new AtomicReference<>("[]");
    private static final AtomicReference<String> mockMarketForexBody = new AtomicReference<>("[]");
    private static final AtomicReference<String> mockCompanyBody = new AtomicReference<>("[]");
    private static final AtomicReference<CountDownLatch> mockEntryLatch = new AtomicReference<>(null);
    private static final AtomicReference<CountDownLatch> mockReleaseLatch = new AtomicReference<>(null);
    private static final List<String> recordedQueries = new CopyOnWriteArrayList<>();

    @BeforeAll
    static void startMockFinnhubServer() throws IOException {
        mockFinnhub = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        mockFinnhub.setExecutor(Executors.newCachedThreadPool());
        mockFinnhub.createContext("/api/v1/news", exchange -> {
            String query = exchange.getRequestURI().getRawQuery();
            recordedQueries.add("/news?" + query);
            CountDownLatch entry = mockEntryLatch.get();
            CountDownLatch release = mockReleaseLatch.get();
            if (entry != null && release != null) {
                entry.countDown();
                try {
                    release.await(5, TimeUnit.SECONDS);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                }
            }
            int code = mockStatus.get();
            String body = (query != null && query.contains("category=forex"))
                    ? mockMarketForexBody.get()
                    : mockMarketGeneralBody.get();
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(code, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        mockFinnhub.createContext("/api/v1/company-news", exchange -> {
            String query = exchange.getRequestURI().getRawQuery();
            recordedQueries.add("/company-news?" + query);
            int code = mockStatus.get();
            byte[] bytes = mockCompanyBody.get().getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(code, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        mockFinnhub.start();
    }

    @AfterAll
    static void stopMockFinnhubServer() {
        if (mockFinnhub != null) {
            mockFinnhub.stop(0);
        }
    }

    @DynamicPropertySource
    static void registerMockFinnhubUrl(DynamicPropertyRegistry registry) {
        registry.add("kestrel.news.finnhub.base-url",
                () -> "http://127.0.0.1:" + mockFinnhub.getAddress().getPort() + "/api/v1");
    }

    @LocalManagementPort
    private int managementPort;

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private NewsSyncService newsSyncService;

    @Autowired
    private NewsArticleRepository articleRepository;

    @Autowired
    private SymbolRepository symbolRepository;

    @Autowired
    private FinnhubRequestBudgetManager budgetManager;

    @Autowired
    private FinnhubCircuitBreaker circuitBreaker;

    @Autowired
    private KestrelProperties properties;

    @Autowired
    private FinnhubNewsClient finnhubClient;

    @Autowired
    private NewsSyncPersistenceHelper persistenceHelper;

    @Autowired
    private MarketDataQueryService marketDataQueryService;

    @Autowired
    private WatchlistService watchlistService;

    @Autowired
    private com.kestrel.user.application.UserAccountService userAccountService;

    @Autowired
    private org.springframework.security.crypto.password.PasswordEncoder passwordEncoder;

    @BeforeEach
    void resetMocksAndBudget() {
        mockStatus.set(200);
        mockMarketGeneralBody.set("[]");
        mockMarketForexBody.set("[]");
        mockCompanyBody.set("[]");
        mockEntryLatch.set(null);
        mockReleaseLatch.set(null);
        recordedQueries.clear();
        FinnhubTestSupport.reset(budgetManager, circuitBreaker);
        properties.getNews().setProvider("finnhub");
        properties.getNews().getFinnhub().setApiKey(CANARY_API_KEY);
        properties.getNews().getFinnhub().setBudgetPerMinute(50);
        properties.getNews().getFinnhub().setBudgetPerDay(5000);
    }

    @Test
    void fullFinnhubSyncAdminControlsReadinessIsolationRetentionDisabledProdGuardAndExactJsonContract() throws Exception {
        String userToken = registerAndGetToken("news-it-" + UUID.randomUUID() + "@kestrel.test");
        String adminToken = loginAdmin();

        Logger kestrelLogger = (Logger) LoggerFactory.getLogger("com.kestrel");
        Level previousLevel = kestrelLogger.getLevel();
        kestrelLogger.setLevel(Level.DEBUG);
        ListAppender<ILoggingEvent> logAppender = new ListAppender<>();
        logAppender.start();
        kestrelLogger.addAppender(logAppender);

        try {
            long recentTs = Instant.now().minus(10, ChronoUnit.MINUTES).getEpochSecond();

            // 1. Trigger manual sync via POST /api/v1/admin/news/sync -> inserts 2 valid, skips 1 bad, writes audit log
            mockMarketGeneralBody.set("""
                    [
                      {
                        "id": 50001,
                        "category": "general",
                        "datetime": %d,
                        "headline": "Fed holds policy rate steady amid cooling inflation",
                        "summary": "<p>Central bank officials kept rates unchanged while citing steady progress.</p>",
                        "source": "Reuters",
                        "url": "https://www.reuters.com/markets/fed-steady",
                        "image": "https://cdn.reuters.com/fed.jpg",
                        "related": "NVDA"
                      },
                      {
                        "id": 50002,
                        "category": "general",
                        "datetime": %d,
                        "headline": "Malicious item must be skipped",
                        "summary": "Bad link",
                        "source": "BadSource",
                        "url": "javascript:alert(1)",
                        "image": null,
                        "related": ""
                      }
                    ]
                    """.formatted(recentTs, recentTs));

            mockMarketForexBody.set("""
                    [
                      {
                        "id": 60001,
                        "category": "forex",
                        "datetime": %d,
                        "headline": "EUR/USD climbs as Eurozone PMI tops expectations",
                        "summary": "The euro gained against the dollar following resilient services data.",
                        "source": "FXStreet",
                        "url": "https://www.fxstreet.com/news/eurusd-pmi",
                        "image": "https://cdn.fxstreet.com/eurusd.jpg",
                        "related": ""
                      }
                    ]
                    """.formatted(recentTs));

            mockMvc.perform(post("/api/v1/admin/news/sync")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.outcome").value("success"))
                    .andExpect(jsonPath("$.inserted").value(2))
                    .andExpect(jsonPath("$.skipped").value(1));

            // Verify audit log captured NEWS_SYNC_TRIGGERED with zero secrets
            MvcResult auditRes = mockMvc.perform(get("/api/v1/admin/audit-log?size=10")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                    .andExpect(status().isOk())
                    .andReturn();
            assertThat(auditRes.getResponse().getContentAsString())
                    .contains("NEWS_SYNC_TRIGGERED")
                    .doesNotContain(CANARY_API_KEY);

            // Verify GET /api/v1/admin/news/status and GET /api/v1/admin/stats (ACTIVE state)
            mockMvc.perform(get("/api/v1/admin/news/status")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.provider").value("finnhub"))
                    .andExpect(jsonPath("$.state").value("ACTIVE"))
                    .andExpect(jsonPath("$.circuitBreakerState").value("CLOSED"))
                    .andExpect(jsonPath("$.lastErrorCategory").value("NONE"))
                    .andExpect(jsonPath("$.budgetMinuteRemaining").isNumber())
                    .andExpect(jsonPath("$.lastSyncOutcome.inserted").value(2));

            mockMvc.perform(get("/api/v1/admin/stats")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.newsProviderState").value("ACTIVE"))
                    .andExpect(jsonPath("$.news.provider").value("finnhub"))
                    .andExpect(jsonPath("$.news.state").value("ACTIVE"))
                    .andExpect(jsonPath("$.news.itemCount").isNumber())
                    .andExpect(jsonPath("$.news.articlesByCategory.Macro").isNumber())
                    .andExpect(jsonPath("$.news.budgetMinuteRemaining").isNumber());

            // 2. Concurrent POST /api/v1/admin/news/sync returns 409 Conflict
            CountDownLatch entered = new CountDownLatch(1);
            CountDownLatch release = new CountDownLatch(1);
            mockEntryLatch.set(entered);
            mockReleaseLatch.set(release);
            ExecutorService pool = Executors.newSingleThreadExecutor();
            try {
                Future<?> firstCall = pool.submit(() -> {
                    try {
                        mockMvc.perform(post("/api/v1/admin/news/sync")
                                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                                .andExpect(status().isOk());
                    } catch (Exception e) {
                        throw new RuntimeException(e);
                    }
                });
                assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
                mockMvc.perform(post("/api/v1/admin/news/sync")
                                .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                        .andExpect(status().isConflict())
                        .andExpect(jsonPath("$.code").value("NEWS_SYNC_ALREADY_RUNNING"));
                release.countDown();
                firstCall.get(5, TimeUnit.SECONDS);
            } finally {
                mockEntryLatch.set(null);
                mockReleaseLatch.set(null);
                pool.shutdownNow();
            }

            // 3. Second sync with identical payload -> inserts 0 (idempotent), sends incremental minId!
            recordedQueries.clear();
            NewsSyncService.SyncSummary second = newsSyncService.syncOnce();
            assertThat(second.inserted()).isZero();
            assertThat(second.updated()).isZero();
            assertThat(recordedQueries).anyMatch(q -> q.contains("category=general&minId=50002"));
            assertThat(recordedQueries).anyMatch(q -> q.contains("category=forex&minId=60001"));

            // 4. Changed item (id 50001) updates existing row with SAME UUID
            NewsArticleEntity beforeUpdate = articleRepository
                    .findByProviderAndProviderItemId(NewsArticleEntity.PROVIDER_FINNHUB, "50001")
                    .orElseThrow();
            UUID stableId = beforeUpdate.getId();

            mockMarketGeneralBody.set("""
                    [
                      {
                        "id": 50001,
                        "category": "general",
                        "datetime": %d,
                        "headline": "Fed holds policy rate steady — updated headline",
                        "summary": "Updated summary after press conference.",
                        "source": "Reuters",
                        "url": "https://www.reuters.com/markets/fed-steady",
                        "image": "https://cdn.reuters.com/fed.jpg",
                        "related": "NVDA"
                      }
                    ]
                    """.formatted(recentTs));

            NewsSyncService.SyncSummary third = newsSyncService.syncOnce();
            assertThat(third.inserted()).isZero();
            assertThat(third.updated()).isEqualTo(1);
            NewsArticleEntity afterUpdate = articleRepository
                    .findByProviderAndProviderItemId(NewsArticleEntity.PROVIDER_FINNHUB, "50001")
                    .orElseThrow();
            assertThat(afterUpdate.getId()).isEqualTo(stableId);

            // 5. Exact frontend NewsArticle JSON shape fixture check on GET /api/v1/news and GET /api/v1/news/{id}
            MvcResult singleRes = mockMvc.perform(get("/api/v1/news/" + stableId)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken))
                    .andExpect(status().isOk())
                    .andReturn();
            JsonNode articleNode = objectMapper.readTree(singleRes.getResponse().getContentAsString());

            Set<String> expectedFields = Set.of(
                    "id", "title", "summary", "content", "category", "source",
                    "author", "publishedAt", "readTime", "relatedSymbols", "imageUrl", "sentiment");
            List<String> actualFields = new ArrayList<>();
            Iterator<String> fieldNames = articleNode.fieldNames();
            fieldNames.forEachRemaining(actualFields::add);
            assertThat(actualFields).containsExactlyInAnyOrderElementsOf(expectedFields);
            assertThat(articleNode.get("category").asText()).isEqualTo("Macro");
            assertThat(articleNode.get("sentiment").asText()).isEqualTo("Neutral");

            // 6. Deactivating a symbol excludes it from NEW news matching while preserving old articles
            SymbolEntity metaSym = symbolRepository.findBySymbol("META").orElseThrow();
            mockMvc.perform(patch("/api/v1/admin/symbols/" + metaSym.getId())
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("active", false))))
                    .andExpect(status().isOk());

            mockMarketGeneralBody.set("""
                    [
                      {
                        "id": 50099,
                        "category": "general",
                        "datetime": %d,
                        "headline": "Meta launches new enterprise headset",
                        "summary": "Hardware expansion news.",
                        "source": "Reuters",
                        "url": "https://www.reuters.com/tech/meta-headset",
                        "image": null,
                        "related": "META"
                      }
                    ]
                    """.formatted(recentTs));
            newsSyncService.syncOnce();
            NewsArticleEntity metaArticle = articleRepository
                    .findByProviderAndProviderItemId(NewsArticleEntity.PROVIDER_FINNHUB, "50099")
                    .orElseThrow();
            MvcResult metaRes = mockMvc.perform(get("/api/v1/news/" + metaArticle.getId())
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken))
                    .andExpect(status().isOk())
                    .andReturn();
            assertThat(objectMapper.readTree(metaRes.getResponse().getContentAsString())
                    .get("relatedSymbols").size()).isZero();
            // Old article's NVDA link remains untouched
            mockMvc.perform(get("/api/v1/news/" + stableId)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.relatedSymbols[0]").value("NVDA"));

            // 7. Budget empty -> POST /api/v1/admin/news/sync returns 429 Too Many Requests
            properties.getNews().getFinnhub().setBudgetPerMinute(0);
            recordedQueries.clear();
            mockMvc.perform(post("/api/v1/admin/news/sync")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                    .andExpect(status().isTooManyRequests())
                    .andExpect(jsonPath("$.code").value("FINNHUB_BUDGET_EXHAUSTED"));
            assertThat(recordedQueries).isEmpty();
            properties.getNews().getFinnhub().setBudgetPerMinute(50);

            // 8. Provider outage (HTTP 500s open circuit breaker) -> DEGRADED, old news served, AND readiness stays UP!
            mockStatus.set(500);
            newsSyncService.syncOnce(); // 2 category failures trip threshold=2 -> OPEN
            mockMvc.perform(get("/api/v1/admin/stats")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.news.state").value("DEGRADED"));
            mockMvc.perform(get("/api/v1/news/" + stableId)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken))
                    .andExpect(status().isOk());

            HttpClient httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
            HttpResponse<String> readiness = httpClient.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + managementPort + "/actuator/health/readiness"))
                            .GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertThat(readiness.statusCode()).isEqualTo(200);
            assertThat(readiness.body()).contains("\"status\":\"UP\"");

            // 9. Retention deletes old provider news (>30d) but NEVER touches seed articles
            Instant fortyDaysAgo = Instant.now().minus(40, ChronoUnit.DAYS);
            NewsArticleEntity oldProvider = articleRepository.saveAndFlush(NewsArticleEntity.builder()
                    .title("Old Finnhub Article")
                    .summary("Old summary")
                    .content(List.of("Old summary"))
                    .category("Macro")
                    .source("Reuters")
                    .sourceName("Reuters")
                    .author("Reuters")
                    .publishedAt(fortyDaysAgo)
                    .readTime("1 min read")
                    .sentiment(NewsSentiment.NEUTRAL)
                    .provider(NewsArticleEntity.PROVIDER_FINNHUB)
                    .providerItemId("999999")
                    .url("https://reuters.com/old")
                    .build());
            NewsArticleEntity oldSeed = articleRepository.saveAndFlush(NewsArticleEntity.builder()
                    .title("Dev Seed Article")
                    .summary("Seed summary")
                    .content(List.of("Seed summary"))
                    .category("Macro")
                    .source("Kestrel Research")
                    .sourceName("Kestrel Research")
                    .author("Kestrel Research")
                    .publishedAt(fortyDaysAgo)
                    .readTime("1 min read")
                    .sentiment(NewsSentiment.NEUTRAL)
                    .provider(NewsArticleEntity.PROVIDER_SEED)
                    .build());

            assertThat(newsSyncService.pruneExpiredProviderNews()).isGreaterThanOrEqualTo(1);
            assertThat(articleRepository.findById(oldProvider.getId())).isEmpty();
            assertThat(articleRepository.findById(oldSeed.getId())).isPresent();

            // 10. Missing API key -> DISABLED; POST /admin/news/sync returns 409; /admin/stats shows DISABLED
            properties.getNews().getFinnhub().setApiKey("");
            mockMvc.perform(post("/api/v1/admin/news/sync")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("NEWS_PROVIDER_DISABLED"));
            mockMvc.perform(get("/api/v1/admin/stats")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.news.state").value("DISABLED"));

            // 11. SEED state reflected in /admin/stats when provider=database in non-prod
            properties.getNews().setProvider("database");
            mockMvc.perform(get("/api/v1/admin/stats")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.news.state").value("SEED"));

            // 12. Prod profile with redistribution-allowed=false refuses to start Finnhub sync -> DISABLED
            properties.getNews().setProvider("finnhub");
            properties.getNews().getFinnhub().setApiKey(CANARY_API_KEY);
            properties.getNews().setRedistributionAllowed(false);
            MockEnvironment prodEnv = new MockEnvironment();
            prodEnv.setActiveProfiles("prod");
            NewsSyncService prodGuardService = new NewsSyncService(
                    properties, prodEnv, finnhubClient, budgetManager, circuitBreaker,
                    persistenceHelper, marketDataQueryService, watchlistService, new SimpleMeterRegistry());
            recordedQueries.clear();
            assertThat(prodGuardService.syncOnce().outcome()).isEqualTo("disabled");
            assertThat(prodGuardService.getOperationalStatus().state()).isEqualTo("DISABLED");
            assertThat(recordedQueries).isEmpty();

            // 13. Verify planted API key NEVER appeared in ANY captured log line
            assertThat(logAppender.list).isNotEmpty();
            for (ILoggingEvent event : logAppender.list) {
                assertThat(event.getFormattedMessage())
                        .as("FINNHUB_API_KEY must never appear in logs")
                        .doesNotContain(CANARY_API_KEY);
            }
        } finally {
            kestrelLogger.detachAppender(logAppender);
            kestrelLogger.setLevel(previousLevel);
        }
    }

    private String loginAdmin() throws Exception {
        MvcResult res = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", "news-admin@kestrel.test",
                                "password", "NewsAdminPass123!"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(res.getResponse().getContentAsString()).get("accessToken").asText();
    }

    private String registerAndGetToken(String email) throws Exception {
        userAccountService.createUserAccount(
                email, passwordEncoder.encode("NewsTestPass123!"), "News Tester", "Trader", "USER");
        MvcResult res = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", "NewsTestPass123!"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(res.getResponse().getContentAsString()).get("accessToken").asText();
    }
}
