package com.kestrel.notification.api;

import com.kestrel.notification.application.NotificationService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

@RestController
@RequestMapping("/api/v1/notifications")
@RequiredArgsConstructor
@Tag(name = "Notifications", description = "User alert notifications feed and read-state management")
public class NotificationController {

    private final NotificationService notificationService;

    @GetMapping
    @Operation(summary = "List authenticated user's notifications (newest first, max page size 100)")
    public NotificationPageResponse list(
            @RequestParam(value = "unread", required = false) Boolean unread,
            @RequestParam(value = "page", defaultValue = "0") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return NotificationPageResponse.from(notificationService.list(unread, page, size));
    }

    @PostMapping("/{id}/read")
    @Operation(summary = "Mark an owned notification as read")
    public NotificationDto markRead(@PathVariable("id") UUID id) {
        return NotificationDto.from(notificationService.markRead(id));
    }

    @PostMapping("/read-all")
    @Operation(summary = "Mark all unread notifications for the authenticated user as read")
    public MarkAllReadResponse markAllRead() {
        return new MarkAllReadResponse(notificationService.markAllRead());
    }

    @GetMapping("/unread-count")
    @Operation(summary = "Get count of unread notifications for the authenticated user")
    public UnreadCountResponse unreadCount() {
        return new UnreadCountResponse(notificationService.unreadCount());
    }

    @PostMapping("/test-email")
    @Operation(summary = "Send a rate-limited (3/hr) test alert email to the authenticated user's account email")
    public TestEmailResponse sendTestEmail() {
        NotificationService.TestEmailResult result = notificationService.sendTestEmail();
        return new TestEmailResponse(result.status().name(), result.message(), result.recipient());
    }

    public record TestEmailResponse(String status, String message, String recipient) {
    }
}
