package com.kestrel.auth.application;

import com.kestrel.auth.domain.RefreshTokenEntity;
import com.kestrel.auth.domain.RefreshTokenRepository;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.JwtTokenService;
import com.kestrel.common.security.TokenHashUtil;
import com.kestrel.user.application.UserAccountService;
import com.kestrel.user.application.UserAccountSnapshot;
import com.kestrel.user.application.UserAuthSnapshot;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

@Slf4j
@Service
@RequiredArgsConstructor
public class AuthService {

    // Valid BCrypt hash generated once at class load to equalize login timing when email is absent
    private static final String TIMING_DUMMY_BCRYPT_HASH =
            new BCryptPasswordEncoder().encode("kestrel-timing-equalizer");

    private static final String INVALID_CREDENTIALS_MSG = "Invalid email or password";
    private static final String INVALID_REFRESH_MSG = "Invalid or expired refresh token";

    private final UserAccountService userAccountService;
    private final RefreshTokenRepository refreshTokenRepository;
    private final RefreshTokenRevocationService revocationService;
    private final JwtTokenService jwtTokenService;
    private final PasswordEncoder passwordEncoder;
    private final KestrelProperties properties;

    @Transactional
    public UserAccountSnapshot registerPendingUser(
            String rawEmail,
            String rawPassword,
            String confirmPassword,
            String fullName,
            String roleTitle) {
        if (rawPassword == null || rawPassword.length() < 10 || rawPassword.length() > 64) {
            throw KestrelException.badRequest(
                    "INVALID_PASSWORD_LENGTH", "Password must be between 10 and 64 characters");
        }
        if (confirmPassword == null || !rawPassword.equals(confirmPassword)) {
            throw KestrelException.badRequest(
                    "PASSWORD_MISMATCH", "Password and confirm password do not match");
        }
        String encodedPassword = passwordEncoder.encode(rawPassword);
        UserAccountSnapshot pending = userAccountService.createOrRefreshPendingUserAccount(
                rawEmail, encodedPassword, fullName, roleTitle);
        log.info("Prepared pending verification user {}", pending.id());
        return pending;
    }

    @Transactional
    public AuthResult activateAndIssueTokens(UUID userId) {
        UserAccountSnapshot activated = userAccountService.activateVerifiedUser(userId);
        log.info("Verified and activated user {}", activated.id());
        return issueTokenPair(activated, UUID.randomUUID());
    }

    @Transactional
    public AuthResult login(String rawEmail, String rawPassword) {
        Optional<UserAuthSnapshot> maybeUser = userAccountService.findAuthByEmail(rawEmail);
        if (maybeUser.isEmpty()) {
            passwordEncoder.matches(rawPassword, TIMING_DUMMY_BCRYPT_HASH);
            throw KestrelException.unauthorized("INVALID_CREDENTIALS", INVALID_CREDENTIALS_MSG);
        }

        UserAuthSnapshot user = maybeUser.get();
        boolean matches = passwordEncoder.matches(rawPassword, user.passwordHash());
        if (!matches) {
            throw KestrelException.unauthorized("INVALID_CREDENTIALS", INVALID_CREDENTIALS_MSG);
        }
        if ("PENDING_VERIFICATION".equals(user.accountStatus())) {
            throw KestrelException.forbidden(
                    "EMAIL_NOT_VERIFIED",
                    "Please verify your email address before signing in.");
        }
        if (!user.enabled() || !"ACTIVE".equals(user.accountStatus())) {
            throw KestrelException.unauthorized("INVALID_CREDENTIALS", INVALID_CREDENTIALS_MSG);
        }

        log.info("Authenticated user {}", user.id());
        return issueTokenPair(user.toAccountSnapshot(), UUID.randomUUID());
    }

    /**
     * Issues a full JWT token pair after verified Google OAuth or verified Email Code Login.
     * Activates pending accounts ONLY when verified via trusted external identity (Google OAuth);
     * passwordless Email Code Login refuses {@code PENDING_VERIFICATION} accounts so registration
     * verification remains independent.
     */
    @Transactional
    public AuthResult authenticateVerifiedIdentity(
            String rawEmail,
            String fullName,
            String roleTitle,
            String optionalPassword,
            boolean allowActivatePending) {
        Optional<UserAuthSnapshot> existing = userAccountService.findAuthByEmail(rawEmail);
        if (existing.isPresent()) {
            UserAuthSnapshot user = existing.get();
            if ("DISABLED".equals(user.accountStatus()) || (!user.enabled() && "ACTIVE".equals(user.accountStatus()))) {
                throw KestrelException.unauthorized("ACCOUNT_DISABLED", "This account has been disabled");
            }
            if ("PENDING_VERIFICATION".equals(user.accountStatus())) {
                if (!allowActivatePending) {
                    throw KestrelException.forbidden(
                            "REGISTRATION_VERIFICATION_REQUIRED",
                            "Your account is pending email verification. Complete sign-up verification to activate it.");
                }
                UserAccountSnapshot activated = userAccountService.activateVerifiedUser(user.id());
                log.info("Activated pending user {} via verified identity", activated.id());
                return issueTokenPair(activated, UUID.randomUUID());
            }
            log.info("Authenticated verified user {}", user.id());
            return issueTokenPair(user.toAccountSnapshot(), UUID.randomUUID());
        }

        String rawPwd = (optionalPassword != null && optionalPassword.length() >= 10 && optionalPassword.length() <= 64)
                ? optionalPassword
                : UUID.randomUUID().toString() + "Aa1!";
        String resolvedName = (fullName != null && !fullName.isBlank())
                ? fullName.trim()
                : rawEmail.split("@")[0];
        String resolvedRole = (roleTitle != null && !roleTitle.isBlank()) ? roleTitle.trim() : "Trader";
        UserAccountSnapshot created = userAccountService.createUserAccount(
                rawEmail,
                passwordEncoder.encode(rawPwd),
                resolvedName,
                resolvedRole,
                "USER"
        );
        log.info("Registered verified user {}", created.id());
        return issueTokenPair(created, UUID.randomUUID());
    }

    @Transactional
    public void resetPasswordForVerifiedUser(UUID userId, String newPassword, String confirmPassword) {
        if (newPassword == null || newPassword.length() < 10 || newPassword.length() > 64) {
            throw KestrelException.badRequest(
                    "INVALID_PASSWORD_LENGTH", "Password must be between 10 and 64 characters");
        }
        if (!newPassword.matches("^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d).+$")) {
            throw KestrelException.badRequest(
                    "WEAK_PASSWORD",
                    "Password must contain at least one uppercase letter, one lowercase letter, and one digit");
        }
        if (confirmPassword == null || !newPassword.equals(confirmPassword)) {
            throw KestrelException.badRequest(
                    "PASSWORD_MISMATCH", "New password and confirm password do not match");
        }
        userAccountService.updatePasswordById(userId, passwordEncoder.encode(newPassword));
        revokeAllRefreshTokensForUser(userId);
        log.info("Reset password and revoked sessions for user {}", userId);
    }

    @Transactional
    public AuthResult refresh(String rawRefreshToken) {
        if (rawRefreshToken == null || rawRefreshToken.isBlank()) {
            throw KestrelException.unauthorized("INVALID_REFRESH_TOKEN", INVALID_REFRESH_MSG);
        }

        String tokenHash = TokenHashUtil.sha256Hex(rawRefreshToken);
        RefreshTokenEntity existing = refreshTokenRepository.findByTokenHash(tokenHash)
                .orElseThrow(() -> KestrelException.unauthorized("INVALID_REFRESH_TOKEN", INVALID_REFRESH_MSG));

        if (existing.isRevoked()) {
            // Reuse of a previously rotated or revoked token: compromise suspected -> revoke entire family
            int revokedCount = revocationService.revokeFamily(existing.getFamilyId());
            log.warn("Refresh token reuse detected for user {} family {} (revoked {} active tokens)",
                    existing.getUserId(), existing.getFamilyId(), revokedCount);
            throw KestrelException.unauthorized("TOKEN_REUSE_DETECTED", INVALID_REFRESH_MSG);
        }

        if (existing.getExpiresAt().isBefore(Instant.now())) {
            revocationService.revokeFamily(existing.getFamilyId());
            throw KestrelException.unauthorized("INVALID_REFRESH_TOKEN", INVALID_REFRESH_MSG);
        }

        UserAccountSnapshot user = userAccountService.findById(existing.getUserId())
                .filter(UserAccountSnapshot::enabled)
                .orElseThrow(() -> {
                    revocationService.revokeFamily(existing.getFamilyId());
                    return KestrelException.unauthorized("INVALID_REFRESH_TOKEN", INVALID_REFRESH_MSG);
                });

        String newRawRefresh = TokenHashUtil.generateOpaqueToken();
        String newRefreshHash = TokenHashUtil.sha256Hex(newRawRefresh);

        existing.setRevoked(true);
        existing.setReplacedByHash(newRefreshHash);
        refreshTokenRepository.save(existing);

        persistRefreshToken(user.id(), existing.getFamilyId(), newRefreshHash);

        String accessToken = jwtTokenService.generateAccessToken(user.id(), user.email(), user.role());
        return new AuthResult(
                accessToken,
                newRawRefresh,
                "Bearer",
                jwtTokenService.getAccessTokenTtlSeconds(),
                user
        );
    }

    @Transactional
    public int revokeAllRefreshTokensForUser(UUID userId) {
        int revoked = refreshTokenRepository.revokeAllActiveByUserId(userId);
        log.info("Revoked {} active refresh tokens for user {}", revoked, userId);
        return revoked;
    }

    @Transactional
    public void logout(String rawRefreshToken) {
        if (rawRefreshToken == null || rawRefreshToken.isBlank()) {
            return;
        }
        String tokenHash = TokenHashUtil.sha256Hex(rawRefreshToken);
        refreshTokenRepository.findByTokenHash(tokenHash).ifPresent(token -> {
            refreshTokenRepository.revokeAllActiveByFamilyId(token.getFamilyId());
            log.info("Revoked refresh token family {} for user {}", token.getFamilyId(), token.getUserId());
        });
    }

    private AuthResult issueTokenPair(UserAccountSnapshot user, UUID familyId) {
        String accessToken = jwtTokenService.generateAccessToken(user.id(), user.email(), user.role());
        String rawRefreshToken = TokenHashUtil.generateOpaqueToken();
        String refreshHash = TokenHashUtil.sha256Hex(rawRefreshToken);

        persistRefreshToken(user.id(), familyId, refreshHash);

        return new AuthResult(
                accessToken,
                rawRefreshToken,
                "Bearer",
                jwtTokenService.getAccessTokenTtlSeconds(),
                user
        );
    }

    private void persistRefreshToken(UUID userId, UUID familyId, String tokenHash) {
        Instant expiresAt = Instant.now()
                .plusSeconds(properties.getSecurity().getJwt().getRefreshTokenTtlSeconds());
        refreshTokenRepository.save(RefreshTokenEntity.builder()
                .userId(userId)
                .familyId(familyId)
                .tokenHash(tokenHash)
                .expiresAt(expiresAt)
                .revoked(false)
                .build());
    }
}
