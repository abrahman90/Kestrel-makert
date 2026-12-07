package com.kestrel.notification.application;

import com.kestrel.notification.domain.NotificationDeliveryStatus;
import com.kestrel.notification.domain.NotificationEntity;
import com.kestrel.notification.domain.NotificationRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.Optional;
import java.util.UUID;

/**
 * Isolates idempotent notification inserts and async delivery status updates in short
 * {@code REQUIRES_NEW} transactions so duplicate-key violations on Kafka retries never
 * poison outer transactions and slow HTTP/SMTP I/O never holds DB connections.
 */
@Service
@RequiredArgsConstructor
public class NotificationPersistenceHelper {

    private final NotificationRepository notificationRepository;

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public Optional<NotificationEntity> insertIdempotent(NotificationEntity candidate) {
        if (candidate.getTriggerEventId() != null
                && notificationRepository.existsByTriggerEventIdAndChannel(
                        candidate.getTriggerEventId(), candidate.getChannel())) {
            return Optional.empty();
        }
        try {
            return Optional.of(notificationRepository.saveAndFlush(candidate));
        } catch (DataIntegrityViolationException ex) {
            // Concurrent delivery of the same (trigger_event_id, channel) pair
            return Optional.empty();
        }
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW, readOnly = true)
    public Optional<NotificationEntity> findById(UUID notificationId) {
        return notificationRepository.findById(notificationId);
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void updateDeliveryResult(UUID notificationId, NotificationDeliveryStatus status, String failureReason) {
        notificationRepository.updateDeliveryResult(notificationId, status, failureReason);
    }
}
