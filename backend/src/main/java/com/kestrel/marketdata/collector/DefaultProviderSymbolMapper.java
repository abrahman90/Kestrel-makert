package com.kestrel.marketdata.collector;

import com.kestrel.common.config.KestrelProperties;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;

/**
 * Default multi-provider symbol mapper supporting Twelve Data and Binance while allowing
 * operator-configured overrides via {@code kestrel.marketdata.twelve-data.symbol-overrides}.
 * Canonical symbols without explicit overrides (including {@code SPX}, {@code NVDA},
 * {@code EUR/USD}) pass through verbatim to the provider.
 */
@Component
public class DefaultProviderSymbolMapper implements ProviderSymbolMapper {

    static final Map<String, String> DEFAULT_TWELVE_DATA_ALIASES = Map.of(
            "DAX", "GDAXI",
            "WTI", "WTI/USD",
            "BRENT", "BRENT/USD",
            "NGAS", "NG/USD"
    );

    static final Map<String, String> DEFAULT_BIQUOTE_ALIASES = Map.of(
            "SPX", "US500",
            "NDX", "NAS100",
            "DJI", "US30",
            "DAX", "DE40",
            "FTSE", "UK100",
            "WTI", "XTIUSD",
            "BRENT", "XBRUSD"
    );

    static final Map<String, String> BIQUOTE_EXTRA_REVERSE_ALIASES = Map.of(
            "SPX500", "SPX",
            "USTEC", "NDX",
            "US100", "NDX",
            "GER40", "DAX",
            "USOIL", "WTI",
            "UKOIL", "BRENT"
    );

    private final KestrelProperties properties;

    @Autowired
    public DefaultProviderSymbolMapper(KestrelProperties properties) {
        this.properties = properties != null ? properties : new KestrelProperties();
    }

    @Override
    public String toProviderSymbol(String providerName, String canonicalSymbol) {
        if (canonicalSymbol == null) {
            return "";
        }
        String normalized = canonicalSymbol.trim().toUpperCase(Locale.ROOT);
        if (normalized.isEmpty()) {
            return "";
        }
        String provider = normalizeProvider(providerName);
        if (MarketDataProviderHealthRegistry.PROVIDER_BINANCE.equals(provider)) {
            return BinanceRestClient.KESTREL_TO_BINANCE.getOrDefault(normalized, normalized);
        }
        if (MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE.equals(provider)) {
            Map<String, String> merged = mergedBiquoteAliases();
            String mapped = merged.get(normalized);
            if (mapped != null) {
                return mapped;
            }
            return normalized.replace("/", "");
        }
        if (MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA.equals(provider)) {
            Map<String, String> merged = mergedTwelveDataAliases();
            return merged.getOrDefault(normalized, normalized);
        }
        return normalized;
    }

    @Override
    public Optional<String> toCanonicalSymbol(String providerName, String providerSymbol) {
        if (providerSymbol == null || providerSymbol.isBlank()) {
            return Optional.empty();
        }
        String normalized = providerSymbol.trim().toUpperCase(Locale.ROOT);
        String provider = normalizeProvider(providerName);
        if (MarketDataProviderHealthRegistry.PROVIDER_BINANCE.equals(provider)) {
            return Optional.ofNullable(BinanceMarketDataProvider.BINANCE_TO_KESTREL.get(normalized));
        }
        if (MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE.equals(provider)) {
            for (Map.Entry<String, String> entry : mergedBiquoteAliases().entrySet()) {
                if (entry.getValue().equalsIgnoreCase(normalized)) {
                    return Optional.of(entry.getKey());
                }
            }
            String extra = BIQUOTE_EXTRA_REVERSE_ALIASES.get(normalized);
            if (extra != null) {
                return Optional.of(extra);
            }
            if (normalized.contains("/")) {
                return Optional.of(normalized);
            }
            if (normalized.length() == 6 && normalized.chars().allMatch(Character::isLetter)) {
                return Optional.of(normalized.substring(0, 3) + "/" + normalized.substring(3));
            }
            return Optional.of(normalized);
        }
        if (MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA.equals(provider)) {
            for (Map.Entry<String, String> entry : mergedTwelveDataAliases().entrySet()) {
                if (entry.getValue().equalsIgnoreCase(normalized)) {
                    return Optional.of(entry.getKey());
                }
            }
            return Optional.of(normalized);
        }
        return Optional.of(normalized);
    }

    @Override
    public Map<String, String> configuredMappingsFor(String providerName) {
        String provider = normalizeProvider(providerName);
        if (MarketDataProviderHealthRegistry.PROVIDER_BINANCE.equals(provider)) {
            return BinanceRestClient.KESTREL_TO_BINANCE;
        }
        if (MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE.equals(provider)) {
            return Collections.unmodifiableMap(mergedBiquoteAliases());
        }
        if (MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA.equals(provider)) {
            return Collections.unmodifiableMap(mergedTwelveDataAliases());
        }
        return Map.of();
    }

    private Map<String, String> mergedBiquoteAliases() {
        Map<String, String> merged = new LinkedHashMap<>(DEFAULT_BIQUOTE_ALIASES);
        Map<String, String> overrides = properties.getMarketdata().getBiquote().getSymbolOverrides();
        if (overrides != null) {
            for (Map.Entry<String, String> entry : overrides.entrySet()) {
                if (entry.getKey() != null && !entry.getKey().isBlank()
                        && entry.getValue() != null && !entry.getValue().isBlank()) {
                    merged.put(
                            entry.getKey().trim().toUpperCase(Locale.ROOT),
                            entry.getValue().trim().toUpperCase(Locale.ROOT)
                    );
                }
            }
        }
        return merged;
    }

    private Map<String, String> mergedTwelveDataAliases() {
        Map<String, String> merged = new LinkedHashMap<>(DEFAULT_TWELVE_DATA_ALIASES);
        Map<String, String> overrides = properties.getMarketdata().getTwelveData().getSymbolOverrides();
        if (overrides != null) {
            for (Map.Entry<String, String> entry : overrides.entrySet()) {
                if (entry.getKey() != null && !entry.getKey().isBlank()
                        && entry.getValue() != null && !entry.getValue().isBlank()) {
                    merged.put(
                            entry.getKey().trim().toUpperCase(Locale.ROOT),
                            entry.getValue().trim()
                    );
                }
            }
        }
        return merged;
    }

    private static String normalizeProvider(String raw) {
        return raw == null ? "" : raw.trim().toLowerCase(Locale.ROOT);
    }
}
