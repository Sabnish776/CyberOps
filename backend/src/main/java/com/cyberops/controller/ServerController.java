package com.cyberops.controller;

import com.cyberops.dto.ServerDtos.*;
import com.cyberops.dto.SessionDtos.ConnectResponse;
import com.cyberops.model.*;
import com.cyberops.repository.*;
import com.cyberops.security.UserPrincipal;
import com.cyberops.service.*;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.sshd.client.session.ClientSession;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.Collectors;

@RestController
@RequestMapping("/api/servers")
@RequiredArgsConstructor
@Slf4j
public class ServerController {

    private final ServerProfileRepository serverRepository;
    private final CredentialRepository credentialRepository;
    private final ServerGroupRepository groupRepository;
    private final TagRepository tagRepository;
    private final RelayAgentRepository relayAgentRepository;
    private final SessionRecordRepository sessionRecordRepository;
    private final EncryptionService encryptionService;
    private final SshClientService sshClientService;
    private final SshSessionManager sshSessionManager;
    private final TunnelService tunnelService;
    private final RelayBridgeManager relayBridgeManager;
    private final AuditService auditService;

    @GetMapping
    public ResponseEntity<List<ServerResponse>> listServers(@AuthenticationPrincipal UserPrincipal principal) {
        List<ServerProfile> servers = serverRepository.findByUserId(principal.getId());
        List<ServerResponse> responses = servers.stream()
                .map(this::mapToResponse)
                .collect(Collectors.toList());
        return ResponseEntity.ok(responses);
    }

    @PostMapping
    @Transactional
    public ResponseEntity<ServerResponse> createServer(@AuthenticationPrincipal UserPrincipal principal,
                                                       @Valid @RequestBody ServerCreateRequest request) {
        // 1. Process Group
        Long groupId = null;
        if (request.getGroupName() != null && !request.getGroupName().isBlank()) {
            ServerGroup group = groupRepository.findByUserIdAndName(principal.getId(), request.getGroupName().trim())
                    .orElseGet(() -> groupRepository.save(ServerGroup.builder()
                            .userId(principal.getId())
                            .name(request.getGroupName().trim())
                            .build()));
            groupId = group.getId();
        }

        // 2. Process Credentials (Encrypt immediately - SEC-001)
        Long credentialId = null;
        String rawSecret = "KEY".equalsIgnoreCase(request.getAuthType()) ? request.getPrivateKey() : request.getPassword();
        if (rawSecret != null && !rawSecret.isBlank()) {
            String encrypted = encryptionService.encrypt(rawSecret.trim());
            Credential cred = Credential.builder()
                    .userId(principal.getId())
                    .type(request.getAuthType().toUpperCase())
                    .encryptedData(encrypted)
                    .build();
            cred = credentialRepository.save(cred);
            credentialId = cred.getId();
        }

        // 3. Process Tags
        Set<Tag> tags = new HashSet<>();
        if (request.getTags() != null) {
            for (String tagName : request.getTags()) {
                if (!tagName.isBlank()) {
                    Tag tag = tagRepository.findByUserIdAndName(principal.getId(), tagName.trim())
                            .orElseGet(() -> tagRepository.save(Tag.builder()
                                    .userId(principal.getId())
                                    .name(tagName.trim())
                                    .build()));
                    tags.add(tag);
                }
            }
        }

        Long relayAgentId = null;
        if (request.getRelayAgentId() != null) {
            RelayAgent agent = relayAgentRepository.findByIdAndUserId(request.getRelayAgentId(), principal.getId())
                    .orElseThrow(() -> new IllegalArgumentException("Selected relay agent not found"));
            relayAgentId = agent.getId();
        }

        ServerProfile server = ServerProfile.builder()
                .userId(principal.getId())
                .name(request.getName().trim())
                .hostname(request.getHostname().trim())
                .port(request.getPort() != null ? request.getPort() : 22)
                .username(request.getUsername().trim())
                .authType(request.getAuthType().toUpperCase())
                .credentialId(credentialId)
                .groupId(groupId)
                .relayAgentId(relayAgentId)
                .tags(tags)
                .build();

        server = serverRepository.save(server);
        auditService.recordEvent(principal.getId(), server.getName(), "SERVER_CREATE", "SUCCESS", "Created server " + server.getHostname());

        return ResponseEntity.ok(mapToResponse(server));
    }

    @GetMapping("/{id}")
    public ResponseEntity<ServerResponse> getServer(@AuthenticationPrincipal UserPrincipal principal,
                                                    @PathVariable Long id) {
        ServerProfile server = serverRepository.findByIdAndUserId(id, principal.getId())
                .orElseThrow(() -> new IllegalArgumentException("Server not found"));
        return ResponseEntity.ok(mapToResponse(server));
    }

    @PutMapping("/{id}")
    @Transactional
    public ResponseEntity<ServerResponse> updateServer(@AuthenticationPrincipal UserPrincipal principal,
                                                       @PathVariable Long id,
                                                       @RequestBody ServerUpdateRequest request) {
        ServerProfile server = serverRepository.findByIdAndUserId(id, principal.getId())
                .orElseThrow(() -> new IllegalArgumentException("Server not found"));

        if (request.getName() != null && !request.getName().isBlank()) server.setName(request.getName().trim());
        if (request.getHostname() != null && !request.getHostname().isBlank()) server.setHostname(request.getHostname().trim());
        if (request.getPort() != null) server.setPort(request.getPort());
        if (request.getUsername() != null && !request.getUsername().isBlank()) server.setUsername(request.getUsername().trim());
        if (request.getAuthType() != null) server.setAuthType(request.getAuthType().toUpperCase());

        if (request.getGroupName() != null) {
            if (request.getGroupName().isBlank()) {
                server.setGroupId(null);
            } else {
                ServerGroup group = groupRepository.findByUserIdAndName(principal.getId(), request.getGroupName().trim())
                        .orElseGet(() -> groupRepository.save(ServerGroup.builder()
                                .userId(principal.getId())
                                .name(request.getGroupName().trim())
                                .build()));
                server.setGroupId(group.getId());
            }
        }

        String currentAuthType = server.getAuthType();
        String rawSecret = "KEY".equalsIgnoreCase(currentAuthType) ? request.getPrivateKey() : request.getPassword();
        if (rawSecret != null && !rawSecret.isBlank()) {
            String encrypted = encryptionService.encrypt(rawSecret.trim());
            if (server.getCredentialId() != null) {
                credentialRepository.findByIdAndUserId(server.getCredentialId(), principal.getId())
                        .ifPresent(c -> {
                            c.setType(currentAuthType);
                            c.setEncryptedData(encrypted);
                            credentialRepository.save(c);
                        });
            } else {
                Credential cred = Credential.builder()
                        .userId(principal.getId())
                        .type(server.getAuthType())
                        .encryptedData(encrypted)
                        .build();
                cred = credentialRepository.save(cred);
                server.setCredentialId(cred.getId());
            }
        }

        if (request.getTags() != null) {
            Set<Tag> tags = new HashSet<>();
            for (String tagName : request.getTags()) {
                if (!tagName.isBlank()) {
                    Tag tag = tagRepository.findByUserIdAndName(principal.getId(), tagName.trim())
                            .orElseGet(() -> tagRepository.save(Tag.builder()
                                    .userId(principal.getId())
                                    .name(tagName.trim())
                                    .build()));
                    tags.add(tag);
                }
            }
            server.setTags(tags);
        }

        if (Boolean.TRUE.equals(request.getClearRelayAgent())) {
            server.setRelayAgentId(null);
        } else if (request.getRelayAgentId() != null) {
            if (request.getRelayAgentId() <= 0) {
                server.setRelayAgentId(null);
            } else {
                RelayAgent agent = relayAgentRepository.findByIdAndUserId(request.getRelayAgentId(), principal.getId())
                        .orElseThrow(() -> new IllegalArgumentException("Selected relay agent not found"));
                server.setRelayAgentId(agent.getId());
            }
        }

        server = serverRepository.save(server);
        serverRepository.flush();
        cleanupOrphanGroups(principal.getId());
        cleanupOrphanTags(principal.getId());
        auditService.recordEvent(principal.getId(), server.getName(), "SERVER_UPDATE", "SUCCESS", "Updated server configuration");
        return ResponseEntity.ok(mapToResponse(server));
    }

    @DeleteMapping("/{id}")
    @Transactional
    public ResponseEntity<?> deleteServer(@AuthenticationPrincipal UserPrincipal principal,
                                          @PathVariable Long id) {
        ServerProfile server = serverRepository.findByIdAndUserId(id, principal.getId())
                .orElseThrow(() -> new IllegalArgumentException("Server not found"));

        // 1. Terminate all active sessions (shell, VNC, connecting) for this server (FR-006)
        sshSessionManager.terminateSessionsForServer(id);

        // 2. Stop and remove all service tunnels tied to this server
        tunnelService.cleanupTunnelsForServer(id, principal.getId());

        if (server.getCredentialId() != null) {
            credentialRepository.deleteByIdAndUserId(server.getCredentialId(), principal.getId());
        }

        if (server.getTags() != null) {
            server.getTags().clear();
        }
        serverRepository.delete(server);
        serverRepository.flush();
        cleanupOrphanGroups(principal.getId());
        cleanupOrphanTags(principal.getId());
        auditService.recordEvent(principal.getId(), server.getName(), "SERVER_DELETE", "SUCCESS", "Deleted server profile");
        return ResponseEntity.ok(Map.of("message", "Server deleted successfully"));
    }

    @PostMapping("/{id}/test")
    public ResponseEntity<ConnectionTestResponse> testConnection(@AuthenticationPrincipal UserPrincipal principal,
                                                                 @PathVariable Long id,
                                                                 @RequestParam(required = false, defaultValue = "5000") Long timeoutMs) {
        ServerProfile server = serverRepository.findByIdAndUserId(id, principal.getId())
                .orElseThrow(() -> new IllegalArgumentException("Server not found"));

        String password = null;
        String privateKey = null;
        String passphrase = null;

        if (server.getCredentialId() != null) {
            Credential credential = credentialRepository.findByIdAndUserId(server.getCredentialId(), principal.getId()).orElse(null);
            if (credential != null) {
                String decrypted = encryptionService.decrypt(credential.getEncryptedData());
                if ("KEY".equalsIgnoreCase(credential.getType())) {
                    privateKey = decrypted;
                } else {
                    password = decrypted;
                }
            }
        }

        Duration timeout = Duration.ofMillis(timeoutMs != null && timeoutMs > 0 ? timeoutMs : 5000);
        ConnectionTestResponse response = sshClientService.testConnection(server, password, privateKey, passphrase, timeout);
        auditService.recordEvent(principal.getId(), server.getName(), "SSH_TEST", response.isSuccess() ? "SUCCESS" : "FAILED", response.getMessage());
        return ResponseEntity.ok(response);
    }

    @PostMapping("/health-check")
    public ResponseEntity<Map<Long, ConnectionTestResponse>> checkAllHealth(
            @AuthenticationPrincipal UserPrincipal principal,
            @RequestParam(required = false, defaultValue = "5000") Long timeoutMs) {
        List<ServerProfile> servers = serverRepository.findByUserId(principal.getId());
        Map<Long, ConnectionTestResponse> results = new ConcurrentHashMap<>();

        List<CompletableFuture<Void>> futures = servers.stream()
                .map(server -> CompletableFuture.runAsync(() -> {
                    try {
                        String password = null;
                        String privateKey = null;
                        String passphrase = null;

                        if (server.getCredentialId() != null) {
                            Credential credential = credentialRepository.findByIdAndUserId(server.getCredentialId(), principal.getId()).orElse(null);
                            if (credential != null) {
                                String decrypted = encryptionService.decrypt(credential.getEncryptedData());
                                if ("KEY".equalsIgnoreCase(credential.getType())) {
                                    privateKey = decrypted;
                                } else {
                                    password = decrypted;
                                }
                            }
                        }

                        Duration timeout = Duration.ofMillis(timeoutMs != null && timeoutMs > 0 ? timeoutMs : 5000);
                        ConnectionTestResponse res = sshClientService.testConnection(server, password, privateKey, passphrase, timeout);
                        results.put(server.getId(), res);
                    } catch (Exception e) {
                        results.put(server.getId(), ConnectionTestResponse.builder()
                                .success(false)
                                .message(e.getMessage())
                                .build());
                    }
                }))
                .toList();

        CompletableFuture.allOf(futures.toArray(new CompletableFuture[0])).join();
        return ResponseEntity.ok(results);
    }

    @PostMapping("/{id}/connect")
    public ResponseEntity<ConnectResponse> connectServer(@AuthenticationPrincipal UserPrincipal principal,
                                                         @PathVariable Long id) {
        ServerProfile server = serverRepository.findByIdAndUserId(id, principal.getId())
                .orElseThrow(() -> new IllegalArgumentException("Server not found"));

        String password = null;
        String privateKey = null;
        String passphrase = null;

        if (server.getCredentialId() != null) {
            Credential credential = credentialRepository.findByIdAndUserId(server.getCredentialId(), principal.getId()).orElse(null);
            if (credential != null) {
                String decrypted = encryptionService.decrypt(credential.getEncryptedData());
                if ("KEY".equalsIgnoreCase(credential.getType())) {
                    privateKey = decrypted;
                } else {
                    password = decrypted;
                }
            }
        }

        try {
            // Establish authenticated SSH session through Apache MINA SSHD
            ClientSession clientSession = sshClientService.createSession(server, password, privateKey, passphrase);

            String sessionId = UUID.randomUUID().toString();

            // Persist session record
            SessionRecord sessionRecord = SessionRecord.builder()
                    .id(sessionId)
                    .userId(principal.getId())
                    .serverId(server.getId())
                    .status("CONNECTING")
                    .build();
            sessionRecordRepository.save(sessionRecord);

            // Register in SshSessionManager
            sshSessionManager.registerSession(sessionId, principal.getId(), server.getId(), server.getName(), clientSession);

            return ResponseEntity.ok(ConnectResponse.builder()
                    .sessionId(sessionId)
                    .serverId(server.getId())
                    .serverName(server.getName())
                    .wsUrl("/ws/terminal/" + sessionId)
                    .status("CONNECTING")
                    .build());
        } catch (Exception e) {
            log.error("Failed to establish SSH connection for server {}: {}", server.getHostname(), e.getMessage());
            auditService.recordEvent(principal.getId(), server.getName(), "SSH_CONNECT", "FAILED", e.getMessage());
            throw new RuntimeException("SSH Connection failed: " + e.getMessage(), e);
        }
    }

    @GetMapping("/groups")
    @Transactional
    public ResponseEntity<List<String>> getGroups(@AuthenticationPrincipal UserPrincipal principal) {
        List<String> groups = cleanupOrphanGroups(principal.getId()).stream()
                .map(ServerGroup::getName)
                .collect(Collectors.toList());
        return ResponseEntity.ok(groups);
    }

    @GetMapping("/tags")
    @Transactional
    public ResponseEntity<List<String>> getTags(@AuthenticationPrincipal UserPrincipal principal) {
        List<String> activeTags = cleanupOrphanTags(principal.getId()).stream()
                .map(Tag::getName)
                .collect(Collectors.toList());
        return ResponseEntity.ok(activeTags);
    }

    @DeleteMapping("/tags/{name}")
    @Transactional
    public ResponseEntity<?> deleteTagGlobally(@AuthenticationPrincipal UserPrincipal principal,
                                               @PathVariable String name) {
        String cleanTagName = name.trim().replaceAll("^#+", "");
        Optional<Tag> tagOpt = tagRepository.findByUserIdAndName(principal.getId(), cleanTagName);

        // Detach this tag from all servers belonging to this user
        List<ServerProfile> servers = serverRepository.findByUserId(principal.getId());
        boolean detachedFromAny = false;
        for (ServerProfile server : servers) {
            if (server.getTags() != null) {
                boolean removed = server.getTags().removeIf(t ->
                        (tagOpt.isPresent() && Objects.equals(t.getId(), tagOpt.get().getId())) ||
                        cleanTagName.equalsIgnoreCase(t.getName())
                );
                if (removed) {
                    serverRepository.save(server);
                    detachedFromAny = true;
                }
            }
        }

        if (tagOpt.isPresent()) {
            tagRepository.delete(tagOpt.get());
        } else if (!detachedFromAny) {
            return ResponseEntity.notFound().build();
        }

        auditService.recordEvent(principal.getId(), cleanTagName, "TAG_DELETE", "SUCCESS", "Deleted tag globally and unlinked from servers");
        return ResponseEntity.ok(Map.of("message", "Tag deleted successfully and unlinked from all servers", "tag", cleanTagName));
    }

    @DeleteMapping("/{id}/tags/{tagName}")
    @Transactional
    public ResponseEntity<ServerResponse> removeTagFromServer(@AuthenticationPrincipal UserPrincipal principal,
                                                              @PathVariable Long id,
                                                              @PathVariable String tagName) {
        ServerProfile server = serverRepository.findByIdAndUserId(id, principal.getId())
                .orElseThrow(() -> new IllegalArgumentException("Server not found"));

        String cleanTagName = tagName.trim().replaceAll("^#+", "");
        if (server.getTags() != null) {
            boolean removed = server.getTags().removeIf(t -> cleanTagName.equalsIgnoreCase(t.getName()));
            if (removed) {
                server = serverRepository.save(server);
                serverRepository.flush();
                cleanupOrphanTags(principal.getId());
                auditService.recordEvent(principal.getId(), server.getName(), "TAG_REMOVE", "SUCCESS", "Removed tag #" + cleanTagName + " from server");
            }
        }

        return ResponseEntity.ok(mapToResponse(server));
    }

    /**
     * Deletes any tags owned by the user that are no longer attached to any server
     * and returns the remaining active tags.
     */
    private List<Tag> cleanupOrphanTags(Long userId) {
        List<ServerProfile> userServers = serverRepository.findByUserId(userId);
        Set<Long> usedTagIds = new HashSet<>();
        Set<String> usedTagNames = new HashSet<>();

        for (ServerProfile server : userServers) {
            if (server.getTags() != null) {
                for (Tag tag : server.getTags()) {
                    if (tag.getId() != null) {
                        usedTagIds.add(tag.getId());
                    }
                    if (tag.getName() != null) {
                        usedTagNames.add(tag.getName().trim().toLowerCase());
                    }
                }
            }
        }

        List<Tag> allUserTags = tagRepository.findByUserId(userId);
        List<Tag> orphanTags = new ArrayList<>();
        List<Tag> activeTags = new ArrayList<>();

        for (Tag tag : allUserTags) {
            boolean isUsed = (tag.getId() != null && usedTagIds.contains(tag.getId()))
                    || (tag.getName() != null && usedTagNames.contains(tag.getName().trim().toLowerCase()));
            if (isUsed) {
                activeTags.add(tag);
            } else {
                orphanTags.add(tag);
            }
        }

        if (!orphanTags.isEmpty()) {
            tagRepository.deleteAll(orphanTags);
        }

        return activeTags;
    }

    /**
     * Deletes any server groups owned by the user that are no longer referenced by any server
     * and returns the remaining active groups.
     */
    private List<ServerGroup> cleanupOrphanGroups(Long userId) {
        List<ServerProfile> userServers = serverRepository.findByUserId(userId);
        Set<Long> usedGroupIds = new HashSet<>();

        for (ServerProfile server : userServers) {
            if (server.getGroupId() != null) {
                usedGroupIds.add(server.getGroupId());
            }
        }

        List<ServerGroup> allUserGroups = groupRepository.findByUserId(userId);
        List<ServerGroup> orphanGroups = new ArrayList<>();
        List<ServerGroup> activeGroups = new ArrayList<>();

        for (ServerGroup group : allUserGroups) {
            if (group.getId() != null && usedGroupIds.contains(group.getId())) {
                activeGroups.add(group);
            } else {
                orphanGroups.add(group);
            }
        }

        if (!orphanGroups.isEmpty()) {
            groupRepository.deleteAll(orphanGroups);
        }

        return activeGroups;
    }

    private ServerResponse mapToResponse(ServerProfile server) {
        String groupName = null;
        if (server.getGroupId() != null) {
            groupName = groupRepository.findById(server.getGroupId())
                    .map(ServerGroup::getName)
                    .orElse(null);
        }

        Set<String> tagNames = server.getTags() != null
                ? server.getTags().stream().map(Tag::getName).collect(Collectors.toSet())
                : Collections.emptySet();

        String relayAgentName = null;
        Boolean relayAgentOnline = null;
        if (server.getRelayAgentId() != null) {
            relayAgentName = relayAgentRepository != null
                    ? relayAgentRepository.findById(server.getRelayAgentId()).map(RelayAgent::getName).orElse(null)
                    : null;
            relayAgentOnline = relayBridgeManager != null && relayBridgeManager.isOnline(server.getRelayAgentId());
        }

        return ServerResponse.builder()
                .id(server.getId())
                .name(server.getName())
                .hostname(server.getHostname())
                .port(server.getPort())
                .username(server.getUsername())
                .authType(server.getAuthType())
                .groupName(groupName)
                .tags(tagNames)
                .relayAgentId(server.getRelayAgentId())
                .relayAgentName(relayAgentName)
                .relayAgentOnline(relayAgentOnline)
                .status("CHECKING") // Default status until verified live
                .createdAt(server.getCreatedAt())
                .updatedAt(server.getUpdatedAt())
                .build();
    }
}
