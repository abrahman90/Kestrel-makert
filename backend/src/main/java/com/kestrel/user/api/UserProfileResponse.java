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
        long avatarVersion,
        String planTier,
        int maxHistoryBars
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
                snapshot.avatarVersion(),
                snapshot.planTier() != null ? snapshot.planTier() : "FREE",
                snapshot.maxHistoryBars() > 0 ? snapshot.maxHistoryBars() : 5000
        );
    }
}
