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
 * (default 90 days) without disturbing longer-horizon timeframes ({@code 5m}..{@code 1M})
 * and while strictly preserving at least the newest {@code maxPlanHistoryBars} {@code 1m} bars
 * per symbol so deep plan history is never dropped for any asset class.
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class CandleRetentionService {

    private static final int MIN_SAFE_RETENTION_DAYS_1M = 30;

    private final JdbcTemplate jdbcTemplate;
    private final KestrelProperties properties;

    @Scheduled(fixedDelayString = "${kestrel.marketdata.retention-cleanup-interval-ms:21600000}")
    public int pruneOldOneMinuteCandles() {
        int configuredDays = properties.getMarketdata().getRetentionDays1m();
        int retentionDays = Math.max(MIN_SAFE_RETENTION_DAYS_1M, configuredDays);
        int protectedBars = Math.max(5000, properties.getPlans().highestConfiguredHistoryBars());
        Instant cutoff = Instant.now().minus(retentionDays, ChronoUnit.DAYS);

        // Only delete 1m rows that are BOTH older than the calendar cutoff AND strictly older
        // than the protectedBars-th newest 1m bar for that symbol. Symbols with <= protectedBars
        // 1m bars get a 1970 sentinel so zero rows are ever deleted.
        int deleted = jdbcTemplate.update(
                """
                DELETE FROM candles c
                WHERE c.timeframe = '1m'
                  AND c.open_time < ?
                  AND c.open_time < COALESCE((
                      SELECT c2.open_time
                      FROM candles c2
                      WHERE c2.symbol_id = c.symbol_id
                        AND c2.timeframe = '1m'
                      ORDER BY c2.open_time DESC
                      OFFSET ? LIMIT 1
                  ), TIMESTAMPTZ '1970-01-01T00:00:00Z')
                """,
                Timestamp.from(cutoff),
                Math.max(0, protectedBars - 1));
        if (deleted > 0) {
            log.info("Pruned {} 1m candles older than {} days (preserving latest {} bars/symbol)",
                    deleted, retentionDays, protectedBars);
        }
        return deleted;
    }
}
