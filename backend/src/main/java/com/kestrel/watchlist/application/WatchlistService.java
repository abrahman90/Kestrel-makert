package com.kestrel.watchlist.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.SymbolRef;
import com.kestrel.watchlist.domain.WatchlistEntity;
import com.kestrel.watchlist.domain.WatchlistItemEntity;
import com.kestrel.watchlist.domain.WatchlistItemId;
import com.kestrel.watchlist.domain.WatchlistItemRepository;
import com.kestrel.watchlist.domain.WatchlistRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class WatchlistService {

    private final WatchlistRepository watchlistRepository;
    private final WatchlistItemRepository watchlistItemRepository;
    private final MarketDataQueryService marketDataQueryService;
    private final CurrentUser currentUser;
    private final KestrelProperties properties;

    @Transactional(readOnly = true)
    public List<WatchlistView> listForCurrentUser() {
        UUID userId = currentUser.id();
        List<WatchlistEntity> watchlists = watchlistRepository.findByUserIdOrderByCreatedAtAsc(userId);
        if (watchlists.isEmpty()) {
            return List.of();
        }

        List<WatchlistView> views = new ArrayList<>(watchlists.size());
        for (WatchlistEntity wl : watchlists) {
            views.add(buildView(wl));
        }
        return views;
    }

    @Transactional(readOnly = true)
    public Set<Long> findAllWatchlistedSymbolIds() {
        return new LinkedHashSet<>(watchlistItemRepository.findDistinctWatchlistedSymbolIds());
    }

    @Transactional
    public WatchlistView create(String rawName, List<String> rawSymbols) {
        UUID userId = currentUser.id();
        String name = sanitizeName(rawName);

        int maxPerUser = Math.max(1, properties.getWatchlists().getMaxPerUser());
        if (watchlistRepository.countByUserId(userId) >= maxPerUser) {
            throw KestrelException.badRequest(
                    "WATCHLIST_LIMIT_EXCEEDED",
                    "Maximum of " + maxPerUser + " watchlists per user reached");
        }
        if (watchlistRepository.existsByUserIdAndNameIgnoreCase(userId, name)) {
            throw KestrelException.conflict(
                    "WATCHLIST_NAME_EXISTS",
                    "A watchlist named '" + name + "' already exists");
        }

        List<SymbolRef> validatedSymbols = resolveAndValidateSymbols(rawSymbols);

        WatchlistEntity saved = watchlistRepository.save(WatchlistEntity.builder()
                .userId(userId)
                .name(name)
                .build());

        saveOrderedItems(saved.getId(), validatedSymbols);
        return new WatchlistView(
                saved.getId(),
                saved.getName(),
                validatedSymbols.stream().map(SymbolRef::symbol).toList()
        );
    }

    @Transactional
    public WatchlistView rename(UUID watchlistId, String rawName) {
        UUID userId = currentUser.id();
        WatchlistEntity wl = requireOwnedWatchlist(watchlistId, userId);
        String name = sanitizeName(rawName);

        if (!wl.getName().equalsIgnoreCase(name)
                && watchlistRepository.existsByUserIdAndNameIgnoreCase(userId, name)) {
            throw KestrelException.conflict(
                    "WATCHLIST_NAME_EXISTS",
                    "A watchlist named '" + name + "' already exists");
        }

        wl.setName(name);
        WatchlistEntity saved = watchlistRepository.save(wl);
        return buildView(saved);
    }

    @Transactional
    public void delete(UUID watchlistId) {
        UUID userId = currentUser.id();
        WatchlistEntity wl = requireOwnedWatchlist(watchlistId, userId);
        watchlistRepository.delete(wl);
    }

    @Transactional
    public WatchlistView replaceItems(UUID watchlistId, List<String> rawSymbols) {
        UUID userId = currentUser.id();
        WatchlistEntity wl = requireOwnedWatchlist(watchlistId, userId);

        List<SymbolRef> validatedSymbols = resolveAndValidateSymbols(rawSymbols);

        watchlistItemRepository.deleteByIdWatchlistId(wl.getId());
        watchlistItemRepository.flush();
        saveOrderedItems(wl.getId(), validatedSymbols);

        return new WatchlistView(
                wl.getId(),
                wl.getName(),
                validatedSymbols.stream().map(SymbolRef::symbol).toList()
        );
    }

    /**
     * Returns 404 (not 403) when a watchlist does not exist or belongs to another user,
     * preventing ID probing.
     */
    private WatchlistEntity requireOwnedWatchlist(UUID watchlistId, UUID userId) {
        return watchlistRepository.findByIdAndUserId(watchlistId, userId)
                .orElseThrow(() -> KestrelException.notFound("WATCHLIST_NOT_FOUND", "Watchlist not found"));
    }

    private List<SymbolRef> resolveAndValidateSymbols(List<String> rawSymbols) {
        if (rawSymbols == null || rawSymbols.isEmpty()) {
            return List.of();
        }
        int maxSymbols = Math.max(1, properties.getWatchlists().getMaxSymbolsPerWatchlist());
        Set<String> deduped = new LinkedHashSet<>();
        for (String raw : rawSymbols) {
            if (raw == null || raw.isBlank()) {
                throw KestrelException.badRequest("INVALID_SYMBOLS", "Symbol entries must not be blank");
            }
            deduped.add(raw.trim().toUpperCase(Locale.ROOT));
        }
        if (deduped.size() > maxSymbols) {
            throw KestrelException.badRequest(
                    "WATCHLIST_ITEMS_LIMIT_EXCEEDED",
                    "A watchlist may contain at most " + maxSymbols + " symbols");
        }

        Map<String, SymbolRef> found = marketDataQueryService.findActiveSymbolsByCodes(deduped);
        List<String> unknown = new ArrayList<>();
        List<SymbolRef> ordered = new ArrayList<>(deduped.size());
        for (String code : deduped) {
            SymbolRef ref = found.get(code);
            if (ref == null) {
                unknown.add(code);
            } else {
                ordered.add(ref);
            }
        }
        if (!unknown.isEmpty()) {
            throw new KestrelException(
                    HttpStatus.BAD_REQUEST,
                    "UNKNOWN_SYMBOLS",
                    "Watchlist contains unknown or inactive symbols",
                    unknown
            );
        }
        return ordered;
    }

    private void saveOrderedItems(UUID watchlistId, List<SymbolRef> symbols) {
        if (symbols.isEmpty()) {
            return;
        }
        List<WatchlistItemEntity> items = new ArrayList<>(symbols.size());
        for (int i = 0; i < symbols.size(); i++) {
            items.add(WatchlistItemEntity.builder()
                    .id(new WatchlistItemId(watchlistId, symbols.get(i).id()))
                    .position(i)
                    .build());
        }
        watchlistItemRepository.saveAll(items);
    }

    private WatchlistView buildView(WatchlistEntity wl) {
        List<WatchlistItemEntity> items = watchlistItemRepository.findByIdWatchlistIdOrderByPositionAsc(wl.getId());
        if (items.isEmpty()) {
            return new WatchlistView(wl.getId(), wl.getName(), List.of());
        }
        List<Long> symbolIds = items.stream().map(i -> i.getId().getSymbolId()).toList();
        Map<Long, SymbolRef> refs = marketDataQueryService.findSymbolsByIds(symbolIds);
        List<String> symbols = items.stream()
                .map(i -> refs.get(i.getId().getSymbolId()))
                .filter(ref -> ref != null && ref.active())
                .map(SymbolRef::symbol)
                .toList();
        return new WatchlistView(wl.getId(), wl.getName(), symbols);
    }

    private String sanitizeName(String rawName) {
        if (rawName == null) {
            throw KestrelException.badRequest("INVALID_WATCHLIST_NAME", "Watchlist name is required");
        }
        String cleaned = rawName.replaceAll("[\\p{Cntrl}]", "").trim();
        if (cleaned.isEmpty() || cleaned.length() > 100) {
            throw KestrelException.badRequest(
                    "INVALID_WATCHLIST_NAME", "Watchlist name must be between 1 and 100 characters");
        }
        return cleaned;
    }
}
