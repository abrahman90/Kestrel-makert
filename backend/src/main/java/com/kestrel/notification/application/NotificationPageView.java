package com.kestrel.notification.application;

import java.util.List;

public record NotificationPageView(
        List<NotificationView> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
}
