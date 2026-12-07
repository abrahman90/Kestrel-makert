package com.kestrel.portfolio.application;

import java.util.List;

public record PortfolioTransactionPageView(
        List<PortfolioTransactionView> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
}
