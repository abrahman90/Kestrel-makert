package com.kestrel.chart.api;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.kestrel.chart.application.ChartAnalyticsIngestCommand;
import com.kestrel.common.exception.KestrelException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.Getter;
import lombok.Setter;

import java.util.List;

/**
 * Strict, bounded ingest DTO for {@code POST /api/v1/analytics/chart-metrics}.
 * Rejects unknown properties under both Jackson 2 and Jackson 3 (via {@link JsonAnySetter})
 * and enforces strict numeric/string bounds; carries zero PII or tokens.
 */
@Getter
@Setter
@JsonIgnoreProperties(ignoreUnknown = false)
public class ChartMetricsBatchRequest {

    @NotBlank
    @Pattern(regexp = "^(baseline|optimized)$", message = "perfMode must be 'baseline' or 'optimized'")
    private String perfMode;

    @NotBlank
    @Size(max = 32)
    @Pattern(regexp = "^[A-Za-z0-9._+-]{1,32}$", message = "buildVersion must match ^[A-Za-z0-9._+-]{1,32}$")
    private String buildVersion;

    @DecimalMin("0.0001")
    @DecimalMax("1.0")
    private Double sampleRate;

    @NotEmpty
    @Size(max = 50, message = "events must contain at most 50 entries")
    private List<@Valid EventItem> events;

    @JsonAnySetter
    public void rejectUnknownProperty(String name, Object value) {
        throw KestrelException.badRequest("UNKNOWN_FIELD", "Unknown field is not allowed: " + name);
    }

    @Getter
    @Setter
    @JsonIgnoreProperties(ignoreUnknown = false)
    public static class EventItem {

        @NotBlank
        @Pattern(regexp = "^(load|cold_start_resolved|runtime_window|error)$")
        private String kind;

        @NotNull
        @Min(1_577_836_800_000L) // >= 2020-01-01T00:00:00Z
        private Long ts;

        @NotBlank
        @Size(max = 32)
        @Pattern(regexp = "^[A-Za-z0-9][A-Za-z0-9/_.-]{0,31}$")
        private String symbol;

        @NotBlank
        @Size(max = 8)
        private String timeframe;

        @DecimalMin("0.0")
        @DecimalMax("300000.0")
        private Double tClickToFirstPaintMs;

        @DecimalMin("0.0")
        @DecimalMax("300000.0")
        private Double tClickToFirstCandlesMs;

        @DecimalMin("0.0")
        @DecimalMax("300000.0")
        private Double apiDurationMs;

        @Min(0)
        @Max(50_000_000L)
        private Long transferSizeBytes;

        @Min(0)
        @Max(50_000_000L)
        private Long decodedSizeBytes;

        @Pattern(regexp = "^(full|compact)$")
        private String format;

        @Pattern(regexp = "^(HIT|MISS|NONE)$")
        private String cacheHeader;

        @Pattern(regexp = "^(NONE|PENDING|REFRESHING)$")
        private String backfillStatus;

        @Min(100)
        @Max(599)
        private Integer httpStatus;

        private Boolean coldStart;

        @DecimalMin("0.0")
        @DecimalMax("300000.0")
        private Double coldStartRefreshMs;

        @DecimalMin("0.0")
        @DecimalMax("2000.0")
        private Double chartCommitsPerSec;

        @DecimalMin("0.0")
        @DecimalMax("2000.0")
        private Double platformCommitsPerSec;

        @Min(0)
        @Max(2000)
        private Integer wsSubscriptionCount;

        @DecimalMin("0.0")
        @DecimalMax("10000.0")
        private Double wsTickMsgsPerSec;

        @DecimalMin("0.0")
        @DecimalMax("10000.0")
        private Double wsCandleMsgsPerSec;

        @DecimalMin("0.0")
        @DecimalMax("16384.0")
        private Double jsHeapMb;

        @Pattern(regexp = "^(candle_request_failed|candle_request_aborted|ws_reconnect)$")
        private String errorType;

        @JsonAnySetter
        public void rejectUnknownProperty(String name, Object value) {
            throw KestrelException.badRequest("UNKNOWN_FIELD", "Unknown event field is not allowed: " + name);
        }

        ChartAnalyticsIngestCommand.EventSample toCommand() {
            return new ChartAnalyticsIngestCommand.EventSample(
                    kind,
                    ts,
                    symbol,
                    timeframe,
                    tClickToFirstPaintMs,
                    tClickToFirstCandlesMs,
                    apiDurationMs,
                    transferSizeBytes,
                    decodedSizeBytes,
                    format,
                    cacheHeader,
                    backfillStatus,
                    httpStatus,
                    coldStart,
                    coldStartRefreshMs,
                    chartCommitsPerSec,
                    platformCommitsPerSec,
                    wsSubscriptionCount,
                    wsTickMsgsPerSec,
                    wsCandleMsgsPerSec,
                    jsHeapMb,
                    errorType
            );
        }
    }

    public ChartAnalyticsIngestCommand toCommand() {
        return new ChartAnalyticsIngestCommand(
                perfMode,
                buildVersion,
                sampleRate != null ? sampleRate : 1.0,
                events.stream().map(EventItem::toCommand).toList()
        );
    }
}
