package com.kestrel.admin.api;

import com.kestrel.common.util.AssetClass;
import com.kestrel.marketdata.application.MarketDataAdminService;

public record UpdateAdminSymbolRequest(
        String name,
        String exchange,
        AssetClass assetClass,
        String sector,
        Integer priceScale,
        Boolean active
) {
    public MarketDataAdminService.UpdateSymbolCommand toCommand() {
        return new MarketDataAdminService.UpdateSymbolCommand(
                name, exchange, assetClass, sector, priceScale, active);
    }
}
