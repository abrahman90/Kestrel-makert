package com.kestrel.watchlist.domain;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface WatchlistRepository extends JpaRepository<WatchlistEntity, UUID> {

    List<WatchlistEntity> findByUserIdOrderByCreatedAtAsc(UUID userId);

    Optional<WatchlistEntity> findByIdAndUserId(UUID id, UUID userId);

    boolean existsByUserIdAndNameIgnoreCase(UUID userId, String name);

    long countByUserId(UUID userId);
}
