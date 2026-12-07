package com.kestrel.notification.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.notification.channel.EmailDispatcher;
import com.kestrel.notification.domain.NotificationChannel;
import com.kestrel.notification.domain.NotificationDeliveryStatus;
import com.kestrel.notification.domain.NotificationEntity;
import com.kestrel.notification.domain.NotificationRepository;
import com.kestrel.user.application.UserAccountService;
import com.kestrel.user.application.UserNotificationTarget;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

@Slf4j
@Service
@RequiredArgsConstructor
public class NotificationService {

    private final NotificationRepository notificationRepository;
    private final CurrentUser currentUser;
    private final KestrelProperties properties;
    private final UserAccountService userAccountService;
    private final EmailDispatcher emailDispatcher;

    public record TestEmailResult(NotificationDeliveryStatus status, String message, String recipient) {
    }

    @Transactional(readOnly = true)
    public NotificationPageView list(Boolean unread, int page, int size) {
        UUID userId = currentUser.id();
        int safePage = Math.max(0, page);
        int maxPageSize = Math.max(1, properties.getNotifications().getMaxPageSize());
        int safeSize = Math.min(Math.max(1, size), maxPageSize);
        PageRequest pageable = PageRequest.of(safePage, safeSize);

        Page<NotificationEntity> result;
        if (Boolean.TRUE.equals(unread)) {
            result = notificationRepository.findByUserIdAndReadAtIsNullOrderBySentAtDesc(userId, pageable);
        } else if (Boolean.FALSE.equals(unread)) {
            result = notificationRepository.findByUserIdAndReadAtIsNotNullOrderBySentAtDesc(userId, pageable);
        } else {
            result = notificationRepository.findByUserIdOrderBySentAtDesc(userId, pageable);
        }

        return new NotificationPageView(
                result.getContent().stream().map(NotificationView::from).toList(),
                result.getNumber(),
                result.getSize(),
                result.getTotalElements(),
                result.getTotalPages()
        );
    }

    @Transactional
    public NotificationView markRead(UUID notificationId) {
        UUID userId = currentUser.id();
        // Return 404 (not 403) when another user's notification ID is queried
        NotificationEntity entity = notificationRepository.findByIdAndUserId(notificationId, userId)
                .orElseThrow(() -> KestrelException.notFound("NOTIFICATION_NOT_FOUND", "Notification not found"));
        if (entity.getReadAt() == null) {
            entity.setReadAt(Instant.now());
            entity = notificationRepository.saveAndFlush(entity);
        }
        return NotificationView.from(entity);
    }

    @Transactional
    public int markAllRead() {
        return notificationRepository.markAllReadByUserId(currentUser.id(), Instant.now());
    }

    @Transactional(readOnly = true)
    public long unreadCount() {
        return notificationRepository.countByUserIdAndReadAtIsNull(currentUser.id());
    }

    @Transactional(readOnly = true)
    public Map<String, Long> countByDeliveryStatus() {
        Map<String, Long> counts = new LinkedHashMap<>();
        for (NotificationDeliveryStatus status : NotificationDeliveryStatus.values()) {
            counts.put(status.name(), notificationRepository.countByDeliveryStatus(status));
        }
        return counts;
    }

    @Transactional(readOnly = true)
    public Map<String, Long> countEmailByDeliveryStatus() {
        Map<String, Long> counts = new LinkedHashMap<>();
        for (NotificationDeliveryStatus status : NotificationDeliveryStatus.values()) {
            counts.put(
                    status.name(),
                    notificationRepository.countByChannelAndDeliveryStatus(NotificationChannel.EMAIL, status));
        }
        return counts;
    }

    public TestEmailResult sendTestEmail() {
        UUID userId = currentUser.id();
        UserNotificationTarget target = userAccountService.findNotificationTarget(userId)
                .filter(UserNotificationTarget::enabled)
                .orElseThrow(() -> KestrelException.notFound("USER_NOT_FOUND", "User account not found"));

        EmailDispatcher.DispatchResult result = emailDispatcher.sendTestEmail(
                userId, target.email(), target.timezone());
        String msg = switch (result.status()) {
            case SENT -> "Test alert email sent to " + target.email();
            case SKIPPED -> result.failureReason() != null ? result.failureReason() : "Email delivery is disabled";
            case FAILED -> result.failureReason() != null ? result.failureReason() : "Failed to send test email";
            case PENDING -> "Test email queued";
        };
        return new TestEmailResult(result.status(), msg, target.email());
    }

    @Scheduled(fixedDelayString = "${kestrel.notifications.retention-cleanup-interval-ms:3600000}")
    @Transactional
    public int purgeOldNotifications() {
        int retentionDays = Math.max(1, properties.getNotifications().getRetentionDays());
        Instant cutoff = Instant.now().minus(retentionDays, ChronoUnit.DAYS);
        int deleted = notificationRepository.deleteOlderThan(cutoff);
        if (deleted > 0) {
            log.info("Notification retention cleanup deleted {} records older than {} days", deleted, retentionDays);
        }
        return deleted;
    }
}
