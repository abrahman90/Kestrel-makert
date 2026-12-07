package com.kestrel.portfolio.api;

import com.kestrel.portfolio.application.PortfolioService;
import com.kestrel.portfolio.domain.AccountType;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;

import java.math.BigDecimal;

public record DepositRequest(
        @NotNull(message = "amount is required")
        @Positive(message = "amount must be greater than 0")
        BigDecimal amount,

        AccountType accountType
) {
    public PortfolioService.DepositCommand toCommand() {
        return new PortfolioService.DepositCommand(amount, accountType);
    }
}
