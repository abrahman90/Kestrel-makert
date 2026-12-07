package com.kestrel.user.api;

import com.kestrel.common.util.Timeframe;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/**
 * Payload for PUT /api/v1/users/me/settings.
 * Note: {@code twoFactorEnabled} is read-only until a real 2FA enrollment flow exists;
 * {@code connectedAccounts} are read-only mock metadata and cannot be modified here.
 * Changing {@code email} requires {@code currentPassword}.
 * Optional {@code webhookUrl} (https only, SSRF-validated) configures alert webhook delivery.
 */
public record UpdateUserSettingsRequest(
        @Size(max = 150)
        String fullName,

        @Email
        @Size(max = 255)
        String email,

        @Size(max = 64)
        String currentPassword,

        @Size(max = 150)
        String roleTitle,

        @NotBlank(message = "timezone is required")
        @Size(max = 100)
        String timezone,

        @NotBlank(message = "baseCurrency is required")
        String baseCurrency,

        @NotNull(message = "defaultTimeframe is required")
        Timeframe defaultTimeframe,

        boolean confirmOrderTicket,

        boolean liveTickSimulation,

        Boolean twoFactorEnabled,

        @Min(value = 5, message = "sessionTimeoutMins must be at least 5")
        @Max(value = 1440, message = "sessionTimeoutMins must be at most 1440")
        int sessionTimeoutMins,

        boolean notifyInApp,

        boolean notifyEmail,

        boolean notifySound,

        @Min(value = 0, message = "notifySoundVolume must be at least 0")
        @Max(value = 100, message = "notifySoundVolume must be at most 100")
        Integer notifySoundVolume,

        boolean notifyEconomicHigh,

        @NotBlank(message = "language is required")
        String language,

        @Size(max = 512)
        String webhookUrl
) {
    @Override
    public String toString() {
        return "UpdateUserSettingsRequest[email=" + email + ", timezone=" + timezone
                + ", baseCurrency=" + baseCurrency + ", currentPassword=REDACTED, webhookUrl=REDACTED]";
    }
}
