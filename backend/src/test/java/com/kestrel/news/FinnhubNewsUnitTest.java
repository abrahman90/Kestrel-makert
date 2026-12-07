package com.kestrel.news;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.util.AssetClass;
import com.kestrel.marketdata.application.SymbolRef;
import com.kestrel.news.domain.NewsSentiment;
import com.kestrel.news.provider.FinnhubCircuitBreaker;
import com.kestrel.news.provider.FinnhubNewsClient;
import com.kestrel.news.provider.FinnhubNewsMapper;
import com.kestrel.news.provider.FinnhubRawNewsItem;
import com.kestrel.news.provider.FinnhubRequestBudgetManager;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class FinnhubNewsUnitTest {

    private static final Instant NOW = Instant.parse("2026-11-29T12:00:00Z");

    private static Map<String, SymbolRef> sampleSymbols() {
        return Map.of(
                "NVDA", new SymbolRef(1L, "NVDA", "NVIDIA Corp.", "NASDAQ", AssetClass.STOCK, "Semiconductors", 2, true),
                "AAPL", new SymbolRef(2L, "AAPL", "Apple Inc.", "NASDAQ", AssetClass.STOCK, "Technology", 2, true),
                "EUR/USD", new SymbolRef(3L, "EUR/USD", "Euro / US Dollar", "FX", AssetClass.FOREX, "EUR", 5, true),
                "USD/JPY", new SymbolRef(4L, "USD/JPY", "US Dollar / Yen", "FX", AssetClass.FOREX, "USD", 3, true),
                "BTC/USD", new SymbolRef(5L, "BTC/USD", "Bitcoin / US Dollar", "CRYPTO", AssetClass.CRYPTO, "BTC", 2, true),
                "ETH/USD", new SymbolRef(6L, "ETH/USD", "Ethereum / US Dollar", "CRYPTO", AssetClass.CRYPTO, "ETH", 2, true),
                "XAU/USD", new SymbolRef(7L, "XAU/USD", "Gold / US Dollar", "COMEX", AssetClass.COMMODITY, "Metals", 2, true),
                "WTI", new SymbolRef(8L, "WTI", "WTI Crude Oil", "NYMEX", AssetClass.COMMODITY, "Energy", 2, true)
        );
    }

    @Test
    void mapsCategoriesAndDefaultsAuthorReadTimeAndNeutralSentiment() {
        assertThat(FinnhubNewsMapper.mapCategory("general", "top news", false)).isEqualTo("Macro");
        assertThat(FinnhubNewsMapper.mapCategory("forex", "forex", false)).isEqualTo("Forex");
        assertThat(FinnhubNewsMapper.mapCategory("crypto", "crypto", false)).isEqualTo("Crypto");
        assertThat(FinnhubNewsMapper.mapCategory("merger", "merger", false)).isEqualTo("Stocks");
        assertThat(FinnhubNewsMapper.mapCategory(null, "company news", true)).isEqualTo("Stocks");

        KestrelProperties.News props = new KestrelProperties.News();
        FinnhubRawNewsItem raw = new FinnhubRawNewsItem(
                1001L,
                "general",
                NOW.minusSeconds(300).getEpochSecond(),
                "Central bank signals steady rates through Q1",
                "Policymakers noted easing inflation.\n\nMarkets priced in fewer moves.",
                "Reuters",
                "https://www.reuters.com/markets/rates-q1",
                "https://cdn.reuters.com/img/rates.jpg",
                "NVDA,UNKNOWN_TICKER"
        );

        FinnhubNewsMapper.MappingResult res = FinnhubNewsMapper.map(raw, "general", null, sampleSymbols(), props, NOW);
        assertThat(res.isAccepted()).isTrue();
        FinnhubNewsMapper.MappedNewsArticle article = res.article();
        assertThat(article.category()).isEqualTo("Macro");
        assertThat(article.source()).isEqualTo("Reuters");
        assertThat(article.author()).isEqualTo("Reuters");
        assertThat(article.readTime()).isEqualTo("1 min read");
        assertThat(article.sentiment()).isEqualTo(NewsSentiment.NEUTRAL);
        assertThat(article.content()).containsExactly(
                "Policymakers noted easing inflation.",
                "Markets priced in fewer moves.");
        assertThat(article.relatedSymbolIds()).containsExactly(1L);
    }

    @Test
    void keywordSentimentHeuristicOnlyActivatesWhenExplicitlyEnabled() {
        KestrelProperties.News props = new KestrelProperties.News();
        props.getFinnhub().setKeywordSentimentEnabled(true);

        FinnhubRawNewsItem bullish = new FinnhubRawNewsItem(
                2001L, "company", NOW.minusSeconds(60).getEpochSecond(),
                "NVIDIA beats estimates and raises guidance",
                "Strong AI chip demand lifts quarterly revenue.",
                "Bloomberg", "https://bloomberg.com/nvda-q4", null, "NVDA");

        FinnhubNewsMapper.MappingResult res = FinnhubNewsMapper.map(bullish, null, "NVDA", sampleSymbols(), props, NOW);
        assertThat(res.isAccepted()).isTrue();
        assertThat(res.article().sentiment()).isEqualTo(NewsSentiment.BULLISH);
    }

    @Test
    void resolvesRelatedSymbolsViaExactTickersExchangePrefixesAndKeywordTable() {
        Map<String, SymbolRef> catalog = sampleSymbols();

        // Forex keyword matching
        List<Long> fxIds = FinnhubNewsMapper.resolveRelatedSymbolIds(
                "OANDA:USD_JPY",
                null,
                "EUR/USD climbs after ECB commentary",
                "Traders also monitor dollar/yen moves.",
                catalog
        );
        assertThat(fxIds).containsExactlyInAnyOrder(3L, 4L);

        // Crypto & Commodity keyword matching + exchange prefix
        List<Long> cryptoCommodityIds = FinnhubNewsMapper.resolveRelatedSymbolIds(
                "BINANCE:ETHUSDT,NOT_IN_CATALOG",
                null,
                "Bitcoin rallies as spot gold and WTI crude diverge",
                "Digital assets and metals react to Treasury yields.",
                catalog
        );
        assertThat(cryptoCommodityIds).containsExactlyInAnyOrder(5L, 6L, 7L, 8L);

        // Whole-phrase boundary prevents false matches (e.g. "ether" inside "whether")
        List<Long> noFalseMatch = FinnhubNewsMapper.resolveRelatedSymbolIds(
                "",
                null,
                "Debate over whether tariffs affect manufacturing",
                "Analysts weigh trade policy scenarios.",
                catalog
        );
        assertThat(noFalseMatch).isEmpty();
    }

    @Test
    void sanitizesHtmlControlCharsLongTextBadUrlsImagePolicyAndFutureDates() {
        KestrelProperties.News props = new KestrelProperties.News();
        props.setSummaryMaxLength(100);
        props.setImageAllowedHosts(List.of("cdn.reuters.com"));

        // Strip HTML, scripts, control chars, truncate summary, enforce https + host allowlist
        String longHtmlSummary = "<script>alert(1)</script><p><b>Breaking:</b>\u0007 " + "A".repeat(200) + "</p>";
        FinnhubRawNewsItem raw = new FinnhubRawNewsItem(
                3001L, "general", NOW.minusSeconds(120).getEpochSecond(),
                "<h1>Headline &amp; <i>Update</i></h1>\u0000",
                longHtmlSummary,
                "Reuters",
                "https://reuters.com/story/1",
                "https://evil.tracker.example/pixel.png",
                ""
        );

        FinnhubNewsMapper.MappingResult res = FinnhubNewsMapper.map(raw, "general", null, sampleSymbols(), props, NOW);
        assertThat(res.isAccepted()).isTrue();
        assertThat(res.article().title()).isEqualTo("Headline & Update");
        assertThat(res.article().summary()).doesNotContain("<script>").doesNotContain("<b>").hasSizeLessThanOrEqualTo(100);
        assertThat(res.article().imageUrl()).isNull(); // blocked by host allowlist

        // showImages = false hides even allowlisted HTTPS images
        props.setShowImages(false);
        FinnhubRawNewsItem withAllowedImg = new FinnhubRawNewsItem(
                3002L, "general", NOW.minusSeconds(120).getEpochSecond(),
                "Clean headline", "Clean summary", "Reuters",
                "https://reuters.com/story/2", "https://cdn.reuters.com/ok.jpg", "");
        assertThat(FinnhubNewsMapper.map(withAllowedImg, "general", null, sampleSymbols(), props, NOW)
                .article().imageUrl()).isNull();

        // Rejects javascript:/data: URLs, missing titles, and far-future timestamps
        FinnhubRawNewsItem jsUrl = new FinnhubRawNewsItem(
                3003L, "general", NOW.minusSeconds(60).getEpochSecond(),
                "Valid title", "Summary", "Reuters", "javascript:alert(1)", null, "");
        assertThat(FinnhubNewsMapper.map(jsUrl, "general", null, sampleSymbols(), props, NOW).skipReason())
                .isEqualTo("invalid_url");

        FinnhubRawNewsItem noTitle = new FinnhubRawNewsItem(
                3004L, "general", NOW.minusSeconds(60).getEpochSecond(),
                "   ", "Summary", "Reuters", "https://reuters.com/story/4", null, "");
        assertThat(FinnhubNewsMapper.map(noTitle, "general", null, sampleSymbols(), props, NOW).skipReason())
                .isEqualTo("missing_title");

        FinnhubRawNewsItem futureDated = new FinnhubRawNewsItem(
                3005L, "general", NOW.plusSeconds(3600).getEpochSecond(),
                "Future news", "Summary", "Reuters", "https://reuters.com/story/5", null, "");
        assertThat(FinnhubNewsMapper.map(futureDated, "general", null, sampleSymbols(), props, NOW).skipReason())
                .isEqualTo("future_date");

        // HTTP image rejected (imageUrl requires HTTPS only)
        assertThat(FinnhubNewsMapper.sanitizeHttpsImageUrl("http://cdn.reuters.com/a.jpg", 1024, List.of())).isNull();
    }

    @Test
    void headlineFingerprintNormalizesCaseAndPunctuationForDedup() {
        String fp1 = FinnhubNewsMapper.computeHeadlineFingerprint("Fed Holds Rates Steady — Markets Rally!");
        String fp2 = FinnhubNewsMapper.computeHeadlineFingerprint("fed holds rates steady, markets rally");
        String fp3 = FinnhubNewsMapper.computeHeadlineFingerprint("ECB Cuts Rates By 25bps");

        assertThat(fp1).isEqualTo(fp2);
        assertThat(fp1).isNotEqualTo(fp3);
    }

    @Test
    void budgetManagerEnforcesMinuteWindowDailyLimitAndUtcMidnightReset() {
        MutableClock clock = new MutableClock(Instant.parse("2026-11-29T23:59:30Z"));
        KestrelProperties props = new KestrelProperties();
        props.getNews().getFinnhub().setBudgetPerMinute(2);
        props.getNews().getFinnhub().setBudgetPerDay(3);

        FinnhubRequestBudgetManager budget = new FinnhubRequestBudgetManager(
                props, new SimpleMeterRegistry(), clock);

        assertThat(budget.tryAcquire()).isTrue();
        assertThat(budget.tryAcquire()).isTrue();
        // Minute cap hit (2/2)
        assertThat(budget.tryAcquire()).isFalse();
        assertThat(budget.remainingThisMinute()).isZero();
        assertThat(budget.remainingToday()).isEqualTo(1);

        // Advance 25s (still same UTC day, minute window still full)
        clock.advanceSeconds(25);
        assertThat(budget.tryAcquire()).isFalse();

        // Advance to next UTC day (2026-11-30T00:00:35Z -> >60s elapsed AND new UTC day!)
        clock.advanceSeconds(40);
        assertThat(budget.remainingThisMinute()).isEqualTo(2);
        assertThat(budget.remainingToday()).isEqualTo(3);
        assertThat(budget.tryAcquire()).isTrue();
        assertThat(budget.tryAcquire()).isTrue();
        assertThat(budget.tryAcquire()).isFalse();

        // Advance 61s -> minute window clears, 1 daily permit left (3/3)
        clock.advanceSeconds(61);
        assertThat(budget.tryAcquire()).isTrue();
        assertThat(budget.remainingToday()).isZero();
        assertThat(budget.tryAcquire()).isFalse();
    }

    @Test
    void circuitBreakerOpensOnThresholdAndTransitionsToHalfOpenAfterCooldown() {
        MutableClock clock = new MutableClock(NOW);
        KestrelProperties props = new KestrelProperties();
        props.getNews().getFinnhub().setCircuitBreakerFailureThreshold(2);
        props.getNews().getFinnhub().setCircuitBreakerOpenSeconds(60);

        FinnhubCircuitBreaker cb = new FinnhubCircuitBreaker(props, new SimpleMeterRegistry(), clock);
        assertThat(cb.allowRequest()).isTrue();

        cb.recordFailure();
        assertThat(cb.currentState()).isEqualTo(FinnhubCircuitBreaker.State.CLOSED);

        cb.recordFailure();
        assertThat(cb.currentState()).isEqualTo(FinnhubCircuitBreaker.State.OPEN);
        assertThat(cb.allowRequest()).isFalse();

        clock.advanceSeconds(61);
        assertThat(cb.currentState()).isEqualTo(FinnhubCircuitBreaker.State.HALF_OPEN);
        assertThat(cb.allowRequest()).isTrue();

        cb.recordSuccess();
        assertThat(cb.currentState()).isEqualTo(FinnhubCircuitBreaker.State.CLOSED);
    }

    @Test
    void defensiveParsingHandlesHttp200ErrorsNullsAndMalformedItems() {
        ObjectMapper mapper = new ObjectMapper();

        // HTTP 200 with error object throws FinnhubClientException
        assertThatThrownBy(() -> FinnhubNewsClient.parseResponseBody(
                "{\"error\":\"API limit reached. Please try again later.\"}", mapper))
                .isInstanceOf(FinnhubNewsClient.FinnhubClientException.class);

        // Mixed array: valid item + wrong types + null item -> valid item preserved, bad items counted
        String mixedJson = """
                [
                  null,
                  "not-an-object",
                  {"id": "not-a-number", "datetime": 1732870000, "headline": "Bad ID"},
                  {"id": 9001, "datetime": 1732870000, "category": "general", "headline": "Good Item",
                   "summary": null, "source": "Reuters", "url": "https://reuters.com/good", "image": null, "related": "NVDA"}
                ]
                """;
        FinnhubNewsClient.FetchBatchResult batch = FinnhubNewsClient.parseResponseBody(mixedJson, mapper);
        assertThat(batch.malformedCount()).isEqualTo(3);
        assertThat(batch.items()).hasSize(1);
        assertThat(batch.items().get(0).id()).isEqualTo(9001L);
        assertThat(batch.items().get(0).headline()).isEqualTo("Good Item");
    }

    @Test
    void clientSendsIncrementalMinIdAndAuthHeaderNeverQueryToken() throws Exception {
        AtomicReference<String> capturedQuery = new AtomicReference<>();
        AtomicReference<String> capturedTokenHeader = new AtomicReference<>();

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/v1/news", exchange -> {
            capturedQuery.set(exchange.getRequestURI().getRawQuery());
            capturedTokenHeader.set(exchange.getRequestHeaders().getFirst("X-Finnhub-Token"));
            byte[] resp = "[]".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, resp.length);
            exchange.getResponseBody().write(resp);
            exchange.close();
        });
        server.start();
        try {
            KestrelProperties props = new KestrelProperties();
            props.getNews().getFinnhub().setBaseUrl("http://127.0.0.1:" + server.getAddress().getPort() + "/api/v1");
            props.getNews().getFinnhub().setApiKey("unit-test-secret-header-only");
            props.getNews().getFinnhub().setMaxRetries(1);

            FinnhubNewsClient client = new FinnhubNewsClient(props, new ObjectMapper());
            client.fetchMarketNews("forex", 88421L);

            assertThat(capturedQuery.get()).isEqualTo("category=forex&minId=88421");
            assertThat(capturedQuery.get()).doesNotContain("token");
            assertThat(capturedTokenHeader.get()).isEqualTo("unit-test-secret-header-only");
        } finally {
            server.stop(0);
        }
    }

    private static final class MutableClock extends Clock {
        private Instant current;

        MutableClock(Instant start) {
            this.current = start;
        }

        void advanceSeconds(long seconds) {
            current = current.plusSeconds(seconds);
        }

        @Override
        public java.time.ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(java.time.ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current;
        }
    }
}
