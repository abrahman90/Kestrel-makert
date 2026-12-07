package com.kestrel.screener.api;

import com.kestrel.marketdata.application.InstrumentSnapshot;
import com.kestrel.screener.application.ScreenerRunResultView;

import java.util.List;

public record ScreenerRunResponse(
        List<InstrumentSnapshot> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
    public static ScreenerRunResponse from(ScreenerRunResultView view) {
        return new ScreenerRunResponse(
                view.items(),
                view.page(),
                view.size(),
                view.totalElements(),
                view.totalPages()
        );
    }
}
