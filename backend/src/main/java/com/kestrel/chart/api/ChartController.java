package com.kestrel.chart.api;

import com.kestrel.chart.application.CandleSeriesResult;
import com.kestrel.chart.application.ChartQueryService;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.application.CandleView;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.DistributionSummary;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.concurrent.TimeUnit;

@RestController
@RequestMapping("/api/v1/candles")
@Tag(name = "Charts", description = "Historical OHLCV candlestick series")
public class ChartController {

    private final ChartQueryService chartQueryService;
    private final MeterRegistry meterRegistry;

    @Autowired
    public ChartController(
            ChartQueryService chartQueryService,
            ObjectProvider<MeterRegistry> meterRegistryProvider) {
        this.chartQueryService = chartQueryService;
        this.meterRegistry = meterRegistryProvider != null
                ? meterRegistryProvider.getIfAvailable(SimpleMeterRegistry::new)
                : new SimpleMeterRegistry();
    }

    public ChartController(ChartQueryService chartQueryService) {
        this.chartQueryService = chartQueryService;
        this.meterRegistry = new SimpleMeterRegistry();
    }

    @GetMapping
    @Operation(summary = "Fetch OHLCV candles ascending by UTC epoch-second time (supports before-cursor pagination & compact [t,o,h,l,c,v] arrays, limit up to 5000)")
    public ResponseEntity<?> getCandles(
            @RequestParam(name = "symbol") String symbol,
            @RequestParam(name = "timeframe", required = false) String timeframe,
            @RequestParam(name = "tf", required = false) String tf,
            @RequestParam(name = "from", required = false) Long from,
            @RequestParam(name = "to", required = false) Long to,
            @RequestParam(name = "before", required = false) Long before,
            @RequestParam(name = "limit", defaultValue = "500") int limit,
            @RequestParam(name = "format", defaultValue = "full") String format) {
        long startNanos = System.nanoTime();
        String rawTf = (timeframe != null && !timeframe.isBlank()) ? timeframe : tf;
        Timeframe parsedTf = Timeframe.fromCode(rawTf);

        String normalizedFormat = format == null ? "full" : format.trim().toLowerCase();
        if (!"full".equals(normalizedFormat) && !"compact".equals(normalizedFormat)) {
            throw KestrelException.badRequest("INVALID_FORMAT", "format must be 'full' or 'compact'");
        }

        CandleSeriesResult result = chartQueryService.getCandlesWithMetadata(
                symbol, parsedTf, from, to, before, limit);

        String tfCode = parsedTf.getCode();
        Counter.builder("kestrel.candles.cache")
                .description("Redis candle series cache hit/miss count")
                .tag("timeframe", tfCode)
                .tag("result", result.cacheHit() ? "hit" : "miss")
                .register(meterRegistry)
                .increment();

        boolean isColdStart = result.candles().isEmpty() && "PENDING".equalsIgnoreCase(result.backfillStatus());
        if (isColdStart) {
            Counter.builder("kestrel.candles.cold_start")
                    .description("Candle API cold-start responses returning empty series with PENDING backfill")
                    .tag("timeframe", tfCode)
                    .register(meterRegistry)
                    .increment();
        }

        ResponseEntity.BodyBuilder response = ResponseEntity.ok()
                .header("X-Kestrel-Data-Stale", Boolean.toString(result.stale()))
                .header("X-Kestrel-Cache", result.cacheHit() ? "HIT" : "MISS")
                .header("X-Kestrel-Backfill-Status", result.backfillStatus() != null ? result.backfillStatus() : "NONE");
        if (result.dataSource() != null) {
            response.header("X-Kestrel-Data-Source", result.dataSource());
        }
        if (result.quoteAgeSeconds() != null) {
            response.header("X-Kestrel-Quote-Age-Seconds", Long.toString(result.quoteAgeSeconds()));
        }

        long estimatedBytes;
        ResponseEntity<?> built;
        if ("compact".equals(normalizedFormat)) {
            List<Object[]> compactBody = result.candles().stream()
                    .map(ChartController::toCompactRow)
                    .toList();
            estimatedBytes = estimateCompactJsonBytes(result.candles().size());
            built = response.body(compactBody);
        } else {
            List<CandleResponse> body = result.candles().stream()
                    .map(view -> CandleResponse.from(view, result.dataSource(), result.quoteAgeSeconds()))
                    .toList();
            estimatedBytes = estimateFullJsonBytes(result.candles().size());
            built = response.body(body);
        }

        Timer.builder("kestrel.candles.api.duration")
                .description("GET /api/v1/candles server latency histogram")
                .publishPercentileHistogram()
                .tag("timeframe", tfCode)
                .tag("format", normalizedFormat)
                .register(meterRegistry)
                .record(System.nanoTime() - startNanos, TimeUnit.NANOSECONDS);

        DistributionSummary.builder("kestrel.candles.api.response.bytes")
                .description("Estimated uncompressed JSON payload bytes returned by GET /api/v1/candles")
                .baseUnit("bytes")
                .tag("timeframe", tfCode)
                .tag("format", normalizedFormat)
                .register(meterRegistry)
                .record(estimatedBytes);

        return built;
    }

    private static Object[] toCompactRow(CandleView c) {
        return new Object[]{c.time(), c.open(), c.high(), c.low(), c.close(), c.volume()};
    }

    private static long estimateCompactJsonBytes(int barCount) {
        return barCount <= 0 ? 2L : 2L + (barCount * 54L);
    }

    private static long estimateFullJsonBytes(int barCount) {
        return barCount <= 0 ? 2L : 2L + (barCount * 140L);
    }
}
