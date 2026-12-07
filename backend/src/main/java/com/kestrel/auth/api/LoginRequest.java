package com.kestrel.auth.api;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record LoginRequest(
        @NotBlank(message = "email is required")
        @Email(message = "email must be a valid email address")
        String email,

        @NotBlank(message = "password is required")
        @Size(max = 64, message = "password must be at most 64 characters")
        String password
) {
    @Override
    public String toString() {
        return "LoginRequest[email=" + email + ", password=REDACTED]";
    }
}
