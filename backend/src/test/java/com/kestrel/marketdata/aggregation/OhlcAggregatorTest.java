package com.kestrel.marketdata.aggregation;

import com.kestrel.common.events.CandleUpdateEvent;
import com.kestrel.common.events.NormalizedTickEvent;
import com.kestrel.common.util.Timeframe;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class OhlcAggregatorTest {

    private SimpleMeterRegistry meterRegistry;
    private OhlcAggregator aggregator;

    @BeforeEach
    void setUp() {
        meterRegistry = new SimpleMeterRegistry();
        aggregator = new OhlcAggregator(meterRegistry);
    }

    @Test
    void alignsUtcDailyWeeklyMondayAndCalendarMonthlyBoundaries() {
        // 2026-11-29 is Sunday -> ISO week started Monday 2026-11-23 00:00:00Z
        Instant sundayLate = Instant.parse("2026-11-29T23:59:59Z");
        Instant mondayStart = Instant.parse("2026-11-30T00:00:00Z");

        assertThat(CandleTimeBuckets.bucketStart(Timeframe.D1, sundayLate))
                .isEqualTo(Instant.parse("2026-11-29T00:00:00Z"));
        assertThat(CandleTimeBuckets.bucketStart(Timeframe.W1, sundayLate))
                .isEqualTo(Instant.parse("2026-11-23T00:00:00Z"));
        assertThat(CandleTimeBuckets.bucketStart(Timeframe.W1, mondayStart))
                .isEqualTo(Instant.parse("2026-11-30T00:00:00Z"));

        // True UTC calendar months (28/29/30/31 days, not fixed 2592000s)
        Instant jan31 = Instant.parse("2024-01-31T23:59:59Z");
        Instant feb29Leap = Instant.parse("2024-02-29T18:30:00Z");
        Instant mar01 = Instant.parse("2024-03-01T00:00:00Z");

        assertThat(CandleTimeBuckets.bucketStart(Timeframe.MO1, jan31))
                .isEqualTo(Instant.parse("2024-01-01T00:00:00Z"));
        assertThat(CandleTimeBuckets.bucketStart(Timeframe.MO1, feb29Leap))
                .isEqualTo(Instant.parse("2024-02-01T00:00:00Z"));
        assertThat(CandleTimeBuckets.bucketStart(Timeframe.MO1, mar01))
                .isEqualTo(Instant.parse("2024-03-01T00:00:00Z"));
        assertThat(CandleTimeBuckets.nextBucketStart(Timeframe.MO1, Instant.parse("2024-02-01T00:00:00Z")))
                .isEqualTo(Instant.parse("2024-03-01T00:00:00Z"));
    }

    @Test
    void aggregatesOhlcIncludingOutOfOrderTickInsideOpenBucket() {
        Instant t1 = Instant.parse("2026-11-25T10:00:10Z");
        Instant t2 = Instant.parse("2026-11-25T10:00:35Z");
        Instant tEarlier = Instant.parse("2026-11-25T10:00:05Z"); // slightly late but still inside open 10:00 bucket
        Instant tMid = Instant.parse("2026-11-25T10:00:20Z");

        aggregator.aggregateForTimeframe(tick("100.00", "10", t1), Timeframe.M1);
        aggregator.aggregateForTimeframe(tick("105.00", "20", t2), Timeframe.M1);
        aggregator.aggregateForTimeframe(tick("98.00", "5", tEarlier), Timeframe.M1);
        List<CandleUpdateEvent> latest = aggregator.aggregateForTimeframe(tick("107.50", "15", tMid), Timeframe.M1);

        assertThat(latest).hasSize(1);
        CandleUpdateEvent c = latest.get(0);
        assertThat(c.closed()).isFalse();
        assertThat(c.time()).isEqualTo(Instant.parse("2026-11-25T10:00:00Z").getEpochSecond());
        assertThat(c.open()).isEqualByComparingTo("98.00");   // earliest timestamp in bucket
        assertThat(c.high()).isEqualByComparingTo("107.50");
        assertThat(c.low()).isEqualByComparingTo("98.00");
        assertThat(c.close()).isEqualByComparingTo("105.00"); // latest timestamp in bucket (t2 > tMid)
        assertThat(c.volume()).isEqualByComparingTo("50");
    }

    @Test
    void skipsEmptyBucketsWithoutSyntheticCandlesAndDropsLateTicksForClosedBuckets() {
        // Tick in 10:00 bucket
        aggregator.aggregateForTimeframe(tick("100.00", "10", Instant.parse("2026-11-25T10:00:15Z")), Timeframe.M1);

        // Next tick jumps to 10:05 (10:01..10:04 have zero ticks -> no synthetic candles emitted)
        List<CandleUpdateEvent> gapEvents = aggregator.aggregateForTimeframe(
                tick("102.00", "12", Instant.parse("2026-11-25T10:05:10Z")), Timeframe.M1);

        assertThat(gapEvents).hasSize(2);
        assertThat(gapEvents.get(0).closed()).isTrue();
        assertThat(gapEvents.get(0).time()).isEqualTo(Instant.parse("2026-11-25T10:00:00Z").getEpochSecond());
        assertThat(gapEvents.get(1).closed()).isFalse();
        assertThat(gapEvents.get(1).time()).isEqualTo(Instant.parse("2026-11-25T10:05:00Z").getEpochSecond());

        // Late tick targeting already-closed 10:00 bucket -> dropped and metric incremented
        List<CandleUpdateEvent> lateResult = aggregator.aggregateForTimeframe(
                tick("99.00", "4", Instant.parse("2026-11-25T10:00:45Z")), Timeframe.M1);

        assertThat(lateResult).isEmpty();
        assertThat(meterRegistry.counter("kestrel.marketdata.ticks.late.dropped").count()).isEqualTo(1.0);
    }

    @Test
    void flushesAllOpenFormingCandlesAcrossNineTimeframesOnShutdown() {
        aggregator.aggregate(tick("141.95", "100", Instant.parse("2026-11-25T14:32:10Z")));

        List<CandleUpdateEvent> flushed = aggregator.flushAll();
        assertThat(flushed).hasSize(Timeframe.values().length);
        assertThat(flushed).allMatch(c -> !c.closed());
    }

    private NormalizedTickEvent tick(String price, String volume, Instant ts) {
        BigDecimal p = new BigDecimal(price);
        return new NormalizedTickEvent(1L, "NVDA", p, p, p, new BigDecimal(volume), ts, 2);
    }
}
