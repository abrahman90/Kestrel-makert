package com.kestrel.auth.api;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record RegisterRequest(
        @NotBlank(message = "email is required")
        @Email(message = "email must be a valid email address")
        @Size(max = 255)
        String email,

        @NotBlank(message = "password is required")
        @Size(min = 10, max = 64, message = "password must be between 10 and 64 characters")
        @Pattern(
                regexp = "^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d).+$",
                message = "password must contain at least one uppercase letter, one lowercase letter, and one digit"
        )
        String password,

        @NotBlank(message = "confirmPassword is required")
        @Size(min = 10, max = 64, message = "confirmPassword must be between 10 and 64 characters")
        String confirmPassword,

        @NotBlank(message = "fullName is required")
        @Size(max = 150)
        String fullName,

        @Size(max = 150)
        String roleTitle
) {
    @Override
    public String toString() {
        return "RegisterRequest[email=" + email + ", fullName=" + fullName + ", password=REDACTED]";
    }
}
