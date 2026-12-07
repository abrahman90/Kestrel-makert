package com.kestrel.auth.application;

import com.kestrel.user.application.UserAccountSnapshot;

public record AuthResult(
        String accessToken,
        String refreshToken,
        String tokenType,
        long expiresIn,
        UserAccountSnapshot user
) {
    @Override
    public String toString() {
        return "AuthResult[tokenType=" + tokenType + ", expiresIn=" + expiresIn
                + ", userId=" + (user != null ? user.id() : null) + "]";
    }
}
