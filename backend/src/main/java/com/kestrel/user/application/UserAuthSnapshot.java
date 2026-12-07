package com.kestrel.user.application;

import java.time.Instant;
import java.util.UUID;

public record UserAuthSnapshot(
        UUID id,
        String email,
        String passwordHash,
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
    public UserAuthSnapshot(
            UUID id,
            String email,
            String passwordHash,
            String fullName,
            String roleTitle,
            String role,
            boolean enabled,
            Instant createdAt) {
        this(id, email, passwordHash, fullName, roleTitle, role, enabled, createdAt, null, 0L,
                enabled ? "ACTIVE" : "DISABLED", enabled);
    }

    public UserAuthSnapshot(
            UUID id,
            String email,
            String passwordHash,
            String fullName,
            String roleTitle,
            String role,
            boolean enabled,
            Instant createdAt,
            String avatarUrl,
            long avatarVersion) {
        this(id, email, passwordHash, fullName, roleTitle, role, enabled, createdAt, avatarUrl, avatarVersion,
                enabled ? "ACTIVE" : "DISABLED", enabled);
    }

    @Override
    public String toString() {
        return "UserAuthSnapshot[id=" + id + ", email=" + email + ", role=" + role
                + ", enabled=" + enabled + ", accountStatus=" + accountStatus
                + ", emailVerified=" + emailVerified + "]";
    }

    public UserAccountSnapshot toAccountSnapshot() {
        return new UserAccountSnapshot(
                id, email, fullName, roleTitle, role, enabled, createdAt, avatarUrl, avatarVersion,
                accountStatus, emailVerified);
    }
}
