package com.kestrel.screener.api;

import com.kestrel.screener.application.ScreenerPresetPageView;

import java.util.List;

public record ScreenerPresetPageResponse(
        List<ScreenerPresetResponse> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
    public static ScreenerPresetPageResponse from(ScreenerPresetPageView view) {
        return new ScreenerPresetPageResponse(
                view.items().stream().map(ScreenerPresetResponse::from).toList(),
                view.page(),
                view.size(),
                view.totalElements(),
                view.totalPages()
        );
    }
}
