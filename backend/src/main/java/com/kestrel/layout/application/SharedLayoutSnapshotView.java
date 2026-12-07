package com.kestrel.layout.application;

import com.kestrel.drawing.application.DrawingView;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * Public read-only snapshot for a shared layout. Intentionally NEVER includes owner id, email, name, or avatar.
 */
public record SharedLayoutSnapshotView(
        String name,
        Map<String, Object> data,
        List<DrawingView> drawings,
        boolean snapshot,
        Instant updatedAt
) {
}
