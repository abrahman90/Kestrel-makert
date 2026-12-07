package com.kestrel.streaming.api;

import com.kestrel.common.security.CurrentUser;
import com.kestrel.streaming.application.WsTicketService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/ws")
@RequiredArgsConstructor
@Tag(name = "WebSocket Streaming", description = "One-time WebSocket handshake ticket issuance")
public class WsTicketController {

    private final WsTicketService wsTicketService;
    private final CurrentUser currentUser;

    @PostMapping("/ticket")
    @Operation(summary = "Issue a single-use, 30-second WebSocket handshake ticket for /ws/market")
    public WsTicketResponse issueTicket() {
        return WsTicketResponse.from(wsTicketService.issueTicket(currentUser.id()));
    }
}
