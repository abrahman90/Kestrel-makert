package com.kestrel.portfolio.api;

import com.kestrel.portfolio.application.PortfolioSummaryView;
import com.kestrel.portfolio.domain.AccountType;

import java.math.BigDecimal;

public record PortfolioSummaryResponse(
        AccountType accountType,
        BigDecimal cashUsd,
        BigDecimal marketValueUsd,
        BigDecimal totalEquityUsd,
        BigDecimal unrealizedPnlUsd,
        BigDecimal realizedPnlUsd,
        BigDecimal totalFeesUsd
) {
    public static PortfolioSummaryResponse from(PortfolioSummaryView v) {
        return new PortfolioSummaryResponse(
                v.accountType(),
                v.cashUsd(),
                v.marketValueUsd(),
                v.totalEquityUsd(),
                v.unrealizedPnlUsd(),
                v.realizedPnlUsd(),
                v.totalFeesUsd()
        );
    }
}
