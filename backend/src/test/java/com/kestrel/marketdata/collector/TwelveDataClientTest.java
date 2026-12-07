package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import org.junit.jupiter.api.Test;

import javax.net.ssl.SSLHandshakeException;
import java.math.BigDecimal;
import java.net.http.HttpConnectTimeoutException;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TwelveDataClientTest {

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

    private TwelveDataClient newClient(int perMin, int perDay, Clock clock) {
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("test-key-value");
        props.getMarketdata().getTwelveData().setBudgetPerMinute(perMin);
        props.getMarketdata().getTwelveData().setBudgetPerDay(perDay);
        return new TwelveDataClient(props, new ObjectMapper().findAndRegisterModules(), clock);
    }

    @SuppressWarnings("unchecked")
    private HttpResponse<String> mockResponse(int status, String body) {
        HttpResponse<String> response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(status);
        when(response.body()).thenReturn(body);
        return response;
    }

    @Test
    void defaultConnectTimeoutIsFifteenSeconds() {
        KestrelProperties props = new KestrelProperties();
        assertThat(props.getMarketdata().getTwelveData().getConnectTimeoutMs()).isEqualTo(15_000);
    }

    @Test
    void parsesIntradayAndDailyTimeSeriesAndSortsAscending() {
        TwelveDataClient client = newClient(7, 750, Clock.fixed(Instant.parse("2026-12-02T10:00:00Z"), ZoneOffset.UTC));

        String intradayJson = """
                {
                  "meta": { "symbol": "NVDA", "interval": "1h" },
                  "values": [
                    { "datetime": "2026-12-02 09:00:00", "open": "142.10", "high": "143.50", "low": "141.80", "close": "143.20", "volume": "1500000" },
                    { "datetime": "2026-12-02 08:00:00", "open": "141.00", "high": "142.40", "low": "140.90", "close": "142.10", "volume": "1200000" }
                  ],
                  "status": "ok"
                }
                """;

        List<CandleBatchWriter.CandleRow> rows = client.parseTimeSeriesJson(intradayJson, 7L, 2, Timeframe.H1, "NVDA");
        assertThat(rows).hasSize(2);
        assertThat(rows.get(0).openTime()).isEqualTo(Instant.parse("2026-12-02T08:00:00Z"));
        assertThat(rows.get(1).openTime()).isEqualTo(Instant.parse("2026-12-02T09:00:00Z"));
        assertThat(rows.get(1).close()).isEqualByComparingTo(new BigDecimal("143.20"));

        String dailyForexJson = """
                {
                  "meta": { "symbol": "EUR/USD", "interval": "1day" },
                  "values": [
                    { "datetime": "2026-12-01", "open": "1.0510", "high": "1.0560", "low": "1.0500", "close": "1.0545" }
                  ],
                  "status": "ok"
                }
                """;

        List<CandleBatchWriter.CandleRow> fxRows = client.parseTimeSeriesJson(dailyForexJson, 8L, 4, Timeframe.D1, "EUR/USD");
        assertThat(fxRows).hasSize(1);
        assertThat(fxRows.get(0).openTime()).isEqualTo(Instant.parse("2026-12-01T00:00:00Z"));
        assertThat(fxRows.get(0).close()).isEqualByComparingTo(new BigDecimal("1.0545"));
        assertThat(fxRows.get(0).volume()).isEqualByComparingTo(BigDecimal.ZERO);
    }

    @Test
    void parsesSingleAndBatchPriceResponsesAndHandlesErrors() {
        TwelveDataClient client = newClient(7, 750, Clock.fixed(Instant.parse("2026-12-02T10:00:00Z"), ZoneOffset.UTC));

        Map<String, BigDecimal> single = client.parsePriceJson(
                "{\"price\":\"144.25000\"}",
                Map.of("NVDA", "NVDA")
        );
        assertThat(single).containsEntry("NVDA", new BigDecimal("144.25000000"));

        Map<String, BigDecimal> batch = client.parsePriceJson(
                "{\"NVDA\":{\"price\":\"144.25\"},\"WTI/USD\":{\"price\":\"69.50\"},\"BAD\":{\"code\":404}}",
                Map.of("NVDA", "NVDA", "WTI/USD", "WTI")
        );
        assertThat(batch).hasSize(2);
        assertThat(batch.get("NVDA")).isEqualByComparingTo(new BigDecimal("144.25"));
        assertThat(batch.get("WTI")).isEqualByComparingTo(new BigDecimal("69.50"));

        List<CandleBatchWriter.CandleRow> errRows = client.parseTimeSeriesJson(
                "{\"code\":429,\"message\":\"Rate limit exceeded\",\"status\":\"error\"}",
                7L, 2, Timeframe.H1, "NVDA"
        );
        assertThat(errRows).isEmpty();
    }

    @Test
    void parsesSingleAndBatchQuoteResponses() {
        TwelveDataClient client = newClient(7, 750, Clock.fixed(Instant.parse("2026-12-02T10:00:00Z"), ZoneOffset.UTC));

        Map<String, TwelveDataClient.QuoteSnapshot> batch = client.parseQuoteJson(
                "{\"NVDA\":{\"close\":\"156.63\",\"previous_close\":\"154.10\",\"volume\":\"42000000\"},\"EUR/USD\":{\"close\":\"1.0868\",\"previous_close\":\"1.0840\"}}",
                Map.of("NVDA", "NVDA", "EUR/USD", "EUR/USD")
        );
        assertThat(batch).hasSize(2);
        assertThat(batch.get("NVDA").price()).isEqualByComparingTo(new BigDecimal("156.63"));
        assertThat(batch.get("NVDA").previousClose()).isEqualByComparingTo(new BigDecimal("154.10"));
        assertThat(batch.get("EUR/USD").previousClose()).isEqualByComparingTo(new BigDecimal("1.0840"));
    }

    @Test
    void enforcesPerMinuteAndDailyCreditBudget() {
        TwelveDataClient client = newClient(3, 4, Clock.fixed(Instant.parse("2026-12-02T10:00:00Z"), ZoneOffset.UTC));

        assertThat(client.tryConsumeCredits(2)).isTrue();
        assertThat(client.tryConsumeCredits(1)).isTrue();
        assertThat(client.tryConsumeCredits(1)).isFalse(); // per-minute cap of 3 reached
    }

    @Test
    void retriesConnectAndReadTimeoutsWithBackoffAndChargesBudgetOnlyOnResponse() {
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("secret-key");
        props.getMarketdata().getTwelveData().setMaxRetries(3);
        props.getMarketdata().getTwelveData().setRetryBackoffMs(100L);
        props.getMarketdata().getTwelveData().setBudgetPerMinute(7);

        AtomicInteger attempts = new AtomicInteger(0);
        List<Long> sleeps = new ArrayList<>();
        TwelveDataClient client = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                Clock.fixed(Instant.parse("2026-12-03T10:00:00Z"), ZoneOffset.UTC),
                req -> {
                    int n = attempts.incrementAndGet();
                    if (n == 1) {
                        throw new HttpConnectTimeoutException("connect timed out");
                    }
                    if (n == 2) {
                        throw new HttpTimeoutException("read timed out");
                    }
                    return mockResponse(200, "{\"NVDA\":{\"close\":\"150.00\",\"previous_close\":\"148.00\",\"volume\":\"100\"},\"AAPL\":{\"close\":\"220.00\",\"previous_close\":\"219.00\",\"volume\":\"200\"}}");
                },
                sleeps::add
        );

        TwelveDataClient.QuoteBatchOutcome outcome = client.fetchLatestQuotesWithOutcome(List.of("NVDA", "AAPL"));

        assertThat(attempts.get()).isEqualTo(3);
        assertThat(sleeps).hasSize(2);
        assertThat(sleeps.get(0)).isBetween(100L, 150L);
        assertThat(sleeps.get(1)).isBetween(200L, 300L);
        assertThat(outcome.succeededCount()).isEqualTo(2);
        assertThat(outcome.failedCount()).isZero();
        assertThat(outcome.creditsUsed()).isEqualTo(2);
        assertThat(outcome.retryBatchNextCycle()).isFalse();
        assertThat(client.getMinuteCreditsUsed()).isEqualTo(2);
        assertThat(client.getDailyCreditsUsed()).isEqualTo(2);
    }

    @Test
    void doesNotRetry4xxAndConsumesZeroCreditsOnTotalConnectTimeoutFailure() {
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("secret-key");
        props.getMarketdata().getTwelveData().setMaxRetries(3);
        props.getMarketdata().getTwelveData().setRetryBackoffMs(50L);
        props.getMarketdata().getTwelveData().setBudgetPerMinute(7);

        // 1. 4xx response -> must NOT retry
        AtomicInteger fourXxAttempts = new AtomicInteger(0);
        TwelveDataClient fourXxClient = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                Clock.fixed(Instant.parse("2026-12-03T10:00:00Z"), ZoneOffset.UTC),
                req -> {
                    fourXxAttempts.incrementAndGet();
                    return mockResponse(400, "{\"code\":400,\"status\":\"error\"}");
                },
                ms -> {}
        );
        TwelveDataClient.QuoteBatchOutcome badOutcome = fourXxClient.fetchLatestQuotesWithOutcome(List.of("NVDA"));
        assertThat(fourXxAttempts.get()).isEqualTo(1);
        assertThat(badOutcome.failureReason()).isEqualTo("HTTP_400");
        assertThat(badOutcome.creditsUsed()).isEqualTo(1); // Response was received

        // 2. Connect timeouts on all attempts -> 0 budget credits consumed!
        AtomicInteger timeoutAttempts = new AtomicInteger(0);
        TwelveDataClient timeoutClient = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                Clock.fixed(Instant.parse("2026-12-03T10:00:00Z"), ZoneOffset.UTC),
                req -> {
                    timeoutAttempts.incrementAndGet();
                    throw new HttpConnectTimeoutException("timed out");
                },
                ms -> {}
        );
        TwelveDataClient.QuoteBatchOutcome timeoutOutcome = timeoutClient.fetchLatestQuotesWithOutcome(List.of("NVDA", "EUR/USD"));
        assertThat(timeoutAttempts.get()).isEqualTo(3);
        assertThat(timeoutOutcome.creditsUsed()).isZero();
        assertThat(timeoutOutcome.retryBatchNextCycle()).isTrue();
        assertThat(timeoutOutcome.failureReason()).isEqualTo("HttpConnectTimeoutException");
        assertThat(timeoutClient.getMinuteCreditsUsed()).isZero();
        assertThat(timeoutClient.getDailyCreditsUsed()).isZero();
    }

    @Test
    void circuitBreakerOpensAfterConsecutiveFailuresAndRecoversViaHalfOpen() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-03T10:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("secret-key");
        props.getMarketdata().getTwelveData().setMaxRetries(1);
        props.getMarketdata().getTwelveData().setCircuitBreakerFailureThreshold(2);
        props.getMarketdata().getTwelveData().setCircuitBreakerOpenSeconds(30L);

        AtomicInteger calls = new AtomicInteger(0);
        TwelveDataClient client = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                clock,
                req -> {
                    int n = calls.incrementAndGet();
                    if (n <= 2) {
                        throw new HttpConnectTimeoutException("timeout");
                    }
                    return mockResponse(200, "{\"close\":\"1.0850\",\"previous_close\":\"1.0840\"}");
                },
                ms -> {}
        );

        // Two consecutive failed calls trip circuit OPEN
        client.fetchLatestQuotesWithOutcome(List.of("EUR/USD"));
        assertThat(client.getCircuitState()).isEqualTo(TwelveDataClient.CircuitState.CLOSED);
        client.fetchLatestQuotesWithOutcome(List.of("EUR/USD"));
        assertThat(client.getCircuitState()).isEqualTo(TwelveDataClient.CircuitState.OPEN);

        // Call while OPEN is short-circuited without hitting HTTP or spending budget
        TwelveDataClient.QuoteBatchOutcome blocked = client.fetchLatestQuotesWithOutcome(List.of("EUR/USD"));
        assertThat(calls.get()).isEqualTo(2);
        assertThat(blocked.failureReason()).isEqualTo("CIRCUIT_OPEN");
        assertThat(blocked.creditsUsed()).isZero();
        assertThat(blocked.retryBatchNextCycle()).isTrue();

        // Advance clock past open window -> HALF_OPEN probe succeeds and closes circuit
        clock.advanceSeconds(Duration.ofSeconds(31).getSeconds());
        assertThat(client.getCircuitState()).isEqualTo(TwelveDataClient.CircuitState.HALF_OPEN);

        TwelveDataClient.QuoteBatchOutcome recovered = client.fetchLatestQuotesWithOutcome(List.of("EUR/USD"));
        assertThat(calls.get()).isEqualTo(3);
        assertThat(recovered.succeededCount()).isEqualTo(1);
        assertThat(client.getCircuitState()).isEqualTo(TwelveDataClient.CircuitState.CLOSED);
    }

    @Test
    void retriesSslHandshakeExceptionWithBackoffAndUsesZeroCreditsOnFailure() {
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("secret-key");
        props.getMarketdata().getTwelveData().setMaxRetries(3);
        props.getMarketdata().getTwelveData().setRetryBackoffMs(80L);
        props.getMarketdata().getTwelveData().setBudgetPerMinute(7);

        AtomicInteger attempts = new AtomicInteger(0);
        List<Long> sleeps = new ArrayList<>();
        TwelveDataClient client = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                Clock.fixed(Instant.parse("2026-12-03T10:00:00Z"), ZoneOffset.UTC),
                req -> {
                    int n = attempts.incrementAndGet();
                    if (n <= 2) {
                        throw new SSLHandshakeException("Remote host terminated the handshake");
                    }
                    return mockResponse(200, "{\"close\":\"1.0875\",\"previous_close\":\"1.0850\"}");
                },
                sleeps::add
        );

        TwelveDataClient.QuoteBatchOutcome outcome = client.fetchLatestQuotesWithOutcome(List.of("EUR/USD"));

        assertThat(attempts.get()).isEqualTo(3);
        assertThat(sleeps).hasSize(2);
        assertThat(outcome.succeededCount()).isEqualTo(1);
        // Only the 3rd attempt (which received HTTP 200) consumed 1 credit; TLS failures consumed 0
        assertThat(outcome.creditsUsed()).isEqualTo(1);
        assertThat(client.getMinuteCreditsUsed()).isEqualTo(1);

        // When all attempts fail with SSLHandshakeException -> 0 credits consumed
        AtomicInteger failCalls = new AtomicInteger(0);
        TwelveDataClient failingClient = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                Clock.fixed(Instant.parse("2026-12-03T10:00:00Z"), ZoneOffset.UTC),
                req -> {
                    failCalls.incrementAndGet();
                    throw new SSLHandshakeException("handshake failed");
                },
                ms -> {}
        );
        TwelveDataClient.QuoteBatchOutcome failed = failingClient.fetchLatestQuotesWithOutcome(List.of("NVDA", "AAPL"));
        assertThat(failCalls.get()).isEqualTo(3);
        assertThat(failed.failureReason()).isEqualTo("SSLHandshakeException");
        assertThat(failed.creditsUsed()).isZero();
        assertThat(failingClient.getMinuteCreditsUsed()).isZero();
    }

    @Test
    void negativeCacheStopsRepeatRequestsAndResetsAfterTtlOrAdminClear() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-03T10:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("secret-key");
        props.getMarketdata().getTwelveData().setBudgetPerMinute(10);
        props.getMarketdata().getTwelveData().setUnsupportedSymbolTtlSeconds(86_400L); // 24h

        TwelveDataSymbolRegistry registry = new TwelveDataSymbolRegistry(props, clock);
        AtomicInteger httpCalls = new AtomicInteger(0);
        TwelveDataClient client = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                registry,
                clock,
                req -> {
                    int call = httpCalls.incrementAndGet();
                    if (call == 1) {
                        return mockResponse(200, "{\"code\":404,\"message\":\"SPX is available starting with Grow plan\",\"status\":\"error\"}");
                    }
                    return mockResponse(200, "{\"close\":\"6050.00\",\"previous_close\":\"6020.00\"}");
                },
                ms -> {}
        );

        // 1st call: receives plan error -> caches SPX as UNSUPPORTED
        TwelveDataClient.QuoteBatchOutcome first = client.fetchLatestQuotesWithOutcome(List.of("SPX"));
        assertThat(httpCalls.get()).isEqualTo(1);
        assertThat(first.succeededCount()).isZero();
        assertThat(registry.isUnsupported("SPX")).isTrue();
        assertThat(client.getMinuteCreditsUsed()).isEqualTo(1);

        // 2nd & 3rd calls within 24h TTL: 0 HTTP calls, 0 additional credits spent
        TwelveDataClient.QuoteBatchOutcome cached = client.fetchLatestQuotesWithOutcome(List.of("SPX"));
        assertThat(httpCalls.get()).isEqualTo(1);
        assertThat(cached.creditsUsed()).isZero();
        assertThat(cached.failureReason()).isEqualTo("UNSUPPORTED_CACHED");
        assertThat(client.getMinuteCreditsUsed()).isEqualTo(1);

        // Advance past 24h TTL -> negative cache expires and re-probes
        clock.advanceSeconds(86_401L);
        assertThat(registry.isUnsupported("SPX")).isFalse();
        TwelveDataClient.QuoteBatchOutcome afterTtl = client.fetchLatestQuotesWithOutcome(List.of("SPX"));
        assertThat(httpCalls.get()).isEqualTo(2);
        assertThat(afterTtl.succeededCount()).isEqualTo(1);
        assertThat(registry.isSupported("SPX")).isTrue();

        // Admin clear resets manually cached entries immediately
        registry.markUnsupported("WTI", "NO_DATA");
        assertThat(registry.isUnsupported("WTI")).isTrue();
        assertThat(registry.clearAllUnsupported()).isEqualTo(1);
        assertThat(registry.isUnsupported("WTI")).isFalse();
    }

    @Test
    void batchWithOneUnsupportedSymbolStillReturnsOtherSymbols() {
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("secret-key");
        props.getMarketdata().getTwelveData().setBudgetPerMinute(20);
        Clock clock = Clock.fixed(Instant.parse("2026-12-03T10:00:00Z"), ZoneOffset.UTC);

        // Case A: Per-symbol error node inside a batch response
        TwelveDataSymbolRegistry registryA = new TwelveDataSymbolRegistry(props, clock);
        TwelveDataClient clientA = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                registryA,
                clock,
                req -> mockResponse(200, """
                        {
                          "NVDA": {"close":"156.60","previous_close":"154.00","volume":"1000"},
                          "SPX": {"code":404,"message":"SPX is not available with your plan","status":"error"},
                          "EUR/USD": {"close":"1.0865","previous_close":"1.0840"}
                        }
                        """),
                ms -> {}
        );

        TwelveDataClient.QuoteBatchOutcome outcomeA = clientA.fetchLatestQuotesWithOutcome(List.of("NVDA", "SPX", "EUR/USD"));
        assertThat(outcomeA.quotes()).containsOnlyKeys("NVDA", "EUR/USD");
        assertThat(registryA.isSupported("NVDA")).isTrue();
        assertThat(registryA.isSupported("EUR/USD")).isTrue();
        assertThat(registryA.isUnsupported("SPX")).isTrue();

        // Case B: Top-level batch error when one symbol is restricted -> client isolates symbols individually
        TwelveDataSymbolRegistry registryB = new TwelveDataSymbolRegistry(props, clock);
        TwelveDataClient clientB = new TwelveDataClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                registryB,
                clock,
                req -> {
                    String query = req.uri().getRawQuery();
                    if (query.contains("%2C") || query.contains(",")) {
                        return mockResponse(200, "{\"code\":403,\"message\":\"One or more symbols not available on your plan\",\"status\":\"error\"}");
                    }
                    if (query.contains("SPX")) {
                        return mockResponse(200, "{\"code\":403,\"message\":\"SPX not available on your plan\",\"status\":\"error\"}");
                    }
                    if (query.contains("NVDA")) {
                        return mockResponse(200, "{\"close\":\"156.60\",\"previous_close\":\"154.00\"}");
                    }
                    return mockResponse(200, "{\"close\":\"1.0865\",\"previous_close\":\"1.0840\"}");
                },
                ms -> {}
        );

        TwelveDataClient.QuoteBatchOutcome outcomeB = clientB.fetchLatestQuotesWithOutcome(List.of("NVDA", "SPX", "EUR/USD"));
        assertThat(outcomeB.quotes()).containsOnlyKeys("NVDA", "EUR/USD");
        assertThat(registryB.isUnsupported("SPX")).isTrue();
        assertThat(registryB.isSupported("NVDA")).isTrue();
        assertThat(registryB.isSupported("EUR/USD")).isTrue();
    }
}
