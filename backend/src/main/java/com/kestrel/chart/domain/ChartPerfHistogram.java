package com.kestrel.chart.domain;

/**
 * Fixed-bin logarithmic histograms for mergeable hourly chart performance aggregates.
 * Each array stores counts for {@code bounds.length + 1} bins (last bin is the overflow
 * tail {@code > bounds[last]}), enabling accurate, deterministic {@code p50/p95/p99}
 * computation across arbitrarily merged hours, symbols, timeframes, or perf modes.
 */
public final class ChartPerfHistogram {

    /** 21 upper bounds + 1 overflow bin = 22 bins (ms). */
    public static final double[] LATENCY_MS_BOUNDS = {
            10, 25, 50, 75, 100, 150, 200, 300, 400, 500,
            750, 1000, 1500, 2000, 3000, 5000, 8000, 12000, 20000, 30000, 60000
    };

    /** 15 upper bounds + 1 overflow bin = 16 bins (React commits/sec). */
    public static final double[] COMMIT_RATE_BOUNDS = {
            0, 0.5, 1, 2, 3, 5, 8, 12, 16, 20, 30, 45, 60, 90, 120
    };

    /** 13 upper bounds + 1 overflow bin = 14 bins (WebSocket messages/sec). */
    public static final double[] WS_MSG_RATE_BOUNDS = {
            0, 1, 2, 5, 10, 20, 35, 50, 75, 100, 150, 250, 500
    };

    /** 15 upper bounds + 1 overflow bin = 16 bins (JS heap MB). */
    public static final double[] JS_HEAP_MB_BOUNDS = {
            20, 40, 60, 80, 100, 125, 150, 200, 250, 300, 400, 500, 750, 1000, 1500
    };

    public static final int LATENCY_BINS = LATENCY_MS_BOUNDS.length + 1;
    public static final int COMMIT_RATE_BINS = COMMIT_RATE_BOUNDS.length + 1;
    public static final int WS_MSG_RATE_BINS = WS_MSG_RATE_BOUNDS.length + 1;
    public static final int JS_HEAP_BINS = JS_HEAP_MB_BOUNDS.length + 1;

    private ChartPerfHistogram() {
    }

    public static long[] empty(int bins) {
        return new long[bins];
    }

    public static void record(long[] counts, double[] bounds, double value) {
        if (counts == null || bounds == null || !Double.isFinite(value) || value < 0) {
            return;
        }
        int idx = binIndex(bounds, value);
        if (idx >= 0 && idx < counts.length) {
            counts[idx]++;
        }
    }

    public static int binIndex(double[] bounds, double value) {
        for (int i = 0; i < bounds.length; i++) {
            if (value <= bounds[i]) {
                return i;
            }
        }
        return bounds.length;
    }

    public static void mergeInto(long[] target, long[] delta) {
        if (target == null || delta == null) {
            return;
        }
        int len = Math.min(target.length, delta.length);
        for (int i = 0; i < len; i++) {
            target[i] += Math.max(0L, delta[i]);
        }
    }

    public static long totalCount(long[] counts) {
        if (counts == null) {
            return 0L;
        }
        long sum = 0L;
        for (long c : counts) {
            if (c > 0) {
                sum += c;
            }
        }
        return sum;
    }

    /**
     * Computes a linear-interpolated quantile (e.g., 0.50, 0.95, 0.99) from fixed-bin counts.
     * Returns {@code null} when the histogram has zero observations.
     */
    public static Double percentile(long[] counts, double[] bounds, double quantile) {
        if (counts == null || bounds == null || counts.length == 0) {
            return null;
        }
        long total = totalCount(counts);
        if (total == 0L) {
            return null;
        }
        double clampedQ = Math.max(0.0, Math.min(1.0, quantile));
        double targetRank = clampedQ * total;
        long cumulative = 0L;

        for (int i = 0; i < counts.length; i++) {
            long binCount = Math.max(0L, counts[i]);
            if (binCount == 0L) {
                continue;
            }
            long prevCumulative = cumulative;
            cumulative += binCount;
            if (cumulative >= targetRank) {
                double lower = (i == 0) ? 0.0 : bounds[Math.min(i - 1, bounds.length - 1)];
                double upper = (i < bounds.length)
                        ? bounds[i]
                        : bounds[bounds.length - 1] * 1.25;
                double fraction = Math.max(0.0, Math.min(1.0, (targetRank - prevCumulative) / binCount));
                double value = lower + (upper - lower) * fraction;
                return Math.round(value * 10.0) / 10.0;
            }
        }
        return Math.round(bounds[bounds.length - 1] * 10.0) / 10.0;
    }
}
