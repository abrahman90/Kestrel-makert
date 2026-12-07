package com.kestrel.admin.api;

import com.kestrel.user.application.UserAccountSnapshot;

import java.time.Instant;
import java.util.UUID;

/**
 * Admin user view; intentionally NEVER exposes password hashes or tokens.
 */
public record AdminUserResponse(
        UUID id,
        String email,
        String fullName,
        String roleTitle,
        String role,
        boolean enabled,
        Instant createdAt,
        String avatarUrl,
        long avatarVersion
) {
    public static AdminUserResponse from(UserAccountSnapshot s) {
        return new AdminUserResponse(
                s.id(),
                s.email(),
                s.fullName(),
                s.roleTitle(),
                s.role(),
                s.enabled(),
                s.createdAt(),
                s.avatarUrl(),
                s.avatarVersion()
        );
    }
}
