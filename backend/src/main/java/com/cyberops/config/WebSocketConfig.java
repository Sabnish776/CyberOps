package com.cyberops.config;

import com.cyberops.security.RelayAgentHandshakeInterceptor;
import com.cyberops.security.WebSocketAuthInterceptor;
import com.cyberops.websocket.RelayAgentWebSocketHandler;
import com.cyberops.websocket.RemoteDesktopWebSocketHandler;
import com.cyberops.websocket.TerminalWebSocketHandler;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;
import org.springframework.web.socket.server.standard.ServletServerContainerFactoryBean;

@Configuration
@EnableWebSocket
@RequiredArgsConstructor
public class WebSocketConfig implements WebSocketConfigurer {

    private final TerminalWebSocketHandler terminalWebSocketHandler;
    private final RemoteDesktopWebSocketHandler remoteDesktopWebSocketHandler;
    private final RelayAgentWebSocketHandler relayAgentWebSocketHandler;
    private final WebSocketAuthInterceptor webSocketAuthInterceptor;
    private final RelayAgentHandshakeInterceptor relayAgentHandshakeInterceptor;

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(terminalWebSocketHandler, "/ws/terminal/{sessionId}")
                .addInterceptors(webSocketAuthInterceptor)
                .setAllowedOrigins("*");

        registry.addHandler(remoteDesktopWebSocketHandler, "/ws/desktop/{sessionId}")
                .addInterceptors(webSocketAuthInterceptor)
                .setAllowedOrigins("*");

        registry.addHandler(relayAgentWebSocketHandler, "/ws/agent")
                .addInterceptors(relayAgentHandshakeInterceptor)
                .setAllowedOrigins("*");
    }

    @Bean
    public ServletServerContainerFactoryBean createWebSocketContainer() {
        ServletServerContainerFactoryBean container = new ServletServerContainerFactoryBean();
        container.setMaxBinaryMessageBufferSize(128 * 1024);
        container.setMaxTextMessageBufferSize(64 * 1024);
        return container;
    }
}
