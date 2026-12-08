package com.kestrel.auth.api;

import com.kestrel.auth.application.AuthResult;
import com.kestrel.user.application.UserAccountSnapshot;

import java.time.Instant;
import java.util.UUID;

public record AuthResponse(
        String accessToken,
        String refreshToken,
        String tokenType,
        long expiresIn,
        AuthUserDto user
) {
    public record AuthUserDto(
            UUID id,
            String email,
            String fullName,
            String roleTitle,
            String role,
            Instant createdAt,
            String avatarUrl,
            long avatarVersion,
            String accountStatus,
            boolean emailVerified,
            String planTier,
            int maxHistoryBars
    ) {
        public static AuthUserDto from(UserAccountSnapshot u) {
            return new AuthUserDto(
                    u.id(),
                    u.email(),
                    u.fullName(),
                    u.roleTitle(),
                    u.role(),
                    u.createdAt(),
                    u.avatarUrl(),
                    u.avatarVersion(),
                    u.accountStatus(),
                    u.emailVerified(),
                    u.planTier() != null ? u.planTier() : "FREE",
                    u.maxHistoryBars() > 0 ? u.maxHistoryBars() : 5000
            );
        }
    }

    public static AuthResponse from(AuthResult result) {
        return new AuthResponse(
                result.accessToken(),
                result.refreshToken(),
                result.tokenType(),
                result.expiresIn(),
                AuthUserDto.from(result.user())
        );
    }

    @Override
    public String toString() {
        return "AuthResponse[tokenType=" + tokenType + ", expiresIn=" + expiresIn
                + ", userId=" + (user != null ? user.id() : null) + ", tokens=REDACTED]";
    }
}
