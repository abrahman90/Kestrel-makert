package com.kestrel.marketdata.collector;

import com.kestrel.common.events.RawTickEvent;
import com.kestrel.marketdata.domain.SymbolEntity;

import java.util.function.Consumer;

public interface MarketDataProvider {

    String name();

    void start(Consumer<RawTickEvent> tickConsumer);

    void stop();

    boolean isRunning();

    /**
     * Optional dynamic symbol hook so newly added symbols begin streaming without restart
     * (also used by Step 11 automatic symbol catalogs).
     */
    default void addSymbol(SymbolEntity symbol) {
        // Default no-op for providers with fixed subscriptions
    }

    /**
     * Optional dynamic symbol hook so deactivated symbols stop emitting ticks immediately.
     */
    default void removeSymbol(String symbolCode) {
        // Default no-op
    }
}
