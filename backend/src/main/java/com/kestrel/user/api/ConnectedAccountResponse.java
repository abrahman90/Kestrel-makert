package com.kestrel.user.api;

import com.kestrel.user.application.UserSettingsView;
import com.kestrel.user.domain.ConnectedAccountStatus;

import java.util.UUID;

public record ConnectedAccountResponse(
        UUID id,
        String provider,
        String accountLabel,
        ConnectedAccountStatus status,
        String lastSync
) {
    public static ConnectedAccountResponse from(UserSettingsView.ConnectedAccountView view) {
        return new ConnectedAccountResponse(
                view.id(),
                view.provider(),
                view.accountLabel(),
                view.status(),
                view.lastSync()
        );
    }
}
