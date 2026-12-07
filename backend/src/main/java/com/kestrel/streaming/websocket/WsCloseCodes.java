package com.kestrel.streaming.websocket;

import org.springframework.web.socket.CloseStatus;

public final class WsCloseCodes {

    public static final CloseStatus GOING_AWAY = CloseStatus.GOING_AWAY; // 1001
    public static final CloseStatus MESSAGE_TOO_BIG = CloseStatus.TOO_BIG_TO_PROCESS; // 1009
    public static final CloseStatus IDLE_TIMEOUT = new CloseStatus(4000, "Heartbeat timeout");
    public static final CloseStatus SLOW_CONSUMER = new CloseStatus(4008, "Slow consumer: outgoing queue overflow");
    public static final CloseStatus TOO_MANY_CONNECTIONS = new CloseStatus(4029, "Maximum connections per user exceeded");
    public static final CloseStatus SESSION_EXPIRED = new CloseStatus(4401, "Session expired; obtain a new ticket and reconnect");
    public static final CloseStatus USER_DISABLED = new CloseStatus(4403, "User account disabled");

    private WsCloseCodes() {
    }
}
