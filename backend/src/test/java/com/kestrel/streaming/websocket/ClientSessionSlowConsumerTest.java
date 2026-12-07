package com.kestrel.streaming.websocket;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketMessage;
import org.springframework.web.socket.WebSocketSession;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class ClientSessionSlowConsumerTest {

    private ExecutorService executor;
    private CountDownLatch releaseSlowWrite;

    @BeforeEach
    void setUp() {
        executor = Executors.newVirtualThreadPerTaskExecutor();
        releaseSlowWrite = new CountDownLatch(1);
    }

    @AfterEach
    void tearDown() throws InterruptedException {
        if (releaseSlowWrite != null) {
            releaseSlowWrite.countDown();
        }
        if (executor != null) {
            executor.shutdown();
            if (!executor.awaitTermination(2, TimeUnit.SECONDS)) {
                executor.shutdownNow();
            }
        }
    }

    @Test
    void slowConsumerOverflowsAndClosesWithoutBlockingPublisherOrFastClient() throws Exception {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        CountDownLatch slowWriteEntered = new CountDownLatch(1);
        AtomicReference<CloseStatus> slowCloseStatus = new AtomicReference<>();

        WebSocketSession slowWs = mock(WebSocketSession.class);
        when(slowWs.getId()).thenReturn("slow-1");
        when(slowWs.isOpen()).thenReturn(true);
        doAnswer(inv -> {
            slowWriteEntered.countDown();
            releaseSlowWrite.await(5, TimeUnit.SECONDS);
            return null;
        }).when(slowWs).sendMessage(any(WebSocketMessage.class));
        doAnswer(inv -> {
            slowCloseStatus.set(inv.getArgument(0));
            return null;
        }).when(slowWs).close(any(CloseStatus.class));

        List<String> fastReceived = Collections.synchronizedList(new ArrayList<>());
        CountDownLatch fastDone = new CountDownLatch(5);
        WebSocketSession fastWs = mock(WebSocketSession.class);
        when(fastWs.getId()).thenReturn("fast-1");
        when(fastWs.isOpen()).thenReturn(true);
        doAnswer(inv -> {
            WebSocketMessage<?> msg = inv.getArgument(0);
            fastReceived.add(String.valueOf(msg.getPayload()));
            fastDone.countDown();
            return null;
        }).when(fastWs).sendMessage(any(WebSocketMessage.class));

        Instant now = Instant.now();
        ClientSession slowClient = new ClientSession(
                slowWs, UUID.randomUUID(), now, now.plusSeconds(600),
                2, 5000, 20, executor,
                registry.counter("sent"), registry.counter("dropped"), registry.counter("slow"),
                s -> {}
        );
        ClientSession fastClient = new ClientSession(
                fastWs, UUID.randomUUID(), now, now.plusSeconds(600),
                16, 5000, 20, executor,
                registry.counter("sent"), registry.counter("dropped"), registry.counter("slow"),
                s -> {}
        );

        // First message enters blocking sendMessage on slowClient
        slowClient.enqueue(null, "{\"type\":\"alert\",\"n\":0}");
        assertThat(slowWriteEntered.await(2, TimeUnit.SECONDS)).isTrue();

        // Fill capacity=2 + 1 overflow (non-blocking for publisher)
        slowClient.enqueue(null, "{\"type\":\"alert\",\"n\":1}");
        slowClient.enqueue(null, "{\"type\":\"alert\",\"n\":2}");
        slowClient.enqueue(null, "{\"type\":\"alert\",\"n\":3}");

        // Fast client immediately receives all 5 frames even while slow client is still blocked
        for (int i = 0; i < 5; i++) {
            fastClient.enqueue(null, "{\"type\":\"alert\",\"fast\":" + i + "}");
        }
        assertThat(fastDone.await(2, TimeUnit.SECONDS)).isTrue();
        assertThat(fastReceived).hasSize(5);

        assertThat(registry.counter("slow").count()).isEqualTo(1.0);
        assertThat(slowClient.isOpen()).isFalse();
    }
}
