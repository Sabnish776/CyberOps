package com.cyberops.websocket;

import com.cyberops.service.RelayAgentService;
import com.cyberops.service.RelayBridgeManager;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.BinaryMessage;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.BinaryWebSocketHandler;

@Component
@RequiredArgsConstructor
@Slf4j
public class RelayAgentWebSocketHandler extends BinaryWebSocketHandler {

    private final RelayBridgeManager relayBridgeManager;
    private final RelayAgentService relayAgentService;

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        Long agentId = (Long) session.getAttributes().get("agentId");
        Long userId = (Long) session.getAttributes().get("userId");
        if (agentId == null || userId == null) {
            try { session.close(CloseStatus.POLICY_VIOLATION); } catch (Exception ignored) {}
            return;
        }
        relayBridgeManager.registerAgent(agentId, userId, session);
    }

    @Override
    protected void handleBinaryMessage(WebSocketSession session, BinaryMessage message) {
        Long agentId = (Long) session.getAttributes().get("agentId");
        if (agentId == null) return;
        relayBridgeManager.handleBinaryFrame(agentId, message.getPayload());
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        Long agentId = (Long) session.getAttributes().get("agentId");
        if (agentId != null) {
            relayBridgeManager.unregisterAgent(agentId, session);
            try {
                relayAgentService.touchLastSeen(agentId);
            } catch (Exception ignored) {}
        }
    }

    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) {
        Long agentId = (Long) session.getAttributes().get("agentId");
        if (agentId != null) {
            log.debug("Relay agent {} transport error: {}", agentId, exception.getMessage());
            relayBridgeManager.unregisterAgent(agentId, session);
        }
    }
}
