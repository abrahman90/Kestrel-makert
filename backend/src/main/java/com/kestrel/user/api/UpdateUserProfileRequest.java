package com.kestrel.user.api;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Size;

public record UpdateUserProfileRequest(
        @Size(min = 1, max = 150, message = "fullName must be between 1 and 150 characters")
        String fullName,

        @Email(message = "email must be a valid email address")
        @Size(max = 255)
        String email,

        @Size(max = 64)
        String currentPassword,

        @Size(max = 150, message = "roleTitle must be at most 150 characters")
        String roleTitle
) {
    @Override
    public String toString() {
        return "UpdateUserProfileRequest[fullName=" + fullName + ", email=" + email
                + ", roleTitle=" + roleTitle + ", currentPassword=REDACTED]";
    }
}
