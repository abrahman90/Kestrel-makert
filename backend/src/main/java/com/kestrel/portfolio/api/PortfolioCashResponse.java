package com.kestrel.portfolio.api;

import com.kestrel.portfolio.application.PortfolioCashView;
import com.kestrel.portfolio.domain.AccountType;

import java.math.BigDecimal;

public record PortfolioCashResponse(
        AccountType accountType,
        BigDecimal cashUsd
) {
    public static PortfolioCashResponse from(PortfolioCashView view) {
        return new PortfolioCashResponse(view.accountType(), view.cashUsd());
    }
}
