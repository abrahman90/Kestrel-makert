package com.kestrel.marketdata.collector;

import java.util.Map;
import java.util.Optional;

/**
 * Maps Kestrel canonical instrument symbols (e.g. {@code SPX}, {@code EUR/USD}, {@code BTC/USD})
 * to and from provider-specific ticker formats without mutating canonical symbols.
 */
public interface ProviderSymbolMapper {

    String toProviderSymbol(String providerName, String canonicalSymbol);

    Optional<String> toCanonicalSymbol(String providerName, String providerSymbol);

    Map<String, String> configuredMappingsFor(String providerName);
}
