package com.kestrel.user.application;

import java.time.Instant;
import java.util.UUID;

public record UserAccountSnapshot(
        UUID id,
        String email,
        String fullName,
        String roleTitle,
        String role,
        boolean enabled,
        Instant createdAt,
        String avatarUrl,
        long avatarVersion,
        String accountStatus,
        boolean emailVerified
) {
    public UserAccountSnapshot(
            UUID id,
            String email,
            String fullName,
            String roleTitle,
            String role,
            boolean enabled,
            Instant createdAt) {
        this(id, email, fullName, roleTitle, role, enabled, createdAt, null, 0L, enabled ? "ACTIVE" : "DISABLED", enabled);
    }

    public UserAccountSnapshot(
            UUID id,
            String email,
            String fullName,
            String roleTitle,
            String role,
            boolean enabled,
            Instant createdAt,
            String avatarUrl,
            long avatarVersion) {
        this(id, email, fullName, roleTitle, role, enabled, createdAt, avatarUrl, avatarVersion,
                enabled ? "ACTIVE" : "DISABLED", enabled);
    }
}
