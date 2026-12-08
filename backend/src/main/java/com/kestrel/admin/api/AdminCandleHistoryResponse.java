package com.kestrel.admin.api;

import com.kestrel.marketdata.application.MarketDataAdminService;

import java.time.Instant;
import java.util.List;

public record AdminCandleHistoryResponse(
        int totalSeries,
        long totalStoredBars,
        List<SeriesEntry> series
) {
    public record SeriesEntry(
            String symbol,
            String timeframe,
            long storedBars,
            int targetBars,
            int providerDepthBars,
            String provider,
            String status,
            Instant oldestOpenTime,
            Instant newestOpenTime,
            String lastError,
            Instant updatedAt
    ) {
        public static SeriesEntry from(MarketDataAdminService.CandleHistorySeriesView v) {
            return new SeriesEntry(
                    v.symbol(),
                    v.timeframe(),
                    v.storedBars(),
                    v.targetBars(),
                    v.providerDepthBars(),
                    v.provider(),
                    v.status(),
                    v.oldestOpenTime(),
                    v.newestOpenTime(),
                    v.lastError(),
                    v.updatedAt()
            );
        }
    }

    public static AdminCandleHistoryResponse from(List<MarketDataAdminService.CandleHistorySeriesView> views) {
        List<SeriesEntry> entries = views.stream().map(SeriesEntry::from).toList();
        long total = entries.stream().mapToLong(SeriesEntry::storedBars).sum();
        return new AdminCandleHistoryResponse(entries.size(), total, entries);
    }
}
