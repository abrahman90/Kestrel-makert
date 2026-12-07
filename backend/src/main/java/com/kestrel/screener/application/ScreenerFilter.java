package com.kestrel.screener.application;

import com.kestrel.common.exception.KestrelException;
import com.kestrel.marketdata.application.InstrumentSnapshot;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/**
 * Validated screener filter criteria matching frontend {@code ScreenerPreset} fields.
 * Empty string {@code ""} and {@code null} bounds mean "no bound"; non-numeric text
 * fails with HTTP 400 {@code INVALID_FILTER_BOUND}.
 */
public record ScreenerFilter(
        String category,
        Double minChangePct,
        Double maxChangePct,
        Double minRsi,
        Double maxRsi,
        String maFilter,
        Double minPrice,
        Double maxPrice,
        String rawMinChangePct,
        String rawMaxChangePct,
        String rawMinRsi,
        String rawMaxRsi,
        String rawMinPrice,
        String rawMaxPrice
) {
    private static final Set<String> VALID_CATEGORIES = Set.of(
            "All", "Forex", "Crypto", "Stocks", "Indices", "Commodities");
    private static final Set<String> VALID_MA_FILTERS = Set.of(
            "All", "Strong Buy", "Buy", "Neutral", "Sell", "Strong Sell");

    public static ScreenerFilter parse(
            String rawCategory,
            String rawMinChangePct,
            String rawMaxChangePct,
            String rawMinRsi,
            String rawMaxRsi,
            String rawMaFilter,
            String rawMinPrice,
            String rawMaxPrice) {

        String category = normalizeChoice(rawCategory, VALID_CATEGORIES, "All", "INVALID_CATEGORY", "category");
        String maFilter = normalizeChoice(rawMaFilter, VALID_MA_FILTERS, "All", "INVALID_MA_FILTER", "maFilter");

        Double minChange = parseBound(rawMinChangePct, "minChangePct");
        Double maxChange = parseBound(rawMaxChangePct, "maxChangePct");
        Double minRsi = parseBound(rawMinRsi, "minRsi");
        Double maxRsi = parseBound(rawMaxRsi, "maxRsi");
        Double minPrice = parseBound(rawMinPrice, "minPrice");
        Double maxPrice = parseBound(rawMaxPrice, "maxPrice");

        validateRange(minChange, maxChange, "minChangePct", "maxChangePct");
        validateRange(minRsi, maxRsi, "minRsi", "maxRsi");
        validateRange(minPrice, maxPrice, "minPrice", "maxPrice");

        if (minRsi != null && (minRsi < 0.0 || minRsi > 100.0)) {
            throw KestrelException.badRequest("INVALID_FILTER_BOUND", "minRsi must be between 0 and 100");
        }
        if (maxRsi != null && (maxRsi < 0.0 || maxRsi > 100.0)) {
            throw KestrelException.badRequest("INVALID_FILTER_BOUND", "maxRsi must be between 0 and 100");
        }
        if (minPrice != null && minPrice < 0.0) {
            throw KestrelException.badRequest("INVALID_FILTER_BOUND", "minPrice must be non-negative");
        }
        if (maxPrice != null && maxPrice < 0.0) {
            throw KestrelException.badRequest("INVALID_FILTER_BOUND", "maxPrice must be non-negative");
        }

        return new ScreenerFilter(
                category,
                minChange,
                maxChange,
                minRsi,
                maxRsi,
                maFilter,
                minPrice,
                maxPrice,
                normalizeBoundString(rawMinChangePct),
                normalizeBoundString(rawMaxChangePct),
                normalizeBoundString(rawMinRsi),
                normalizeBoundString(rawMaxRsi),
                normalizeBoundString(rawMinPrice),
                normalizeBoundString(rawMaxPrice)
        );
    }

    public boolean matches(InstrumentSnapshot instrument) {
        if (instrument == null) {
            return false;
        }
        if (!"All".equals(category)
                && (instrument.category() == null
                        || !instrument.category().getLabel().equalsIgnoreCase(category))) {
            return false;
        }
        if (minChangePct != null && instrument.changePercent() < minChangePct) {
            return false;
        }
        if (maxChangePct != null && instrument.changePercent() > maxChangePct) {
            return false;
        }
        if (minRsi != null && instrument.rsi14() < minRsi) {
            return false;
        }
        if (maxRsi != null && instrument.rsi14() > maxRsi) {
            return false;
        }
        if (!"All".equals(maFilter)
                && (instrument.maSignal() == null || !instrument.maSignal().equalsIgnoreCase(maFilter))) {
            return false;
        }
        if (minPrice != null && instrument.price() < minPrice) {
            return false;
        }
        if (maxPrice != null && instrument.price() > maxPrice) {
            return false;
        }
        return true;
    }

    public Map<String, Object> toFilterMap() {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("category", category);
        map.put("minChangePct", rawMinChangePct);
        map.put("maxChangePct", rawMaxChangePct);
        map.put("minRsi", rawMinRsi);
        map.put("maxRsi", rawMaxRsi);
        map.put("maFilter", maFilter);
        map.put("minPrice", rawMinPrice);
        map.put("maxPrice", rawMaxPrice);
        return map;
    }

    private static String normalizeChoice(
            String raw,
            Set<String> allowed,
            String defaultValue,
            String errorCode,
            String fieldName) {
        if (raw == null || raw.isBlank()) {
            return defaultValue;
        }
        String trimmed = raw.trim();
        for (String valid : allowed) {
            if (valid.equalsIgnoreCase(trimmed)) {
                return valid;
            }
        }
        throw KestrelException.badRequest(errorCode, "Invalid " + fieldName + ": " + raw);
    }

    private static Double parseBound(String raw, String fieldName) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            double val = Double.parseDouble(raw.trim());
            if (!Double.isFinite(val)) {
                throw KestrelException.badRequest("INVALID_FILTER_BOUND", fieldName + " must be a finite number");
            }
            return val;
        } catch (NumberFormatException ex) {
            throw KestrelException.badRequest(
                    "INVALID_FILTER_BOUND", fieldName + " must be a valid number or empty string");
        }
    }

    private static void validateRange(Double min, Double max, String minName, String maxName) {
        if (min != null && max != null && min > max) {
            throw KestrelException.badRequest(
                    "INVALID_FILTER_RANGE", minName + " (" + min + ") must not exceed " + maxName + " (" + max + ")");
        }
    }

    private static String normalizeBoundString(String raw) {
        return raw == null ? "" : raw.trim();
    }
}
