package com.kestrel.portfolio.api;

import com.kestrel.portfolio.application.PortfolioService;

import java.math.BigDecimal;

public record AllocationTargetResponse(
        String symbol,
        BigDecimal allocationTargetPct
) {
    public static AllocationTargetResponse from(PortfolioService.AllocationTargetItem item) {
        return new AllocationTargetResponse(item.symbol(), item.allocationTargetPct());
    }
}
