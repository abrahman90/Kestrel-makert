package com.kestrel.layout.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Entity
@Table(name = "layout_shares")
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class LayoutShareEntity {

    @Id
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "layout_id", nullable = false, updatable = false)
    private UUID layoutId;

    @Column(name = "token_hash", nullable = false, unique = true, length = 64)
    private String tokenHash;

    @Column(name = "snapshot_mode", nullable = false)
    @Builder.Default
    private boolean snapshotMode = false;

    @Column(name = "snapshot_name", length = 80)
    private String snapshotName;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "snapshot_data", columnDefinition = "jsonb")
    private Map<String, Object> snapshotData;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "snapshot_drawings", columnDefinition = "jsonb")
    private List<Map<String, Object>> snapshotDrawings;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "expires_at")
    private Instant expiresAt;

    @Column(name = "revoked_at")
    private Instant revokedAt;

    @PrePersist
    void prePersist() {
        if (id == null) {
            id = UUID.randomUUID();
        }
        if (createdAt == null) {
            createdAt = Instant.now();
        }
    }

    @Override
    public String toString() {
        return "LayoutShareEntity[id=" + id + ", layoutId=" + layoutId + ", snapshotMode=" + snapshotMode + "]";
    }
}
