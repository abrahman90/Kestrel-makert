package com.kestrel.notification.domain;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

public interface NotificationRepository extends JpaRepository<NotificationEntity, UUID> {

    Page<NotificationEntity> findByUserIdOrderBySentAtDesc(UUID userId, Pageable pageable);

    Page<NotificationEntity> findByUserIdAndReadAtIsNullOrderBySentAtDesc(UUID userId, Pageable pageable);

    Page<NotificationEntity> findByUserIdAndReadAtIsNotNullOrderBySentAtDesc(UUID userId, Pageable pageable);

    Optional<NotificationEntity> findByIdAndUserId(UUID id, UUID userId);

    boolean existsByTriggerEventIdAndChannel(String triggerEventId, NotificationChannel channel);

    long countByUserIdAndReadAtIsNull(UUID userId);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE NotificationEntity n SET n.readAt = :readAt WHERE n.userId = :userId AND n.readAt IS NULL")
    int markAllReadByUserId(@Param("userId") UUID userId, @Param("readAt") Instant readAt);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE NotificationEntity n
            SET n.deliveryStatus = :status,
                n.failureReason = :reason
            WHERE n.id = :id
            """)
    int updateDeliveryResult(
            @Param("id") UUID id,
            @Param("status") NotificationDeliveryStatus status,
            @Param("reason") String reason);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM NotificationEntity n WHERE n.sentAt < :cutoff")
    int deleteOlderThan(@Param("cutoff") Instant cutoff);

    long countByDeliveryStatus(NotificationDeliveryStatus deliveryStatus);

    long countByChannelAndDeliveryStatus(NotificationChannel channel, NotificationDeliveryStatus deliveryStatus);
}
