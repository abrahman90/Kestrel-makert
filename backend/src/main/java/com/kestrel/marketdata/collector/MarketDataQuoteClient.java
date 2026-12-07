package com.kestrel.marketdata.collector;

import com.kestrel.common.util.AssetClass;

import java.util.List;
import java.util.Map;

/**
 * Multi-provider quote client contract enabling asset-class routing, health-aware provider
 * selection, and fallback without coupling callers to a single upstream vendor.
 */
public interface MarketDataQuoteClient {

    String providerName();

    boolean isConfigured();

    boolean supportsAssetClass(AssetClass assetClass);

    ProviderHealthSnapshot getHealthSnapshot();

    Map<String, TwelveDataClient.QuoteSnapshot> fetchLatestQuotes(List<String> canonicalSymbols);
}
