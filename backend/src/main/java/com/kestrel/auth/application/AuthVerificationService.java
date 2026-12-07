package com.kestrel.auth.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.auth.domain.EmailOtpPurpose;
import com.kestrel.auth.domain.EmailVerificationOtpRepository;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.user.application.UserAccountService;
import com.kestrel.user.application.UserAccountSnapshot;
import com.kestrel.user.application.UserAuthSnapshot;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

/**
 * Coordinates the independent authentication verification flows:
 * 1) Sign Up + Registration Email Verification (+ resend & pending email update)
 * 2) Passwordless Email Code Login
 * 3) Forgot / Reset Password OTP flow
 * 4) Google OAuth ID-token verification
 */
@Slf4j
@Service
public class AuthVerificationService {

    public record RegistrationPendingResult(
            String status,
            String email,
            String message,
            long expiresInSeconds,
            long resendCooldownSeconds
    ) {
    }

    public record SendCodeResult(
            boolean sent,
            String email,
            long expiresInSeconds,
            long resendCooldownSeconds,
            String message
    ) {
    }

    private final AuthService authService;
    private final UserAccountService userAccountService;
    private final EmailOtpService emailOtpService;
    private final AuthEmailService authEmailService;
    private final EmailVerificationOtpRepository otpRepository;
    private final KestrelProperties properties;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    public AuthVerificationService(
            AuthService authService,
            UserAccountService userAccountService,
            EmailOtpService emailOtpService,
            AuthEmailService authEmailService,
            EmailVerificationOtpRepository otpRepository,
            KestrelProperties properties,
            ObjectMapper objectMapper) {
        this.authService = authService;
        this.userAccountService = userAccountService;
        this.emailOtpService = emailOtpService;
        this.authEmailService = authEmailService;
        this.otpRepository = otpRepository;
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(6))
                .build();
    }

    // --- 4. Sign Up (PENDING_VERIFICATION + real SMTP OTP) ---

    @Transactional
    public RegistrationPendingResult signUpPendingVerification(
            String rawEmail,
            String password,
            String confirmPassword,
            String fullName,
            String roleTitle) {
        String email = authEmailService.validateAndNormalizeEmail(rawEmail);
        UserAccountSnapshot pending = authService.registerPendingUser(
                email, password, confirmPassword, fullName, roleTitle);

        EmailOtpService.IssuedOtpSummary otpSummary = emailOtpService.issueAndSendOtp(
                pending.id(), pending.email(), EmailOtpPurpose.REGISTRATION_VERIFY);

        return new RegistrationPendingResult(
                "PENDING_VERIFICATION",
                otpSummary.email(),
                "Verification code sent to " + otpSummary.email() + ". Enter the 6-digit code to activate your account.",
                otpSummary.expiresInSeconds(),
                otpSummary.resendCooldownSeconds()
        );
    }

    // --- 5. Registration Email Verification (Verify / Resend / Change Email) ---

    @Transactional
    public AuthResult verifyRegistrationEmail(String rawEmail, String rawCode) {
        String email = authEmailService.validateAndNormalizeEmail(rawEmail);
        UserAuthSnapshot user = userAccountService.findAuthByEmail(email)
                .orElseThrow(() -> KestrelException.badRequest(
                        "PENDING_ACCOUNT_NOT_FOUND",
                        "No pending registration was found for this email address."));

        if ("ACTIVE".equals(user.accountStatus())) {
            throw KestrelException.conflict(
                    "ACCOUNT_ALREADY_VERIFIED",
                    "This email address is already verified. Sign in with your password.");
        }
        if ("DISABLED".equals(user.accountStatus())) {
            throw KestrelException.unauthorized("ACCOUNT_DISABLED", "This account has been disabled.");
        }

        emailOtpService.verifyAndConsumeOtp(email, rawCode, EmailOtpPurpose.REGISTRATION_VERIFY);
        return authService.activateAndIssueTokens(user.id());
    }

    @Transactional
    public SendCodeResult resendRegistrationVerificationCode(String rawEmail) {
        String email = authEmailService.validateAndNormalizeEmail(rawEmail);
        UserAuthSnapshot user = userAccountService.findAuthByEmail(email)
                .orElseThrow(() -> KestrelException.notFound(
                        "PENDING_ACCOUNT_NOT_FOUND",
                        "No pending registration was found for this email address."));

        if ("ACTIVE".equals(user.accountStatus())) {
            throw KestrelException.conflict(
                    "ACCOUNT_ALREADY_VERIFIED",
                    "This account is already verified. Please sign in.");
        }
        if ("DISABLED".equals(user.accountStatus())) {
            throw KestrelException.unauthorized("ACCOUNT_DISABLED", "This account has been disabled.");
        }

        EmailOtpService.IssuedOtpSummary summary = emailOtpService.issueAndSendOtp(
                user.id(), user.email(), EmailOtpPurpose.REGISTRATION_VERIFY);

        return new SendCodeResult(
                true,
                summary.email(),
                summary.expiresInSeconds(),
                summary.resendCooldownSeconds(),
                "A new 6-digit verification code has been sent to " + summary.email() + "."
        );
    }

    @Transactional
    public RegistrationPendingResult changePendingRegistrationEmail(
            String rawCurrentEmail,
            String rawNewEmail,
            String password) {
        String currentEmail = authEmailService.validateAndNormalizeEmail(rawCurrentEmail);
        String newEmail = authEmailService.validateAndNormalizeEmail(rawNewEmail);

        UserAuthSnapshot pending = userAccountService.findAuthByEmail(currentEmail)
                .orElseThrow(() -> KestrelException.notFound(
                        "PENDING_ACCOUNT_NOT_FOUND",
                        "No pending registration was found for " + currentEmail));

        emailOtpService.enforceSendRateLimits(newEmail, EmailOtpPurpose.REGISTRATION_VERIFY);
        UserAccountSnapshot updated = userAccountService.changePendingUserEmail(pending.id(), newEmail, password);
        otpRepository.invalidateActiveByEmailAndPurpose(currentEmail, EmailOtpPurpose.REGISTRATION_VERIFY, Instant.now());

        EmailOtpService.IssuedOtpSummary summary = emailOtpService.issueAndSendOtp(
                updated.id(), updated.email(), EmailOtpPurpose.REGISTRATION_VERIFY);

        return new RegistrationPendingResult(
                "PENDING_VERIFICATION",
                summary.email(),
                "Updated email address and sent a new 6-digit verification code to " + summary.email() + ".",
                summary.expiresInSeconds(),
                summary.resendCooldownSeconds()
        );
    }

    // --- 3. Independent Email Code Login ---

    @Transactional
    public SendCodeResult requestEmailCodeLogin(String rawEmail) {
        String email = authEmailService.validateAndNormalizeEmail(rawEmail);
        Optional<UserAuthSnapshot> existingOpt = userAccountService.findAuthByEmail(email);

        UUID userId = null;
        if (existingOpt.isPresent()) {
            UserAuthSnapshot existing = existingOpt.get();
            if ("PENDING_VERIFICATION".equals(existing.accountStatus())) {
                throw KestrelException.forbidden(
                        "REGISTRATION_VERIFICATION_REQUIRED",
                        "This account is still pending sign-up verification. Complete your registration verification first.");
            }
            if ("DISABLED".equals(existing.accountStatus()) || !existing.enabled()) {
                throw KestrelException.unauthorized("ACCOUNT_DISABLED", "This account has been disabled.");
            }
            userId = existing.id();
        }

        EmailOtpService.IssuedOtpSummary summary = emailOtpService.issueAndSendOtp(
                userId, email, EmailOtpPurpose.EMAIL_CODE_LOGIN);

        return new SendCodeResult(
                true,
                summary.email(),
                summary.expiresInSeconds(),
                summary.resendCooldownSeconds(),
                "Sign-in code sent to " + summary.email() + ". Enter the 6-digit code below."
        );
    }

    @Transactional
    public AuthResult verifyEmailCodeLogin(String rawEmail, String rawCode) {
        String email = authEmailService.validateAndNormalizeEmail(rawEmail);
        Optional<UserAuthSnapshot> existingOpt = userAccountService.findAuthByEmail(email);
        if (existingOpt.isPresent()) {
            UserAuthSnapshot existing = existingOpt.get();
            if ("PENDING_VERIFICATION".equals(existing.accountStatus())) {
                throw KestrelException.forbidden(
                        "REGISTRATION_VERIFICATION_REQUIRED",
                        "This account is still pending sign-up verification. Complete your registration verification first.");
            }
            if ("DISABLED".equals(existing.accountStatus()) || !existing.enabled()) {
                throw KestrelException.unauthorized("ACCOUNT_DISABLED", "This account has been disabled.");
            }
        }

        emailOtpService.verifyAndConsumeOtp(email, rawCode, EmailOtpPurpose.EMAIL_CODE_LOGIN);
        return authService.authenticateVerifiedIdentity(email, null, "Trader", null, false);
    }

    // --- 6. Forgot Password & Password Reset ---

    @Transactional
    public SendCodeResult requestPasswordReset(String rawEmail) {
        String email = authEmailService.validateAndNormalizeEmail(rawEmail);
        authEmailService.requireConfiguredSender();
        emailOtpService.enforceSendRateLimits(email, EmailOtpPurpose.PASSWORD_RESET);

        Optional<UserAuthSnapshot> existingOpt = userAccountService.findAuthByEmail(email);
        long ttlSeconds = Math.max(60L, properties.getAuth().getOtp().getTtlSeconds());
        long cooldownSeconds = Math.max(10L, properties.getAuth().getOtp().getResendCooldownSeconds());

        if (existingOpt.isPresent()) {
            UserAuthSnapshot user = existingOpt.get();
            if ("ACTIVE".equals(user.accountStatus()) && user.enabled() && user.emailVerified()) {
                EmailOtpService.IssuedOtpSummary summary = emailOtpService.issueAndSendOtp(
                        user.id(), user.email(), EmailOtpPurpose.PASSWORD_RESET);
                ttlSeconds = summary.expiresInSeconds();
                cooldownSeconds = summary.resendCooldownSeconds();
            }
        }

        return new SendCodeResult(
                true,
                email,
                ttlSeconds,
                cooldownSeconds,
                "If an active account exists for " + email + ", a 6-digit password reset code has been sent."
        );
    }

    @Transactional
    public void resetPassword(String rawEmail, String rawCode, String newPassword, String confirmPassword) {
        String email = authEmailService.validateAndNormalizeEmail(rawEmail);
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

        UserAuthSnapshot user = userAccountService.findAuthByEmail(email)
                .filter(u -> "ACTIVE".equals(u.accountStatus()) && u.enabled() && u.emailVerified())
                .orElseThrow(() -> KestrelException.badRequest(
                        "INVALID_VERIFICATION_CODE", "Invalid or expired verification code"));

        emailOtpService.verifyAndConsumeOtp(email, rawCode, EmailOtpPurpose.PASSWORD_RESET);
        authService.resetPasswordForVerifiedUser(user.id(), newPassword, confirmPassword);
    }

    // --- 1. Google OAuth (preserved) ---

    public AuthResult authenticateWithGoogleIdToken(String idToken) {
        if (idToken == null || idToken.isBlank()) {
            throw KestrelException.badRequest("GOOGLE_TOKEN_REQUIRED", "Google ID token is required");
        }
        try {
            String url = "https://oauth2.googleapis.com/tokeninfo?id_token="
                    + URLEncoder.encode(idToken.trim(), StandardCharsets.UTF_8);
            HttpRequest request = HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(8))
                    .header("Accept", "application/json")
                    .GET()
                    .build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200) {
                throw KestrelException.unauthorized("INVALID_GOOGLE_TOKEN", "Google sign-in token verification failed");
            }

            JsonNode body = objectMapper.readTree(response.body());
            String email = body.path("email").asText("").trim();
            boolean emailVerified = "true".equalsIgnoreCase(body.path("email_verified").asText("false"));
            String aud = body.path("aud").asText("").trim();
            String name = body.path("name").asText("").trim();

            if (email.isEmpty() || !emailVerified) {
                throw KestrelException.unauthorized("GOOGLE_EMAIL_UNVERIFIED", "Google account email must be verified");
            }

            String configuredClientId = properties.getSecurity().getGoogleClientId();
            if (configuredClientId != null && !configuredClientId.isBlank() && !configuredClientId.trim().equals(aud)) {
                throw KestrelException.unauthorized("INVALID_GOOGLE_AUDIENCE", "Google token audience mismatch");
            }

            return authService.authenticateVerifiedIdentity(email, name, "Trader", null, true);
        } catch (KestrelException ex) {
            throw ex;
        } catch (Exception ex) {
            log.warn("Google ID token verification error: {}", ex.getMessage());
            throw KestrelException.unauthorized("GOOGLE_AUTH_FAILED", "Could not verify Google sign-in token");
        }
    }
}
