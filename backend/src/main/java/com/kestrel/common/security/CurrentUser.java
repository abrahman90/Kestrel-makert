package com.kestrel.common.security;

import com.kestrel.common.exception.KestrelException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;

import java.util.Optional;
import java.util.UUID;

/**
 * Provides access to the authenticated principal and enforces resource ownership checks
 * inside application services.
 */
@Component
public class CurrentUser {

    public Optional<AuthenticatedUser> optional() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !auth.isAuthenticated() || !(auth.getPrincipal() instanceof AuthenticatedUser user)) {
            return Optional.empty();
        }
        return Optional.of(user);
    }

    public AuthenticatedUser require() {
        return optional().orElseThrow(() -> KestrelException.unauthorized("UNAUTHORIZED", "Authentication required"));
    }

    public UUID id() {
        return require().id();
    }

    public String email() {
        return require().email();
    }

    public boolean isAdmin() {
        return require().isAdmin();
    }

    public void requireOwnership(UUID ownerId) {
        UUID currentId = id();
        if (ownerId == null || !ownerId.equals(currentId)) {
            throw KestrelException.forbidden("FORBIDDEN", "You do not have permission to access this resource");
        }
    }

    public void requireOwnershipOrAdmin(UUID ownerId) {
        AuthenticatedUser user = require();
        if (user.isAdmin()) {
            return;
        }
        if (ownerId == null || !ownerId.equals(user.id())) {
            throw KestrelException.forbidden("FORBIDDEN", "You do not have permission to access this resource");
        }
    }
}
