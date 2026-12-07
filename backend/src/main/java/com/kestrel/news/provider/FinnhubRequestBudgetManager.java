package com.kestrel.news.provider;

import com.kestrel.common.config.KestrelProperties;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayDeque;
import java.util.Deque;

/**
 * Shared Finnhub request budget manager enforcing both a per-minute sliding-window cap
 * and a daily UTC-midnight-resetting cap from configuration. Shared across all Finnhub
 * endpoints so background jobs never exceed the configured quota.
 */
@Component
public class FinnhubRequestBudgetManager {

    private final KestrelProperties properties;
    private final Clock clock;
    private final Deque<Long> minuteTimestampsMs = new ArrayDeque<>();
    private LocalDate currentUtcDay;
    private int dailyUsed;

    @Autowired
    public FinnhubRequestBudgetManager(KestrelProperties properties, MeterRegistry meterRegistry) {
        this(properties, meterRegistry, Clock.systemUTC());
    }

    public FinnhubRequestBudgetManager(KestrelProperties properties, MeterRegistry meterRegistry, Clock clock) {
        this.properties = properties;
        this.clock = clock;
        this.currentUtcDay = LocalDate.ofInstant(clock.instant(), ZoneOffset.UTC);
        this.dailyUsed = 0;

        Gauge.builder("kestrel.news.finnhub.budget.minute.remaining", this, FinnhubRequestBudgetManager::remainingThisMinute)
                .description("Remaining Finnhub API request permits in the current 60-second window")
                .register(meterRegistry);
        Gauge.builder("kestrel.news.finnhub.budget.day.remaining", this, FinnhubRequestBudgetManager::remainingToday)
                .description("Remaining Finnhub API request permits for the current UTC day")
                .register(meterRegistry);
    }

    public synchronized boolean tryAcquire() {
        Instant now = clock.instant();
        evictExpiredAndRollDay(now);

        int minuteLimit = Math.max(0, properties.getNews().getFinnhub().getBudgetPerMinute());
        int dayLimit = Math.max(0, properties.getNews().getFinnhub().getBudgetPerDay());
        if (minuteLimit == 0 || dayLimit == 0) {
            return false;
        }
        if (minuteTimestampsMs.size() >= minuteLimit || dailyUsed >= dayLimit) {
            return false;
        }
        minuteTimestampsMs.addLast(now.toEpochMilli());
        dailyUsed++;
        return true;
    }

    public synchronized int remainingThisMinute() {
        evictExpiredAndRollDay(clock.instant());
        int minuteLimit = Math.max(0, properties.getNews().getFinnhub().getBudgetPerMinute());
        return Math.max(0, minuteLimit - minuteTimestampsMs.size());
    }

    public synchronized int remainingToday() {
        evictExpiredAndRollDay(clock.instant());
        int dayLimit = Math.max(0, properties.getNews().getFinnhub().getBudgetPerDay());
        return Math.max(0, dayLimit - dailyUsed);
    }

    synchronized void resetForTesting() {
        minuteTimestampsMs.clear();
        currentUtcDay = LocalDate.ofInstant(clock.instant(), ZoneOffset.UTC);
        dailyUsed = 0;
    }

    private void evictExpiredAndRollDay(Instant now) {
        long cutoffMs = now.toEpochMilli() - 60_000L;
        while (!minuteTimestampsMs.isEmpty() && minuteTimestampsMs.peekFirst() <= cutoffMs) {
            minuteTimestampsMs.pollFirst();
        }
        LocalDate utcToday = LocalDate.ofInstant(now, ZoneOffset.UTC);
        if (!utcToday.equals(currentUtcDay)) {
            currentUtcDay = utcToday;
            dailyUsed = 0;
        }
    }
}
