package com.kestrel.marketdata.validation;

public record TickValidationResult(boolean valid, String rejectionReason) {

    public static TickValidationResult ok() {
        return new TickValidationResult(true, null);
    }

    public static TickValidationResult rejected(String reason) {
        return new TickValidationResult(false, reason);
    }
}
