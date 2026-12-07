package com.kestrel.auth.application;

import com.kestrel.auth.domain.EmailOtpPurpose;
import com.kestrel.auth.domain.EmailVerificationOtpEntity;
import com.kestrel.auth.domain.EmailVerificationOtpRepository;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Optional;
import java.util.UUID;

/**
 * Generates, HMAC-hashes, rate-limits, delivers, and verifies 6-digit single-use OTP codes
 * backed by PostgreSQL {@code email_verification_otps}.
 */
@Slf4j
@Service
public class EmailOtpService {

    private static final SecureRandom SECURE_RANDOM = new SecureRandom();
    private static final HexFormat HEX = HexFormat.of();

    public record IssuedOtpSummary(
            String email,
            long expiresInSeconds,
            long resendCooldownSeconds
    ) {
    }

    private final EmailVerificationOtpRepository otpRepository;
    private final OtpPersistenceService otpPersistenceService;
    private final AuthEmailService authEmailService;
    private final KestrelProperties properties;
    private final Clock clock;

    @Autowired
    public EmailOtpService(
            EmailVerificationOtpRepository otpRepository,
            OtpPersistenceService otpPersistenceService,
            AuthEmailService authEmailService,
            KestrelProperties properties) {
        this(otpRepository, otpPersistenceService, authEmailService, properties, Clock.systemUTC());
    }

    EmailOtpService(
            EmailVerificationOtpRepository otpRepository,
            OtpPersistenceService otpPersistenceService,
            AuthEmailService authEmailService,
            KestrelProperties properties,
            Clock clock) {
        this.otpRepository = otpRepository;
        this.otpPersistenceService = otpPersistenceService;
        this.authEmailService = authEmailService;
        this.properties = properties;
        this.clock = clock;
    }

    /**
     * Generates a fresh cryptographically random 6-digit OTP, persists its salted HMAC-SHA256 hash,
     * and dispatches the code over SMTP. Only returns after SMTP accepts the email for delivery.
     */
    public IssuedOtpSummary issueAndSendOtp(UUID userId, String rawEmail, EmailOtpPurpose purpose) {
        String email = authEmailService.validateAndNormalizeEmail(rawEmail);
        Instant now = clock.instant();

        enforceSendRateLimits(email, purpose, now);

        long ttlSeconds = Math.max(60L, properties.getAuth().getOtp().getTtlSeconds());
        int maxAttempts = Math.max(1, properties.getAuth().getOtp().getMaxAttempts());
        long cooldownSeconds = Math.max(10L, properties.getAuth().getOtp().getResendCooldownSeconds());

        String code = String.format("%06d", SECURE_RANDOM.nextInt(1_000_000));
        UUID otpId = UUID.randomUUID();
        String hash = computeOtpHmacHex(otpId, email, purpose, code);

        // Deliver over SMTP first or rollback if persistence succeeds? Wait: validate SMTP config and send;
        // persist OTP only when sending succeeds, or persist after checking limits so failed SMTP sends
        // never burn a user's resend cooldown or leave dead OTPs.
        authEmailService.sendOtpEmail(email, code, purpose, ttlSeconds);

        EmailVerificationOtpEntity entity = EmailVerificationOtpEntity.builder()
                .id(otpId)
                .userId(userId)
                .email(email)
                .purpose(purpose)
                .otpHash(hash)
                .expiresAt(now.plusSeconds(ttlSeconds))
                .attemptCount(0)
                .maxAttempts(maxAttempts)
                .used(false)
                .createdAt(now)
                .build();

        otpPersistenceService.invalidateAndSaveNewOtp(email, purpose, entity, now);

        return new IssuedOtpSummary(email, ttlSeconds, cooldownSeconds);
    }

    /**
     * Verifies a 6-digit OTP for the specified purpose with constant-time HMAC check,
     * persistent failed-attempt tracking, expiry enforcement, and atomic single-use consumption.
     */
    public EmailVerificationOtpEntity verifyAndConsumeOtp(String rawEmail, String rawCode, EmailOtpPurpose purpose) {
        String email = authEmailService.validateAndNormalizeEmail(rawEmail);
        String code = rawCode == null ? "" : rawCode.trim();
        if (!code.matches("\\d{6}")) {
            throw KestrelException.badRequest("INVALID_VERIFICATION_CODE", "Enter the 6-digit verification code");
        }

        Instant now = clock.instant();
        EmailVerificationOtpEntity otp = otpRepository
                .findTopByEmailIgnoreCaseAndPurposeOrderByCreatedAtDesc(email, purpose)
                .orElseThrow(() -> KestrelException.badRequest(
                        "INVALID_VERIFICATION_CODE", "Invalid or expired verification code"));

        if (otp.isUsed()) {
            if (otp.getAttemptCount() >= otp.getMaxAttempts()) {
                throw new KestrelException(
                        HttpStatus.TOO_MANY_REQUESTS,
                        "OTP_MAX_ATTEMPTS_EXCEEDED",
                        "Maximum verification attempts exceeded. Request a new verification code.");
            }
            throw KestrelException.badRequest(
                    "OTP_ALREADY_USED",
                    "This verification code has already been used. Request a new code.");
        }

        if (otp.getExpiresAt().isBefore(now) || otp.getExpiresAt().equals(now)) {
            throw KestrelException.badRequest(
                    "OTP_EXPIRED",
                    "Verification code has expired. Please request a new 6-digit code.");
        }

        if (otp.getAttemptCount() >= otp.getMaxAttempts()) {
            throw new KestrelException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "OTP_MAX_ATTEMPTS_EXCEEDED",
                    "Maximum verification attempts exceeded. Request a new verification code.");
        }

        String expectedHash = computeOtpHmacHex(otp.getId(), email, purpose, code);
        boolean matches = MessageDigest.isEqual(
                expectedHash.getBytes(StandardCharsets.UTF_8),
                otp.getOtpHash().getBytes(StandardCharsets.UTF_8));

        if (!matches) {
            int remaining = otpPersistenceService.recordFailedAttempt(otp.getId(), now);
            if (remaining <= 0) {
                throw new KestrelException(
                        HttpStatus.TOO_MANY_REQUESTS,
                        "OTP_MAX_ATTEMPTS_EXCEEDED",
                        "Maximum verification attempts exceeded. Request a new verification code.");
            }
            throw KestrelException.badRequest(
                    "INVALID_VERIFICATION_CODE",
                    "Invalid verification code (" + remaining + " attempt" + (remaining == 1 ? "" : "s") + " remaining).");
        }

        if (!otpPersistenceService.consumeOtpAtomically(otp.getId(), now)) {
            throw KestrelException.badRequest(
                    "OTP_ALREADY_USED",
                    "This verification code has already been used. Request a new code.");
        }

        return otp;
    }

    public void enforceSendRateLimits(String normalizedEmail, EmailOtpPurpose purpose) {
        enforceSendRateLimits(normalizedEmail, purpose, clock.instant());
    }

    private void enforceSendRateLimits(String normalizedEmail, EmailOtpPurpose purpose, Instant now) {
        long cooldownSeconds = Math.max(10L, properties.getAuth().getOtp().getResendCooldownSeconds());
        Optional<EmailVerificationOtpEntity> latest =
                otpRepository.findTopByEmailIgnoreCaseAndPurposeOrderByCreatedAtDesc(normalizedEmail, purpose);
        if (latest.isPresent()) {
            Instant nextAllowed = latest.get().getCreatedAt().plusSeconds(cooldownSeconds);
            if (nextAllowed.isAfter(now)) {
                long waitSeconds = Math.max(1L, Duration.between(now, nextAllowed).toSeconds());
                throw new KestrelException(
                        HttpStatus.TOO_MANY_REQUESTS,
                        "OTP_RESEND_COOLDOWN",
                        "Please wait " + waitSeconds + "s before requesting another verification code.");
            }
        }

        int maxPerHour = Math.max(1, properties.getAuth().getOtp().getMaxSendsPerHour());
        long sentLastHour = otpRepository.countByEmailIgnoreCaseAndPurposeAndCreatedAtAfter(
                normalizedEmail, purpose, now.minusSeconds(3600));
        if (sentLastHour >= maxPerHour) {
            throw new KestrelException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "OTP_RESEND_RATE_LIMITED",
                    "Too many verification code requests. Please try again later.");
        }
    }

    String computeOtpHmacHex(UUID otpId, String normalizedEmail, EmailOtpPurpose purpose, String code) {
        String configuredSecret = properties.getSecurity().getJwt().getSecret();
        byte[] keyBytes = (configuredSecret != null && !configuredSecret.isBlank())
                ? configuredSecret.getBytes(StandardCharsets.UTF_8)
                : "kestrel-dev-fallback-otp-hmac-key".getBytes(StandardCharsets.UTF_8);
        String payload = otpId + ":" + normalizedEmail + ":" + purpose.name() + ":" + code;
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(keyBytes, "HmacSHA256"));
            return HEX.formatHex(mac.doFinal(payload.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to compute OTP HMAC", ex);
        }
    }
}
