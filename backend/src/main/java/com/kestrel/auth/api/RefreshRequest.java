package com.kestrel.auth.api;

import jakarta.validation.constraints.NotBlank;

public record RefreshRequest(
        @NotBlank(message = "refreshToken is required")
        String refreshToken
) {
    @Override
    public String toString() {
        return "RefreshRequest[refreshToken=REDACTED]";
    }
}
