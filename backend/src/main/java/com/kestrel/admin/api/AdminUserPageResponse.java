package com.kestrel.admin.api;

import com.kestrel.user.application.UserAccountService;

import java.util.List;

public record AdminUserPageResponse(
        List<AdminUserResponse> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
    public static AdminUserPageResponse from(UserAccountService.UserPageView view) {
        return new AdminUserPageResponse(
                view.items().stream().map(AdminUserResponse::from).toList(),
                view.page(),
                view.size(),
                view.totalElements(),
                view.totalPages()
        );
    }
}
