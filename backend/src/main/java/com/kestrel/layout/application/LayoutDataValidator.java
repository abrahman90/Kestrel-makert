package com.kestrel.layout.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.SymbolRef;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Validates frontend-owned chart layout JSON documents without interpreting or executing their contents.
 */
@Component
@RequiredArgsConstructor
public class LayoutDataValidator {

    public static final Set<String> ALLOWED_TOP_LEVEL_KEYS = Set.of(
            "schemaVersion",
            "pairs",
            "activePair",
            "pairStates",
            "timeframes",
            "visibleRanges",
            "chartType",
            "indicators",
            "settings",
            "ui"
    );

    private static final Set<String> VALID_ZONE_IDS = ZoneId.getAvailableZoneIds();

    private final MarketDataQueryService marketDataQueryService;
    private final KestrelProperties properties;
    private final ObjectMapper objectMapper;

    public Map<String, Object> validateAndNormalize(Map<String, Object> rawData) {
        Map<String, Object> data = rawData == null ? new LinkedHashMap<>() : new LinkedHashMap<>(rawData);

        // 1. Top-level key allow-list
        List<String> unknownKeys = new ArrayList<>();
        for (String key : data.keySet()) {
            if (key == null || !ALLOWED_TOP_LEVEL_KEYS.contains(key)) {
                unknownKeys.add(String.valueOf(key));
            }
        }
        if (!unknownKeys.isEmpty()) {
            throw KestrelException.badRequest(
                    "LAYOUT_INVALID_KEYS",
                    "Unsupported top-level keys in layout data: " + String.join(", ", unknownKeys),
                    unknownKeys
            );
        }

        // 2. Max JSON nesting depth
        int maxDepth = Math.max(2, properties.getLayouts().getMaxDataDepth());
        validateDepth(data, 0, maxDepth);

        // 3. Max serialized UTF-8 byte size (default 256 KB)
        validateSize(data);

        // 4. Pairs & activePair symbol existence + count limit
        Set<String> symbolsToVerify = new LinkedHashSet<>();
        Object pairsObj = data.get("pairs");
        if (pairsObj != null) {
            if (!(pairsObj instanceof List<?> pairsList)) {
                throw KestrelException.badRequest("LAYOUT_INVALID_PAIRS", "layout data.pairs must be an array of symbol strings");
            }
            int maxPairs = Math.max(1, properties.getLayouts().getMaxPairsPerLayout());
            if (pairsList.size() > maxPairs) {
                throw KestrelException.badRequest(
                        "LAYOUT_TOO_MANY_PAIRS",
                        "Layout may contain at most " + maxPairs + " pairs (received " + pairsList.size() + ")"
                );
            }
            for (Object item : pairsList) {
                if (!(item instanceof String sym) || sym.isBlank()) {
                    throw KestrelException.badRequest("LAYOUT_INVALID_PAIRS", "Every entry in data.pairs must be a non-blank symbol string");
                }
                symbolsToVerify.add(sym.trim());
            }
        }

        Object activePairObj = data.get("activePair");
        if (activePairObj != null) {
            if (!(activePairObj instanceof String activeSym) || activeSym.isBlank()) {
                throw KestrelException.badRequest("LAYOUT_INVALID_ACTIVE_PAIR", "layout data.activePair must be a non-blank symbol string");
            }
            symbolsToVerify.add(activeSym.trim());
        }

        if (!symbolsToVerify.isEmpty()) {
            Map<String, SymbolRef> existing = marketDataQueryService.findActiveSymbolsByCodes(symbolsToVerify);
            List<String> unknownSymbols = new ArrayList<>();
            for (String requested : symbolsToVerify) {
                if (!existing.containsKey(requested.toUpperCase(Locale.ROOT))) {
                    unknownSymbols.add(requested);
                }
            }
            if (!unknownSymbols.isEmpty()) {
                throw KestrelException.badRequest(
                        "UNKNOWN_SYMBOLS",
                        "Unknown symbols in layout data: " + String.join(", ", unknownSymbols),
                        unknownSymbols
                );
            }
        }

        // 5. Timeframe validation (must match one of the nine exact strings)
        validateTimeframesMap(data.get("timeframes"), "timeframes");
        validatePairStates(data.get("pairStates"));

        // 6. Settings validation (timezone & favoriteTimeframes)
        validateSettings(data.get("settings"));

        return data;
    }

    public int countPairs(Map<String, Object> data) {
        if (data == null) {
            return 0;
        }
        Object pairsObj = data.get("pairs");
        if (pairsObj instanceof Collection<?> col) {
            return col.size();
        }
        return 0;
    }

    private void validateSize(Map<String, Object> data) {
        try {
            byte[] bytes = objectMapper.writeValueAsString(data).getBytes(StandardCharsets.UTF_8);
            int maxBytes = Math.max(1024, properties.getLayouts().getMaxDataBytes());
            if (bytes.length > maxBytes) {
                throw KestrelException.badRequest(
                        "LAYOUT_DATA_TOO_LARGE",
                        "Layout data size (" + bytes.length + " bytes) exceeds maximum of " + maxBytes + " bytes"
                );
            }
        } catch (KestrelException ex) {
            throw ex;
        } catch (Exception ex) {
            throw KestrelException.badRequest("INVALID_LAYOUT_DATA", "Layout data could not be serialized");
        }
    }

    private void validateDepth(Object node, int depth, int maxDepth) {
        if (depth > maxDepth) {
            throw KestrelException.badRequest(
                    "LAYOUT_DATA_TOO_DEEP",
                    "Layout data exceeds maximum nesting depth of " + maxDepth
            );
        }
        if (node instanceof Map<?, ?> map) {
            for (Object val : map.values()) {
                validateDepth(val, depth + 1, maxDepth);
            }
        } else if (node instanceof List<?> list) {
            for (Object val : list) {
                validateDepth(val, depth + 1, maxDepth);
            }
        }
    }

    private void validateTimeframesMap(Object obj, String fieldName) {
        if (obj == null) {
            return;
        }
        if (!(obj instanceof Map<?, ?> map)) {
            throw KestrelException.badRequest("LAYOUT_INVALID_TIMEFRAME", "data." + fieldName + " must be an object");
        }
        for (Map.Entry<?, ?> entry : map.entrySet()) {
            validateExactTimeframe(entry.getValue(), fieldName + "." + entry.getKey());
        }
    }

    private void validatePairStates(Object obj) {
        if (obj == null) {
            return;
        }
        if (!(obj instanceof Map<?, ?> map)) {
            throw KestrelException.badRequest("LAYOUT_INVALID_PAIR_STATES", "data.pairStates must be an object");
        }
        for (Map.Entry<?, ?> entry : map.entrySet()) {
            if (entry.getValue() instanceof Map<?, ?> stateMap) {
                Object tf = stateMap.get("timeframe");
                if (tf != null) {
                    validateExactTimeframe(tf, "pairStates." + entry.getKey() + ".timeframe");
                }
            }
        }
    }

    private void validateSettings(Object obj) {
        if (obj == null) {
            return;
        }
        if (!(obj instanceof Map<?, ?> settings)) {
            throw KestrelException.badRequest("LAYOUT_INVALID_SETTINGS", "data.settings must be an object");
        }
        Object tzObj = settings.get("timezone");
        if (tzObj != null) {
            if (!(tzObj instanceof String tz) || tz.isBlank()) {
                throw KestrelException.badRequest("LAYOUT_INVALID_TIMEZONE", "settings.timezone must be a valid IANA zone, 'UTC', or 'exchange'");
            }
            String trimmed = tz.trim();
            if (!"UTC".equals(trimmed) && !"exchange".equals(trimmed) && !VALID_ZONE_IDS.contains(trimmed)) {
                throw KestrelException.badRequest(
                        "LAYOUT_INVALID_TIMEZONE",
                        "Unsupported timezone: " + trimmed + ". Must be a valid IANA id, 'UTC', or 'exchange'"
                );
            }
        }
        Object favObj = settings.get("favoriteTimeframes");
        if (favObj != null) {
            if (!(favObj instanceof List<?> list)) {
                throw KestrelException.badRequest("LAYOUT_INVALID_TIMEFRAME", "settings.favoriteTimeframes must be an array");
            }
            for (Object item : list) {
                validateExactTimeframe(item, "settings.favoriteTimeframes");
            }
        }
    }

    private void validateExactTimeframe(Object raw, String path) {
        if (!(raw instanceof String str)) {
            throw KestrelException.badRequest("LAYOUT_INVALID_TIMEFRAME", "Invalid timeframe at " + path);
        }
        try {
            Timeframe.fromCode(str);
        } catch (IllegalArgumentException ex) {
            throw KestrelException.badRequest(
                    "LAYOUT_INVALID_TIMEFRAME",
                    "Invalid timeframe '" + str + "' at " + path + ". Supported: 1m, 5m, 15m, 30m, 1h, 4h, 1D, 1W, 1M"
            );
        }
    }
}
