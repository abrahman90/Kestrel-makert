package com.kestrel.admin.api;

import com.kestrel.common.util.AssetClass;
import com.kestrel.marketdata.application.MarketDataAdminService;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

public record CreateAdminSymbolRequest(
        @NotBlank(message = "symbol is required")
        String symbol,

        @NotBlank(message = "name is required")
        String name,

        @NotBlank(message = "exchange is required")
        String exchange,

        @NotNull(message = "assetClass is required")
        AssetClass assetClass,

        String sector,
        Integer priceScale
) {
    public MarketDataAdminService.CreateSymbolCommand toCommand() {
        return new MarketDataAdminService.CreateSymbolCommand(
                symbol, name, exchange, assetClass, sector, priceScale);
    }
}
