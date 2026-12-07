package com.kestrel.marketdata.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.kestrel.common.util.AssetClass;
import com.kestrel.common.util.MarketDataStatus;
import com.kestrel.marketdata.application.InstrumentView;
import com.kestrel.marketdata.domain.MaSignal;
import com.kestrel.marketdata.domain.MarketStatus;

import java.time.Instant;
import java.util.List;

/**
 * Matches frontend {@code Instrument} in {@code src/types/market.ts} field-for-field,
 * enriched with provenance metadata ({@code dataStatus}, {@code providerName},
 * {@code lastUpdatedAt}, {@code delaySeconds}).
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record InstrumentResponse(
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
    public InstrumentResponse(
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
            List<Double> sparkline) {
        this(
                symbol, name, exchange, category, price, prevClose, change, changePercent,
                high24h, low24h, high52w, low52w, bid, ask, spread, volume24h, volumeLabel,
                marketCap, marketCapLabel, decimals, status, rsi14, maSignal, sectorOrBase,
                sparkline, null, null, null, null, null, null
        );
    }

    public InstrumentResponse(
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

    public static InstrumentResponse from(InstrumentView view) {
        return new InstrumentResponse(
                view.symbol(),
                view.name(),
                view.exchange(),
                view.category(),
                view.price(),
                view.prevClose(),
                view.change(),
                view.changePercent(),
                view.high24h(),
                view.low24h(),
                view.high52w(),
                view.low52w(),
                view.bid(),
                view.ask(),
                view.spread(),
                view.volume24h(),
                view.volumeLabel(),
                view.marketCap(),
                view.marketCapLabel(),
                view.decimals(),
                view.status(),
                view.rsi14(),
                view.maSignal(),
                view.sectorOrBase(),
                view.sparkline(),
                view.dataSource(),
                view.quoteAgeSeconds(),
                view.dataStatus(),
                view.providerName(),
                view.lastUpdatedAt(),
                view.delaySeconds()
        );
    }
}
