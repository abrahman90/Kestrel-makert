package com.kestrel.layout.domain;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface ChartLayoutRepository extends JpaRepository<ChartLayoutEntity, UUID> {

    List<ChartLayoutEntity> findByUserIdOrderByUpdatedAtDesc(UUID userId);

    Optional<ChartLayoutEntity> findByIdAndUserId(UUID id, UUID userId);

    boolean existsByUserIdAndNameIgnoreCase(UUID userId, String name);

    boolean existsByUserIdAndNameIgnoreCaseAndIdNot(UUID userId, String name, UUID id);

    long countByUserId(UUID userId);

    Optional<ChartLayoutEntity> findFirstByUserIdOrderByCreatedAtAsc(UUID userId);
}
