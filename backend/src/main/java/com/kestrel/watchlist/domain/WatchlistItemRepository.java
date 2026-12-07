package com.kestrel.watchlist.domain;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.List;
import java.util.UUID;

public interface WatchlistItemRepository extends JpaRepository<WatchlistItemEntity, WatchlistItemId> {

    List<WatchlistItemEntity> findByIdWatchlistIdOrderByPositionAsc(UUID watchlistId);

    void deleteByIdWatchlistId(UUID watchlistId);

    @Query("SELECT DISTINCT w.id.symbolId FROM WatchlistItemEntity w")
    List<Long> findDistinctWatchlistedSymbolIds();
}
