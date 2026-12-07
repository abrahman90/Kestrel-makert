package com.kestrel.streaming.application;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class ConflatingOutboundQueueTest {

    @Test
    void conflatesTicksForSameSymbolKeepingOnlyLatestPayload() {
        ConflatingOutboundQueue queue = new ConflatingOutboundQueue(2);

        assertThat(queue.offer("tick:BTC/USD", "{\"price\":94000}"))
                .isEqualTo(ConflatingOutboundQueue.OfferResult.ENQUEUED);
        assertThat(queue.offer("tick:EUR/USD", "{\"price\":1.0540}"))
                .isEqualTo(ConflatingOutboundQueue.OfferResult.ENQUEUED);

        // Queue is at capacity=2, yet updating an existing symbol conflates in-place without overflow
        assertThat(queue.offer("tick:BTC/USD", "{\"price\":94500}"))
                .isEqualTo(ConflatingOutboundQueue.OfferResult.CONFLATED);
        assertThat(queue.size()).isEqualTo(2);

        assertThat(queue.poll()).isEqualTo("{\"price\":94500}");
        assertThat(queue.poll()).isEqualTo("{\"price\":1.0540}");
        assertThat(queue.poll()).isNull();
    }

    @Test
    void overflowsWhenQueueFullWithDistinctOrUnkeyedFrames() {
        ConflatingOutboundQueue queue = new ConflatingOutboundQueue(2);

        assertThat(queue.offer(null, "{\"type\":\"alert\",\"id\":\"1\"}"))
                .isEqualTo(ConflatingOutboundQueue.OfferResult.ENQUEUED);
        assertThat(queue.offer(null, "{\"type\":\"alert\",\"id\":\"2\"}"))
                .isEqualTo(ConflatingOutboundQueue.OfferResult.ENQUEUED);
        assertThat(queue.offer(null, "{\"type\":\"alert\",\"id\":\"3\"}"))
                .isEqualTo(ConflatingOutboundQueue.OfferResult.OVERFLOW);
        assertThat(queue.size()).isEqualTo(2);
    }
}
