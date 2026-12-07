package com.kestrel.auth.api;

import jakarta.validation.constraints.NotBlank;

public record LogoutRequest(
        @NotBlank(message = "refreshToken is required")
        String refreshToken
) {
    @Override
    public String toString() {
        return "LogoutRequest[refreshToken=REDACTED]";
    }
}
