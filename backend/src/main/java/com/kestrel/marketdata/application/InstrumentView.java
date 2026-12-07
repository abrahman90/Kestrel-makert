package com.kestrel.marketdata.application;

import com.kestrel.common.util.AssetClass;
import com.kestrel.common.util.MarketDataStatus;
import com.kestrel.marketdata.domain.MaSignal;
import com.kestrel.marketdata.domain.MarketStatus;

import java.time.Instant;
import java.util.List;

public record InstrumentView(
        String symbol,
        String name,
        String exchange,
        AssetClass category,
        double price,
        double prevClose,
        double change,
        double changePercent,
        double high24h,
        double low24h,
        double high52w,
        double low52w,
        double bid,
        double ask,
        String spread,
        double volume24h,
        String volumeLabel,
        Double marketCap,
        String marketCapLabel,
        int decimals,
        MarketStatus status,
        double rsi14,
        MaSignal maSignal,
        String sectorOrBase,
        List<Double> sparkline,
        String dataSource,
        Long quoteAgeSeconds,
        MarketDataStatus dataStatus,
        String providerName,
        Instant lastUpdatedAt,
        Long delaySeconds
) {
    public InstrumentView(
            String symbol,
            String name,
            String exchange,
            AssetClass category,
            double price,
            double prevClose,
            double change,
            double changePercent,
            double high24h,
            double low24h,
            double high52w,
            double low52w,
            double bid,
            double ask,
            String spread,
            double volume24h,
            String volumeLabel,
            Double marketCap,
            String marketCapLabel,
            int decimals,
            MarketStatus status,
            double rsi14,
            MaSignal maSignal,
            String sectorOrBase,
            List<Double> sparkline,
            String dataSource,
            Long quoteAgeSeconds) {
        this(
                symbol, name, exchange, category, price, prevClose, change, changePercent,
                high24h, low24h, high52w, low52w, bid, ask, spread, volume24h, volumeLabel,
                marketCap, marketCapLabel, decimals, status, rsi14, maSignal, sectorOrBase,
                sparkline, dataSource, quoteAgeSeconds, null, null, null, null
        );
    }
}
