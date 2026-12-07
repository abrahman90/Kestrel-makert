package com.kestrel.screener.application;

import java.util.UUID;

public record ScreenerPresetView(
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
}
