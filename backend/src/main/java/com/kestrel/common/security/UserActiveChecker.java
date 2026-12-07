package com.kestrel.common.security;

import java.util.UUID;

/**
 * Decouples the security filter from the user module's domain package.
 */
@FunctionalInterface
public interface UserActiveChecker {

    boolean isUserEnabled(UUID userId);
}
