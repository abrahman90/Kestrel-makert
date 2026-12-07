package com.kestrel.marketdata.collector;

import com.kestrel.common.config.KestrelProperties;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;

/**
 * Selectively prunes {@code 1m} candles older than {@code kestrel.marketdata.retention-days-1m}
 * (default 90 days) without disturbing longer-horizon timeframes ({@code 1h}, {@code 1D},
 * {@code 1W}, {@code 1M}) stored in the shared {@code candles} hypertable.
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class CandleRetentionService {

    private final JdbcTemplate jdbcTemplate;
    private final KestrelProperties properties;

    @Scheduled(fixedDelayString = "${kestrel.marketdata.retention-cleanup-interval-ms:21600000}")
    public int pruneOldOneMinuteCandles() {
        int retentionDays = Math.max(1, properties.getMarketdata().getRetentionDays1m());
        Instant cutoff = Instant.now().minus(retentionDays, ChronoUnit.DAYS);
        int deleted = jdbcTemplate.update(
                "DELETE FROM candles WHERE timeframe = '1m' AND open_time < ?",
                Timestamp.from(cutoff));
        if (deleted > 0) {
            log.info("Pruned {} 1m candles older than {} days", deleted, retentionDays);
        }
        return deleted;
    }
}
