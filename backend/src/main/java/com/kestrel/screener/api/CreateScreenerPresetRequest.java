package com.kestrel.screener.api;

import com.kestrel.screener.application.ScreenerService;
import jakarta.validation.constraints.NotBlank;

public record CreateScreenerPresetRequest(
        @NotBlank(message = "name is required")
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
