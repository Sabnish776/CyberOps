package com.cyberops.service;

import com.cyberops.dto.RelayAgentDtos.CreateRelayAgentResponse;
import com.cyberops.dto.RelayAgentDtos.RelayAgentResponse;
import com.cyberops.model.RelayAgent;
import com.cyberops.repository.RelayAgentRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
@Slf4j
public class RelayAgentService {

    private static final String TOKEN_PREFIX = "coa_";
    private final SecureRandom secureRandom = new SecureRandom();

    private final RelayAgentRepository relayAgentRepository;
    private final RelayBridgeManager relayBridgeManager;
    private final AuditService auditService;

    @Transactional
    public CreateRelayAgentResponse createAgent(Long userId, String rawName) {
        String name = rawName.trim();
        if (name.length() < 2) {
            throw new IllegalArgumentException("Agent name must be at least 2 characters");
        }

        String rawToken = generateToken();
        String tokenHash = hashToken(rawToken);
        String displayPrefix = rawToken.substring(0, Math.min(12, rawToken.length()));

        RelayAgent agent = RelayAgent.builder()
                .userId(userId)
                .name(name)
                .tokenHash(tokenHash)
                .tokenPrefix(displayPrefix)
                .build();
        agent = relayAgentRepository.save(agent);

        auditService.recordEvent(userId, agent.getName(), "RELAY_AGENT_CREATE", "SUCCESS",
                "Created private relay agent #" + agent.getId());

        return CreateRelayAgentResponse.builder()
                .agent(toResponse(agent))
                .token(rawToken)
                .build();
    }

    @Transactional(readOnly = true)
    public List<RelayAgentResponse> listAgents(Long userId) {
        return relayAgentRepository.findByUserIdOrderByCreatedAtDesc(userId).stream()
                .map(this::toResponse)
                .collect(Collectors.toList());
    }

    @Transactional
    public void revokeAgent(Long userId, Long agentId) {
        RelayAgent agent = relayAgentRepository.findByIdAndUserId(agentId, userId)
                .orElseThrow(() -> new IllegalArgumentException("Relay agent not found"));

        relayBridgeManager.disconnectAgent(agent.getId());
        relayAgentRepository.delete(agent);

        auditService.recordEvent(userId, agent.getName(), "RELAY_AGENT_REVOKE", "SUCCESS",
                "Revoked private relay agent #" + agent.getId());
    }

    @Transactional
    public Optional<RelayAgent> authenticateToken(String rawToken) {
        if (rawToken == null || rawToken.isBlank()) {
            return Optional.empty();
        }
        String hash = hashToken(rawToken.trim());
        Optional<RelayAgent> agentOpt = relayAgentRepository.findByTokenHash(hash);
        agentOpt.ifPresent(agent -> {
            agent.setLastSeenAt(OffsetDateTime.now());
            relayAgentRepository.save(agent);
        });
        return agentOpt;
    }

    @Transactional
    public void touchLastSeen(Long agentId) {
        relayAgentRepository.findById(agentId).ifPresent(agent -> {
            agent.setLastSeenAt(OffsetDateTime.now());
            relayAgentRepository.save(agent);
        });
    }

    public void disconnectAgentsForUser(Long userId) {
        List<RelayAgent> agents = relayAgentRepository.findByUserIdOrderByCreatedAtDesc(userId);
        for (RelayAgent agent : agents) {
            relayBridgeManager.disconnectAgent(agent.getId());
        }
    }

    @Transactional
    public void deleteAgentsForUser(Long userId) {
        disconnectAgentsForUser(userId);
        relayAgentRepository.deleteByUserId(userId);
    }

    public String hashToken(String rawToken) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(rawToken.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash);
        } catch (Exception e) {
            throw new IllegalStateException("Failed to hash relay agent token", e);
        }
    }

    private String generateToken() {
        byte[] randomBytes = new byte[32];
        secureRandom.nextBytes(randomBytes);
        return TOKEN_PREFIX + HexFormat.of().formatHex(randomBytes);
    }

    private RelayAgentResponse toResponse(RelayAgent agent) {
        return RelayAgentResponse.builder()
                .id(agent.getId())
                .name(agent.getName())
                .tokenPrefix(agent.getTokenPrefix())
                .online(relayBridgeManager.isOnline(agent.getId()))
                .lastSeenAt(agent.getLastSeenAt())
                .createdAt(agent.getCreatedAt())
                .build();
    }
}
