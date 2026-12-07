package com.kestrel.admin.api;

import com.kestrel.admin.application.AdminAuditLogPageView;

import java.util.List;

public record AdminAuditLogPageResponse(
        List<AdminAuditLogResponse> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
    public static AdminAuditLogPageResponse from(AdminAuditLogPageView view) {
        return new AdminAuditLogPageResponse(
                view.items().stream().map(AdminAuditLogResponse::from).toList(),
                view.page(),
                view.size(),
                view.totalElements(),
                view.totalPages()
        );
    }
}
