package com.kestrel.streaming.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.util.Timeframe;
import com.kestrel.streaming.websocket.ClientSession;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.socket.WebSocketSession;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class SubscriptionRegistryTest {

    private SimpleMeterRegistry meterRegistry;
    private SubscriptionRegistry registry;

    @BeforeEach
    void setUp() {
        KestrelProperties props = new KestrelProperties();
        props.getWebsocket().setMaxConnectionsPerUser(2);
        props.getWebsocket().setMaxSubscriptionsPerSession(3);
        meterRegistry = new SimpleMeterRegistry();
        registry = new SubscriptionRegistry(props, meterRegistry);
    }

    @Test
    void enforcesMaxConnectionsPerUserAndMaxSubscriptionsPerSession() {
        UUID userId = UUID.randomUUID();
        ClientSession s1 = createSession("s1", userId);
        ClientSession s2 = createSession("s2", userId);
        ClientSession s3 = createSession("s3", userId);

        assertThat(registry.register(s1)).isTrue();
        assertThat(registry.register(s2)).isTrue();
        assertThat(registry.register(s3)).isFalse();
        assertThat(registry.activeConnectionCount()).isEqualTo(2);

        // Subscribe to BTC/USD (1 tick + 1 candle = 2 subs) -> OK
        assertThat(registry.subscribe(s1, List.of("BTC/USD"), List.of(Timeframe.M1))).isTrue();
        assertThat(registry.subscriptionCountForSession("s1")).isEqualTo(2);

        // Adding 2 more would exceed max=3 -> rejected atomically (no partial mutation)
        assertThat(registry.subscribe(s1, List.of("EUR/USD"), List.of(Timeframe.H1))).isFalse();
        assertThat(registry.subscriptionCountForSession("s1")).isEqualTo(2);
        assertThat(registry.getTickSubscribers("EUR/USD")).isEmpty();

        // Adding 1 tick-only symbol fits exactly (total = 3)
        assertThat(registry.subscribe(s1, List.of("NVDA"), List.of())).isTrue();
        assertThat(registry.getTickSubscribers("NVDA")).containsExactly(s1);

        // Unsubscribe specific timeframe keeps tick subscription
        registry.unsubscribe(s1, List.of("BTC/USD"), List.of(Timeframe.M1));
        assertThat(registry.getCandleSubscribers("BTC/USD", Timeframe.M1)).isEmpty();
        assertThat(registry.getTickSubscribers("BTC/USD")).containsExactly(s1);

        // Unregister removes session cleanly from all maps
        registry.unregister("s1");
        assertThat(registry.getTickSubscribers("BTC/USD")).isEmpty();
        assertThat(registry.getTickSubscribers("NVDA")).isEmpty();
        assertThat(registry.activeConnectionCount()).isEqualTo(1);
    }

    private ClientSession createSession(String id, UUID userId) {
        WebSocketSession ws = mock(WebSocketSession.class);
        when(ws.getId()).thenReturn(id);
        when(ws.isOpen()).thenReturn(true);
        Instant now = Instant.now();
        return new ClientSession(
                ws, userId, now, now.plusSeconds(3600),
                16, 5000, 20,
                Executors.newVirtualThreadPerTaskExecutor(),
                meterRegistry.counter("sent"),
                meterRegistry.counter("dropped"),
                meterRegistry.counter("slow"),
                s -> {}
        );
    }
}
