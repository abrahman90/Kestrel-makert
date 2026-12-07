package com.kestrel.admin.api;

import com.kestrel.common.util.AssetClass;
import com.kestrel.marketdata.application.SymbolRef;

public record AdminSymbolResponse(
        Long id,
        String symbol,
        String name,
        String exchange,
        AssetClass assetClass,
        String sector,
        int priceScale,
        boolean active
) {
    public static AdminSymbolResponse from(SymbolRef ref) {
        return new AdminSymbolResponse(
                ref.id(),
                ref.symbol(),
                ref.name(),
                ref.exchange(),
                ref.category(),
                ref.sectorOrBase(),
                ref.decimals(),
                ref.active()
        );
    }
}
