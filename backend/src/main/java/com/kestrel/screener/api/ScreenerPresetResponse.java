package com.kestrel.screener.api;

import com.kestrel.screener.application.ScreenerPresetView;

import java.util.UUID;

/**
 * Flat JSON response matching frontend {@code ScreenerPreset} in {@code src/types/market.ts}.
 */
public record ScreenerPresetResponse(
        UUID id,
        String name,
        String category,
        String minChangePct,
        String maxChangePct,
        String minRsi,
        String maxRsi,
        String maFilter,
        String minPrice,
        String maxPrice
) {
    public static ScreenerPresetResponse from(ScreenerPresetView v) {
        return new ScreenerPresetResponse(
                v.id(),
                v.name(),
                v.category(),
                v.minChangePct(),
                v.maxChangePct(),
                v.minRsi(),
                v.maxRsi(),
                v.maFilter(),
                v.minPrice(),
                v.maxPrice()
        );
    }
}
