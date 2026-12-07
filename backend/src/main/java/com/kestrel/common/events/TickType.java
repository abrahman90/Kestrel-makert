package com.kestrel.common.events;

/**
 * Classifies incoming market data updates so quote-only order-book updates (e.g. Binance
 * {@code @bookTicker} best bid/ask) remain distinguishable from executed trade ticks
 * ({@code @aggTrade}) and polled reference quotes (Twelve Data {@code /quote}).
 */
public enum TickType {
    /** Executed trade event with traded price and traded volume. Updates both quotes and OHLC candles. */
    TRADE,
    /** Top-of-book bid/ask quote update only. Updates live bid/ask quotes without altering traded OHLC candles or volume. */
    QUOTE,
    /** Provider REST poll quote (e.g. Twelve Data Forex/Stocks/Indices/Commodities). Updates quotes and OHLC candles. */
    POLL;

    public boolean affectsCandles() {
        return this != QUOTE;
    }
}
