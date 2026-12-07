package com.kestrel.watchlist.api;

import com.kestrel.watchlist.application.WatchlistService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/watchlists")
@RequiredArgsConstructor
@Tag(name = "Watchlists", description = "User-owned symbol watchlists and ordered item management")
public class WatchlistController {

    private final WatchlistService watchlistService;

    @GetMapping
    @Operation(summary = "List authenticated user's watchlists")
    public List<WatchlistResponse> list() {
        return watchlistService.listForCurrentUser().stream()
                .map(WatchlistResponse::from)
                .toList();
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Create a new watchlist")
    public WatchlistResponse create(@Valid @RequestBody CreateWatchlistRequest request) {
        return WatchlistResponse.from(watchlistService.create(request.name(), request.symbols()));
    }

    @PatchMapping("/{id}")
    @Operation(summary = "Rename an owned watchlist")
    public WatchlistResponse rename(
            @PathVariable("id") UUID id,
            @Valid @RequestBody UpdateWatchlistRequest request) {
        return WatchlistResponse.from(watchlistService.rename(id, request.name()));
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Delete an owned watchlist")
    public void delete(@PathVariable("id") UUID id) {
        watchlistService.delete(id);
    }

    @PutMapping("/{id}/items")
    @Operation(summary = "Replace the ordered symbol list of an owned watchlist")
    public WatchlistResponse replaceItems(
            @PathVariable("id") UUID id,
            @Valid @RequestBody ReplaceWatchlistItemsRequest request) {
        return WatchlistResponse.from(watchlistService.replaceItems(id, request.symbols()));
    }
}
