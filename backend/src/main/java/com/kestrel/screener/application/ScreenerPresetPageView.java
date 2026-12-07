package com.kestrel.screener.application;

import java.util.List;

public record ScreenerPresetPageView(
        List<ScreenerPresetView> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
}
