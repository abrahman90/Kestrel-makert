package com.kestrel.admin.api;

import com.kestrel.admin.application.AdminAuditLogView;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

public record AdminAuditLogResponse(
        UUID id,
        UUID adminUserId,
        String action,
        String targetType,
        String targetId,
        Map<String, Object> details,
        String requestIp,
        Instant createdAt
) {
    public static AdminAuditLogResponse from(AdminAuditLogView v) {
        return new AdminAuditLogResponse(
                v.id(),
                v.adminUserId(),
                v.action(),
                v.targetType(),
                v.targetId(),
                v.details(),
                v.requestIp(),
                v.createdAt()
        );
    }
}
