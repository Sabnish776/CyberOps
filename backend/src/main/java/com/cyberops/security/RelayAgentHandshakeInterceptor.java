package com.cyberops.security;

import com.cyberops.model.RelayAgent;
import com.cyberops.service.RelayAgentService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.server.HandshakeInterceptor;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Optional;

@Component
@RequiredArgsConstructor
@Slf4j
public class RelayAgentHandshakeInterceptor implements HandshakeInterceptor {

    private final RelayAgentService relayAgentService;

    @Override
    public boolean beforeHandshake(ServerHttpRequest request, ServerHttpResponse response,
                                   WebSocketHandler wsHandler, Map<String, Object> attributes) {
        String token = extractToken(request.getURI(), request);
        if (!StringUtils.hasText(token)) {
            log.warn("Relay agent handshake rejected: missing token from {}", request.getRemoteAddress());
            response.setStatusCode(HttpStatus.UNAUTHORIZED);
            return false;
        }

        Optional<RelayAgent> agentOpt = relayAgentService.authenticateToken(token);
        if (agentOpt.isEmpty()) {
            log.warn("Relay agent handshake rejected: invalid token from {}", request.getRemoteAddress());
            response.setStatusCode(HttpStatus.UNAUTHORIZED);
            return false;
        }

        RelayAgent agent = agentOpt.get();
        attributes.put("agentId", agent.getId());
        attributes.put("userId", agent.getUserId());
        log.info("Relay agent handshake authorized: agent {} ({}) for user {}", agent.getId(), agent.getName(), agent.getUserId());
        return true;
    }

    @Override
    public void afterHandshake(ServerHttpRequest request, ServerHttpResponse response,
                               WebSocketHandler wsHandler, Exception exception) {
        if (exception != null) {
            log.warn("Relay agent handshake exception: {}", exception.getMessage());
        }
    }

    private String extractToken(URI uri, ServerHttpRequest request) {
        String authHeader = request.getHeaders().getFirst("Authorization");
        if (StringUtils.hasText(authHeader) && authHeader.startsWith("Bearer ")) {
            return authHeader.substring(7).trim();
        }
        if (uri != null && uri.getQuery() != null) {
            for (String param : uri.getQuery().split("&")) {
                String[] pair = param.split("=", 2);
                if (pair.length == 2 && "token".equalsIgnoreCase(pair[0])) {
                    return URLDecoder.decode(pair[1], StandardCharsets.UTF_8).trim();
                }
            }
        }
        return null;
    }
}
