package com.kestrel.user.application;

import java.util.Optional;

/**
 * Storage abstraction for user profile avatars. Backed by local disk now and swappable for S3-compatible storage.
 */
public interface AvatarStorage {

    void save(String storageKey, byte[] content);

    Optional<byte[]> load(String storageKey);

    void delete(String storageKey);
}
