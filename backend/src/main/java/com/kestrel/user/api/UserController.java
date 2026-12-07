package com.kestrel.user.api;

import com.kestrel.common.security.CurrentUser;
import com.kestrel.user.application.UserAccountService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/users/me")
@RequiredArgsConstructor
@Tag(name = "Users & Settings", description = "Current user profile and workspace settings")
public class UserController {

    private final UserAccountService userAccountService;
    private final CurrentUser currentUser;

    @GetMapping
    @Operation(summary = "Get authenticated user profile")
    public UserProfileResponse getMe() {
        return UserProfileResponse.from(userAccountService.getProfile(currentUser.id()));
    }

    @PatchMapping
    @Operation(summary = "Update authenticated user profile (fullName, email with currentPassword, roleTitle)")
    public UserProfileResponse updateMe(@Valid @RequestBody UpdateUserProfileRequest request) {
        return UserProfileResponse.from(userAccountService.updateProfile(
                currentUser.id(),
                request.fullName(),
                request.email(),
                request.currentPassword(),
                request.roleTitle()
        ));
    }

    @GetMapping("/settings")
    @Operation(summary = "Get authenticated user settings matching frontend UserSettingsState")
    public UserSettingsResponse getSettings() {
        return UserSettingsResponse.from(userAccountService.getSettings(currentUser.id()));
    }

    @PutMapping("/settings")
    @Operation(summary = "Update authenticated user settings (twoFactorEnabled and connectedAccounts are read-only)")
    public UserSettingsResponse updateSettings(@Valid @RequestBody UpdateUserSettingsRequest request) {
        return UserSettingsResponse.from(userAccountService.updateSettings(
                currentUser.id(),
                request.fullName(),
                request.email(),
                request.currentPassword(),
                request.roleTitle(),
                request.timezone(),
                request.baseCurrency(),
                request.defaultTimeframe(),
                request.confirmOrderTicket(),
                request.liveTickSimulation(),
                request.twoFactorEnabled(),
                request.sessionTimeoutMins(),
                request.notifyInApp(),
                request.notifyEmail(),
                request.notifySound(),
                request.notifySoundVolume(),
                request.notifyEconomicHigh(),
                request.language(),
                request.webhookUrl()
        ));
    }

    @PostMapping("/webhook/rotate-secret")
    @Operation(summary = "Rotate and return the per-user HMAC-SHA256 webhook signing secret (shown once)")
    public WebhookSecretResponse rotateWebhookSecret() {
        return new WebhookSecretResponse(userAccountService.rotateWebhookSecret(currentUser.id()));
    }
}
