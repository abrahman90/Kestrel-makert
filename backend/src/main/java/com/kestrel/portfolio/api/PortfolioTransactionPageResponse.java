package com.kestrel.portfolio.api;

import com.kestrel.portfolio.application.PortfolioTransactionPageView;

import java.util.List;

public record PortfolioTransactionPageResponse(
        List<PortfolioTransactionResponse> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
    public static PortfolioTransactionPageResponse from(PortfolioTransactionPageView view) {
        return new PortfolioTransactionPageResponse(
                view.items().stream().map(PortfolioTransactionResponse::from).toList(),
                view.page(),
                view.size(),
                view.totalElements(),
                view.totalPages()
        );
    }
}
