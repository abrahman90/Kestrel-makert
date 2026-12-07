package com.kestrel.marketdata.aggregation;

import com.kestrel.common.util.Timeframe;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.time.temporal.TemporalAdjusters;

/**
 * Computes exact UTC candle bucket boundaries for all nine platform timeframes:
 * - Intraday (1m, 5m, 15m, 30m, 1h, 4h): floored to exact UTC epoch intervals.
 * - 1D: 00:00:00 UTC of the calendar date.
 * - 1W: Monday 00:00:00 UTC of the ISO week.
 * - 1M: 1st day of the UTC calendar month at 00:00:00 UTC (true calendar months, not fixed 30-day steps).
 */
public final class CandleTimeBuckets {

    private CandleTimeBuckets() {
    }

    public static Instant bucketStart(Timeframe timeframe, Instant timestamp) {
        if (timeframe == null || timestamp == null) {
            throw new IllegalArgumentException("timeframe and timestamp are required");
        }
        return switch (timeframe) {
            case M1, M5, M15, M30, H1, H4 -> {
                long dur = timeframe.getDurationSeconds();
                long floored = Math.floorDiv(timestamp.getEpochSecond(), dur) * dur;
                yield Instant.ofEpochSecond(floored);
            }
            case D1 -> timestamp.atZone(ZoneOffset.UTC)
                    .truncatedTo(ChronoUnit.DAYS)
                    .toInstant();
            case W1 -> timestamp.atZone(ZoneOffset.UTC)
                    .with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
                    .truncatedTo(ChronoUnit.DAYS)
                    .toInstant();
            case MO1 -> timestamp.atZone(ZoneOffset.UTC)
                    .withDayOfMonth(1)
                    .truncatedTo(ChronoUnit.DAYS)
                    .toInstant();
        };
    }

    public static Instant nextBucketStart(Timeframe timeframe, Instant bucketStart) {
        ZonedDateTime zdt = bucketStart.atZone(ZoneOffset.UTC);
        return switch (timeframe) {
            case M1, M5, M15, M30, H1, H4 -> bucketStart.plusSeconds(timeframe.getDurationSeconds());
            case D1 -> zdt.plusDays(1).toInstant();
            case W1 -> zdt.plusWeeks(1).toInstant();
            case MO1 -> zdt.plusMonths(1).toInstant();
        };
    }

    public static Instant previousBucketStart(Timeframe timeframe, Instant bucketStart) {
        ZonedDateTime zdt = bucketStart.atZone(ZoneOffset.UTC);
        return switch (timeframe) {
            case M1, M5, M15, M30, H1, H4 -> bucketStart.minusSeconds(timeframe.getDurationSeconds());
            case D1 -> zdt.minusDays(1).toInstant();
            case W1 -> zdt.minusWeeks(1).toInstant();
            case MO1 -> zdt.minusMonths(1).toInstant();
        };
    }
}
