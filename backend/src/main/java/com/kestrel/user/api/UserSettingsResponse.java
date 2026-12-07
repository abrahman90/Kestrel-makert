package com.kestrel.user.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.kestrel.common.util.Timeframe;
import com.kestrel.user.application.UserSettingsView;

import java.util.List;

/**
 * Matches frontend {@code UserSettingsState} in {@code src/types/market.ts} field-for-field,
 * plus optional {@code webhookUrl} and {@code webhookSecretConfigured} for alert webhook delivery.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record UserSettingsResponse(
        String fullName,
        String email,
        String roleTitle,
        String timezone,
        String baseCurrency,
        Timeframe defaultTimeframe,
        boolean confirmOrderTicket,
        boolean liveTickSimulation,
        boolean twoFactorEnabled,
        int sessionTimeoutMins,
        boolean notifyInApp,
        boolean notifyEmail,
        boolean notifySound,
        int notifySoundVolume,
        boolean notifyEconomicHigh,
        String language,
        List<ConnectedAccountResponse> connectedAccounts,
        String webhookUrl,
        boolean webhookSecretConfigured
) {
    public static UserSettingsResponse from(UserSettingsView view) {
        return new UserSettingsResponse(
                view.fullName(),
                view.email(),
                view.roleTitle(),
                view.timezone(),
                view.baseCurrency(),
                view.defaultTimeframe(),
                view.confirmOrderTicket(),
                view.liveTickSimulation(),
                view.twoFactorEnabled(),
                view.sessionTimeoutMins(),
                view.notifyInApp(),
                view.notifyEmail(),
                view.notifySound(),
                view.notifySoundVolume(),
                view.notifyEconomicHigh(),
                view.language(),
                view.connectedAccounts().stream().map(ConnectedAccountResponse::from).toList(),
                view.webhookUrl(),
                view.webhookSecretConfigured()
        );
    }
}
