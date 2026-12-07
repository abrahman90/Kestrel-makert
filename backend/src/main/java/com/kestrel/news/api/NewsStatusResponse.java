package com.kestrel.news.api;

import com.kestrel.news.application.NewsStatusView;

import java.time.Instant;

public record NewsStatusResponse(
        String provider,
        String state,
        Instant lastSyncAt,
        long itemCount,
        String attribution,
        String disclaimer
) {
    public static NewsStatusResponse from(NewsStatusView v) {
        return new NewsStatusResponse(
                v.provider(),
                v.state(),
                v.lastSyncAt(),
                v.itemCount(),
                v.attribution(),
                v.disclaimer()
        );
    }
}
