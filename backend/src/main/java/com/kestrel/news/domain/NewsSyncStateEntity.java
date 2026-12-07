package com.kestrel.news.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;

@Entity
@Table(name = "news_sync_state")
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class NewsSyncStateEntity {

    @Id
    @Column(name = "sync_key", nullable = false, length = 64)
    private String syncKey;

    @Column(name = "provider", nullable = false, length = 32)
    private String provider;

    @Column(name = "last_min_id", nullable = false)
    @Builder.Default
    private long lastMinId = 0L;

    @Column(name = "last_synced_at")
    private Instant lastSyncedAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @PrePersist
    @PreUpdate
    void touchUpdatedAt() {
        updatedAt = Instant.now();
    }
}
