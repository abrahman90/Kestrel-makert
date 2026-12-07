package com.kestrel.alert.engine;

import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Lock-free in-memory index of ACTIVE alerts keyed by normalized symbol, plus the
 * most recent observed tick price per symbol for crossing evaluation.
 */
@Component
public class AlertIndex {

    private final ConcurrentHashMap<String, CopyOnWriteArrayList<AlertSnapshot>> alertsBySymbol =
            new ConcurrentHashMap<>();
    private final ConcurrentHashMap<UUID, String> symbolByAlertId = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, BigDecimal> lastPriceBySymbol = new ConcurrentHashMap<>();

    public void put(AlertSnapshot snapshot) {
        if (snapshot == null || snapshot.id() == null || snapshot.symbol() == null) {
            return;
        }
        String previousSymbol = symbolByAlertId.put(snapshot.id(), snapshot.symbol());
        if (previousSymbol != null && !previousSymbol.equals(snapshot.symbol())) {
            removeFromSymbolList(previousSymbol, snapshot.id());
        }
        CopyOnWriteArrayList<AlertSnapshot> list = alertsBySymbol.computeIfAbsent(
                snapshot.symbol(), ignored -> new CopyOnWriteArrayList<>());
        list.removeIf(existing -> existing.id().equals(snapshot.id()));
        list.add(snapshot);
    }

    public void remove(UUID alertId) {
        if (alertId == null) {
            return;
        }
        String symbol = symbolByAlertId.remove(alertId);
        if (symbol != null) {
            removeFromSymbolList(symbol, alertId);
        }
    }

    public List<AlertSnapshot> getActiveForSymbol(String symbol) {
        if (symbol == null) {
            return List.of();
        }
        CopyOnWriteArrayList<AlertSnapshot> list = alertsBySymbol.get(symbol);
        return list == null ? List.of() : list;
    }

    public void replaceAll(List<AlertSnapshot> activeAlerts) {
        Map<String, List<AlertSnapshot>> grouped = new HashMap<>();
        Map<UUID, String> newIdMap = new HashMap<>();

        if (activeAlerts != null) {
            for (AlertSnapshot snapshot : activeAlerts) {
                grouped.computeIfAbsent(snapshot.symbol(), ignored -> new ArrayList<>()).add(snapshot);
                newIdMap.put(snapshot.id(), snapshot.symbol());
            }
        }

        // Update or insert current symbols
        for (Map.Entry<String, List<AlertSnapshot>> entry : grouped.entrySet()) {
            alertsBySymbol.put(entry.getKey(), new CopyOnWriteArrayList<>(entry.getValue()));
        }

        // Remove symbols that no longer have active alerts
        Set<String> activeSymbols = grouped.keySet();
        alertsBySymbol.keySet().removeIf(symbol -> !activeSymbols.contains(symbol));

        // Synchronize ID lookup map
        symbolByAlertId.clear();
        symbolByAlertId.putAll(newIdMap);
    }

    public int pruneExpired(Instant now) {
        int removed = 0;
        for (Map.Entry<String, CopyOnWriteArrayList<AlertSnapshot>> entry : alertsBySymbol.entrySet()) {
            CopyOnWriteArrayList<AlertSnapshot> list = entry.getValue();
            for (AlertSnapshot snapshot : list) {
                if (snapshot.expiresAt() != null && !snapshot.expiresAt().isAfter(now)) {
                    if (list.remove(snapshot)) {
                        symbolByAlertId.remove(snapshot.id());
                        removed++;
                    }
                }
            }
        }
        return removed;
    }

    public BigDecimal getPreviousPrice(String symbol) {
        return symbol == null ? null : lastPriceBySymbol.get(symbol);
    }

    public void updateLastPrice(String symbol, BigDecimal price) {
        if (symbol != null && price != null) {
            lastPriceBySymbol.put(symbol, price);
        }
    }

    public BigDecimal seedPreviousPriceIfAbsent(String symbol, BigDecimal fallbackPrice) {
        if (symbol == null) {
            return null;
        }
        if (fallbackPrice == null) {
            return lastPriceBySymbol.get(symbol);
        }
        BigDecimal existing = lastPriceBySymbol.putIfAbsent(symbol, fallbackPrice);
        return existing != null ? existing : fallbackPrice;
    }

    public int totalActiveCount() {
        return symbolByAlertId.size();
    }

    public void clearAll() {
        alertsBySymbol.clear();
        symbolByAlertId.clear();
        lastPriceBySymbol.clear();
    }

    private void removeFromSymbolList(String symbol, UUID alertId) {
        CopyOnWriteArrayList<AlertSnapshot> list = alertsBySymbol.get(symbol);
        if (list != null) {
            list.removeIf(s -> s.id().equals(alertId));
        }
    }
}
