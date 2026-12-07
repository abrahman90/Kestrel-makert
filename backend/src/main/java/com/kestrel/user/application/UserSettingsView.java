package com.kestrel.user.application;

import com.kestrel.common.util.Timeframe;
import com.kestrel.user.domain.ConnectedAccountStatus;

import java.util.List;
import java.util.UUID;

public record UserSettingsView(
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
        List<ConnectedAccountView> connectedAccounts,
        String webhookUrl,
        boolean webhookSecretConfigured
) {
    public record ConnectedAccountView(
            UUID id,
            String provider,
            String accountLabel,
            ConnectedAccountStatus status,
            String lastSync
    ) {
    }

    @Override
    public String toString() {
        return "UserSettingsView[email=" + email + ", webhookConfigured=" + (webhookUrl != null) + "]";
    }
}
