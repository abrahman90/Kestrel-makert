package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.ApiKeyValidator;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.config.MarketDataConfigValidator;
import com.kestrel.common.events.RawTickEvent;
import com.kestrel.common.util.AssetClass;
import com.kestrel.common.util.MarketDataStatus;
import com.kestrel.marketdata.application.InstrumentView;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.MarketDataStatusView;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.CandleReadRepository;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;

import java.math.BigDecimal;
import java.net.http.HttpConnectTimeoutException;
import java.net.http.HttpHeaders;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * End-to-end unit test suite validating provider health separation, HTTP 401/403/429/500/timeout
 * classification, SPX support & mapping, automatic recovery, Binance isolation, config validation,
 * and strict LIVE/SIMULATED/STALE/UNAVAILABLE provenance.
 */
class MarketDataProviderReliabilityTest {

    private static final class MutableClock extends Clock {
        private Instant current;

        MutableClock(Instant start) {
            this.current = start;
        }

        void advanceSeconds(long seconds) {
            this.current = this.current.plusSeconds(seconds);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current;
        }
    }

    @SuppressWarnings("unchecked")
    private HttpResponse<String> mockResponse(int status, String body) {
        return mockResponse(status, body, Map.of());
    }

    @SuppressWarnings("unchecked")
    private HttpResponse<String> mockResponse(int status, String body, Map<String, List<String>> headers) {
        HttpResponse<String> response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(status);
        when(response.body()).thenReturn(body);
        when(response.headers()).thenReturn(HttpHeaders.of(headers, (k, v) -> true));
        return response;
    }

    private SymbolEntity symbolEntity(long id, String code, AssetClass assetClass, String exchange, int scale) {
        return SymbolEntity.builder()
                .id(id)
                .symbol(code)
                .name(code)
                .exchange(exchange)
                .assetClass(assetClass)
                .sector("General")
                .priceScale(scale)
                .active(true)
                .build();
    }

    // Scenario 1: Valid Twelve Data API key
    @Test
    void validTwelveDataApiKeyAuthenticatesFetchesQuotesAndMarksProviderHealthy() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T10:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("valid_td_key_1234567890abcdef");

        TwelveDataSymbolRegistry symbolRegistry = new TwelveDataSymbolRegistry(props, clock);
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry(clock);
        ProviderSymbolMapper mapper = new DefaultProviderSymbolMapper(props);
        AtomicReference<String> capturedAuthHeader = new AtomicReference<>();

        TwelveDataClient client = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                symbolRegistry,
                healthRegistry,
                mapper,
                clock,
                req -> {
                    capturedAuthHeader.set(req.headers().firstValue("Authorization").orElse(""));
                    return mockResponse(200, "{\"close\":\"142.50\",\"previous_close\":\"140.00\",\"volume\":\"1200000\"}");
                },
                ms -> {}
        );

        TwelveDataClient.QuoteBatchOutcome outcome = client.fetchLatestQuotesWithOutcome(List.of("NVDA"));

        assertThat(capturedAuthHeader.get()).isEqualTo("apikey valid_td_key_1234567890abcdef");
        assertThat(outcome.succeededCount()).isEqualTo(1);
        assertThat(outcome.failedCount()).isZero();
        assertThat(outcome.errorCategory()).isEqualTo(TwelveDataClient.ErrorCategory.NONE);
        assertThat(outcome.quotes().get("NVDA").price()).isEqualByComparingTo(new BigDecimal("142.50"));
        assertThat(symbolRegistry.isSupported("NVDA")).isTrue();
        assertThat(healthRegistry.getSnapshot("twelvedata").status()).isEqualTo(ProviderHealthState.HEALTHY);
        assertThat(healthRegistry.getSnapshot("twelvedata").lastSuccessAt()).isEqualTo(clock.instant());
    }

    // Scenario 2: Invalid Twelve Data API key returning HTTP 401
    @Test
    @SuppressWarnings("unchecked")
    void http401MarksProviderAuthFailedPausesProbesAndNeverMarksSpxUnsupported() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T10:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("invalid_td_key_999999");
        props.getMarketdata().getTwelveData().setMaxRetries(3);
        props.getMarketdata().getTwelveData().setAuthFailureCooldownSeconds(300L);

        TwelveDataSymbolRegistry symbolRegistry = new TwelveDataSymbolRegistry(props, clock);
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry(clock);
        ProviderSymbolMapper mapper = new DefaultProviderSymbolMapper(props);
        AtomicInteger httpCalls = new AtomicInteger(0);

        TwelveDataClient client = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                symbolRegistry,
                healthRegistry,
                mapper,
                clock,
                req -> {
                    httpCalls.incrementAndGet();
                    return mockResponse(401, "{\"code\":401,\"message\":\"**apikey** parameter is incorrect or not specified\",\"status\":\"error\"}");
                },
                ms -> {}
        );

        SymbolRepository symbolRepo = mock(SymbolRepository.class);
        when(symbolRepo.findByActiveTrueOrderByIdAsc()).thenReturn(List.of(
                symbolEntity(1L, "SPX", AssetClass.INDEX, "INDEX", 2),
                symbolEntity(2L, "NVDA", AssetClass.STOCK, "NASDAQ", 2)
        ));
        ObjectProvider<RedisQuoteStore> redisProvider = mock(ObjectProvider.class);
        when(redisProvider.getIfAvailable()).thenReturn(null);

        LiveMarketDataProvider liveProvider = new LiveMarketDataProvider(
                props, new ObjectMapper().findAndRegisterModules(), symbolRepo, client, redisProvider);
        liveProvider.enableForPollTesting(tick -> {});

        // Cycle 1: probes SPX -> receives HTTP 401 -> does NOT retry, does NOT mark SPX unsupported, pauses provider
        liveProvider.pollNextTwelveDataBatch();
        assertThat(httpCalls.get()).isEqualTo(1);
        assertThat(symbolRegistry.getStatus("SPX")).isEqualTo(TwelveDataSymbolRegistry.SymbolSupportStatus.UNKNOWN);
        assertThat(symbolRegistry.isUnsupported("SPX")).isFalse();
        assertThat(healthRegistry.getSnapshot("twelvedata").status()).isEqualTo(ProviderHealthState.AUTHENTICATION_FAILED);
        assertThat(healthRegistry.getSnapshot("twelvedata").lastHttpStatus()).isEqualTo(401);
        assertThat(healthRegistry.getSnapshot("twelvedata").nextRetryAt()).isEqualTo(clock.instant().plusSeconds(300));
        assertThat(client.getMinuteCreditsUsed()).isZero();

        // Cycles 2 & 3 within auth cooldown: 0 HTTP calls — no repeated SPX probe storm!
        clock.advanceSeconds(65);
        liveProvider.pollNextTwelveDataBatch();
        clock.advanceSeconds(65);
        liveProvider.pollNextTwelveDataBatch();
        assertThat(httpCalls.get()).isEqualTo(1);
        assertThat(liveProvider.getLastPollCycleSummary().mode()).isEqualTo("paused");
        assertThat(liveProvider.getLastPollCycleSummary().providerHealth()).isEqualTo(ProviderHealthState.AUTHENTICATION_FAILED);
    }

    // Scenario 3: HTTP 403 caused by account permissions
    @Test
    void http403AccountPermissionDenialDoesNotMarkSymbolUnsupported() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T10:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("restricted_account_key");

        TwelveDataSymbolRegistry symbolRegistry = new TwelveDataSymbolRegistry(props, clock);
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry(clock);

        TwelveDataClient client = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                symbolRegistry,
                healthRegistry,
                new DefaultProviderSymbolMapper(props),
                clock,
                req -> mockResponse(403, "{\"code\":403,\"message\":\"Your account does not have permission to access this API\",\"status\":\"error\"}"),
                ms -> {}
        );

        TwelveDataClient.QuoteBatchOutcome outcome = client.fetchLatestQuotesWithOutcome(List.of("SPX"));

        assertThat(outcome.errorCategory()).isEqualTo(TwelveDataClient.ErrorCategory.ACCOUNT_PERMISSION_DENIED);
        assertThat(symbolRegistry.isUnsupported("SPX")).isFalse();
        assertThat(symbolRegistry.getStatus("SPX")).isEqualTo(TwelveDataSymbolRegistry.SymbolSupportStatus.UNKNOWN);
        assertThat(healthRegistry.getSnapshot("twelvedata").status()).isEqualTo(ProviderHealthState.AUTHENTICATION_FAILED);

        // Blank-body HTTP 403 must also NOT assume symbol is unsupported
        assertThat(client.classifyHttp4xxError(403, "")).isEqualTo(TwelveDataClient.ErrorCategory.ACCOUNT_PERMISSION_DENIED);
        assertThat(client.isHttpUnsupportedStatus(403, "")).isFalse();
    }

    // Scenario 4: HTTP 403 caused by symbol restrictions
    @Test
    void http403SymbolPlanRestrictionMarksOnlySymbolUnsupportedAndKeepsProviderHealthy() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T10:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("valid_basic_plan_key");

        TwelveDataSymbolRegistry symbolRegistry = new TwelveDataSymbolRegistry(props, clock);
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry(clock);

        TwelveDataClient client = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                symbolRegistry,
                healthRegistry,
                new DefaultProviderSymbolMapper(props),
                clock,
                req -> mockResponse(403, "{\"code\":403,\"message\":\"SPX is available starting with Grow plan; symbol not available with your plan\",\"status\":\"error\"}"),
                ms -> {}
        );

        TwelveDataClient.QuoteBatchOutcome outcome = client.fetchLatestQuotesWithOutcome(List.of("SPX"));

        assertThat(outcome.errorCategory()).isEqualTo(TwelveDataClient.ErrorCategory.SYMBOL_UNSUPPORTED);
        assertThat(symbolRegistry.isUnsupported("SPX")).isTrue();
        assertThat(healthRegistry.getSnapshot("twelvedata").status()).isEqualTo(ProviderHealthState.HEALTHY);
    }

    // Scenario 5: HTTP 429 rate limit
    @Test
    void http429SetsRateLimitedProviderHealthHonorsRetryAfterAndDoesNotMarkUnsupported() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T10:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("valid_td_key");
        props.getMarketdata().getTwelveData().setMaxRetries(3);

        TwelveDataSymbolRegistry symbolRegistry = new TwelveDataSymbolRegistry(props, clock);
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry(clock);
        AtomicInteger calls = new AtomicInteger(0);

        TwelveDataClient client = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                symbolRegistry,
                healthRegistry,
                new DefaultProviderSymbolMapper(props),
                clock,
                req -> {
                    calls.incrementAndGet();
                    return mockResponse(
                            429,
                            "{\"code\":429,\"message\":\"You have run out of API credits for the current minute\",\"status\":\"error\"}",
                            Map.of("Retry-After", List.of("45"))
                    );
                },
                ms -> {}
        );

        TwelveDataClient.QuoteBatchOutcome outcome = client.fetchLatestQuotesWithOutcome(List.of("NVDA"));

        assertThat(calls.get()).isEqualTo(1); // never retries 429 inside tight loop
        assertThat(outcome.errorCategory()).isEqualTo(TwelveDataClient.ErrorCategory.RATE_LIMITED);
        assertThat(outcome.retryBatchNextCycle()).isTrue();
        assertThat(symbolRegistry.isUnsupported("NVDA")).isFalse();
        assertThat(healthRegistry.getSnapshot("twelvedata").status()).isEqualTo(ProviderHealthState.RATE_LIMITED);
        assertThat(healthRegistry.getSnapshot("twelvedata").nextRetryAt()).isEqualTo(clock.instant().plusSeconds(45));

        // Blocked while rate-limit cooldown is active
        TwelveDataClient.QuoteBatchOutcome blocked = client.fetchLatestQuotesWithOutcome(List.of("NVDA"));
        assertThat(calls.get()).isEqualTo(1);
        assertThat(blocked.failureReason()).isEqualTo("PROVIDER_RATE_LIMITED");
    }

    // Scenario 6: Connection timeout
    @Test
    void connectionTimeoutRetriesWithBackoffZeroCreditsDegradesProviderAndPreservesSymbolStatus() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T10:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("valid_td_key");
        props.getMarketdata().getTwelveData().setMaxRetries(3);
        props.getMarketdata().getTwelveData().setRetryBackoffMs(100L);
        props.getMarketdata().getTwelveData().setCircuitBreakerFailureThreshold(2);
        props.getMarketdata().getTwelveData().setCircuitBreakerOpenSeconds(60L);

        TwelveDataSymbolRegistry symbolRegistry = new TwelveDataSymbolRegistry(props, clock);
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry(clock);
        List<Long> backoffSleeps = new ArrayList<>();
        AtomicInteger calls = new AtomicInteger(0);

        TwelveDataClient client = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                symbolRegistry,
                healthRegistry,
                new DefaultProviderSymbolMapper(props),
                clock,
                req -> {
                    calls.incrementAndGet();
                    throw new HttpConnectTimeoutException("HTTP connect timed out");
                },
                backoffSleeps::add
        );

        TwelveDataClient.QuoteBatchOutcome first = client.fetchLatestQuotesWithOutcome(List.of("SPX"));
        assertThat(calls.get()).isEqualTo(3);
        assertThat(backoffSleeps).hasSize(2);
        assertThat(first.creditsUsed()).isZero();
        assertThat(first.errorCategory()).isEqualTo(TwelveDataClient.ErrorCategory.TRANSIENT_NETWORK);
        assertThat(first.retryBatchNextCycle()).isTrue();
        assertThat(symbolRegistry.isUnsupported("SPX")).isFalse();
        assertThat(healthRegistry.getSnapshot("twelvedata").status()).isEqualTo(ProviderHealthState.DEGRADED);

        // Second failure reaches threshold -> TEMPORARILY_UNAVAILABLE
        client.fetchLatestQuotesWithOutcome(List.of("SPX"));
        assertThat(healthRegistry.getSnapshot("twelvedata").status()).isEqualTo(ProviderHealthState.TEMPORARILY_UNAVAILABLE);
        assertThat(symbolRegistry.isUnsupported("SPX")).isFalse();
    }

    // Scenario 7: HTTP 500 provider error
    @Test
    void http500RetriesWithBackoffDegradesProviderAndNeverMarksSymbolUnsupported() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T10:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("valid_td_key");
        props.getMarketdata().getTwelveData().setMaxRetries(2);
        props.getMarketdata().getTwelveData().setRetryBackoffMs(50L);
        props.getMarketdata().getTwelveData().setCircuitBreakerFailureThreshold(1);

        TwelveDataSymbolRegistry symbolRegistry = new TwelveDataSymbolRegistry(props, clock);
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry(clock);
        AtomicInteger attempts = new AtomicInteger(0);

        TwelveDataClient client = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                symbolRegistry,
                healthRegistry,
                new DefaultProviderSymbolMapper(props),
                clock,
                req -> {
                    attempts.incrementAndGet();
                    return mockResponse(500, "{\"code\":500,\"message\":\"Internal server error\",\"status\":\"error\"}");
                },
                ms -> {}
        );

        TwelveDataClient.QuoteBatchOutcome outcome = client.fetchLatestQuotesWithOutcome(List.of("EUR/USD"));
        assertThat(attempts.get()).isEqualTo(2);
        assertThat(outcome.errorCategory()).isEqualTo(TwelveDataClient.ErrorCategory.TRANSIENT_SERVER);
        assertThat(outcome.retryBatchNextCycle()).isTrue();
        assertThat(symbolRegistry.isUnsupported("EUR/USD")).isFalse();
        assertThat(healthRegistry.getSnapshot("twelvedata").status()).isEqualTo(ProviderHealthState.TEMPORARILY_UNAVAILABLE);
        assertThat(healthRegistry.getSnapshot("twelvedata").lastHttpStatus()).isEqualTo(500);
    }

    // Scenario 8: Successful SPX quote retrieval + custom provider symbol mapping + accurate poll counters
    @Test
    @SuppressWarnings("unchecked")
    void retrievesSpxQuoteUsingProviderSymbolMapperAndTracksFetchVsPublishCountersAccurately() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T10:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("valid_pro_key");
        props.getMarketdata().getTwelveData().setSymbolOverrides(Map.of("SPX", "SPX:CBOE"));

        TwelveDataSymbolRegistry symbolRegistry = new TwelveDataSymbolRegistry(props, clock);
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry(clock);
        ProviderSymbolMapper mapper = new DefaultProviderSymbolMapper(props);
        AtomicReference<String> requestedQuery = new AtomicReference<>();

        TwelveDataClient client = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                symbolRegistry,
                healthRegistry,
                mapper,
                clock,
                req -> {
                    requestedQuery.set(req.uri().getRawQuery());
                    return mockResponse(200, "{\"close\":\"6052.40\",\"previous_close\":\"6021.15\",\"volume\":\"123456\"}");
                },
                ms -> {}
        );

        SymbolRepository symbolRepo = mock(SymbolRepository.class);
        when(symbolRepo.findByActiveTrueOrderByIdAsc()).thenReturn(List.of(
                symbolEntity(1L, "SPX", AssetClass.INDEX, "INDEX", 2)
        ));
        ObjectProvider<RedisQuoteStore> redisProvider = mock(ObjectProvider.class);
        when(redisProvider.getIfAvailable()).thenReturn(null);

        LiveMarketDataProvider liveProvider = new LiveMarketDataProvider(
                props, new ObjectMapper().findAndRegisterModules(), symbolRepo, client, redisProvider);
        List<RawTickEvent> ticks = new ArrayList<>();
        liveProvider.enableForPollTesting(ticks::add);

        liveProvider.pollNextTwelveDataBatch();

        assertThat(requestedQuery.get()).contains("SPX%3ACBOE");
        assertThat(symbolRegistry.isSupported("SPX")).isTrue();
        assertThat(ticks).hasSize(1);
        assertThat(ticks.get(0).symbol()).isEqualTo("SPX");
        assertThat(ticks.get(0).price()).isEqualByComparingTo(new BigDecimal("6052.40"));
        assertThat(liveProvider.getLastPollCycleSummary().fetched()).isEqualTo(1);
        assertThat(liveProvider.getLastPollCycleSummary().published()).isEqualTo(1);
        assertThat(liveProvider.getLastPollCycleSummary().providerFailed()).isZero();

        // When consumer is null, successful provider fetch must NOT be counted as providerFailed!
        liveProvider.enableForPollTesting(null);
        liveProvider.pollNextTwelveDataBatch();
        assertThat(liveProvider.getLastPollCycleSummary().fetched()).isEqualTo(1);
        assertThat(liveProvider.getLastPollCycleSummary().published()).isZero();
        assertThat(liveProvider.getLastPollCycleSummary().providerFailed()).isZero();
    }

    // Scenario 9: Genuinely unsupported symbol + LIVE/SIMULATED/STALE/UNAVAILABLE provenance
    @Test
    void genuinelyUnsupportedSymbolCachedWithTtlAndExposedAsUnavailableWithoutSeedFabrication() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T10:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().setProvider("live");
        props.getMarketdata().getTwelveData().setApiKey("valid_td_key");
        props.getMarketdata().getTwelveData().setUnsupportedSymbolTtlSeconds(86_400L);

        TwelveDataSymbolRegistry symbolRegistry = new TwelveDataSymbolRegistry(props, clock);
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry(clock);
        AtomicInteger calls = new AtomicInteger(0);

        TwelveDataClient client = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                symbolRegistry,
                healthRegistry,
                new DefaultProviderSymbolMapper(props),
                clock,
                req -> {
                    calls.incrementAndGet();
                    return mockResponse(404, "{\"code\":404,\"message\":\"**symbol** not found: NO_SUCH_SYM\",\"status\":\"error\"}");
                },
                ms -> {}
        );

        TwelveDataClient.QuoteBatchOutcome first = client.fetchLatestQuotesWithOutcome(List.of("NO_SUCH_SYM"));
        assertThat(calls.get()).isEqualTo(1);
        assertThat(first.errorCategory()).isEqualTo(TwelveDataClient.ErrorCategory.SYMBOL_UNSUPPORTED);
        assertThat(symbolRegistry.isUnsupported("NO_SUCH_SYM")).isTrue();

        // Second call uses negative cache (0 HTTP calls, 0 credits)
        TwelveDataClient.QuoteBatchOutcome second = client.fetchLatestQuotesWithOutcome(List.of("NO_SUCH_SYM"));
        assertThat(calls.get()).isEqualTo(1);
        assertThat(second.creditsUsed()).isZero();

        // MarketDataQueryService returns UNAVAILABLE + 0.0 price, and tags seeded Redis quotes as SIMULATED (never LIVE!)
        SymbolEntity badSym = symbolEntity(50L, "NO_SUCH_SYM", AssetClass.INDEX, "INDEX", 2);
        SymbolEntity seededSym = symbolEntity(51L, "NVDA", AssetClass.STOCK, "NASDAQ", 2);
        SymbolRepository symRepo = mock(SymbolRepository.class);
        when(symRepo.findBySymbolIn(anyList())).thenReturn(List.of(badSym, seededSym));
        CandleReadRepository candleRepo = mock(CandleReadRepository.class);
        when(candleRepo.findLatestDescending(any(), any(), any())).thenReturn(List.of());
        RedisQuoteStore quoteStore = mock(RedisQuoteStore.class);
        when(quoteStore.getQuotes(anyList())).thenReturn(Map.of(
                "NVDA",
                new RedisQuoteStore.QuoteRecord(
                        "NVDA", new BigDecimal("141.95"), new BigDecimal("141.93"),
                        new BigDecimal("141.97"), BigDecimal.TEN, clock.instant(),
                        new BigDecimal("136.40"), "simulated"
                )
        ));

        MarketDataQueryService queryService = new MarketDataQueryService(
                symRepo, candleRepo, quoteStore, props, symbolRegistry, client, null, healthRegistry, clock);
        List<InstrumentView> views = queryService.getQuotes(List.of("NO_SUCH_SYM", "NVDA"));

        assertThat(views.get(0).dataStatus()).isEqualTo(MarketDataStatus.UNAVAILABLE);
        assertThat(views.get(0).dataSource()).isEqualTo("unavailable");
        assertThat(views.get(0).price()).isZero();

        // Seeded/simulated quote in Redis is NEVER misrepresented as live twelvedata!
        assertThat(views.get(1).dataStatus()).isEqualTo(MarketDataStatus.SIMULATED);
        assertThat(views.get(1).dataSource()).isEqualTo("simulated");
        assertThat(views.get(1).providerName()).isEqualTo("simulated");

        // Verify HistoricalCandleBackfillService does NOT seed Redis quotes when provider=live
        CandleBatchWriter writer = mock(CandleBatchWriter.class);
        HistoricalCandleBackfillService backfill = new HistoricalCandleBackfillService(
                symRepo, candleRepo, writer, quoteStore, props);
        backfill.backfillSymbolIfMissing(seededSym);
        verify(quoteStore, never()).seedQuoteIfAbsent(any(), any(), any(), any(), any(), any());
    }

    // Scenario 10: Provider recovery after authentication is restored
    @Test
    @SuppressWarnings("unchecked")
    void providerAutomaticallyRecoversAfterValidCredentialsAreRestored() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T10:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("bad_key_initially");
        props.getMarketdata().getTwelveData().setAuthFailureCooldownSeconds(120L);

        TwelveDataSymbolRegistry symbolRegistry = new TwelveDataSymbolRegistry(props, clock);
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry(clock);
        AtomicBoolean keyFixed = new AtomicBoolean(false);
        AtomicInteger httpCalls = new AtomicInteger(0);

        TwelveDataClient client = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                symbolRegistry,
                healthRegistry,
                new DefaultProviderSymbolMapper(props),
                clock,
                req -> {
                    httpCalls.incrementAndGet();
                    if (!keyFixed.get()) {
                        return mockResponse(401, "{\"code\":401,\"message\":\"Invalid API key\",\"status\":\"error\"}");
                    }
                    return mockResponse(200, "{\"close\":\"6010.00\",\"previous_close\":\"5990.00\"}");
                },
                ms -> {}
        );

        SymbolRepository symbolRepo = mock(SymbolRepository.class);
        when(symbolRepo.findByActiveTrueOrderByIdAsc()).thenReturn(List.of(
                symbolEntity(1L, "SPX", AssetClass.INDEX, "INDEX", 2)
        ));
        ObjectProvider<RedisQuoteStore> redisProvider = mock(ObjectProvider.class);
        when(redisProvider.getIfAvailable()).thenReturn(null);

        LiveMarketDataProvider liveProvider = new LiveMarketDataProvider(
                props, new ObjectMapper().findAndRegisterModules(), symbolRepo, client, redisProvider);
        List<RawTickEvent> ticks = new ArrayList<>();
        liveProvider.enableForPollTesting(ticks::add);

        // 1. Initial call fails auth -> AUTHENTICATION_FAILED
        liveProvider.pollNextTwelveDataBatch();
        assertThat(healthRegistry.getSnapshot("twelvedata").status()).isEqualTo(ProviderHealthState.AUTHENTICATION_FAILED);
        assertThat(httpCalls.get()).isEqualTo(1);

        // 2. While inside cooldown -> skipped (0 HTTP calls)
        clock.advanceSeconds(60);
        liveProvider.pollNextTwelveDataBatch();
        assertThat(httpCalls.get()).isEqualTo(1);

        // 3. Credentials restored + cooldown elapsed -> controlled recovery check succeeds -> HEALTHY!
        keyFixed.set(true);
        props.getMarketdata().getTwelveData().setApiKey("restored_valid_key");
        clock.advanceSeconds(61);
        liveProvider.pollNextTwelveDataBatch();

        assertThat(httpCalls.get()).isEqualTo(2);
        assertThat(liveProvider.getLastPollCycleSummary().mode()).isEqualTo("recovery");
        assertThat(healthRegistry.getSnapshot("twelvedata").status()).isEqualTo(ProviderHealthState.HEALTHY);
        assertThat(healthRegistry.getSnapshot("twelvedata").consecutiveFailures()).isZero();
        assertThat(symbolRegistry.isSupported("SPX")).isTrue();
        assertThat(ticks).hasSize(1);
    }

    // Scenario 11: Binance WebSocket continues working when Twelve Data fails
    @Test
    @SuppressWarnings("unchecked")
    void binanceWebSocketContinuesStreamingWhileTwelveDataIsAuthenticationFailed() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T10:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().setProvider("live");
        props.getMarketdata().getTwelveData().setApiKey("invalid_key");

        TwelveDataSymbolRegistry symbolRegistry = new TwelveDataSymbolRegistry(props, clock);
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry(clock);

        TwelveDataClient failingTdClient = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                symbolRegistry,
                healthRegistry,
                new DefaultProviderSymbolMapper(props),
                clock,
                req -> mockResponse(401, "{\"code\":401,\"message\":\"Invalid API key\",\"status\":\"error\"}"),
                ms -> {}
        );

        SymbolRepository symbolRepo = mock(SymbolRepository.class);
        when(symbolRepo.findByActiveTrueOrderByIdAsc()).thenReturn(List.of(
                symbolEntity(1L, "SPX", AssetClass.INDEX, "INDEX", 2),
                symbolEntity(2L, "BTC/USD", AssetClass.CRYPTO, "BINANCE", 2)
        ));
        ObjectProvider<RedisQuoteStore> redisProvider = mock(ObjectProvider.class);
        when(redisProvider.getIfAvailable()).thenReturn(null);

        LiveMarketDataProvider liveProvider = new LiveMarketDataProvider(
                props, new ObjectMapper().findAndRegisterModules(), symbolRepo, failingTdClient, redisProvider);
        List<RawTickEvent> receivedTicks = new ArrayList<>();
        liveProvider.enableForPollTesting(receivedTicks::add);

        // Twelve Data fails auth
        liveProvider.pollNextTwelveDataBatch();
        assertThat(healthRegistry.getSnapshot("twelvedata").status()).isEqualTo(ProviderHealthState.AUTHENTICATION_FAILED);

        // Binance WebSocket listener independently receives crypto bookTicker frame and emits tick!
        WebSocket mockWs = mock(WebSocket.class);
        WebSocket.Listener binanceListener = liveProvider.getBinanceDelegate().createListener(receivedTicks::add);
        binanceListener.onOpen(mockWs);
        binanceListener.onText(
                mockWs,
                "{\"stream\":\"btcusdt@bookTicker\",\"data\":{\"s\":\"BTCUSDT\",\"b\":\"95000.00\",\"a\":\"95010.00\",\"B\":\"2.5\"}}",
                true
        );

        assertThat(receivedTicks).hasSize(1);
        assertThat(receivedTicks.get(0).symbol()).isEqualTo("BTC/USD");
        assertThat(receivedTicks.get(0).provider()).isEqualTo("binance");
        assertThat(healthRegistry.getSnapshot("binance").status()).isEqualTo(ProviderHealthState.HEALTHY);
        assertThat(healthRegistry.getSnapshot("twelvedata").status()).isEqualTo(ProviderHealthState.AUTHENTICATION_FAILED);

        // Market status reports both providers independently
        MarketDataQueryService statusService = new MarketDataQueryService(
                symbolRepo, mock(CandleReadRepository.class), mock(RedisQuoteStore.class),
                props, symbolRegistry, failingTdClient, null, healthRegistry, clock);
        MarketDataStatusView status = statusService.getMarketStatus();
        assertThat(status.providers().get("binance").status()).isEqualTo("HEALTHY");
        assertThat(status.providers().get("twelvedata").status()).isEqualTo("AUTHENTICATION_FAILED");
    }

    // Scenario 14: Missing & malformed API key configuration
    @Test
    void detectsMissingPlaceholderAndConcatenatedMalformedApiKeysWithoutExposingSecrets() {
        String canarySecret = "CANARY_SECRET_TOKEN_AABBCCDDEE112233";

        ApiKeyValidator.ValidationResult missing = ApiKeyValidator.validateApiKey("TWELVE_DATA_API_KEY", "   ");
        assertThat(missing.valid()).isFalse();
        assertThat(missing.issueCode()).isEqualTo("MISSING_KEY");

        ApiKeyValidator.ValidationResult placeholder = ApiKeyValidator.validateApiKey("TWELVE_DATA_API_KEY", "change_me_key");
        assertThat(placeholder.valid()).isFalse();
        assertThat(placeholder.issueCode()).isEqualTo("PLACEHOLDER_KEY");

        // Exact corrupted .env pattern: two assignments concatenated with embedded quotes and '='
        ApiKeyValidator.ValidationResult concatenated = ApiKeyValidator.validateApiKey(
                "TWELVE_DATA_API_KEY", "'" + canarySecret + "'OTHER_KEY='9988776655443322'");
        assertThat(concatenated.valid()).isFalse();
        assertThat(concatenated.issueCode()).isEqualTo("MALFORMED_KEY");
        assertThat(concatenated.diagnostic()).doesNotContain(canarySecret);

        // Single clean outer quote pair is accepted with a warning and stripped safely
        ApiKeyValidator.ValidationResult quoted = ApiKeyValidator.validateApiKey(
                "TWELVE_DATA_API_KEY", "'" + canarySecret + "'");
        assertThat(quoted.valid()).isTrue();
        assertThat(quoted.hadOuterQuotes()).isTrue();
        assertThat(quoted.sanitizedValue()).isEqualTo(canarySecret);
        assertThat(quoted.diagnostic()).doesNotContain(canarySecret);

        // Startup validator + TwelveDataClient mark DISABLED cleanly on missing key
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().setProvider("live");
        props.getMarketdata().getTwelveData().setApiKey("");
        MarketDataConfigValidator.ConfigCheckReport report = MarketDataConfigValidator.inspect(props);
        assertThat(report.twelveDataRequired()).isTrue();
        assertThat(report.twelveDataKey().valid()).isFalse();

        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry();
        TwelveDataClient client = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                new TwelveDataSymbolRegistry(props),
                healthRegistry,
                new DefaultProviderSymbolMapper(props),
                Clock.systemUTC(),
                req -> {
                    throw new AssertionError("HTTP must never be called when API key is missing");
                },
                ms -> {}
        );
        assertThat(client.isConfigured()).isFalse();
        assertThat(client.fetchLatestQuotesWithOutcome(List.of("NVDA")).errorCategory())
                .isEqualTo(TwelveDataClient.ErrorCategory.CONFIG_ERROR);
        assertThat(healthRegistry.getSnapshot("twelvedata").status()).isEqualTo(ProviderHealthState.DISABLED);
    }
}
