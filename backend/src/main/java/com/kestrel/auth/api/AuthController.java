package com.kestrel.auth.api;

import com.kestrel.auth.application.AuthService;
import com.kestrel.auth.application.AuthVerificationService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/auth")
@RequiredArgsConstructor
@Tag(name = "Authentication", description = "Sign up, email verification, password login, email-code login, password reset, Google sign-in, token rotation, and logout")
public class AuthController {

    private final AuthService authService;
    private final AuthVerificationService verificationService;

    public record RegistrationPendingResponse(
            String status,
            String email,
            String message,
            long expiresInSeconds,
            long resendCooldownSeconds
    ) {
    }

    public record SendOtpRequest(@NotBlank @Email String email) {
    }

    public record SendOtpResponse(
            boolean sent,
            String email,
            long expiresInSeconds,
            long resendCooldownSeconds,
            String message
    ) {
    }

    public record VerifyOtpRequest(
            @NotBlank @Email String email,
            @NotBlank String code
    ) {
    }

    public record ChangePendingEmailRequest(
            @NotBlank @Email String currentEmail,
            @NotBlank @Email String newEmail,
            @NotBlank String password
    ) {
        @Override
        public String toString() {
            return "ChangePendingEmailRequest[currentEmail=" + currentEmail + ", newEmail=" + newEmail + ", password=REDACTED]";
        }
    }

    public record ResetPasswordRequest(
            @NotBlank @Email String email,
            @NotBlank String code,
            @NotBlank @Size(min = 10, max = 64)
            @Pattern(
                    regexp = "^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d).+$",
                    message = "password must contain at least one uppercase letter, one lowercase letter, and one digit"
            )
            String newPassword,
            @NotBlank @Size(min = 10, max = 64)
            String confirmPassword
    ) {
        @Override
        public String toString() {
            return "ResetPasswordRequest[email=" + email + ", password=REDACTED]";
        }
    }

    public record PasswordResetResponse(boolean reset, String message) {
    }

    public record GoogleAuthRequest(@NotBlank String idToken) {
    }

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Register a new account as PENDING_VERIFICATION and send a 6-digit email OTP")
    public RegistrationPendingResponse register(@Valid @RequestBody RegisterRequest request) {
        var pending = verificationService.signUpPendingVerification(
                request.email(),
                request.password(),
                request.confirmPassword(),
                request.fullName(),
                request.roleTitle()
        );
        return new RegistrationPendingResponse(
                pending.status(),
                pending.email(),
                pending.message(),
                pending.expiresInSeconds(),
                pending.resendCooldownSeconds()
        );
    }

    @PostMapping("/registration/verify")
    @Operation(summary = "Verify 6-digit registration OTP, activate account, and issue JWT tokens")
    public AuthResponse verifyRegistration(@Valid @RequestBody VerifyOtpRequest request) {
        return AuthResponse.from(verificationService.verifyRegistrationEmail(request.email(), request.code()));
    }

    @PostMapping("/registration/resend")
    @Operation(summary = "Resend the 6-digit registration verification OTP (rate-limited)")
    public SendOtpResponse resendRegistration(@Valid @RequestBody SendOtpRequest request) {
        var result = verificationService.resendRegistrationVerificationCode(request.email());
        return new SendOtpResponse(
                result.sent(),
                result.email(),
                result.expiresInSeconds(),
                result.resendCooldownSeconds(),
                result.message()
        );
    }

    @PostMapping("/registration/change-email")
    @Operation(summary = "Update email address for a pending registration and resend OTP")
    public RegistrationPendingResponse changePendingEmail(@Valid @RequestBody ChangePendingEmailRequest request) {
        var pending = verificationService.changePendingRegistrationEmail(
                request.currentEmail(),
                request.newEmail(),
                request.password()
        );
        return new RegistrationPendingResponse(
                pending.status(),
                pending.email(),
                pending.message(),
                pending.expiresInSeconds(),
                pending.resendCooldownSeconds()
        );
    }

    @PostMapping("/login")
    @Operation(summary = "Authenticate an active verified user with email and password")
    public AuthResponse login(@Valid @RequestBody LoginRequest request) {
        return AuthResponse.from(authService.login(request.email(), request.password()));
    }

    @PostMapping("/email-code/send")
    @Operation(summary = "Send a 6-digit sign-in OTP for passwordless Email Code Login")
    public SendOtpResponse sendEmailLoginCode(@Valid @RequestBody SendOtpRequest request) {
        var result = verificationService.requestEmailCodeLogin(request.email());
        return new SendOtpResponse(
                result.sent(),
                result.email(),
                result.expiresInSeconds(),
                result.resendCooldownSeconds(),
                result.message()
        );
    }

    @PostMapping("/email-code/verify")
    @Operation(summary = "Verify passwordless Email Code Login OTP and issue JWT tokens")
    public AuthResponse verifyEmailLoginCode(@Valid @RequestBody VerifyOtpRequest request) {
        return AuthResponse.from(verificationService.verifyEmailCodeLogin(request.email(), request.code()));
    }

    @PostMapping("/forgot-password")
    @Operation(summary = "Request a 6-digit password reset code via email")
    public SendOtpResponse forgotPassword(@Valid @RequestBody SendOtpRequest request) {
        var result = verificationService.requestPasswordReset(request.email());
        return new SendOtpResponse(
                result.sent(),
                result.email(),
                result.expiresInSeconds(),
                result.resendCooldownSeconds(),
                result.message()
        );
    }

    @PostMapping("/reset-password")
    @Operation(summary = "Verify password reset OTP and update the user's password")
    public PasswordResetResponse resetPassword(@Valid @RequestBody ResetPasswordRequest request) {
        verificationService.resetPassword(
                request.email(),
                request.code(),
                request.newPassword(),
                request.confirmPassword()
        );
        return new PasswordResetResponse(
                true,
                "Password updated successfully. You can now sign in with your new password."
        );
    }

    @PostMapping("/refresh")
    @Operation(summary = "Rotate refresh token and obtain a new access token")
    public AuthResponse refresh(@Valid @RequestBody RefreshRequest request) {
        return AuthResponse.from(authService.refresh(request.refreshToken()));
    }

    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Revoke refresh token family")
    public void logout(@Valid @RequestBody LogoutRequest request) {
        authService.logout(request.refreshToken());
    }

    @PostMapping("/google")
    @Operation(summary = "Sign in or register using a verified Google ID token")
    public AuthResponse googleAuth(@Valid @RequestBody GoogleAuthRequest request) {
        return AuthResponse.from(verificationService.authenticateWithGoogleIdToken(request.idToken()));
    }
}
