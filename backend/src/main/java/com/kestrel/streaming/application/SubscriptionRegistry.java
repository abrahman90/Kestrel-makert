package com.kestrel.streaming.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.ActiveSymbolSubscriptionProvider;
import com.kestrel.common.util.Timeframe;
import com.kestrel.streaming.websocket.ClientSession;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.MultiGauge;
import io.micrometer.core.instrument.Tags;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/**
 * Thread-safe registry mapping sessions, users, tick symbol subscriptions, and
 * (symbol, timeframe) candle subscriptions, enforcing per-user connection limits
 * and per-session subscription limits.
 */
@Component
public class SubscriptionRegistry implements ActiveSymbolSubscriptionProvider {

    public record CandleSubKey(String symbol, Timeframe timeframe) {
    }

    private final KestrelProperties properties;
    private final MultiGauge subscriptionsPerSymbolGauge;

    private final ConcurrentMap<String, ClientSession> sessionsById = new ConcurrentHashMap<>();
    private final ConcurrentMap<UUID, Set<ClientSession>> sessionsByUser = new ConcurrentHashMap<>();
    private final ConcurrentMap<String, Set<ClientSession>> tickSubscribers = new ConcurrentHashMap<>();
    private final ConcurrentMap<CandleSubKey, Set<ClientSession>> candleSubscribers = new ConcurrentHashMap<>();

    // Reverse indexes per session for fast limit checks and O(k) cleanup on disconnect
    private final ConcurrentMap<String, Set<String>> sessionTickSymbols = new ConcurrentHashMap<>();
    private final ConcurrentMap<String, Set<CandleSubKey>> sessionCandleKeys = new ConcurrentHashMap<>();

    public SubscriptionRegistry(KestrelProperties properties, MeterRegistry meterRegistry) {
        this.properties = properties;
        Gauge.builder("kestrel.ws.connections.active", sessionsById, Map::size)
                .description("Currently active WebSocket connections on this instance")
                .register(meterRegistry);
        this.subscriptionsPerSymbolGauge = MultiGauge.builder("kestrel.ws.subscriptions")
                .description("Active WebSocket tick subscriptions per symbol")
                .register(meterRegistry);
    }

    public boolean canAcceptUserConnection(UUID userId) {
        Set<ClientSession> existing = sessionsByUser.get(userId);
        int maxPerUser = Math.max(1, properties.getWebsocket().getMaxConnectionsPerUser());
        return existing == null || existing.size() < maxPerUser;
    }

    public boolean register(ClientSession session) {
        int maxPerUser = Math.max(1, properties.getWebsocket().getMaxConnectionsPerUser());
        Set<ClientSession> userSessions = sessionsByUser.computeIfAbsent(
                session.getUserId(), k -> ConcurrentHashMap.newKeySet());

        synchronized (userSessions) {
            if (userSessions.size() >= maxPerUser) {
                return false;
            }
            userSessions.add(session);
        }
        sessionsById.put(session.getSessionId(), session);
        sessionTickSymbols.put(session.getSessionId(), ConcurrentHashMap.newKeySet());
        sessionCandleKeys.put(session.getSessionId(), ConcurrentHashMap.newKeySet());
        return true;
    }

    /**
     * Subscribes a session to tick updates for all {@code symbols} and optional candle updates
     * for every {@code (symbol, timeframe)} pair. Rejects atomically if adding the new
     * subscriptions would exceed {@code maxSubscriptionsPerSession}.
     */
    public boolean subscribe(ClientSession session, List<String> symbols, List<Timeframe> timeframes) {
        String sessionId = session.getSessionId();
        Set<String> currentTicks = sessionTickSymbols.get(sessionId);
        Set<CandleSubKey> currentCandles = sessionCandleKeys.get(sessionId);
        if (currentTicks == null || currentCandles == null) {
            return false;
        }

        int maxSubs = Math.max(1, properties.getWebsocket().getMaxSubscriptionsPerSession());
        synchronized (currentTicks) {
            int additions = 0;
            for (String sym : symbols) {
                if (!currentTicks.contains(sym)) {
                    additions++;
                }
                for (Timeframe tf : timeframes) {
                    if (!currentCandles.contains(new CandleSubKey(sym, tf))) {
                        additions++;
                    }
                }
            }
            if (currentTicks.size() + currentCandles.size() + additions > maxSubs) {
                return false;
            }

            for (String sym : symbols) {
                currentTicks.add(sym);
                tickSubscribers.computeIfAbsent(sym, k -> ConcurrentHashMap.newKeySet()).add(session);
                for (Timeframe tf : timeframes) {
                    CandleSubKey key = new CandleSubKey(sym, tf);
                    currentCandles.add(key);
                    candleSubscribers.computeIfAbsent(key, k -> ConcurrentHashMap.newKeySet()).add(session);
                }
            }
        }
        refreshSubscriptionGauge();
        return true;
    }

    public void unsubscribe(ClientSession session, List<String> symbols, List<Timeframe> timeframes) {
        String sessionId = session.getSessionId();
        Set<String> currentTicks = sessionTickSymbols.get(sessionId);
        Set<CandleSubKey> currentCandles = sessionCandleKeys.get(sessionId);
        if (currentTicks == null || currentCandles == null) {
            return;
        }

        synchronized (currentTicks) {
            if (timeframes == null || timeframes.isEmpty()) {
                // Unsubscribe from ticks AND all timeframes for these symbols
                for (String sym : symbols) {
                    if (currentTicks.remove(sym)) {
                        removeFromSetMap(tickSubscribers, sym, session);
                    }
                    List<CandleSubKey> toRemove = currentCandles.stream()
                            .filter(k -> k.symbol().equals(sym))
                            .toList();
                    for (CandleSubKey key : toRemove) {
                        currentCandles.remove(key);
                        removeFromSetMap(candleSubscribers, key, session);
                    }
                }
            } else {
                // Unsubscribe only from the specified (symbol, timeframe) candle pairs
                for (String sym : symbols) {
                    for (Timeframe tf : timeframes) {
                        CandleSubKey key = new CandleSubKey(sym, tf);
                        if (currentCandles.remove(key)) {
                            removeFromSetMap(candleSubscribers, key, session);
                        }
                    }
                }
            }
        }
        refreshSubscriptionGauge();
    }

    public void unregister(String sessionId) {
        ClientSession removed = sessionsById.remove(sessionId);
        Set<String> ticks = sessionTickSymbols.remove(sessionId);
        Set<CandleSubKey> candles = sessionCandleKeys.remove(sessionId);

        if (removed != null) {
            Set<ClientSession> userSessions = sessionsByUser.get(removed.getUserId());
            if (userSessions != null) {
                synchronized (userSessions) {
                    userSessions.remove(removed);
                    if (userSessions.isEmpty()) {
                        sessionsByUser.remove(removed.getUserId(), userSessions);
                    }
                }
            }
            if (ticks != null) {
                for (String sym : ticks) {
                    removeFromSetMap(tickSubscribers, sym, removed);
                }
            }
            if (candles != null) {
                for (CandleSubKey key : candles) {
                    removeFromSetMap(candleSubscribers, key, removed);
                }
            }
            refreshSubscriptionGauge();
        }
    }

    public ClientSession getSession(String sessionId) {
        return sessionsById.get(sessionId);
    }

    public Collection<ClientSession> getAllSessions() {
        return List.copyOf(sessionsById.values());
    }

    public Set<ClientSession> getSessionsForUser(UUID userId) {
        Set<ClientSession> set = sessionsByUser.get(userId);
        return set == null ? Set.of() : Set.copyOf(set);
    }

    public Set<ClientSession> getTickSubscribers(String symbol) {
        Set<ClientSession> set = tickSubscribers.get(symbol);
        return set == null ? Set.of() : Set.copyOf(set);
    }

    public Set<ClientSession> getCandleSubscribers(String symbol, Timeframe timeframe) {
        Set<ClientSession> set = candleSubscribers.get(new CandleSubKey(symbol, timeframe));
        return set == null ? Set.of() : Set.copyOf(set);
    }

    @Override
    public Set<String> getActiveCandleSymbols() {
        Set<String> symbols = new LinkedHashSet<>();
        for (Map.Entry<CandleSubKey, Set<ClientSession>> entry : candleSubscribers.entrySet()) {
            if (!entry.getValue().isEmpty()) {
                symbols.add(entry.getKey().symbol());
            }
        }
        return Set.copyOf(symbols);
    }

    @Override
    public Set<String> getActiveTickSymbols() {
        Set<String> symbols = new LinkedHashSet<>();
        for (Map.Entry<String, Set<ClientSession>> entry : tickSubscribers.entrySet()) {
            if (!entry.getValue().isEmpty()) {
                symbols.add(entry.getKey());
            }
        }
        return Set.copyOf(symbols);
    }

    public int activeConnectionCount() {
        return sessionsById.size();
    }

    public int subscriptionCountForSession(String sessionId) {
        Set<String> ticks = sessionTickSymbols.get(sessionId);
        Set<CandleSubKey> candles = sessionCandleKeys.get(sessionId);
        return (ticks != null ? ticks.size() : 0) + (candles != null ? candles.size() : 0);
    }

    private <K> void removeFromSetMap(ConcurrentMap<K, Set<ClientSession>> map, K key, ClientSession session) {
        Set<ClientSession> set = map.get(key);
        if (set != null) {
            set.remove(session);
            if (set.isEmpty()) {
                map.remove(key, set);
            }
        }
    }

    private void refreshSubscriptionGauge() {
        List<MultiGauge.Row<?>> rows = new ArrayList<>();
        for (Map.Entry<String, Set<ClientSession>> entry : tickSubscribers.entrySet()) {
            int count = entry.getValue().size();
            if (count > 0) {
                rows.add(MultiGauge.Row.of(Tags.of("symbol", entry.getKey()), count));
            }
        }
        subscriptionsPerSymbolGauge.register(rows, true);
    }
}
