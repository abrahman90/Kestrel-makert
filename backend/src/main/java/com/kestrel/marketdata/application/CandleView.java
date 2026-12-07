package com.kestrel.marketdata.application;

public record CandleView(
        long time,
        double open,
        double high,
        double low,
        double close,
        double volume
) {
}
