package com.kestrel.chart.api;

import com.kestrel.chart.application.ChartAnalyticsReportView;
import com.kestrel.chart.application.ChartAnalyticsService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Authenticated, rate-limited, body-size-capped ingest endpoint for chart performance telemetry.
 * Folds samples strictly into hourly histogram aggregates; no raw per-user rows are stored.
 */
@RestController
@RequestMapping("/api/v1/analytics")
@RequiredArgsConstructor
@Tag(name = "Analytics", description = "Chart performance telemetry ingestion")
public class ChartAnalyticsController {

    private final ChartAnalyticsService chartAnalyticsService;

    public record ChartMetricsIngestResponse(int acceptedEvents, int bucketsUpdated) {
    }

    @PostMapping("/chart-metrics")
    @Operation(summary = "Ingest a validated batch of chart performance telemetry events into hourly fixed-bin histogram aggregates (approximate percentiles)")
    public ResponseEntity<ChartMetricsIngestResponse> ingestChartMetrics(
            @Valid @RequestBody ChartMetricsBatchRequest request) {
        ChartAnalyticsReportView.IngestResult result = chartAnalyticsService.ingestBatch(request.toCommand());
        return ResponseEntity.accepted()
                .body(new ChartMetricsIngestResponse(result.acceptedEvents(), result.bucketsUpdated()));
    }
}
