package com.kestrel.drawing.domain;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface DrawingRepository extends JpaRepository<DrawingEntity, UUID> {

    List<DrawingEntity> findByUserIdAndSymbolIdOrderByCreatedAtAsc(UUID userId, Long symbolId);

    List<DrawingEntity> findByUserIdAndLayoutIdAndSymbolIdOrderByCreatedAtAsc(UUID userId, UUID layoutId, Long symbolId);

    List<DrawingEntity> findByLayoutIdOrderByCreatedAtAsc(UUID layoutId);

    List<DrawingEntity> findByUserIdOrderByCreatedAtAsc(UUID userId);

    Optional<DrawingEntity> findByIdAndUserId(UUID id, UUID userId);

    long countByUserId(UUID userId);

    long countByUserIdAndSymbolId(UUID userId, Long symbolId);

    long countByUserIdAndLayoutIdAndSymbolId(UUID userId, UUID layoutId, Long symbolId);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE DrawingEntity d SET d.layoutId = :layoutId WHERE d.userId = :userId AND d.layoutId IS NULL")
    int attachUnassignedToLayout(@Param("userId") UUID userId, @Param("layoutId") UUID layoutId);
}
