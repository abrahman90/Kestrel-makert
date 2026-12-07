package com.kestrel.streaming.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.security.UserActiveChecker;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;

import java.time.Duration;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class WsTicketServiceTest {

    private Map<String, String> fakeRedisStore;
    private SimpleMeterRegistry meterRegistry;
    private boolean userEnabled;
    private WsTicketService ticketService;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        fakeRedisStore = new ConcurrentHashMap<>();
        meterRegistry = new SimpleMeterRegistry();
        userEnabled = true;

        StringRedisTemplate redisTemplate = mock(StringRedisTemplate.class);
        ValueOperations<String, String> valueOps = mock(ValueOperations.class);
        when(redisTemplate.opsForValue()).thenReturn(valueOps);

        doAnswer(inv -> {
            String key = inv.getArgument(0);
            String val = inv.getArgument(1);
            Duration ttl = inv.getArgument(2);
            assertThat(ttl).isEqualTo(Duration.ofSeconds(30));
            fakeRedisStore.put(key, val);
            return null;
        }).when(valueOps).set(anyString(), anyString(), any(Duration.class));

        when(valueOps.getAndDelete(anyString())).thenAnswer(inv -> fakeRedisStore.remove(inv.getArgument(0)));

        ObjectProvider<StringRedisTemplate> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(redisTemplate);

        KestrelProperties props = new KestrelProperties();
        props.getWebsocket().setTicketTtlSeconds(30);
        UserActiveChecker checker = id -> userEnabled;

        ticketService = new WsTicketService(provider, checker, props, meterRegistry);
    }

    @Test
    void ticketIsSingleUseAndStoredHashed() {
        UUID userId = UUID.randomUUID();
        WsTicketResult issued = ticketService.issueTicket(userId);

        assertThat(issued.ticket()).isNotBlank();
        assertThat(issued.expiresInSeconds()).isEqualTo(30);
        assertThat(issued.toString()).doesNotContain(issued.ticket());
        // Raw ticket must not appear as the Redis key
        assertThat(fakeRedisStore.keySet()).noneMatch(k -> k.contains(issued.ticket()));

        // First consumption succeeds
        Optional<UUID> first = ticketService.consumeTicket(issued.ticket());
        assertThat(first).contains(userId);

        // Reuse fails and increments rejection metric
        Optional<UUID> reuse = ticketService.consumeTicket(issued.ticket());
        assertThat(reuse).isEmpty();
        assertThat(meterRegistry.counter("kestrel.ws.tickets.rejected", "reason", "invalid_or_expired").count())
                .isEqualTo(1.0);
    }

    @Test
    void rejectsMissingExpiredAndDisabledUserTickets() {
        assertThat(ticketService.consumeTicket(null)).isEmpty();
        assertThat(meterRegistry.counter("kestrel.ws.tickets.rejected", "reason", "missing").count()).isEqualTo(1.0);

        UUID userId = UUID.randomUUID();
        WsTicketResult issued = ticketService.issueTicket(userId);
        // Simulate TTL expiry
        fakeRedisStore.clear();
        assertThat(ticketService.consumeTicket(issued.ticket())).isEmpty();

        // Disabled user rejected even with valid ticket
        WsTicketResult disabledTicket = ticketService.issueTicket(userId);
        userEnabled = false;
        assertThat(ticketService.consumeTicket(disabledTicket.ticket())).isEmpty();
        assertThat(meterRegistry.counter("kestrel.ws.tickets.rejected", "reason", "user_disabled").count())
                .isEqualTo(1.0);
    }
}
