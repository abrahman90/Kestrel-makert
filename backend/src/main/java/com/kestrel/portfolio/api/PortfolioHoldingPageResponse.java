package com.kestrel.portfolio.api;

import com.kestrel.portfolio.application.PortfolioHoldingPageView;

import java.util.List;

public record PortfolioHoldingPageResponse(
        List<PortfolioHoldingResponse> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
    public static PortfolioHoldingPageResponse from(PortfolioHoldingPageView view) {
        return new PortfolioHoldingPageResponse(
                view.items().stream().map(PortfolioHoldingResponse::from).toList(),
                view.page(),
                view.size(),
                view.totalElements(),
                view.totalPages()
        );
    }
}
