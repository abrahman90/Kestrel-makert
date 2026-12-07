package com.kestrel.user.application;

import com.kestrel.common.config.KestrelProperties;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Optional;
import java.util.regex.Pattern;

/**
 * Stores re-encoded user avatars in a configurable local directory outside any web root.
 */
@Slf4j
@Component
public class LocalFileAvatarStorage implements AvatarStorage {

    private static final Pattern SAFE_KEY_PATTERN = Pattern.compile("^[a-fA-F0-9\\-]+\\.png$");

    private final KestrelProperties properties;

    public LocalFileAvatarStorage(KestrelProperties properties) {
        this.properties = properties;
    }

    @Override
    public void save(String storageKey, byte[] content) {
        Path target = resolveSafePath(storageKey);
        try {
            Path root = rootDirectory();
            Files.createDirectories(root);
            Path tmp = Files.createTempFile(root, "avatar-", ".tmp");
            try {
                Files.write(tmp, content);
                Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (IOException atomicEx) {
                Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING);
            } finally {
                Files.deleteIfExists(tmp);
            }
        } catch (IOException ex) {
            throw new IllegalStateException("Failed to persist avatar file", ex);
        }
    }

    @Override
    public Optional<byte[]> load(String storageKey) {
        if (storageKey == null || storageKey.isBlank()) {
            return Optional.empty();
        }
        Path target = resolveSafePath(storageKey);
        if (!Files.isRegularFile(target)) {
            return Optional.empty();
        }
        try {
            return Optional.of(Files.readAllBytes(target));
        } catch (IOException ex) {
            log.warn("Failed reading avatar file for key={}", storageKey, ex);
            return Optional.empty();
        }
    }

    @Override
    public void delete(String storageKey) {
        if (storageKey == null || storageKey.isBlank()) {
            return;
        }
        try {
            Path target = resolveSafePath(storageKey);
            Files.deleteIfExists(target);
        } catch (Exception ex) {
            log.warn("Failed deleting avatar file for key={}", storageKey, ex);
        }
    }

    private Path rootDirectory() {
        String configured = properties.getAvatars().getStoragePath();
        String raw = (configured == null || configured.isBlank()) ? "./data/avatars" : configured.trim();
        return Path.of(raw).toAbsolutePath().normalize();
    }

    private Path resolveSafePath(String storageKey) {
        if (storageKey == null || !SAFE_KEY_PATTERN.matcher(storageKey).matches()) {
            throw new IllegalArgumentException("Invalid avatar storage key");
        }
        Path root = rootDirectory();
        Path resolved = root.resolve(storageKey).normalize();
        if (!resolved.startsWith(root)) {
            throw new IllegalArgumentException("Path traversal detected in avatar storage key");
        }
        return resolved;
    }
}
