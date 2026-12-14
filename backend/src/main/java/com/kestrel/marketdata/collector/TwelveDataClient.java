package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.ApiKeyValidator;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.util.AssetClass;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.SymbolEntity;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import javax.net.ssl.SSLException;
import javax.net.ssl.SSLHandshakeException;
import java.io.IOException;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.URI;
import java.net.URLEncoder;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpConnectTimeoutException;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.Semaphore;
import java.util.concurrent.ThreadLocalRandom;

/**
 * Resilient, rate-limited REST client for Twelve Data ({@code /time_series}, {@code /quote}, and {@code /price})
 * covering Stocks, Forex, Indices, and Commodities.
 * <ul>
 *   <li>Delegates provider-level health (auth failures, rate limits, outages, recovery checks) to
 *       {@link MarketDataProviderHealthRegistry}, strictly separated from per-symbol support in
 *       {@link TwelveDataSymbolRegistry}.</li>
 *   <li>Differentiates HTTP 401 auth errors, account-level HTTP 403 permission errors, symbol-specific
 *       restrictions, HTTP 429 rate limits, HTTP 5xx server errors, and connect/read/DNS/TLS timeouts.</li>
 *   <li>Retries transient connect/read/DNS/TLS timeouts and HTTP 5xx with exponential backoff + jitter;
 *       never retries 4xx or authentication failures; charges credits only when authenticated responses arrive.</li>
 *   <li>Bounds concurrent outbound requests via a semaphore and never logs API keys or full credentialed URLs.</li>
 * </ul>
 */
@Slf4j
@Component
public class TwelveDataClient implements MarketDataQuoteClient {

    public enum CircuitState {
        CLOSED,
        OPEN,
        HALF_OPEN
    }

    public enum ErrorCategory {
        NONE,
        CONFIG_ERROR,
        AUTHENTICATION_FAILED,
        ACCOUNT_PERMISSION_DENIED,
        SYMBOL_UNSUPPORTED,
        RATE_LIMITED,
        PROVIDER_PAUSED,
        BUDGET_EXHAUSTED,
        TRANSIENT_NETWORK,
        TRANSIENT_SERVER,
        CLIENT_ERROR,
        PARSE_ERROR
    }

    public record QuoteSnapshot(
            BigDecimal price,
            BigDecimal previousClose,
            BigDecimal volume,
            Instant providerTimestamp
    ) {
        public QuoteSnapshot(BigDecimal price, BigDecimal previousClose, BigDecimal volume) {
            this(price, previousClose, volume, null);
        }
    }

    public record QuoteBatchOutcome(
            Map<String, QuoteSnapshot> quotes,
            int requestedCount,
            int succeededCount,
            int failedCount,
            String failureReason,
            int creditsUsed,
            boolean retryBatchNextCycle,
            ErrorCategory errorCategory,
            Integer httpStatus,
            int missingCount,
            int invalidCount,
            ProviderHealthState providerHealthState
    ) {
        /** Backward-compatible 7-arg constructor preserved for existing callers and tests. */
        public QuoteBatchOutcome(
                Map<String, QuoteSnapshot> quotes,
                int requestedCount,
                int succeededCount,
                int failedCount,
                String failureReason,
                int creditsUsed,
                boolean retryBatchNextCycle) {
            this(
                    quotes,
                    requestedCount,
                    succeededCount,
                    failedCount,
                    failureReason,
                    creditsUsed,
                    retryBatchNextCycle,
                    "OK".equals(failureReason) ? ErrorCategory.NONE : ErrorCategory.CLIENT_ERROR,
                    null,
                    0,
                    0,
                    ProviderHealthState.HEALTHY
            );
        }
    }

    public record CandleFetchOutcome(
            List<CandleBatchWriter.CandleRow> candles,
            boolean providerReachable,
            String failureReason,
            int creditsUsed,
            ErrorCategory errorCategory,
            Integer httpStatus
    ) {
        public CandleFetchOutcome(
                List<CandleBatchWriter.CandleRow> candles,
                boolean providerReachable,
                String failureReason,
                int creditsUsed) {
            this(
                    candles,
                    providerReachable,
                    failureReason,
                    creditsUsed,
                    "OK".equals(failureReason) ? ErrorCategory.NONE : ErrorCategory.CLIENT_ERROR,
                    null
            );
        }
    }

    @FunctionalInterface
    interface HttpSender {
        HttpResponse<String> send(HttpRequest request) throws IOException, InterruptedException;
    }

    @FunctionalInterface
    interface BackoffSleeper {
        void sleep(long millis) throws InterruptedException;
    }

    private record HttpCallResult(
            boolean ok,
            int statusCode,
            String body,
            String failureReason,
            ErrorCategory errorCategory,
            int creditsUsed,
            boolean transientFailure,
            Duration retryAfterHint
    ) {
    }

    record ApiErrorClassification(
            String code,
            String message,
            ErrorCategory category,
            boolean symbolSpecific,
            boolean transientError
    ) {
    }

    private record QuoteParseReport(
            Map<String, QuoteSnapshot> quotes,
            int missingCount,
            int invalidCount,
            ErrorCategory batchLevelError,
            String batchErrorReason
    ) {
    }

    private static final DateTimeFormatter DATETIME_FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");
    private static final DateTimeFormatter DATE_FMT = DateTimeFormatter.ISO_LOCAL_DATE;

    private final KestrelProperties properties;
    private final ObjectMapper objectMapper;
    private final TwelveDataSymbolRegistry symbolRegistry;
    private final MarketDataProviderHealthRegistry healthRegistry;
    private final ProviderSymbolMapper symbolMapper;
    private final HttpClient httpClient;
    private final HttpSender httpSender;
    private final BackoffSleeper backoffSleeper;
    private final Clock clock;
    private final Semaphore concurrencyLimiter;

    private final Deque<Instant> minuteCredits = new ArrayDeque<>();
    private LocalDate budgetDay;
    private int dailyCreditsUsed = 0;

    @Autowired
    public TwelveDataClient(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            ObjectProvider<TwelveDataSymbolRegistry> symbolRegistryProvider,
            ObjectProvider<MarketDataProviderHealthRegistry> healthRegistryProvider,
            ObjectProvider<ProviderSymbolMapper> symbolMapperProvider) {
        this(
                properties,
                objectMapper,
                symbolRegistryProvider != null ? symbolRegistryProvider.getIfAvailable() : null,
                healthRegistryProvider != null ? healthRegistryProvider.getIfAvailable() : null,
                symbolMapperProvider != null ? symbolMapperProvider.getIfAvailable() : null,
                Clock.systemUTC(),
                null,
                Thread::sleep
        );
    }

    TwelveDataClient(KestrelProperties properties, ObjectMapper objectMapper, Clock clock) {
        this(properties, objectMapper, new TwelveDataSymbolRegistry(properties, clock),
                new MarketDataProviderHealthRegistry(clock), new DefaultProviderSymbolMapper(properties),
                clock, null, Thread::sleep);
    }

    TwelveDataClient(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            Clock clock,
            HttpSender customSender,
            BackoffSleeper backoffSleeper) {
        this(properties, objectMapper, new TwelveDataSymbolRegistry(properties, clock),
                new MarketDataProviderHealthRegistry(clock), new DefaultProviderSymbolMapper(properties),
                clock, customSender, backoffSleeper);
    }

    TwelveDataClient(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            TwelveDataSymbolRegistry symbolRegistry,
            Clock clock,
            HttpSender customSender,
            BackoffSleeper backoffSleeper) {
        this(properties, objectMapper, symbolRegistry,
                new MarketDataProviderHealthRegistry(clock), new DefaultProviderSymbolMapper(properties),
                clock, customSender, backoffSleeper);
    }

    TwelveDataClient(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            TwelveDataSymbolRegistry symbolRegistry,
            MarketDataProviderHealthRegistry healthRegistry,
            ProviderSymbolMapper symbolMapper,
            Clock clock,
            HttpSender customSender,
            BackoffSleeper backoffSleeper) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.clock = clock != null ? clock : Clock.systemUTC();
        this.symbolRegistry = symbolRegistry != null ? symbolRegistry : new TwelveDataSymbolRegistry(properties, this.clock);
        this.healthRegistry = healthRegistry != null ? healthRegistry : new MarketDataProviderHealthRegistry(this.clock);
        this.symbolMapper = symbolMapper != null ? symbolMapper : new DefaultProviderSymbolMapper(properties);
        this.budgetDay = LocalDate.now(this.clock);

        KestrelProperties.TwelveData tdCfg = properties.getMarketdata().getTwelveData();
        int connectTimeout = Math.max(1000, tdCfg.getConnectTimeoutMs());
        int maxConcurrency = Math.max(1, tdCfg.getMaxConcurrentRequests());
        this.concurrencyLimiter = new Semaphore(maxConcurrency, true);
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(connectTimeout))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
        this.httpSender = customSender != null
                ? customSender
                : req -> this.httpClient.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        this.backoffSleeper = backoffSleeper != null ? backoffSleeper : Thread::sleep;
    }

    @Override
    public String providerName() {
        return MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA;
    }

    @Override
    public boolean supportsAssetClass(AssetClass assetClass) {
        return assetClass != null && assetClass != AssetClass.CRYPTO;
    }

    @Override
    public boolean isConfigured() {
        ApiKeyValidator.ValidationResult validation = validateConfiguredKey();
        if (!validation.valid()) {
            ProviderHealthSnapshot current = healthRegistry.getSnapshot(providerName());
            if (current.status() != ProviderHealthState.DISABLED) {
                healthRegistry.markDisabled(providerName(), validation.issueCode(), validation.diagnostic());
            }
            return false;
        }
        // If previously marked DISABLED due to missing/malformed key and key is now valid, re-enable
        if (healthRegistry.getSnapshot(providerName()).status() == ProviderHealthState.DISABLED) {
            healthRegistry.resetProvider(providerName());
        }
        return true;
    }

    public ApiKeyValidator.ValidationResult validateConfiguredKey() {
        return ApiKeyValidator.validateApiKey(
                "TWELVE_DATA_API_KEY",
                properties.getMarketdata().getTwelveData().getApiKey()
        );
    }

    public TwelveDataSymbolRegistry getSymbolRegistry() {
        return symbolRegistry;
    }

    public MarketDataProviderHealthRegistry getHealthRegistry() {
        return healthRegistry;
    }

    public ProviderSymbolMapper getSymbolMapper() {
        return symbolMapper;
    }

    @Override
    public ProviderHealthSnapshot getHealthSnapshot() {
        return healthRegistry.getSnapshot(providerName());
    }

    public boolean isSymbolUnsupported(String kestrelSymbol) {
        return symbolRegistry.isUnsupported(kestrelSymbol);
    }

    public String mapToProviderSymbol(String kestrelSymbol) {
        return symbolMapper.toProviderSymbol(providerName(), kestrelSymbol);
    }

    public static String toTwelveDataSymbol(String kestrelSymbol) {
        if (kestrelSymbol == null) {
            return "";
        }
        String normalized = kestrelSymbol.trim().toUpperCase(Locale.ROOT);
        return DefaultProviderSymbolMapper.DEFAULT_TWELVE_DATA_ALIASES.getOrDefault(normalized, normalized);
    }

    public static String toTwelveDataInterval(Timeframe timeframe) {
        return switch (timeframe) {
            case M1 -> "1min";
            case M5 -> "5min";
            case M15 -> "15min";
            case M30 -> "30min";
            case H1 -> "1h";
            case H4 -> "4h";
            case D1 -> "1day";
            case W1 -> "1week";
            case MO1 -> "1month";
        };
    }

    public synchronized boolean hasAvailableCredits(int credits) {
        if (credits <= 0) {
            return true;
        }
        pruneBudgetWindow(clock.instant());
        int maxPerMin = Math.max(1, properties.getMarketdata().getTwelveData().getBudgetPerMinute());
        int maxPerDay = Math.max(1, properties.getMarketdata().getTwelveData().getBudgetPerDay());
        return minuteCredits.size() + credits <= maxPerMin && dailyCreditsUsed + credits <= maxPerDay;
    }

    public synchronized boolean tryConsumeCredits(int credits) {
        if (!hasAvailableCredits(credits)) {
            return false;
        }
        recordCreditsUsed(credits);
        return true;
    }

    synchronized void recordCreditsUsed(int credits) {
        if (credits <= 0) {
            return;
        }
        Instant now = clock.instant();
        pruneBudgetWindow(now);
        for (int i = 0; i < credits; i++) {
            minuteCredits.addLast(now);
        }
        dailyCreditsUsed += credits;
    }

    public synchronized int getMinuteCreditsUsed() {
        pruneBudgetWindow(clock.instant());
        return minuteCredits.size();
    }

    public synchronized int getDailyCreditsUsed() {
        pruneBudgetWindow(clock.instant());
        return dailyCreditsUsed;
    }

    /**
     * Backward-compatible circuit state projection derived from {@link MarketDataProviderHealthRegistry}.
     */
    public CircuitState getCircuitState() {
        ProviderHealthSnapshot snap = healthRegistry.getSnapshot(providerName());
        return switch (snap.status()) {
            case HEALTHY, DEGRADED -> CircuitState.CLOSED;
            case DISABLED -> CircuitState.OPEN;
            case AUTHENTICATION_FAILED, RATE_LIMITED, TEMPORARILY_UNAVAILABLE, ERROR -> {
                if (snap.nextRetryAt() == null || !clock.instant().isBefore(snap.nextRetryAt())) {
                    yield CircuitState.HALF_OPEN;
                }
                yield CircuitState.OPEN;
            }
        };
    }

    private void pruneBudgetWindow(Instant now) {
        LocalDate today = now.atZone(ZoneOffset.UTC).toLocalDate();
        if (!today.equals(budgetDay)) {
            budgetDay = today;
            dailyCreditsUsed = 0;
        }
        Instant oneMinuteAgo = now.minusSeconds(60);
        while (!minuteCredits.isEmpty() && minuteCredits.peekFirst().isBefore(oneMinuteAgo)) {
            minuteCredits.pollFirst();
        }
    }

    /**
     * Fetches historical OHLCV candles from Twelve Data {@code /time_series}.
     */
    public List<CandleBatchWriter.CandleRow> fetchCandles(SymbolEntity symbol, Timeframe timeframe, int limit) {
        return fetchCandlesWithOutcome(symbol, timeframe, limit).candles();
    }

    public CandleFetchOutcome fetchCandlesWithOutcome(SymbolEntity symbol, Timeframe timeframe, int limit) {
        return fetchCandlesBeforeWithOutcome(symbol, timeframe, limit, null);
    }

    public CandleFetchOutcome fetchCandlesBeforeWithOutcome(
            SymbolEntity symbol,
            Timeframe timeframe,
            int limit,
            Instant endDateUtc) {
        if (!isConfigured() || symbol == null || timeframe == null) {
            return new CandleFetchOutcome(List.of(), false, "NOT_CONFIGURED", 0, ErrorCategory.CONFIG_ERROR, null);
        }

        String normalized = symbol.getSymbol().trim().toUpperCase(Locale.ROOT);
        if (symbolRegistry.isUnsupported(normalized)) {
            return new CandleFetchOutcome(List.of(), true, "UNSUPPORTED_SYMBOL", 0, ErrorCategory.SYMBOL_UNSUPPORTED, null);
        }

        String tdSymbol = mapToProviderSymbol(normalized);
        String interval = toTwelveDataInterval(timeframe);
        int maxAllowed = (endDateUtc != null || limit > 500) ? 2500 : 500;
        int outputSize = Math.max(10, Math.min(limit, maxAllowed));
        String baseUrl = trimTrailingSlash(properties.getMarketdata().getTwelveData().getBaseUrl());
        StringBuilder uriBuilder = new StringBuilder(baseUrl)
                .append("/time_series?symbol=")
                .append(URLEncoder.encode(tdSymbol, StandardCharsets.UTF_8))
                .append("&interval=")
                .append(URLEncoder.encode(interval, StandardCharsets.UTF_8))
                .append("&outputsize=")
                .append(outputSize)
                .append("&timezone=UTC&order=asc");
        if (endDateUtc != null) {
            String formattedEnd = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")
                    .withZone(ZoneOffset.UTC)
                    .format(endDateUtc);
            uriBuilder.append("&end_date=")
                    .append(URLEncoder.encode(formattedEnd, StandardCharsets.UTF_8));
        }
        URI uri = URI.create(uriBuilder.toString());

        HttpCallResult call = executeWithRetry("/time_series", uri, 1, normalized);
        if (!call.ok()) {
            if (call.errorCategory() == ErrorCategory.SYMBOL_UNSUPPORTED) {
                symbolRegistry.markUnsupported(normalized, call.failureReason());
            }
            boolean providerReachable = call.errorCategory() == ErrorCategory.SYMBOL_UNSUPPORTED
                    || call.errorCategory() == ErrorCategory.CLIENT_ERROR;
            return new CandleFetchOutcome(
                    List.of(),
                    providerReachable,
                    call.failureReason(),
                    call.creditsUsed(),
                    call.errorCategory(),
                    call.statusCode() > 0 ? call.statusCode() : null
            );
        }

        ApiErrorClassification apiErr = classifyApiErrorBody(call.body(), 200);
        if (apiErr != null) {
            applyProviderHealthForApiError(apiErr, 200, null);
            if (apiErr.category() == ErrorCategory.SYMBOL_UNSUPPORTED && apiErr.symbolSpecific()) {
                symbolRegistry.markUnsupported(normalized, "API_" + apiErr.code());
            }
            boolean providerReachable = apiErr.category() == ErrorCategory.SYMBOL_UNSUPPORTED
                    || apiErr.category() == ErrorCategory.CLIENT_ERROR;
            return new CandleFetchOutcome(
                    List.of(),
                    providerReachable,
                    "API_" + apiErr.code(),
                    call.creditsUsed(),
                    apiErr.category(),
                    200
            );
        }

        healthRegistry.recordSuccess(providerName(), call.statusCode());
        List<CandleBatchWriter.CandleRow> rows = parseTimeSeriesJson(
                call.body(), symbol.getId(), symbol.getPriceScale(), timeframe, normalized);
        if (rows.isEmpty()) {
            symbolRegistry.markUnsupported(normalized, "NO_DATA");
            return new CandleFetchOutcome(List.of(), true, "NO_DATA", call.creditsUsed(), ErrorCategory.SYMBOL_UNSUPPORTED, 200);
        }
        symbolRegistry.markSupported(normalized);
        return new CandleFetchOutcome(rows, true, "OK", call.creditsUsed(), ErrorCategory.NONE, 200);
    }

    @Override
    public Map<String, QuoteSnapshot> fetchLatestQuotes(List<String> kestrelSymbols) {
        return fetchLatestQuotesWithOutcome(kestrelSymbols).quotes();
    }

    public QuoteBatchOutcome fetchLatestQuotesWithOutcome(List<String> kestrelSymbols) {
        if (!isConfigured()) {
            ProviderHealthSnapshot snap = healthRegistry.getSnapshot(providerName());
            return new QuoteBatchOutcome(
                    Map.of(), 0, 0, 0, "NOT_CONFIGURED", 0, false,
                    ErrorCategory.CONFIG_ERROR, null, 0, 0, snap.status());
        }
        if (kestrelSymbols == null || kestrelSymbols.isEmpty()) {
            return new QuoteBatchOutcome(
                    Map.of(), 0, 0, 0, "EMPTY_BATCH", 0, false,
                    ErrorCategory.NONE, null, 0, 0, healthRegistry.getSnapshot(providerName()).status());
        }
        List<String> unique = kestrelSymbols.stream()
                .filter(s -> s != null && !s.isBlank())
                .map(s -> s.trim().toUpperCase(Locale.ROOT))
                .distinct()
                .toList();
        if (unique.isEmpty()) {
            return new QuoteBatchOutcome(
                    Map.of(), 0, 0, 0, "EMPTY_BATCH", 0, false,
                    ErrorCategory.NONE, null, 0, 0, healthRegistry.getSnapshot(providerName()).status());
        }

        // Skip any symbols already cached as UNSUPPORTED (0 credits spent)
        List<String> eligible = unique.stream()
                .filter(sym -> !symbolRegistry.isUnsupported(sym))
                .toList();
        if (eligible.isEmpty()) {
            return new QuoteBatchOutcome(
                    Map.of(), unique.size(), 0, unique.size(), "UNSUPPORTED_CACHED", 0, false,
                    ErrorCategory.SYMBOL_UNSUPPORTED, null, unique.size(), 0,
                    healthRegistry.getSnapshot(providerName()).status());
        }

        Map<String, String> tdToKestrel = new LinkedHashMap<>();
        for (String ks : eligible) {
            tdToKestrel.put(mapToProviderSymbol(ks), ks);
        }

        String csv = String.join(",", tdToKestrel.keySet());
        String baseUrl = trimTrailingSlash(properties.getMarketdata().getTwelveData().getBaseUrl());
        URI uri = URI.create(baseUrl + "/quote?symbol=" + URLEncoder.encode(csv, StandardCharsets.UTF_8));

        HttpCallResult call = executeWithRetry("/quote", uri, eligible.size(), String.join(",", eligible));
        if (!call.ok()) {
            if (call.errorCategory() == ErrorCategory.SYMBOL_UNSUPPORTED) {
                if (eligible.size() == 1) {
                    symbolRegistry.markUnsupported(eligible.get(0), call.failureReason());
                } else {
                    return isolateBatchSymbolsIndividually(eligible, unique.size(), call.creditsUsed());
                }
            }
            ProviderHealthSnapshot snap = healthRegistry.getSnapshot(providerName());
            return new QuoteBatchOutcome(
                    Map.of(),
                    unique.size(),
                    0,
                    unique.size(),
                    call.failureReason(),
                    call.creditsUsed(),
                    call.transientFailure(),
                    call.errorCategory(),
                    call.statusCode() > 0 ? call.statusCode() : null,
                    0,
                    0,
                    snap.status()
            );
        }

        ApiErrorClassification topError = classifyApiErrorBody(call.body(), 200);
        if (topError != null) {
            applyProviderHealthForApiError(topError, 200, null);
            if (topError.category() == ErrorCategory.SYMBOL_UNSUPPORTED && topError.symbolSpecific()) {
                if (eligible.size() == 1) {
                    symbolRegistry.markUnsupported(eligible.get(0), "API_" + topError.code());
                } else {
                    return isolateBatchSymbolsIndividually(eligible, unique.size(), call.creditsUsed());
                }
            }
            ProviderHealthSnapshot snap = healthRegistry.getSnapshot(providerName());
            boolean retryNext = topError.transientError() || topError.category() == ErrorCategory.RATE_LIMITED;
            return new QuoteBatchOutcome(
                    Map.of(),
                    unique.size(),
                    0,
                    unique.size(),
                    "API_" + topError.code(),
                    call.creditsUsed(),
                    retryNext,
                    topError.category(),
                    200,
                    0,
                    0,
                    snap.status()
            );
        }

        QuoteParseReport report = parseQuoteJsonAndUpdateRegistry(call.body(), tdToKestrel);
        if (report.batchLevelError() == ErrorCategory.AUTHENTICATION_FAILED
                || report.batchLevelError() == ErrorCategory.ACCOUNT_PERMISSION_DENIED) {
            healthRegistry.recordAuthenticationFailure(
                    providerName(),
                    200,
                    report.batchLevelError().name(),
                    "Provider returned authentication/account error inside batch payload",
                    authCooldown()
            );
        } else if (report.batchLevelError() == ErrorCategory.RATE_LIMITED) {
            healthRegistry.recordRateLimited(
                    providerName(),
                    200,
                    "Provider returned rate-limit error inside batch payload",
                    rateLimitCooldown(null)
            );
        } else {
            healthRegistry.recordSuccess(providerName(), call.statusCode());
        }

        int succeeded = report.quotes().size();
        int failed = Math.max(0, unique.size() - succeeded);
        String reason = failed == 0
                ? "OK"
                : (report.batchErrorReason() != null
                        ? report.batchErrorReason()
                        : (succeeded == 0 ? "UNSUPPORTED_OR_NO_DATA" : "PARTIAL_BATCH"));
        ErrorCategory category = failed == 0
                ? ErrorCategory.NONE
                : (report.batchLevelError() != null ? report.batchLevelError() : ErrorCategory.SYMBOL_UNSUPPORTED);
        boolean retryNext = category == ErrorCategory.RATE_LIMITED || category == ErrorCategory.TRANSIENT_SERVER;

        return new QuoteBatchOutcome(
                report.quotes(),
                unique.size(),
                succeeded,
                failed,
                reason,
                call.creditsUsed(),
                retryNext,
                category,
                200,
                report.missingCount(),
                report.invalidCount(),
                healthRegistry.getSnapshot(providerName()).status()
        );
    }

    /**
     * When a multi-symbol batch receives a genuine symbol-specific error at top level, probes each
     * symbol individually so one unsupported symbol cannot hide valid symbols in the same batch.
     * Stops immediately if provider authentication or rate-limit failure occurs mid-isolation.
     */
    private QuoteBatchOutcome isolateBatchSymbolsIndividually(
            List<String> eligible,
            int originalRequestedCount,
            int priorCreditsUsed) {
        Map<String, QuoteSnapshot> combined = new LinkedHashMap<>();
        int totalCredits = priorCreditsUsed;
        int totalMissing = 0;
        int totalInvalid = 0;
        boolean anyTransientFailure = false;
        String lastFailure = "OK";
        ErrorCategory lastCategory = ErrorCategory.NONE;

        for (String sym : eligible) {
            if (!healthRegistry.isRequestAllowed(providerName())) {
                break;
            }
            QuoteBatchOutcome single = fetchLatestQuotesWithOutcome(List.of(sym));
            totalCredits += single.creditsUsed();
            totalMissing += single.missingCount();
            totalInvalid += single.invalidCount();
            combined.putAll(single.quotes());
            if (single.errorCategory() == ErrorCategory.AUTHENTICATION_FAILED
                    || single.errorCategory() == ErrorCategory.ACCOUNT_PERMISSION_DENIED
                    || single.errorCategory() == ErrorCategory.RATE_LIMITED) {
                lastFailure = single.failureReason();
                lastCategory = single.errorCategory();
                break;
            }
            if (single.retryBatchNextCycle()) {
                anyTransientFailure = true;
                lastFailure = single.failureReason();
                lastCategory = single.errorCategory();
            } else if (single.succeededCount() == 0) {
                lastFailure = single.failureReason();
                lastCategory = single.errorCategory();
            }
        }

        int succeeded = combined.size();
        int failed = Math.max(0, originalRequestedCount - succeeded);
        String reason = succeeded > 0 && failed > 0 ? "PARTIAL_BATCH_ISOLATED" : (succeeded > 0 ? "OK" : lastFailure);
        return new QuoteBatchOutcome(
                combined,
                originalRequestedCount,
                succeeded,
                failed,
                reason,
                totalCredits,
                anyTransientFailure && succeeded == 0,
                failed == 0 ? ErrorCategory.NONE : lastCategory,
                200,
                totalMissing,
                totalInvalid,
                healthRegistry.getSnapshot(providerName()).status()
        );
    }

    public Map<String, BigDecimal> fetchLatestPrices(List<String> kestrelSymbols) {
        if (!isConfigured() || kestrelSymbols == null || kestrelSymbols.isEmpty()) {
            return Map.of();
        }
        List<String> unique = kestrelSymbols.stream()
                .filter(s -> s != null && !s.isBlank())
                .map(s -> s.trim().toUpperCase(Locale.ROOT))
                .distinct()
                .filter(sym -> !symbolRegistry.isUnsupported(sym))
                .toList();
        if (unique.isEmpty()) {
            return Map.of();
        }

        Map<String, String> tdToKestrel = new LinkedHashMap<>();
        for (String ks : unique) {
            tdToKestrel.put(mapToProviderSymbol(ks), ks);
        }

        String csv = String.join(",", tdToKestrel.keySet());
        String baseUrl = trimTrailingSlash(properties.getMarketdata().getTwelveData().getBaseUrl());
        URI uri = URI.create(baseUrl + "/price?symbol=" + URLEncoder.encode(csv, StandardCharsets.UTF_8));

        HttpCallResult call = executeWithRetry("/price", uri, unique.size(), String.join(",", unique));
        if (!call.ok()) {
            return Map.of();
        }
        ApiErrorClassification err = classifyApiErrorBody(call.body(), 200);
        if (err != null) {
            applyProviderHealthForApiError(err, 200, null);
            return Map.of();
        }
        healthRegistry.recordSuccess(providerName(), call.statusCode());
        return parsePriceJson(call.body(), tdToKestrel);
    }

    private HttpCallResult executeWithRetry(String endpointPath, URI uri, int creditsRequired, String contextLabel) {
        ApiKeyValidator.ValidationResult keyValidation = validateConfiguredKey();
        if (!keyValidation.valid()) {
            healthRegistry.markDisabled(providerName(), keyValidation.issueCode(), keyValidation.diagnostic());
            log.warn("Provider call skipped: provider={} endpoint={} symbol={} errorCategory=CONFIG_ERROR providerHealth=DISABLED detail={}",
                    providerName(), endpointPath, contextLabel, keyValidation.diagnostic());
            return new HttpCallResult(false, 0, null, keyValidation.issueCode(), ErrorCategory.CONFIG_ERROR, 0, false, null);
        }

        if (!healthRegistry.tryAcquireRequestPermit(providerName())) {
            ProviderHealthSnapshot snap = healthRegistry.getSnapshot(providerName());
            String reason = switch (snap.status()) {
                case AUTHENTICATION_FAILED -> "PROVIDER_AUTH_FAILED";
                case RATE_LIMITED -> "PROVIDER_RATE_LIMITED";
                case DISABLED -> "PROVIDER_DISABLED";
                default -> "CIRCUIT_OPEN";
            };
            boolean retryNext = snap.status() == ProviderHealthState.TEMPORARILY_UNAVAILABLE
                    || snap.status() == ProviderHealthState.RATE_LIMITED;
            log.debug("Provider call skipped: provider={} endpoint={} symbol={} providerHealth={} nextRetryAt={} errorCategory={}",
                    providerName(), endpointPath, contextLabel, snap.status(), snap.nextRetryAt(), snap.errorCategory());
            return new HttpCallResult(false, 0, null, reason, ErrorCategory.PROVIDER_PAUSED, 0, retryNext, null);
        }

        if (!hasAvailableCredits(creditsRequired)) {
            healthRegistry.releaseRecoveryProbeIfAborted(providerName());
            log.debug("Provider call skipped: provider={} endpoint={} symbol={} errorCategory=BUDGET_EXHAUSTED",
                    providerName(), endpointPath, contextLabel);
            return new HttpCallResult(false, 0, null, "BUDGET_EXHAUSTED", ErrorCategory.BUDGET_EXHAUSTED, 0, true, null);
        }

        KestrelProperties.TwelveData cfg = properties.getMarketdata().getTwelveData();
        int maxRetries = Math.max(1, cfg.getMaxRetries());
        long baseBackoffMs = Math.max(50L, cfg.getRetryBackoffMs());
        int readTimeoutMs = Math.max(2000, cfg.getReadTimeoutMs());
        String apiKey = keyValidation.sanitizedValue();

        boolean permitAcquired = false;
        try {
            concurrencyLimiter.acquire();
            permitAcquired = true;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            healthRegistry.releaseRecoveryProbeIfAborted(providerName());
            return new HttpCallResult(false, 0, null, "INTERRUPTED", ErrorCategory.TRANSIENT_NETWORK, 0, true, null);
        }

        int totalCreditsUsed = 0;
        String lastReason = "UNKNOWN_ERROR";
        ErrorCategory lastCategory = ErrorCategory.TRANSIENT_NETWORK;
        int lastHttpStatus = 0;
        boolean healthRecorded = false;

        try {
            for (int attempt = 1; attempt <= maxRetries; attempt++) {
                if (attempt > 1 && !hasAvailableCredits(creditsRequired)) {
                    healthRegistry.releaseRecoveryProbeIfAborted(providerName());
                    return new HttpCallResult(false, 0, null, "BUDGET_EXHAUSTED",
                            ErrorCategory.BUDGET_EXHAUSTED, totalCreditsUsed, true, null);
                }

                HttpRequest request = HttpRequest.newBuilder(uri)
                        .timeout(Duration.ofMillis(readTimeoutMs))
                        .header("Accept", "application/json")
                        .header("Authorization", "apikey " + apiKey)
                        .GET()
                        .build();

                try {
                    HttpResponse<String> response = httpSender.send(request);
                    int status = response.statusCode();
                    String body = response.body();
                    lastHttpStatus = status;

                    if (status == 200) {
                        recordCreditsUsed(creditsRequired);
                        totalCreditsUsed += creditsRequired;
                        // Defer healthRegistry.recordSuccess until caller checks for JSON status=error
                        healthRecorded = true;
                        return new HttpCallResult(true, status, body, "OK", ErrorCategory.NONE, totalCreditsUsed, false, null);
                    }

                    if (status == 401) {
                        // Authentication failure: do NOT retry, do NOT mark symbol unsupported, pause provider
                        healthRegistry.recordAuthenticationFailure(
                                providerName(),
                                status,
                                ErrorCategory.AUTHENTICATION_FAILED.name(),
                                "Twelve Data rejected API key (HTTP 401); check TWELVE_DATA_API_KEY configuration",
                                authCooldown()
                        );
                        healthRecorded = true;
                        ProviderHealthSnapshot snap = healthRegistry.getSnapshot(providerName());
                        log.error("Provider request failed: provider={} endpoint={} symbol={} httpStatus={} errorCategory={} attempt={}/{} providerHealth={} nextRetryAt={}",
                                providerName(), endpointPath, contextLabel, status, ErrorCategory.AUTHENTICATION_FAILED,
                                attempt, maxRetries, snap.status(), snap.nextRetryAt());
                        return new HttpCallResult(false, status, body, "HTTP_401",
                                ErrorCategory.AUTHENTICATION_FAILED, totalCreditsUsed, false, null);
                    }

                    if (status == 429) {
                        recordCreditsUsed(creditsRequired);
                        totalCreditsUsed += creditsRequired;
                        Duration retryAfter = parseRetryAfterHeader(response);
                        healthRegistry.recordRateLimited(
                                providerName(),
                                status,
                                "Twelve Data rate limit exceeded (HTTP 429)",
                                rateLimitCooldown(retryAfter)
                        );
                        healthRecorded = true;
                        ProviderHealthSnapshot snap = healthRegistry.getSnapshot(providerName());
                        log.warn("Provider request failed: provider={} endpoint={} symbol={} httpStatus={} errorCategory={} attempt={}/{} providerHealth={} nextRetryAt={}",
                                providerName(), endpointPath, contextLabel, status, ErrorCategory.RATE_LIMITED,
                                attempt, maxRetries, snap.status(), snap.nextRetryAt());
                        return new HttpCallResult(false, status, body, "HTTP_429",
                                ErrorCategory.RATE_LIMITED, totalCreditsUsed, true, retryAfter);
                    }

                    if (status >= 400 && status < 500) {
                        recordCreditsUsed(creditsRequired);
                        totalCreditsUsed += creditsRequired;
                        ErrorCategory classified = classifyHttp4xxError(status, body);
                        if (classified == ErrorCategory.AUTHENTICATION_FAILED
                                || classified == ErrorCategory.ACCOUNT_PERMISSION_DENIED) {
                            healthRegistry.recordAuthenticationFailure(
                                    providerName(),
                                    status,
                                    classified.name(),
                                    "Twelve Data returned HTTP " + status + " account/authorization restriction",
                                    authCooldown()
                            );
                        } else {
                            // Symbol-specific 403/404/400 means provider itself answered cleanly
                            healthRegistry.recordSuccess(providerName(), status);
                        }
                        healthRecorded = true;
                        ProviderHealthSnapshot snap = healthRegistry.getSnapshot(providerName());
                        log.warn("Provider request failed: provider={} endpoint={} symbol={} httpStatus={} errorCategory={} attempt={}/{} providerHealth={} nextRetryAt={}",
                                providerName(), endpointPath, contextLabel, status, classified,
                                attempt, maxRetries, snap.status(), snap.nextRetryAt());
                        return new HttpCallResult(false, status, body, "HTTP_" + status,
                                classified, totalCreditsUsed, false, null);
                    }

                    // 5xx transient server error -> retry with backoff
                    recordCreditsUsed(creditsRequired);
                    totalCreditsUsed += creditsRequired;
                    lastReason = "HTTP_" + status;
                    lastCategory = ErrorCategory.TRANSIENT_SERVER;
                    log.warn("Provider transient server error: provider={} endpoint={} symbol={} httpStatus={} errorCategory={} attempt={}/{}",
                            providerName(), endpointPath, contextLabel, status, lastCategory, attempt, maxRetries);
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    healthRegistry.releaseRecoveryProbeIfAborted(providerName());
                    return new HttpCallResult(false, 0, null, "INTERRUPTED",
                            ErrorCategory.TRANSIENT_NETWORK, totalCreditsUsed, true, null);
                } catch (SSLHandshakeException ex) {
                    lastReason = "SSLHandshakeException";
                    lastCategory = ErrorCategory.TRANSIENT_NETWORK;
                    log.warn("Provider transport error: provider={} endpoint={} symbol={} errorCategory={} reason={} attempt={}/{}",
                            providerName(), endpointPath, contextLabel, lastCategory, lastReason, attempt, maxRetries);
                } catch (SSLException ex) {
                    lastReason = classifyTransportReason(ex);
                    lastCategory = ErrorCategory.TRANSIENT_NETWORK;
                    log.warn("Provider transport error: provider={} endpoint={} symbol={} errorCategory={} reason={} attempt={}/{}",
                            providerName(), endpointPath, contextLabel, lastCategory, lastReason, attempt, maxRetries);
                } catch (IOException ex) {
                    // Connect timeout, read timeout, DNS UnknownHostException, or socket I/O error -> 0 credits consumed
                    lastReason = classifyTransportReason(ex);
                    lastCategory = ErrorCategory.TRANSIENT_NETWORK;
                    log.warn("Provider transport error: provider={} endpoint={} symbol={} errorCategory={} reason={} attempt={}/{}",
                            providerName(), endpointPath, contextLabel, lastCategory, lastReason, attempt, maxRetries);
                } catch (Exception ex) {
                    lastReason = classifyTransportReason(ex);
                    lastCategory = ErrorCategory.TRANSIENT_NETWORK;
                    log.warn("Provider unexpected error: provider={} endpoint={} symbol={} errorCategory={} reason={} attempt={}/{}",
                            providerName(), endpointPath, contextLabel, lastCategory, lastReason, attempt, maxRetries);
                }

                if (attempt < maxRetries) {
                    long delayMs = computeRetryDelayMs(attempt, baseBackoffMs);
                    try {
                        backoffSleeper.sleep(delayMs);
                    } catch (InterruptedException ex) {
                        Thread.currentThread().interrupt();
                        healthRegistry.releaseRecoveryProbeIfAborted(providerName());
                        return new HttpCallResult(false, 0, null, "INTERRUPTED",
                                ErrorCategory.TRANSIENT_NETWORK, totalCreditsUsed, true, null);
                    }
                }
            }

            healthRegistry.recordTransientFailure(
                    providerName(),
                    lastHttpStatus > 0 ? lastHttpStatus : null,
                    lastReason,
                    "Twelve Data failed after " + maxRetries + " attempts (" + lastReason + ")",
                    Math.max(1, cfg.getCircuitBreakerFailureThreshold()),
                    Duration.ofSeconds(Math.max(5L, cfg.getCircuitBreakerOpenSeconds()))
            );
            healthRecorded = true;
            return new HttpCallResult(false, lastHttpStatus, null, lastReason, lastCategory, totalCreditsUsed, true, null);
        } finally {
            if (!healthRecorded) {
                healthRegistry.releaseRecoveryProbeIfAborted(providerName());
            }
            if (permitAcquired) {
                concurrencyLimiter.release();
            }
        }
    }

    private void applyProviderHealthForApiError(
            ApiErrorClassification apiErr,
            int httpStatus,
            Duration retryAfterHint) {
        KestrelProperties.TwelveData cfg = properties.getMarketdata().getTwelveData();
        switch (apiErr.category()) {
            case AUTHENTICATION_FAILED, ACCOUNT_PERMISSION_DENIED ->
                    healthRegistry.recordAuthenticationFailure(
                            providerName(),
                            httpStatus,
                            apiErr.category().name(),
                            "Twelve Data API error code=" + apiErr.code() + " (" + apiErr.category() + ")",
                            authCooldown()
                    );
            case RATE_LIMITED ->
                    healthRegistry.recordRateLimited(
                            providerName(),
                            httpStatus,
                            "Twelve Data API rate limit code=" + apiErr.code(),
                            rateLimitCooldown(retryAfterHint)
                    );
            case TRANSIENT_SERVER, TRANSIENT_NETWORK ->
                    healthRegistry.recordTransientFailure(
                            providerName(),
                            httpStatus,
                            "API_" + apiErr.code(),
                            "Twelve Data transient API error code=" + apiErr.code(),
                            Math.max(1, cfg.getCircuitBreakerFailureThreshold()),
                            Duration.ofSeconds(Math.max(5L, cfg.getCircuitBreakerOpenSeconds()))
                    );
            default -> healthRegistry.recordSuccess(providerName(), httpStatus);
        }
    }

    private Duration authCooldown() {
        return Duration.ofSeconds(Math.max(30L, properties.getMarketdata().getTwelveData().getAuthFailureCooldownSeconds()));
    }

    private Duration rateLimitCooldown(Duration retryAfterHint) {
        if (retryAfterHint != null && !retryAfterHint.isNegative() && !retryAfterHint.isZero()) {
            return retryAfterHint;
        }
        return Duration.ofSeconds(Math.max(10L, properties.getMarketdata().getTwelveData().getRateLimitCooldownSeconds()));
    }

    private static Duration parseRetryAfterHeader(HttpResponse<String> response) {
        if (response == null || response.headers() == null) {
            return null;
        }
        Optional<String> header = response.headers().firstValue("Retry-After");
        if (header.isEmpty()) {
            return null;
        }
        try {
            long seconds = Long.parseLong(header.get().trim());
            return seconds > 0 ? Duration.ofSeconds(Math.min(seconds, 600L)) : null;
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private static String classifyTransportReason(Throwable ex) {
        Throwable cur = ex;
        int depth = 0;
        while (cur != null && depth < 8) {
            if (cur instanceof SSLHandshakeException) {
                return "SSLHandshakeException";
            }
            if (cur instanceof HttpConnectTimeoutException) {
                return "HttpConnectTimeoutException";
            }
            if (cur instanceof HttpTimeoutException) {
                return "HttpTimeoutException";
            }
            if (cur instanceof UnknownHostException) {
                return "UnknownHostException";
            }
            cur = cur.getCause();
            depth++;
        }
        return ex.getClass().getSimpleName();
    }

    long computeRetryDelayMs(int attempt, long baseBackoffMs) {
        long exp = baseBackoffMs * (1L << Math.min(Math.max(0, attempt - 1), 5));
        long jitterBound = Math.max(1L, exp / 2L);
        long jitter = ThreadLocalRandom.current().nextLong(0L, jitterBound + 1L);
        return exp + jitter;
    }

    /**
     * Accurately classifies HTTP 4xx responses using BOTH the HTTP status code and response payload.
     * Critically:
     * <ul>
     *   <li>HTTP 401 is ALWAYS {@link ErrorCategory#AUTHENTICATION_FAILED}, never symbol-unsupported.</li>
     *   <li>HTTP 403 is ONLY {@link ErrorCategory#SYMBOL_UNSUPPORTED} when the response body specifically
     *       indicates a symbol/instrument restriction or symbol-tier plan limitation; account-level
     *       authorization denials or blank 403 bodies classify as {@link ErrorCategory#ACCOUNT_PERMISSION_DENIED}.</li>
     * </ul>
     */
    ErrorCategory classifyHttp4xxError(int statusCode, String body) {
        if (statusCode == 401) {
            return ErrorCategory.AUTHENTICATION_FAILED;
        }
        if (statusCode == 429) {
            return ErrorCategory.RATE_LIMITED;
        }

        ApiErrorClassification parsed = classifyApiErrorBody(body, statusCode);
        if (parsed != null) {
            return parsed.category();
        }

        if (statusCode == 403) {
            // Inspect plain-text / non-standard 403 body defensively; default to ACCOUNT_PERMISSION_DENIED
            String lower = body == null ? "" : body.toLowerCase(Locale.ROOT);
            if (isExplicitSymbolOrInstrumentRestrictionText(lower) && !isExplicitAccountOrAuthErrorText(lower)) {
                return ErrorCategory.SYMBOL_UNSUPPORTED;
            }
            return ErrorCategory.ACCOUNT_PERMISSION_DENIED;
        }
        if (statusCode == 404) {
            String lower = body == null ? "" : body.toLowerCase(Locale.ROOT);
            if (lower.contains("endpoint") && !lower.contains("symbol")) {
                return ErrorCategory.CLIENT_ERROR;
            }
            return ErrorCategory.SYMBOL_UNSUPPORTED;
        }
        if (statusCode == 400) {
            String lower = body == null ? "" : body.toLowerCase(Locale.ROOT);
            if (isExplicitSymbolOrInstrumentRestrictionText(lower)) {
                return ErrorCategory.SYMBOL_UNSUPPORTED;
            }
            return ErrorCategory.CLIENT_ERROR;
        }
        return ErrorCategory.CLIENT_ERROR;
    }

    boolean isHttpUnsupportedStatus(int statusCode, String body) {
        return classifyHttp4xxError(statusCode, body) == ErrorCategory.SYMBOL_UNSUPPORTED;
    }

    ApiErrorClassification classifyApiErrorBody(String json, int httpStatus) {
        if (json == null || json.isBlank()) {
            return null;
        }
        try {
            JsonNode root = objectMapper.readTree(json);
            if (root != null && root.isObject()) {
                return classifyErrorNode(root, httpStatus);
            }
        } catch (Exception ignored) {
            // Non-JSON error body handled by HTTP-level classifier
        }
        return null;
    }

    private ApiErrorClassification classifyErrorNode(JsonNode node, int httpStatus) {
        if (node == null || !node.isObject()) {
            return null;
        }
        if (!"error".equalsIgnoreCase(node.path("status").asText())) {
            return null;
        }
        String code = node.path("code").asText("ERROR").trim();
        String msg = node.path("message").asText("");
        String lower = msg.toLowerCase(Locale.ROOT);

        // 1. Rate limits & 5xx transient server errors (never symbol-unsupported)
        if ("429".equals(code) || lower.contains("run out of api credits") || lower.contains("rate limit")) {
            return new ApiErrorClassification(code, msg, ErrorCategory.RATE_LIMITED, false, true);
        }
        if (code.startsWith("5")) {
            return new ApiErrorClassification(code, msg, ErrorCategory.TRANSIENT_SERVER, false, true);
        }

        // 2. Authentication / invalid API key (HTTP 401 or JSON code 401 or explicit key/auth message)
        if ("401".equals(code) || httpStatus == 401 || isExplicitAccountOrAuthErrorText(lower)) {
            boolean isAccountPerm = ("403".equals(code) || httpStatus == 403)
                    && !lower.contains("apikey") && !lower.contains("api key") && !lower.contains("invalid key");
            return new ApiErrorClassification(
                    code,
                    msg,
                    isAccountPerm ? ErrorCategory.ACCOUNT_PERMISSION_DENIED : ErrorCategory.AUTHENTICATION_FAILED,
                    false,
                    false
            );
        }

        // 3. HTTP/JSON 403: distinguish symbol/instrument plan restriction vs account-level permission denial
        if ("403".equals(code) || httpStatus == 403) {
            if (isExplicitSymbolOrInstrumentRestrictionText(lower)) {
                return new ApiErrorClassification(code, msg, ErrorCategory.SYMBOL_UNSUPPORTED, true, false);
            }
            return new ApiErrorClassification(code, msg, ErrorCategory.ACCOUNT_PERMISSION_DENIED, false, false);
        }

        // 4. HTTP/JSON 404: symbol not found / unavailable
        if ("404".equals(code) || httpStatus == 404) {
            if (lower.contains("endpoint") && !lower.contains("symbol")) {
                return new ApiErrorClassification(code, msg, ErrorCategory.CLIENT_ERROR, false, false);
            }
            return new ApiErrorClassification(code, msg, ErrorCategory.SYMBOL_UNSUPPORTED, true, false);
        }

        // 5. HTTP/JSON 400 or other error codes: mark symbol-unsupported ONLY if message clearly points to symbol/data
        if (isExplicitSymbolOrInstrumentRestrictionText(lower)) {
            return new ApiErrorClassification(code, msg, ErrorCategory.SYMBOL_UNSUPPORTED, true, false);
        }

        return new ApiErrorClassification(code, msg, ErrorCategory.CLIENT_ERROR, false, false);
    }

    private static boolean isExplicitAccountOrAuthErrorText(String lower) {
        if (lower == null || lower.isBlank()) {
            return false;
        }
        return lower.contains("apikey")
                || lower.contains("api key")
                || lower.contains("invalid key")
                || lower.contains("missing key")
                || lower.contains("token is invalid")
                || lower.contains("unauthorized")
                || lower.contains("authentication failed")
                || lower.contains("account suspended")
                || lower.contains("account disabled")
                || lower.contains("account blocked")
                || lower.contains("account is not active")
                || lower.contains("account permission")
                || lower.contains("account does not have permission")
                || lower.contains("ip address is not allowed")
                || lower.contains("ip blocked");
    }

    private static boolean isExplicitSymbolOrInstrumentRestrictionText(String lower) {
        if (lower == null || lower.isBlank()) {
            return false;
        }
        return lower.contains("symbol")
                || lower.contains("figi")
                || lower.contains("instrument")
                || lower.contains("not available with your plan")
                || lower.contains("not available on your plan")
                || lower.contains("available starting with")
                || lower.contains("grow plan")
                || lower.contains("pro plan")
                || lower.contains("ultra plan")
                || lower.contains("starting with grow")
                || lower.contains("starting with pro")
                || lower.contains("starting with ultra")
                || lower.contains("no data is available")
                || lower.contains("no data")
                || lower.contains("not found")
                || lower.contains("delisted")
                || lower.contains("unsupported");
    }

    private QuoteParseReport parseQuoteJsonAndUpdateRegistry(String json, Map<String, String> tdToKestrel) {
        Map<String, QuoteSnapshot> result = new LinkedHashMap<>();
        int missingCount = 0;
        int invalidCount = 0;
        ErrorCategory batchLevelError = null;
        String batchErrorReason = null;

        try {
            JsonNode root = objectMapper.readTree(json);
            if (root == null || !root.isObject()) {
                return new QuoteParseReport(result, tdToKestrel.size(), 0, ErrorCategory.PARSE_ERROR, "PARSE_ERROR");
            }
            if ((root.has("close") || root.has("price")) && tdToKestrel.size() == 1) {
                String kestrelSym = tdToKestrel.values().iterator().next();
                QuoteSnapshot snap = extractQuoteNode(root);
                if (snap != null) {
                    result.put(kestrelSym, snap);
                    symbolRegistry.markSupported(kestrelSym);
                } else {
                    invalidCount++;
                    symbolRegistry.markUnsupported(kestrelSym, "NO_DATA");
                }
                return new QuoteParseReport(result, missingCount, invalidCount, null, null);
            }

            Map<String, JsonNode> normalizedNodes = new LinkedHashMap<>();
            for (Map.Entry<String, JsonNode> entry : root.properties()) {
                normalizedNodes.put(entry.getKey().toUpperCase(Locale.ROOT), entry.getValue());
            }

            for (Map.Entry<String, String> mapping : tdToKestrel.entrySet()) {
                String tdKey = mapping.getKey();
                String kestrelSym = mapping.getValue();
                JsonNode val = root.get(tdKey);
                if (val == null) {
                    val = normalizedNodes.get(tdKey.toUpperCase(Locale.ROOT));
                }
                if (val == null || !val.isObject()) {
                    missingCount++;
                    // Do NOT blindly mark unsupported on partial missing field unless genuinely empty/error
                    if (tdToKestrel.size() == 1) {
                        symbolRegistry.markUnsupported(kestrelSym, "NO_DATA");
                    }
                    continue;
                }
                ApiErrorClassification nodeErr = classifyErrorNode(val, 200);
                if (nodeErr != null) {
                    if (nodeErr.category() == ErrorCategory.SYMBOL_UNSUPPORTED && nodeErr.symbolSpecific()) {
                        symbolRegistry.markUnsupported(kestrelSym, "API_" + nodeErr.code());
                    } else if (nodeErr.category() == ErrorCategory.AUTHENTICATION_FAILED
                            || nodeErr.category() == ErrorCategory.ACCOUNT_PERMISSION_DENIED
                            || nodeErr.category() == ErrorCategory.RATE_LIMITED
                            || nodeErr.category() == ErrorCategory.TRANSIENT_SERVER) {
                        batchLevelError = nodeErr.category();
                        batchErrorReason = "API_" + nodeErr.code();
                    }
                    missingCount++;
                    continue;
                }
                QuoteSnapshot snap = extractQuoteNode(val);
                if (snap != null) {
                    result.put(kestrelSym, snap);
                    symbolRegistry.markSupported(kestrelSym);
                } else {
                    invalidCount++;
                    if (tdToKestrel.size() == 1) {
                        symbolRegistry.markUnsupported(kestrelSym, "NO_DATA");
                    }
                }
            }
        } catch (Exception ex) {
            log.warn("Failed to parse Twelve Data /quote JSON: {}", ex.getClass().getSimpleName());
            return new QuoteParseReport(result, tdToKestrel.size(), 0, ErrorCategory.PARSE_ERROR, "PARSE_ERROR");
        }
        return new QuoteParseReport(result, missingCount, invalidCount, batchLevelError, batchErrorReason);
    }

    Map<String, QuoteSnapshot> parseQuoteJson(String json, Map<String, String> tdToKestrel) {
        Map<String, QuoteSnapshot> result = new LinkedHashMap<>();
        try {
            JsonNode root = objectMapper.readTree(json);
            if (root == null || !root.isObject()) {
                return result;
            }
            if ("error".equalsIgnoreCase(root.path("status").asText())) {
                log.warn("Twelve Data /quote error: code={}", root.path("code").asText());
                return result;
            }
            if ((root.has("close") || root.has("price")) && tdToKestrel.size() == 1) {
                QuoteSnapshot snap = extractQuoteNode(root);
                if (snap != null) {
                    result.put(tdToKestrel.values().iterator().next(), snap);
                }
                return result;
            }
            for (Map.Entry<String, JsonNode> entry : root.properties()) {
                String tdKey = entry.getKey();
                JsonNode val = entry.getValue();
                if (val == null || !val.isObject()) {
                    continue;
                }
                String kestrelSym = tdToKestrel.get(tdKey);
                if (kestrelSym == null) {
                    kestrelSym = tdToKestrel.get(tdKey.toUpperCase(Locale.ROOT));
                }
                if (kestrelSym == null) {
                    continue;
                }
                QuoteSnapshot snap = extractQuoteNode(val);
                if (snap != null) {
                    result.put(kestrelSym, snap);
                }
            }
        } catch (Exception ex) {
            log.warn("Failed to parse Twelve Data /quote JSON: {}", ex.getClass().getSimpleName());
        }
        return result;
    }

    private QuoteSnapshot extractQuoteNode(JsonNode node) {
        BigDecimal price = parsePositiveDecimal(node.path("close").asText(""), 8);
        if (price == null) {
            price = parsePositiveDecimal(node.path("price").asText(""), 8);
        }
        if (price == null) {
            return null;
        }
        BigDecimal prevClose = parsePositiveDecimal(node.path("previous_close").asText(""), 8);
        BigDecimal volume = parseNonNegativeDecimal(node.path("volume").asText("0"), 4);
        Instant providerTs = parseQuoteTimestamp(node);
        return new QuoteSnapshot(price, prevClose, volume, providerTs);
    }

    private static Instant parseQuoteTimestamp(JsonNode node) {
        if (node == null) {
            return null;
        }
        JsonNode tsNode = node.get("timestamp");
        if (tsNode != null && !tsNode.isNull()) {
            long epochSec = tsNode.asLong(0L);
            if (epochSec > 0L) {
                return Instant.ofEpochSecond(epochSec);
            }
        }
        return parseUtcTimestamp(node.path("datetime").asText(""));
    }

    List<CandleBatchWriter.CandleRow> parseTimeSeriesJson(
            String json,
            long symbolId,
            int priceScale,
            Timeframe timeframe,
            String symbolCode) {
        try {
            JsonNode root = objectMapper.readTree(json);
            if (root == null || !root.isObject()) {
                return List.of();
            }
            if ("error".equalsIgnoreCase(root.path("status").asText())) {
                log.warn("Twelve Data /time_series error for {} {}: code={}",
                        symbolCode, timeframe.getCode(), root.path("code").asText());
                return List.of();
            }
            JsonNode values = root.get("values");
            if (values == null || !values.isArray() || values.isEmpty()) {
                return List.of();
            }

            int scale = Math.max(0, Math.min(priceScale, 8));
            List<CandleBatchWriter.CandleRow> rows = new ArrayList<>(values.size());
            for (JsonNode item : values) {
                Instant openTime = parseUtcTimestamp(item.path("datetime").asText(""));
                if (openTime == null) {
                    continue;
                }
                BigDecimal open = parsePositiveDecimal(item.path("open").asText(""), scale);
                BigDecimal high = parsePositiveDecimal(item.path("high").asText(""), scale);
                BigDecimal low = parsePositiveDecimal(item.path("low").asText(""), scale);
                BigDecimal close = parsePositiveDecimal(item.path("close").asText(""), scale);
                if (open == null || high == null || low == null || close == null) {
                    continue;
                }
                BigDecimal volume = parseNonNegativeDecimal(item.path("volume").asText("0"), 4);
                rows.add(new CandleBatchWriter.CandleRow(
                        symbolId,
                        timeframe,
                        openTime,
                        open,
                        high,
                        low,
                        close,
                        volume
                ));
            }
            rows.sort(Comparator.comparing(CandleBatchWriter.CandleRow::openTime));
            return rows;
        } catch (Exception ex) {
            log.warn("Failed to parse Twelve Data /time_series JSON for {}: {}",
                    symbolCode, ex.getClass().getSimpleName());
            return List.of();
        }
    }

    Map<String, BigDecimal> parsePriceJson(String json, Map<String, String> tdToKestrel) {
        Map<String, BigDecimal> result = new LinkedHashMap<>();
        try {
            JsonNode root = objectMapper.readTree(json);
            if (root == null || !root.isObject()) {
                return result;
            }
            if ("error".equalsIgnoreCase(root.path("status").asText())) {
                log.warn("Twelve Data /price error: code={}", root.path("code").asText());
                return result;
            }
            if (root.has("price") && tdToKestrel.size() == 1) {
                BigDecimal price = parsePositiveDecimal(root.path("price").asText(""), 8);
                if (price != null) {
                    String kestrelSym = tdToKestrel.values().iterator().next();
                    result.put(kestrelSym, price);
                }
                return result;
            }
            for (Map.Entry<String, JsonNode> entry : root.properties()) {
                String tdKey = entry.getKey();
                JsonNode val = entry.getValue();
                if (val == null || !val.isObject() || !val.has("price")) {
                    continue;
                }
                String kestrelSym = tdToKestrel.get(tdKey);
                if (kestrelSym == null) {
                    kestrelSym = tdToKestrel.get(tdKey.toUpperCase(Locale.ROOT));
                }
                if (kestrelSym == null) {
                    continue;
                }
                BigDecimal price = parsePositiveDecimal(val.path("price").asText(""), 8);
                if (price != null) {
                    result.put(kestrelSym, price);
                }
            }
        } catch (Exception ex) {
            log.warn("Failed to parse Twelve Data /price JSON: {}", ex.getClass().getSimpleName());
        }
        return result;
    }

    static Instant parseUtcTimestamp(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.trim();
        try {
            if (trimmed.length() == 10) {
                return LocalDate.parse(trimmed, DATE_FMT).atStartOfDay(ZoneOffset.UTC).toInstant();
            }
            if (trimmed.contains("T")) {
                return Instant.parse(trimmed.endsWith("Z") ? trimmed : trimmed + "Z");
            }
            return LocalDateTime.parse(trimmed, DATETIME_FMT).toInstant(ZoneOffset.UTC);
        } catch (Exception ex) {
            return null;
        }
    }

    private static BigDecimal parsePositiveDecimal(String raw, int scale) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            BigDecimal bd = new BigDecimal(raw.trim());
            if (bd.compareTo(BigDecimal.ZERO) <= 0) {
                return null;
            }
            return bd.setScale(scale, RoundingMode.HALF_UP);
        } catch (Exception ex) {
            return null;
        }
    }

    private static BigDecimal parseNonNegativeDecimal(String raw, int scale) {
        if (raw == null || raw.isBlank()) {
            return BigDecimal.ZERO.setScale(scale, RoundingMode.HALF_UP);
        }
        try {
            BigDecimal bd = new BigDecimal(raw.trim());
            if (bd.compareTo(BigDecimal.ZERO) < 0) {
                return BigDecimal.ZERO.setScale(scale, RoundingMode.HALF_UP);
            }
            return bd.setScale(scale, RoundingMode.HALF_UP);
        } catch (Exception ex) {
            return BigDecimal.ZERO.setScale(scale, RoundingMode.HALF_UP);
        }
    }

    private static String trimTrailingSlash(String value) {
        if (value == null) {
            return "";
        }
        String trimmed = value.trim();
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        return trimmed;
    }
}
