package com.kestrel.marketdata.collector;

import com.kestrel.common.config.KestrelProperties;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/**
 * Tracks per-symbol support state ONLY ({@link SymbolSupportStatus#UNKNOWN},
 * {@link SymbolSupportStatus#SUPPORTED}, {@link SymbolSupportStatus#UNSUPPORTED} with TTL)
 * for Twelve Data.
 * <p>
 * Deliberately excludes provider-level health (HTTP 401 auth errors, account-level 403s,
 * HTTP 429 rate limits, network/DNS timeouts, and HTTP 5xx outages), which are owned by
 * {@link MarketDataProviderHealthRegistry}.
 */
@Component
public class TwelveDataSymbolRegistry {

    public enum SymbolSupportStatus {
        UNKNOWN,
        SUPPORTED,
        UNSUPPORTED
    }

    public record UnsupportedSymbolInfo(
            String symbol,
            String reason,
            Instant markedAt,
            Instant expiresAt
    ) {
    }

    private final KestrelProperties properties;
    private final Clock clock;

    private final ConcurrentMap<String, UnsupportedSymbolInfo> unsupported = new ConcurrentHashMap<>();
    private final ConcurrentMap<String, Instant> supported = new ConcurrentHashMap<>();

    @Autowired
    public TwelveDataSymbolRegistry(KestrelProperties properties) {
        this(properties, Clock.systemUTC());
    }

    public TwelveDataSymbolRegistry(KestrelProperties properties, Clock clock) {
        this.properties = properties;
        this.clock = clock;
    }

    public SymbolSupportStatus getStatus(String rawSymbol) {
        String sym = normalize(rawSymbol);
        if (sym.isEmpty()) {
            return SymbolSupportStatus.UNKNOWN;
        }
        UnsupportedSymbolInfo entry = unsupported.get(sym);
        if (entry != null) {
            if (clock.instant().isBefore(entry.expiresAt())) {
                return SymbolSupportStatus.UNSUPPORTED;
            }
            // TTL elapsed -> expire entry so symbol is re-probed once
            unsupported.remove(sym, entry);
        }
        if (supported.containsKey(sym)) {
            return SymbolSupportStatus.SUPPORTED;
        }
        return SymbolSupportStatus.UNKNOWN;
    }

    public boolean isUnsupported(String rawSymbol) {
        return getStatus(rawSymbol) == SymbolSupportStatus.UNSUPPORTED;
    }

    public boolean isSupported(String rawSymbol) {
        return getStatus(rawSymbol) == SymbolSupportStatus.SUPPORTED;
    }

    public boolean needsSingleProbe(String rawSymbol) {
        return getStatus(rawSymbol) == SymbolSupportStatus.UNKNOWN;
    }

    public void markSupported(String rawSymbol) {
        String sym = normalize(rawSymbol);
        if (sym.isEmpty()) {
            return;
        }
        unsupported.remove(sym);
        supported.put(sym, clock.instant());
    }

    public void markUnsupported(String rawSymbol, String reason) {
        String sym = normalize(rawSymbol);
        if (sym.isEmpty()) {
            return;
        }
        if (isNonSymbolProviderFailureReason(reason)) {
            return;
        }
        Instant now = clock.instant();
        long ttlSeconds = Math.max(60L, properties.getMarketdata().getTwelveData().getUnsupportedSymbolTtlSeconds());
        String safeReason = (reason == null || reason.isBlank()) ? "SYMBOL_UNAVAILABLE" : reason.trim();
        supported.remove(sym);
        unsupported.put(sym, new UnsupportedSymbolInfo(sym, safeReason, now, now.plusSeconds(ttlSeconds)));
    }

    private static boolean isNonSymbolProviderFailureReason(String reason) {
        if (reason == null || reason.isBlank()) {
            return false;
        }
        String upper = reason.trim().toUpperCase(Locale.ROOT);
        return upper.equals("HTTP_401")
                || upper.equals("API_401")
                || upper.equals("HTTP_429")
                || upper.equals("API_429")
                || upper.startsWith("HTTP_5")
                || upper.startsWith("API_5")
                || upper.contains("AUTHENTICATION")
                || upper.contains("ACCOUNT_PERMISSION")
                || upper.contains("RATE_LIMIT")
                || upper.contains("TIMEOUT")
                || upper.contains("UNKNOWNHOST")
                || upper.contains("SSL")
                || upper.contains("CIRCUIT_OPEN")
                || upper.contains("PROVIDER_PAUSED")
                || upper.contains("BUDGET_EXHAUSTED");
    }

    public List<UnsupportedSymbolInfo> listUnsupported() {
        Instant now = clock.instant();
        List<UnsupportedSymbolInfo> active = new ArrayList<>();
        for (UnsupportedSymbolInfo info : unsupported.values()) {
            if (now.isBefore(info.expiresAt())) {
                active.add(info);
            } else {
                unsupported.remove(info.symbol(), info);
            }
        }
        active.sort(Comparator.comparing(UnsupportedSymbolInfo::symbol));
        return active;
    }

    public List<String> listSupported() {
        return supported.keySet().stream().sorted().toList();
    }

    public int clearAllUnsupported() {
        int count = unsupported.size();
        unsupported.clear();
        return count;
    }

    public boolean clearUnsupported(String rawSymbol) {
        String sym = normalize(rawSymbol);
        if (sym.isEmpty()) {
            return false;
        }
        return unsupported.remove(sym) != null;
    }

    private static String normalize(String raw) {
        return raw == null ? "" : raw.trim().toUpperCase(Locale.ROOT);
    }
}
