package com.kestrel.user.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.user.domain.UserEntity;
import com.kestrel.user.domain.UserRepository;
import io.github.bucket4j.Bucket;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

@Service
public class AvatarService {

    public static final String FIXED_CONTENT_TYPE = "image/png";

    private final UserRepository userRepository;
    private final AvatarStorage avatarStorage;
    private final AvatarImageProcessor imageProcessor;
    private final CurrentUser currentUser;
    private final KestrelProperties properties;
    private final MeterRegistry meterRegistry;
    private final Counter uploadsCounter;
    private final ConcurrentMap<UUID, Bucket> uploadBuckets = new ConcurrentHashMap<>();

    public record AvatarPayload(
            byte[] bytes,
            String contentType,
            String etag,
            long version
    ) {
    }

    public AvatarService(
            UserRepository userRepository,
            AvatarStorage avatarStorage,
            AvatarImageProcessor imageProcessor,
            CurrentUser currentUser,
            KestrelProperties properties,
            MeterRegistry meterRegistry) {
        this.userRepository = userRepository;
        this.avatarStorage = avatarStorage;
        this.imageProcessor = imageProcessor;
        this.currentUser = currentUser;
        this.properties = properties;
        this.meterRegistry = meterRegistry;
        this.uploadsCounter = Counter.builder("kestrel.avatars.uploads")
                .description("Successful user avatar uploads")
                .register(meterRegistry);
    }

    @Transactional
    public UserAccountSnapshot uploadMyAvatar(UUID userId, byte[] rawBytes) {
        currentUser.requireOwnership(userId);
        enforceUploadRateLimit(userId);

        if (rawBytes == null || rawBytes.length == 0) {
            recordRejection("empty");
            throw KestrelException.badRequest("AVATAR_EMPTY", "Avatar file must not be empty");
        }
        int maxBytes = Math.max(1024, properties.getAvatars().getMaxUploadBytes());
        if (rawBytes.length > maxBytes) {
            recordRejection("too_large");
            throw KestrelException.payloadTooLarge(
                    "AVATAR_TOO_LARGE",
                    "Avatar exceeds maximum size of " + maxBytes + " bytes"
            );
        }

        byte[] normalizedPng;
        try {
            normalizedPng = imageProcessor.validateAndReencodeToSquarePng(
                    rawBytes,
                    properties.getAvatars().getMaxDimensionPx(),
                    properties.getAvatars().getOutputSizePx()
            );
        } catch (AvatarImageProcessor.AvatarProcessingException ex) {
            recordRejection(ex.reasonTag());
            throw KestrelException.badRequest(ex.errorCode(), ex.getMessage());
        }

        UserEntity user = userRepository.findById(userId)
                .orElseThrow(() -> KestrelException.notFound("USER_NOT_FOUND", "User account not found"));

        String oldKey = user.getAvatarStorageKey();
        String newKey = UUID.randomUUID() + ".png";

        avatarStorage.save(newKey, normalizedPng);

        user.setAvatarStorageKey(newKey);
        user.setAvatarContentType(FIXED_CONTENT_TYPE);
        user.setAvatarVersion(user.getAvatarVersion() + 1L);
        UserEntity saved = userRepository.saveAndFlush(user);

        if (oldKey != null && !oldKey.equals(newKey)) {
            avatarStorage.delete(oldKey);
        }

        uploadsCounter.increment();
        return toSnapshot(saved);
    }

    @Transactional
    public void deleteMyAvatar(UUID userId) {
        currentUser.requireOwnership(userId);
        UserEntity user = userRepository.findById(userId)
                .orElseThrow(() -> KestrelException.notFound("USER_NOT_FOUND", "User account not found"));

        String oldKey = user.getAvatarStorageKey();
        if (oldKey != null) {
            user.setAvatarStorageKey(null);
            user.setAvatarContentType(null);
            user.setAvatarVersion(user.getAvatarVersion() + 1L);
            userRepository.saveAndFlush(user);
            avatarStorage.delete(oldKey);
        }
    }

    @Transactional(readOnly = true)
    public AvatarPayload getAvatar(UUID targetUserId) {
        currentUser.requireOwnershipOrAdmin(targetUserId);
        UserEntity user = userRepository.findById(targetUserId)
                .orElseThrow(() -> KestrelException.notFound("AVATAR_NOT_FOUND", "Avatar not found"));

        String key = user.getAvatarStorageKey();
        if (key == null || key.isBlank()) {
            throw KestrelException.notFound("AVATAR_NOT_FOUND", "Avatar not found");
        }
        byte[] bytes = avatarStorage.load(key)
                .orElseThrow(() -> KestrelException.notFound("AVATAR_NOT_FOUND", "Avatar not found"));

        String etag = "\"avatar-" + user.getId() + "-" + user.getAvatarVersion() + "\"";
        return new AvatarPayload(bytes, FIXED_CONTENT_TYPE, etag, user.getAvatarVersion());
    }

    public void deleteAvatarKey(String storageKey) {
        if (storageKey != null && !storageKey.isBlank()) {
            avatarStorage.delete(storageKey);
        }
    }

    void resetRateLimitForTesting() {
        uploadBuckets.clear();
    }

    private void enforceUploadRateLimit(UUID userId) {
        int limitPerHour = Math.max(1, properties.getAvatars().getUploadsPerHourPerUser());
        Bucket bucket = uploadBuckets.computeIfAbsent(userId, id -> Bucket.builder()
                .addLimit(l -> l.capacity(limitPerHour).refillGreedy(limitPerHour, Duration.ofHours(1)))
                .build());
        if (!bucket.tryConsume(1)) {
            recordRejection("rate_limit");
            throw KestrelException.tooManyRequests("Avatar upload rate limit exceeded; please try again later");
        }
    }

    private void recordRejection(String reason) {
        Counter.builder("kestrel.avatars.rejections")
                .tag("reason", reason)
                .description("Rejected avatar uploads by reason")
                .register(meterRegistry)
                .increment();
    }

    public static String buildAvatarUrl(UserEntity user) {
        if (user == null || user.getAvatarStorageKey() == null || user.getAvatarStorageKey().isBlank()) {
            return null;
        }
        return "/api/v1/users/" + user.getId() + "/avatar";
    }

    private static UserAccountSnapshot toSnapshot(UserEntity user) {
        return new UserAccountSnapshot(
                user.getId(),
                user.getEmail(),
                user.getFullName(),
                user.getRoleTitle(),
                user.getRole().name(),
                user.isEnabled(),
                user.getCreatedAt(),
                buildAvatarUrl(user),
                user.getAvatarVersion()
        );
    }
}
