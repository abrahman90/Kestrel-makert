package com.kestrel.notification.api;

import com.kestrel.notification.application.NotificationPageView;

import java.util.List;

public record NotificationPageResponse(
        List<NotificationDto> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
    public static NotificationPageResponse from(NotificationPageView view) {
        return new NotificationPageResponse(
                view.items().stream().map(NotificationDto::from).toList(),
                view.page(),
                view.size(),
                view.totalElements(),
                view.totalPages()
        );
    }
}
