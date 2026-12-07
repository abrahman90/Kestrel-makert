package com.kestrel.streaming.api;

import com.kestrel.streaming.application.WsTicketResult;

public record WsTicketResponse(
        String ticket,
        long expiresInSeconds
) {
    public static WsTicketResponse from(WsTicketResult result) {
        return new WsTicketResponse(result.ticket(), result.expiresInSeconds());
    }

    @Override
    public String toString() {
        return "WsTicketResponse[ticket=REDACTED, expiresInSeconds=" + expiresInSeconds + "]";
    }
}
