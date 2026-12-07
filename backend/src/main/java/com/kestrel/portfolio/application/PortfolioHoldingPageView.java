package com.kestrel.portfolio.application;

import java.util.List;

public record PortfolioHoldingPageView(
        List<PortfolioHoldingView> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
}
