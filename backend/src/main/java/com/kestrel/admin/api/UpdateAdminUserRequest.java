package com.kestrel.admin.api;

public record UpdateAdminUserRequest(
        Boolean enabled,
        String role
) {
}
