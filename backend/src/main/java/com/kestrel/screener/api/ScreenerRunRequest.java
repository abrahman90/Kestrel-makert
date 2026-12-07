package com.kestrel.screener.api;

import com.kestrel.screener.application.ScreenerService;

public record ScreenerRunRequest(
        String category,
        String minChangePct,
        String maxChangePct,
        String minRsi,
        String maxRsi,
        String maFilter,
        String minPrice,
        String maxPrice,
        String sortBy,
        String sortDir,
        Integer page,
        Integer size
) {
    public ScreenerService.RunScreenerCommand toCommand() {
        return new ScreenerService.RunScreenerCommand(
                category,
                minChangePct,
                maxChangePct,
                minRsi,
                maxRsi,
                maFilter,
                minPrice,
                maxPrice,
                sortBy,
                sortDir,
                page == null ? 0 : page,
                size == null ? 20 : size
        );
    }
}
