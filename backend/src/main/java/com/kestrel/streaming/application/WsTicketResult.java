package com.kestrel.streaming.application;

public record WsTicketResult(
        String ticket,
        long expiresInSeconds
) {
    @Override
    public String toString() {
        return "WsTicketResult[ticket=REDACTED, expiresInSeconds=" + expiresInSeconds + "]";
    }
}
