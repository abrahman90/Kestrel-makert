package com.kestrel.layout.api;

import com.kestrel.drawing.application.DrawingView;
import com.kestrel.layout.application.SharedLayoutSnapshotView;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * Public read-only shared layout snapshot; never exposes owner identity.
 */
public record SharedLayoutSnapshotResponse(
        String name,
        Map<String, Object> data,
        List<DrawingView> drawings,
        boolean snapshot,
        Instant updatedAt
) {
    public static SharedLayoutSnapshotResponse from(SharedLayoutSnapshotView v) {
        return new SharedLayoutSnapshotResponse(
                v.name(),
                v.data(),
                v.drawings(),
                v.snapshot(),
                v.updatedAt()
        );
    }
}
