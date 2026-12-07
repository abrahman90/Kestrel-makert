package com.kestrel.streaming.websocket;

import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

@Configuration
@EnableWebSocket
@RequiredArgsConstructor
public class WebSocketConfig implements WebSocketConfigurer {

    private final MarketWebSocketHandler marketWebSocketHandler;
    private final MarketHandshakeInterceptor marketHandshakeInterceptor;

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        // Exact Origin enforcement + rejected-origin metrics are handled in MarketHandshakeInterceptor
        registry.addHandler(marketWebSocketHandler, "/ws/market")
                .addInterceptors(marketHandshakeInterceptor)
                .setAllowedOriginPatterns("*");
    }
}
