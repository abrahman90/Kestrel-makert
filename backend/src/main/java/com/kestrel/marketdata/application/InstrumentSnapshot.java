package com.kestrel.marketdata.application;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.kestrel.common.util.AssetClass;
import com.kestrel.common.util.MarketDataStatus;

import java.time.Instant;
import java.util.List;

/**
 * ArchUnit-safe cross-module projection of {@link InstrumentView} matching frontend
 * {@code Instrument} in {@code src/types/market.ts} without exposing {@code marketdata.domain}
 * enums to consumer modules such as {@code screener}.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record InstrumentSnapshot(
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
        String status,
        double rsi14,
        String maSignal,
        String sectorOrBase,
        List<Double> sparkline,
        String dataSource,
        Long quoteAgeSeconds,
        MarketDataStatus dataStatus,
        String providerName,
        Instant lastUpdatedAt,
        Long delaySeconds
) {
    public InstrumentSnapshot(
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
            String status,
            double rsi14,
            String maSignal,
            String sectorOrBase,
            List<Double> sparkline) {
        this(
                symbol, name, exchange, category, price, prevClose, change, changePercent,
                high24h, low24h, high52w, low52w, bid, ask, spread, volume24h, volumeLabel,
                marketCap, marketCapLabel, decimals, status, rsi14, maSignal, sectorOrBase,
                sparkline, null, null, null, null, null, null
        );
    }

    public static InstrumentSnapshot from(InstrumentView v) {
        return new InstrumentSnapshot(
                v.symbol(),
                v.name(),
                v.exchange(),
                v.category(),
                v.price(),
                v.prevClose(),
                v.change(),
                v.changePercent(),
                v.high24h(),
                v.low24h(),
                v.high52w(),
                v.low52w(),
                v.bid(),
                v.ask(),
                v.spread(),
                v.volume24h(),
                v.volumeLabel(),
                v.marketCap(),
                v.marketCapLabel(),
                v.decimals(),
                v.status().getLabel(),
                v.rsi14(),
                v.maSignal().getLabel(),
                v.sectorOrBase(),
                v.sparkline(),
                v.dataSource(),
                v.quoteAgeSeconds(),
                v.dataStatus(),
                v.providerName(),
                v.lastUpdatedAt(),
                v.delaySeconds()
        );
    }
}
