package com.kestrel.watchlist.api;

import com.kestrel.watchlist.application.WatchlistView;

import java.util.List;
import java.util.UUID;

/**
 * Matches frontend {@code WatchlistGroup} in {@code src/types/market.ts}.
 */
public record WatchlistResponse(
        UUID id,
        String name,
        List<String> symbols
) {
    public static WatchlistResponse from(WatchlistView view) {
        return new WatchlistResponse(view.id(), view.name(), view.symbols());
    }
}
