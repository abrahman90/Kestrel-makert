package com.kestrel.admin.application;

import java.util.List;

public record AdminAuditLogPageView(
        List<AdminAuditLogView> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
}
