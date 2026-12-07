package com.kestrel.marketdata.application;

import com.kestrel.common.util.AssetClass;

public record SymbolRef(
        Long id,
        String symbol,
        String name,
        String exchange,
        AssetClass category,
        String sectorOrBase,
        int decimals,
        boolean active
) {
}
