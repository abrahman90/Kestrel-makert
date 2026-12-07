package com.kestrel.chart.application;

import com.kestrel.chart.domain.ChartAnalyticsBucketDelta;
import com.kestrel.chart.domain.ChartAnalyticsBucketRepository;
import com.kestrel.chart.domain.ChartAnalyticsBucketRow;
import com.kestrel.chart.domain.ChartPerfHistogram;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.application.MarketDataQueryService;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Validates incoming chart telemetry batches, folds events strictly into hourly histogram
 * aggregates (never storing raw per-user rows), and computes percentile/KPI reports for
 * the Admin Operations Dashboard.
 */
@Service
public class ChartAnalyticsService {

    private static final Pattern SYMBOL_PATTERN = Pattern.compile("^[A-Z0-9][A-Z0-9/_.-]{0,31}$");
    private static final Pattern BUILD_VERSION_PATTERN = Pattern.compile("^[A-Za-z0-9._+-]{1,32}$");
    private static final Set<String> ALLOWED_PERF_MODES = Set.of("baseline", "optimized");
    private static final Set<String> ALLOWED_KINDS = Set.of("load", "cold_start_resolved", "runtime_window", "error");
    private static final Set<String> ALLOWED_FORMATS = Set.of("full", "compact");
    private static final Set<String> ALLOWED_CACHE_HEADERS = Set.of("HIT", "MISS", "NONE");
    private static final Set<String> ALLOWED_BACKFILL_STATUSES = Set.of("NONE", "PENDING", "REFRESHING");
    private static final Set<String> ALLOWED_ERROR_TYPES = Set.of(
            "candle_request_failed", "candle_request_aborted", "ws_reconnect");
    private static final long MAX_PAST_SKEW_DAYS = 7L;
    private static final long MAX_FUTURE_SKEW_MINUTES = 15L;
    private static final double MAX_LATENCY_MS = 300_000.0;
    private static final long MAX_PAYLOAD_BYTES = 50_000_000L;
    private static final double MAX_COMMITS_PER_SEC = 2_000.0;
    private static final double MAX_WS_MSGS_PER_SEC = 10_000.0;
    private static final double MAX_JS_HEAP_MB = 16_384.0;
    private static final int MAX_WS_SUBS = 2_000;
    private static final int MAX_QUERY_DAYS = 90;

    private record BucketKey(
            Instant bucket,
            String symbol,
            String timeframe,
            String perfMode,
            String buildVersion
    ) {
    }

    private record PairKey(String symbol, String timeframe) {
    }

    private record BuildKey(String buildVersion, String perfMode) {
    }

    private final ChartAnalyticsBucketRepository repository;
    private final MarketDataQueryService marketDataQueryService;
    private final KestrelProperties properties;
    private final Clock clock;
    private final Counter ingestedEventsCounter;

    @Autowired
    public ChartAnalyticsService(
            ChartAnalyticsBucketRepository repository,
            MarketDataQueryService marketDataQueryService,
            KestrelProperties properties,
            ObjectProvider<MeterRegistry> meterRegistryProvider) {
        this(repository, marketDataQueryService, properties, meterRegistryProvider != null
                ? meterRegistryProvider.getIfAvailable(SimpleMeterRegistry::new)
                : new SimpleMeterRegistry(), Clock.systemUTC());
    }

    public ChartAnalyticsService(
            ChartAnalyticsBucketRepository repository,
            MarketDataQueryService marketDataQueryService,
            KestrelProperties properties,
            MeterRegistry meterRegistry,
            Clock clock) {
        this.repository = repository;
        this.marketDataQueryService = marketDataQueryService;
        this.properties = properties != null ? properties : new KestrelProperties();
        this.clock = clock != null ? clock : Clock.systemUTC();
        MeterRegistry registry = meterRegistry != null ? meterRegistry : new SimpleMeterRegistry();
        this.ingestedEventsCounter = Counter.builder("kestrel.analytics.chart.events.ingested")
                .description("Total chart performance telemetry events folded into hourly aggregates")
                .register(registry);
    }

    public ChartAnalyticsReportView.IngestResult ingestBatch(ChartAnalyticsIngestCommand command) {
        if (command == null || command.events() == null || command.events().isEmpty()) {
            throw KestrelException.badRequest("EMPTY_ANALYTICS_BATCH", "events must contain at least 1 item");
        }
        int maxBatch = Math.max(1, properties.getAnalytics().getMaxEventsPerBatch());
        if (command.events().size() > maxBatch) {
            throw KestrelException.badRequest("BATCH_TOO_LARGE", "events must contain at most " + maxBatch + " items");
        }

        String perfMode = normalizePerfMode(command.perfMode(), true);
        String buildVersion = normalizeBuildVersion(command.buildVersion());
        double sampleRate = normalizeSampleRate(command.sampleRate());
        enforceBuildVersionCap(buildVersion);

        Instant now = clock.instant();
        Instant minAllowedTs = now.minus(MAX_PAST_SKEW_DAYS, ChronoUnit.DAYS);
        Instant maxAllowedTs = now.plus(MAX_FUTURE_SKEW_MINUTES, ChronoUnit.MINUTES);

        Map<BucketKey, ChartAnalyticsBucketDelta> deltas = new LinkedHashMap<>();
        int accepted = 0;

        for (ChartAnalyticsIngestCommand.EventSample ev : command.events()) {
            if (ev == null) {
                throw KestrelException.badRequest("INVALID_EVENT", "event item must not be null");
            }
            String kind = normalizeKind(ev.kind());
            String symbol = normalizeAndVerifySymbol(ev.symbol());
            String timeframe = normalizeTimeframe(ev.timeframe());
            Instant eventInstant = Instant.ofEpochMilli(ev.tsEpochMs());
            if (eventInstant.isBefore(minAllowedTs) || eventInstant.isAfter(maxAllowedTs)) {
                eventInstant = now;
            }
            Instant hourBucket = eventInstant.truncatedTo(ChronoUnit.HOURS);

            BucketKey key = new BucketKey(hourBucket, symbol, timeframe, perfMode, buildVersion);
            ChartAnalyticsBucketDelta delta = deltas.computeIfAbsent(
                    key,
                    k -> new ChartAnalyticsBucketDelta(k.bucket(), k.symbol(), k.timeframe(), k.perfMode(), k.buildVersion())
            );
            delta.incrementSamples(sampleRate);

            switch (kind) {
                case "load" -> applyLoadEvent(delta, ev);
                case "cold_start_resolved" -> {
                    Double refreshMs = validateBoundedDouble("coldStartRefreshMs", ev.coldStartRefreshMs(), 0.0, MAX_LATENCY_MS);
                    if (refreshMs == null) {
                        throw KestrelException.badRequest("INVALID_EVENT", "coldStartRefreshMs is required for cold_start_resolved");
                    }
                    delta.recordColdStartRefresh(refreshMs);
                }
                case "runtime_window" -> applyRuntimeWindowEvent(delta, ev);
                case "error" -> {
                    String errorType = ev.errorType() != null ? ev.errorType().trim().toLowerCase(Locale.ROOT) : "";
                    if (!ALLOWED_ERROR_TYPES.contains(errorType)) {
                        throw KestrelException.badRequest("INVALID_ERROR_TYPE", "Unsupported errorType: " + errorType);
                    }
                    if (ev.httpStatus() != null && (ev.httpStatus() < 100 || ev.httpStatus() > 599)) {
                        throw KestrelException.badRequest("INVALID_HTTP_STATUS", "httpStatus out of range");
                    }
                    delta.recordError(errorType);
                }
                default -> throw KestrelException.badRequest("INVALID_EVENT_KIND", "Unsupported event kind: " + kind);
            }
            accepted++;
        }

        int bucketsUpdated = repository.upsertDeltas(deltas.values());
        ingestedEventsCounter.increment(accepted);
        return new ChartAnalyticsReportView.IngestResult(accepted, bucketsUpdated);
    }

    public ChartAnalyticsReportView query(
            Instant fromParam,
            Instant toParam,
            String symbolParam,
            String timeframeParam,
            String perfModeParam) {
        Instant now = clock.instant();
        Instant to = toParam != null ? toParam : now;
        Instant from = fromParam != null ? fromParam : to.minus(24, ChronoUnit.HOURS);
        if (from.isAfter(to)) {
            throw KestrelException.badRequest("INVALID_TIME_RANGE", "'from' must be before or equal to 'to'");
        }
        if (Duration.between(from, to).toDays() > MAX_QUERY_DAYS) {
            throw KestrelException.badRequest("RANGE_TOO_LARGE", "Query window cannot exceed " + MAX_QUERY_DAYS + " days");
        }

        String symbol = (symbolParam != null && !symbolParam.isBlank())
                ? normalizeSymbol(symbolParam)
                : null;
        String timeframe = (timeframeParam != null && !timeframeParam.isBlank())
                ? normalizeTimeframe(timeframeParam)
                : null;
        String perfMode = (perfModeParam != null && !perfModeParam.isBlank())
                ? normalizePerfMode(perfModeParam, false)
                : null;

        Instant queryFromBucket = from.truncatedTo(ChronoUnit.HOURS);
        Instant queryToBucket = to.truncatedTo(ChronoUnit.HOURS);

        List<ChartAnalyticsBucketRow> rows = repository.findBuckets(queryFromBucket, queryToBucket, symbol, timeframe, perfMode);

        Accumulator overall = new Accumulator();
        Map<Instant, Accumulator> byHour = new LinkedHashMap<>();
        Map<PairKey, Accumulator> byPair = new LinkedHashMap<>();
        Map<String, Accumulator> byMode = new LinkedHashMap<>();
        Map<BuildKey, Accumulator> byBuild = new LinkedHashMap<>();

        for (ChartAnalyticsBucketRow row : rows) {
            overall.add(row);
            byHour.computeIfAbsent(row.bucket(), ignored -> new Accumulator()).add(row);
            byPair.computeIfAbsent(new PairKey(row.symbol(), row.timeframe()), ignored -> new Accumulator()).add(row);
            byMode.computeIfAbsent(row.perfMode(), ignored -> new Accumulator()).add(row);
            byBuild.computeIfAbsent(new BuildKey(row.buildVersion(), row.perfMode()), ignored -> new Accumulator()).add(row);
        }

        List<ChartAnalyticsReportView.HourlySeriesPoint> timeSeries = byHour.entrySet().stream()
                .sorted(Map.Entry.comparingByKey())
                .map(e -> {
                    ChartAnalyticsReportView.KpiSummary s = e.getValue().toKpiSummary();
                    return new ChartAnalyticsReportView.HourlySeriesPoint(
                            e.getKey(),
                            s.sampleCount(),
                            s.firstPaintP95Ms(),
                            s.firstCandlesP50Ms(),
                            s.firstCandlesP95Ms(),
                            s.apiDurationP95Ms(),
                            s.cacheHitRatio(),
                            s.errorRate()
                    );
                })
                .toList();

        List<ChartAnalyticsReportView.PairBreakdown> slowestPairs = byPair.entrySet().stream()
                .map(e -> {
                    ChartAnalyticsReportView.KpiSummary s = e.getValue().toKpiSummary();
                    return new ChartAnalyticsReportView.PairBreakdown(
                            e.getKey().symbol(),
                            e.getKey().timeframe(),
                            s.sampleCount(),
                            s.apiRequestCount(),
                            s.firstPaintP95Ms(),
                            s.firstCandlesP50Ms(),
                            s.firstCandlesP95Ms(),
                            s.apiDurationP95Ms(),
                            s.cacheHitRatio(),
                            s.coldStartRate(),
                            s.errorRate()
                    );
                })
                .sorted(Comparator.comparing(
                                (ChartAnalyticsReportView.PairBreakdown p) -> p.firstCandlesP95Ms() != null
                                        ? p.firstCandlesP95Ms()
                                        : (p.apiDurationP95Ms() != null ? p.apiDurationP95Ms() : -1.0))
                        .reversed()
                        .thenComparing(ChartAnalyticsReportView.PairBreakdown::symbol))
                .limit(25)
                .toList();

        List<ChartAnalyticsReportView.ModeComparison> modeComparisons = byMode.entrySet().stream()
                .sorted(Map.Entry.comparingByKey())
                .map(e -> new ChartAnalyticsReportView.ModeComparison(e.getKey(), e.getValue().toKpiSummary()))
                .toList();

        List<ChartAnalyticsReportView.BuildComparison> buildComparisons = byBuild.entrySet().stream()
                .sorted(Comparator.comparing((Map.Entry<BuildKey, Accumulator> e) -> e.getKey().buildVersion())
                        .thenComparing(e -> e.getKey().perfMode()))
                .map(e -> new ChartAnalyticsReportView.BuildComparison(
                        e.getKey().buildVersion(),
                        e.getKey().perfMode(),
                        e.getValue().toKpiSummary()))
                .toList();

        return new ChartAnalyticsReportView(
                from,
                to,
                symbol,
                timeframe,
                perfMode,
                true,
                overall.toKpiSummary(),
                timeSeries,
                slowestPairs,
                modeComparisons,
                buildComparisons
        );
    }

    private void applyLoadEvent(ChartAnalyticsBucketDelta delta, ChartAnalyticsIngestCommand.EventSample ev) {
        Double firstPaint = validateBoundedDouble("tClickToFirstPaintMs", ev.tClickToFirstPaintMs(), 0.0, MAX_LATENCY_MS);
        Double firstCandles = validateBoundedDouble("tClickToFirstCandlesMs", ev.tClickToFirstCandlesMs(), 0.0, MAX_LATENCY_MS);
        Double apiDuration = validateBoundedDouble("apiDurationMs", ev.apiDurationMs(), 0.0, MAX_LATENCY_MS);
        Long transferBytes = validateBoundedLong("transferSizeBytes", ev.transferSizeBytes(), 0L, MAX_PAYLOAD_BYTES);
        Long decodedBytes = validateBoundedLong("decodedSizeBytes", ev.decodedSizeBytes(), 0L, MAX_PAYLOAD_BYTES);

        if (ev.httpStatus() != null && (ev.httpStatus() < 100 || ev.httpStatus() > 599)) {
            throw KestrelException.badRequest("INVALID_HTTP_STATUS", "httpStatus out of range");
        }

        String format = null;
        if (ev.format() != null && !ev.format().isBlank()) {
            format = ev.format().trim().toLowerCase(Locale.ROOT);
            if (!ALLOWED_FORMATS.contains(format)) {
                throw KestrelException.badRequest("INVALID_FORMAT", "format must be 'full' or 'compact'");
            }
        }
        String cacheHeader = "NONE";
        if (ev.cacheHeader() != null && !ev.cacheHeader().isBlank()) {
            cacheHeader = ev.cacheHeader().trim().toUpperCase(Locale.ROOT);
            if (!ALLOWED_CACHE_HEADERS.contains(cacheHeader)) {
                throw KestrelException.badRequest("INVALID_CACHE_HEADER", "cacheHeader must be HIT, MISS, or NONE");
            }
        }
        if (ev.backfillStatus() != null && !ev.backfillStatus().isBlank()) {
            String bf = ev.backfillStatus().trim().toUpperCase(Locale.ROOT);
            if (!ALLOWED_BACKFILL_STATUSES.contains(bf)) {
                throw KestrelException.badRequest("INVALID_BACKFILL_STATUS", "Unsupported backfillStatus: " + bf);
            }
        }

        if (firstPaint != null) {
            delta.recordFirstPaint(firstPaint);
        }
        if (firstCandles != null) {
            delta.recordFirstCandles(firstCandles);
        }
        if (apiDuration != null) {
            delta.recordApiRequest(
                    apiDuration,
                    format,
                    cacheHeader,
                    Boolean.TRUE.equals(ev.coldStart()),
                    transferBytes,
                    decodedBytes
            );
        }
    }

    private void applyRuntimeWindowEvent(ChartAnalyticsBucketDelta delta, ChartAnalyticsIngestCommand.EventSample ev) {
        Double chartCommits = validateBoundedDouble("chartCommitsPerSec", ev.chartCommitsPerSec(), 0.0, MAX_COMMITS_PER_SEC);
        Double platformCommits = validateBoundedDouble("platformCommitsPerSec", ev.platformCommitsPerSec(), 0.0, MAX_COMMITS_PER_SEC);
        Double tickRate = validateBoundedDouble("wsTickMsgsPerSec", ev.wsTickMsgsPerSec(), 0.0, MAX_WS_MSGS_PER_SEC);
        Double candleRate = validateBoundedDouble("wsCandleMsgsPerSec", ev.wsCandleMsgsPerSec(), 0.0, MAX_WS_MSGS_PER_SEC);
        Double jsHeapMb = validateBoundedDouble("jsHeapMb", ev.jsHeapMb(), 0.0, MAX_JS_HEAP_MB);
        Integer wsSubs = ev.wsSubscriptionCount();
        if (wsSubs != null && (wsSubs < 0 || wsSubs > MAX_WS_SUBS)) {
            throw KestrelException.badRequest("INVALID_WS_SUBSCRIPTIONS", "wsSubscriptionCount out of range");
        }
        delta.recordRuntimeWindow(chartCommits, platformCommits, wsSubs, tickRate, candleRate, jsHeapMb);
    }

    private static String normalizePerfMode(String raw, boolean required) {
        if (raw == null || raw.isBlank()) {
            if (required) {
                throw KestrelException.badRequest("INVALID_PERF_MODE", "perfMode must be 'baseline' or 'optimized'");
            }
            return null;
        }
        String normalized = raw.trim().toLowerCase(Locale.ROOT);
        if (!ALLOWED_PERF_MODES.contains(normalized)) {
            throw KestrelException.badRequest("INVALID_PERF_MODE", "perfMode must be 'baseline' or 'optimized'");
        }
        return normalized;
    }

    private static String normalizeBuildVersion(String raw) {
        if (raw == null || raw.isBlank()) {
            throw KestrelException.badRequest("INVALID_BUILD_VERSION", "buildVersion is required");
        }
        String trimmed = raw.trim();
        if (!BUILD_VERSION_PATTERN.matcher(trimmed).matches()) {
            throw KestrelException.badRequest("INVALID_BUILD_VERSION", "buildVersion must match ^[A-Za-z0-9._+-]{1,32}$");
        }
        return trimmed;
    }

    private static double normalizeSampleRate(Double raw) {
        if (raw == null) {
            return 1.0;
        }
        if (!Double.isFinite(raw) || raw < 0.0001 || raw > 1.0) {
            throw KestrelException.badRequest("INVALID_SAMPLE_RATE", "sampleRate must be in (0, 1]");
        }
        return raw;
    }

    private void enforceBuildVersionCap(String buildVersion) {
        int cap = Math.max(1, properties.getAnalytics().getMaxDistinctBuildVersions());
        if (!repository.existsBuildVersion(buildVersion) && repository.countDistinctBuildVersions() >= cap) {
            throw KestrelException.badRequest(
                    "TOO_MANY_BUILD_VERSIONS",
                    "Maximum distinct buildVersion cardinality (" + cap + ") reached"
            );
        }
    }

    private String normalizeAndVerifySymbol(String raw) {
        String normalized = normalizeSymbol(raw);
        if (marketDataQueryService != null && !marketDataQueryService.symbolExists(normalized)) {
            throw KestrelException.badRequest("UNKNOWN_SYMBOL", "Unknown symbol: " + normalized);
        }
        return normalized;
    }

    private static String normalizeKind(String raw) {
        if (raw == null || raw.isBlank()) {
            throw KestrelException.badRequest("INVALID_EVENT_KIND", "event kind is required");
        }
        String normalized = raw.trim().toLowerCase(Locale.ROOT);
        if (!ALLOWED_KINDS.contains(normalized)) {
            throw KestrelException.badRequest("INVALID_EVENT_KIND", "Unsupported event kind: " + normalized);
        }
        return normalized;
    }

    private static String normalizeSymbol(String raw) {
        if (raw == null || raw.isBlank()) {
            throw KestrelException.badRequest("INVALID_SYMBOL", "symbol is required");
        }
        String normalized = raw.trim().toUpperCase(Locale.ROOT);
        if (!SYMBOL_PATTERN.matcher(normalized).matches()) {
            throw KestrelException.badRequest("INVALID_SYMBOL", "Invalid symbol format");
        }
        return normalized;
    }

    private static String normalizeTimeframe(String raw) {
        if (raw == null || raw.isBlank()) {
            throw KestrelException.badRequest("INVALID_TIMEFRAME", "timeframe is required");
        }
        String trimmed = raw.trim();
        try {
            return Timeframe.fromCode(trimmed).getCode();
        } catch (IllegalArgumentException ex) {
            throw KestrelException.badRequest("INVALID_TIMEFRAME", "Unsupported timeframe: " + trimmed);
        }
    }

    private static Double validateBoundedDouble(String field, Double value, double min, double max) {
        if (value == null) {
            return null;
        }
        if (!Double.isFinite(value) || value < min || value > max) {
            throw KestrelException.badRequest("INVALID_METRIC_VALUE", field + " must be between " + min + " and " + max);
        }
        return value;
    }

    private static Long validateBoundedLong(String field, Long value, long min, long max) {
        if (value == null) {
            return null;
        }
        if (value < min || value > max) {
            throw KestrelException.badRequest("INVALID_METRIC_VALUE", field + " must be between " + min + " and " + max);
        }
        return value;
    }

    private static final class Accumulator {
        long sampleCount;
        double sampleRateWeightedSum;
        long apiReqCount;
        long apiCompactCount;
        long apiFullCount;
        long transferBytesSum;
        long decodedBytesSum;
        long cacheHitCount;
        long cacheMissCount;
        long coldStartCount;
        long wsSubCountSum;
        long wsSubSamples;
        double wsTickMsgRateSum;
        double wsCandleMsgRateSum;
        long wsRateSamples;
        double jsHeapMaxMb;
        long apiErrorCount;
        long apiAbortedCount;
        long wsReconnectCount;

        final long[] firstPaintHist = ChartPerfHistogram.empty(ChartPerfHistogram.LATENCY_BINS);
        final long[] firstCandlesHist = ChartPerfHistogram.empty(ChartPerfHistogram.LATENCY_BINS);
        final long[] apiDurationHist = ChartPerfHistogram.empty(ChartPerfHistogram.LATENCY_BINS);
        final long[] coldStartRefreshHist = ChartPerfHistogram.empty(ChartPerfHistogram.LATENCY_BINS);
        final long[] reactCommitsHist = ChartPerfHistogram.empty(ChartPerfHistogram.COMMIT_RATE_BINS);
        final long[] platformCommitsHist = ChartPerfHistogram.empty(ChartPerfHistogram.COMMIT_RATE_BINS);
        final long[] wsMsgRateHist = ChartPerfHistogram.empty(ChartPerfHistogram.WS_MSG_RATE_BINS);
        final long[] jsHeapHist = ChartPerfHistogram.empty(ChartPerfHistogram.JS_HEAP_BINS);

        void add(ChartAnalyticsBucketRow row) {
            this.sampleCount += row.sampleCount();
            this.sampleRateWeightedSum += row.sampleRateWeightedSum();
            this.apiReqCount += row.apiReqCount();
            this.apiCompactCount += row.apiCompactCount();
            this.apiFullCount += row.apiFullCount();
            this.transferBytesSum += row.transferBytesSum();
            this.decodedBytesSum += row.decodedBytesSum();
            this.cacheHitCount += row.cacheHitCount();
            this.cacheMissCount += row.cacheMissCount();
            this.coldStartCount += row.coldStartCount();
            this.wsSubCountSum += row.wsSubCountSum();
            this.wsSubSamples += row.wsSubSamples();
            this.wsTickMsgRateSum += row.wsTickMsgRateSum();
            this.wsCandleMsgRateSum += row.wsCandleMsgRateSum();
            this.wsRateSamples += row.wsRateSamples();
            if (row.jsHeapMaxMb() > this.jsHeapMaxMb) {
                this.jsHeapMaxMb = row.jsHeapMaxMb();
            }
            this.apiErrorCount += row.apiErrorCount();
            this.apiAbortedCount += row.apiAbortedCount();
            this.wsReconnectCount += row.wsReconnectCount();

            ChartPerfHistogram.mergeInto(this.firstPaintHist, row.firstPaintHist());
            ChartPerfHistogram.mergeInto(this.firstCandlesHist, row.firstCandlesHist());
            ChartPerfHistogram.mergeInto(this.apiDurationHist, row.apiDurationHist());
            ChartPerfHistogram.mergeInto(this.coldStartRefreshHist, row.coldStartRefreshHist());
            ChartPerfHistogram.mergeInto(this.reactCommitsHist, row.reactCommitsHist());
            ChartPerfHistogram.mergeInto(this.platformCommitsHist, row.platformCommitsHist());
            ChartPerfHistogram.mergeInto(this.wsMsgRateHist, row.wsMsgRateHist());
            ChartPerfHistogram.mergeInto(this.jsHeapHist, row.jsHeapHist());
        }

        ChartAnalyticsReportView.KpiSummary toKpiSummary() {
            long cacheTotal = cacheHitCount + cacheMissCount;
            Double cacheHitRatio = cacheTotal > 0 ? round4((double) cacheHitCount / cacheTotal) : null;
            Double coldStartRate = apiReqCount > 0 ? round4((double) coldStartCount / apiReqCount) : null;
            long formatTotal = apiCompactCount + apiFullCount;
            Double compactShare = formatTotal > 0 ? round4((double) apiCompactCount / formatTotal) : null;
            Double avgTransfer = apiReqCount > 0 ? round1((double) transferBytesSum / apiReqCount) : null;
            Double avgDecoded = apiReqCount > 0 ? round1((double) decodedBytesSum / apiReqCount) : null;
            Double avgWsSubs = wsSubSamples > 0 ? round1((double) wsSubCountSum / wsSubSamples) : null;
            Double wsAvgRate = wsRateSamples > 0
                    ? round2((wsTickMsgRateSum + wsCandleMsgRateSum) / wsRateSamples)
                    : null;
            long totalApiAttempts = apiReqCount + apiErrorCount;
            Double errorRate = totalApiAttempts > 0 ? round4((double) apiErrorCount / totalApiAttempts) : null;
            Double heapMedian = ChartPerfHistogram.percentile(jsHeapHist, ChartPerfHistogram.JS_HEAP_MB_BOUNDS, 0.50);
            Double heapMax = jsHeapMaxMb > 0 ? round1(jsHeapMaxMb) : null;
            Double avgSampleRate = sampleCount > 0 && sampleRateWeightedSum > 0
                    ? round4(Math.min(1.0, sampleRateWeightedSum / sampleCount))
                    : null;

            return new ChartAnalyticsReportView.KpiSummary(
                    sampleCount,
                    avgSampleRate,
                    apiReqCount,
                    ChartPerfHistogram.percentile(firstPaintHist, ChartPerfHistogram.LATENCY_MS_BOUNDS, 0.50),
                    ChartPerfHistogram.percentile(firstPaintHist, ChartPerfHistogram.LATENCY_MS_BOUNDS, 0.95),
                    ChartPerfHistogram.percentile(firstPaintHist, ChartPerfHistogram.LATENCY_MS_BOUNDS, 0.99),
                    ChartPerfHistogram.percentile(firstCandlesHist, ChartPerfHistogram.LATENCY_MS_BOUNDS, 0.50),
                    ChartPerfHistogram.percentile(firstCandlesHist, ChartPerfHistogram.LATENCY_MS_BOUNDS, 0.95),
                    ChartPerfHistogram.percentile(firstCandlesHist, ChartPerfHistogram.LATENCY_MS_BOUNDS, 0.99),
                    ChartPerfHistogram.percentile(apiDurationHist, ChartPerfHistogram.LATENCY_MS_BOUNDS, 0.50),
                    ChartPerfHistogram.percentile(apiDurationHist, ChartPerfHistogram.LATENCY_MS_BOUNDS, 0.95),
                    ChartPerfHistogram.percentile(apiDurationHist, ChartPerfHistogram.LATENCY_MS_BOUNDS, 0.99),
                    ChartPerfHistogram.percentile(coldStartRefreshHist, ChartPerfHistogram.LATENCY_MS_BOUNDS, 0.50),
                    ChartPerfHistogram.percentile(coldStartRefreshHist, ChartPerfHistogram.LATENCY_MS_BOUNDS, 0.95),
                    cacheHitCount,
                    cacheMissCount,
                    cacheHitRatio,
                    coldStartCount,
                    coldStartRate,
                    compactShare,
                    avgTransfer,
                    avgDecoded,
                    ChartPerfHistogram.percentile(reactCommitsHist, ChartPerfHistogram.COMMIT_RATE_BOUNDS, 0.50),
                    ChartPerfHistogram.percentile(reactCommitsHist, ChartPerfHistogram.COMMIT_RATE_BOUNDS, 0.95),
                    ChartPerfHistogram.percentile(platformCommitsHist, ChartPerfHistogram.COMMIT_RATE_BOUNDS, 0.50),
                    wsAvgRate,
                    ChartPerfHistogram.percentile(wsMsgRateHist, ChartPerfHistogram.WS_MSG_RATE_BOUNDS, 0.95),
                    avgWsSubs,
                    heapMedian,
                    heapMax,
                    apiErrorCount,
                    apiAbortedCount,
                    wsReconnectCount,
                    errorRate
            );
        }

        private static double round1(double v) {
            return Math.round(v * 10.0) / 10.0;
        }

        private static double round2(double v) {
            return Math.round(v * 100.0) / 100.0;
        }

        private static double round4(double v) {
            return Math.round(v * 10_000.0) / 10_000.0;
        }
    }
}
