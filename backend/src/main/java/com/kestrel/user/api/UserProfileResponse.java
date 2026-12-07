package com.kestrel.user.api;

import com.kestrel.user.application.UserAccountSnapshot;

import java.time.Instant;
import java.util.UUID;

public record UserProfileResponse(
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
    public static UserProfileResponse from(UserAccountSnapshot snapshot) {
        return new UserProfileResponse(
                snapshot.id(),
                snapshot.email(),
                snapshot.fullName(),
                snapshot.roleTitle(),
                snapshot.role(),
                snapshot.enabled(),
                snapshot.createdAt(),
                snapshot.avatarUrl(),
                snapshot.avatarVersion()
        );
    }
}
