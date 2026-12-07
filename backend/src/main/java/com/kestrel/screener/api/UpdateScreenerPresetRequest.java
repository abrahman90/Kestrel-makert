package com.kestrel.screener.api;

import com.kestrel.screener.application.ScreenerService;

public record UpdateScreenerPresetRequest(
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
    public ScreenerService.SavePresetCommand toCommand() {
        return new ScreenerService.SavePresetCommand(
                name, category, minChangePct, maxChangePct, minRsi, maxRsi, maFilter, minPrice, maxPrice);
    }
}
