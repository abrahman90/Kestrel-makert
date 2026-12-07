package com.kestrel.screener.application;

import com.kestrel.marketdata.application.InstrumentSnapshot;

import java.util.List;

public record ScreenerRunResultView(
        List<InstrumentSnapshot> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
}
