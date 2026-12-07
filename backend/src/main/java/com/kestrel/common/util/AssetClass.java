package com.kestrel.common.util;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

public enum AssetClass {
    INDEX("Indices"),
    FOREX("Forex"),
    CRYPTO("Crypto"),
    STOCK("Stocks"),
    COMMODITY("Commodities");

    private final String label;

    AssetClass(String label) {
        this.label = label;
    }

    @JsonValue
    public String getLabel() {
        return label;
    }

    @JsonCreator
    public static AssetClass fromString(String value) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("AssetClass must not be blank");
        }
        String trimmed = value.trim();
        for (AssetClass ac : values()) {
            if (ac.label.equalsIgnoreCase(trimmed) || ac.name().equalsIgnoreCase(trimmed)) {
                return ac;
            }
        }
        throw new IllegalArgumentException("Unknown asset class: " + value);
    }
}
