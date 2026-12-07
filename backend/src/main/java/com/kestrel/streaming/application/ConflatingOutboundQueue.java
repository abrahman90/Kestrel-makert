package com.kestrel.streaming.application;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashMap;
import java.util.Map;

/**
 * Per-session bounded outgoing frame queue with in-place conflation for keyed frames
 * (such as ticks for the same symbol). All operations are O(1) and memory-only so callers
 * on shared Redis/Kafka listener threads never block on network I/O.
 */
public class ConflatingOutboundQueue {

    public enum OfferResult {
        ENQUEUED,
        CONFLATED,
        OVERFLOW
    }

    private static final class Frame {
        final String conflationKey;
        String payload;

        Frame(String conflationKey, String payload) {
            this.conflationKey = conflationKey;
            this.payload = payload;
        }
    }

    private final int capacity;
    private final Deque<Frame> queue = new ArrayDeque<>();
    private final Map<String, Frame> keyedFrames = new HashMap<>();

    public ConflatingOutboundQueue(int capacity) {
        if (capacity < 1) {
            throw new IllegalArgumentException("Queue capacity must be >= 1");
        }
        this.capacity = capacity;
    }

    public synchronized OfferResult offer(String conflationKey, String payload) {
        if (conflationKey != null) {
            Frame existing = keyedFrames.get(conflationKey);
            if (existing != null) {
                existing.payload = payload;
                return OfferResult.CONFLATED;
            }
        }
        if (queue.size() >= capacity) {
            return OfferResult.OVERFLOW;
        }
        Frame frame = new Frame(conflationKey, payload);
        queue.addLast(frame);
        if (conflationKey != null) {
            keyedFrames.put(conflationKey, frame);
        }
        return OfferResult.ENQUEUED;
    }

    public synchronized String poll() {
        Frame head = queue.pollFirst();
        if (head == null) {
            return null;
        }
        if (head.conflationKey != null) {
            keyedFrames.remove(head.conflationKey, head);
        }
        return head.payload;
    }

    public synchronized void clear() {
        queue.clear();
        keyedFrames.clear();
    }

    public synchronized int size() {
        return queue.size();
    }

    public int capacity() {
        return capacity;
    }
}
