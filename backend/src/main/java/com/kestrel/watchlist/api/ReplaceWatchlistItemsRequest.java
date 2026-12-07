package com.kestrel.watchlist.api;

import jakarta.validation.constraints.NotNull;

import java.util.List;

public record ReplaceWatchlistItemsRequest(
        @NotNull(message = "symbols is required")
        List<String> symbols
) {
}
