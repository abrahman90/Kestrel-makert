package com.kestrel.chart.application;

import com.kestrel.chart.domain.ChartAnalyticsBucketRepository;
import com.kestrel.common.config.KestrelProperties;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;

/**
 * Fallback scheduled retention pruner for {@code chart_perf_hourly_agg} complementing the
 * TimescaleDB 30-day retention policy installed by V15.
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class ChartAnalyticsRetentionService {

    private final ChartAnalyticsBucketRepository repository;
    private final KestrelProperties properties;

    @Scheduled(fixedDelayString = "${kestrel.analytics.retention-cleanup-interval-ms:21600000}")
    public int pruneExpiredBuckets() {
        return pruneExpiredBuckets(Clock.systemUTC());
    }

    public int pruneExpiredBuckets(Clock clock) {
        int retentionDays = Math.max(1, properties.getAnalytics().getRetentionDays());
        Instant cutoff = clock.instant().minus(retentionDays, ChronoUnit.DAYS).truncatedTo(ChronoUnit.HOURS);
        int deleted = repository.deleteOlderThan(cutoff);
        if (deleted > 0) {
            log.info("Pruned {} hourly chart performance aggregate rows older than {} days", deleted, retentionDays);
        }
        return deleted;
    }
}
