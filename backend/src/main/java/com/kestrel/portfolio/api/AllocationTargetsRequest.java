package com.kestrel.portfolio.api;

import com.kestrel.portfolio.application.PortfolioService;
import com.kestrel.portfolio.domain.AccountType;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

import java.math.BigDecimal;
import java.util.List;

public record AllocationTargetsRequest(
        AccountType accountType,
        @NotNull(message = "targets list is required")
        @Valid
        List<TargetEntry> targets
) {
    public record TargetEntry(
            @NotBlank(message = "symbol is required")
            String symbol,

            @NotNull(message = "allocationTargetPct is required")
            BigDecimal allocationTargetPct
    ) {
    }

    public List<PortfolioService.AllocationTargetItem> toItems() {
        return targets.stream()
                .map(t -> new PortfolioService.AllocationTargetItem(t.symbol(), t.allocationTargetPct()))
                .toList();
    }
}
