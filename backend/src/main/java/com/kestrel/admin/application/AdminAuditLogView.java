package com.kestrel.admin.application;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

public record AdminAuditLogView(
        UUID id,
        UUID adminUserId,
        String action,
        String targetType,
        String targetId,
        Map<String, Object> details,
        String requestIp,
        Instant createdAt
) {
}
