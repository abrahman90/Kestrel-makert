package com.kestrel.watchlist.application;

import java.util.List;
import java.util.UUID;

public record WatchlistView(
        UUID id,
        String name,
        List<String> symbols
) {
}
