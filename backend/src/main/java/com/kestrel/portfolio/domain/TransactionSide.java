package com.kestrel.portfolio.domain;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

public enum TransactionSide {
    BUY("Buy"),
    SELL("Sell"),
    DIVIDEND("Dividend"),
    DEPOSIT("Deposit");

    private final String label;

    TransactionSide(String label) {
        this.label = label;
    }

    @JsonValue
    public String getLabel() {
        return label;
    }

    @JsonCreator
    public static TransactionSide fromString(String value) {
        for (TransactionSide s : values()) {
            if (s.label.equalsIgnoreCase(value) || s.name().equalsIgnoreCase(value)) {
                return s;
            }
        }
        throw new IllegalArgumentException("Unknown transaction side: " + value);
    }
}
