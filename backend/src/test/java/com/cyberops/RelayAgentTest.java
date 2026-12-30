package com.cyberops;

import com.cyberops.controller.ServerController;
import com.cyberops.dto.RelayAgentDtos.CreateRelayAgentResponse;
import com.cyberops.dto.ServerDtos.ServerCreateRequest;
import com.cyberops.dto.ServerDtos.ServerResponse;
import com.cyberops.dto.ServerDtos.ServerUpdateRequest;
import com.cyberops.model.RelayAgent;
import com.cyberops.model.ServerProfile;
import com.cyberops.repository.*;
import com.cyberops.security.RelayAgentHandshakeInterceptor;
import com.cyberops.security.UserPrincipal;
import com.cyberops.service.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.web.socket.BinaryMessage;
import org.springframework.web.socket.WebSocketSession;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Socket;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class RelayAgentTest {

    @Mock
    private RelayAgentRepository relayAgentRepository;
    @Mock
    private AuditService auditService;
    @Mock
    private ServerProfileRepository serverRepository;
    @Mock
    private CredentialRepository credentialRepository;
    @Mock
    private ServerGroupRepository groupRepository;
    @Mock
    private TagRepository tagRepository;
    @Mock
    private SessionRecordRepository sessionRecordRepository;
    @Mock
    private EncryptionService encryptionService;
    @Mock
    private SshClientService sshClientService;
    @Mock
    private SshSessionManager sshSessionManager;
    @Mock
    private TunnelService tunnelService;

    private RelayBridgeManager relayBridgeManager;
    private RelayAgentService relayAgentService;
    private RelayAgentHandshakeInterceptor handshakeInterceptor;
    private ServerController serverController;

    @BeforeEach
    void setUp() {
        relayBridgeManager = new RelayBridgeManager();
        relayAgentService = new RelayAgentService(relayAgentRepository, relayBridgeManager, auditService);
        handshakeInterceptor = new RelayAgentHandshakeInterceptor(relayAgentService);
        serverController = new ServerController(
                serverRepository,
                credentialRepository,
                groupRepository,
                tagRepository,
                relayAgentRepository,
                sessionRecordRepository,
                encryptionService,
                sshClientService,
                sshSessionManager,
                tunnelService,
                relayBridgeManager,
                auditService
        );
    }

    @Test
    void createAgent_StoresSha256HashAndReturnsRawTokenOnce() {
        when(relayAgentRepository.save(any(RelayAgent.class))).thenAnswer(inv -> {
            RelayAgent a = inv.getArgument(0);
            a.setId(42L);
            return a;
        });

        CreateRelayAgentResponse response = relayAgentService.createAgent(7L, "  Home Tailnet  ");

        assertNotNull(response.getToken());
        assertTrue(response.getToken().startsWith("coa_"));
        assertEquals(42L, response.getAgent().getId());
        assertEquals("Home Tailnet", response.getAgent().getName());
        assertFalse(response.getAgent().isOnline());

        ArgumentCaptor<RelayAgent> captor = ArgumentCaptor.forClass(RelayAgent.class);
        verify(relayAgentRepository).save(captor.capture());
        RelayAgent saved = captor.getValue();
        assertNotEquals(response.getToken(), saved.getTokenHash());
        assertEquals(relayAgentService.hashToken(response.getToken()), saved.getTokenHash());
        assertEquals(response.getToken().substring(0, 12), saved.getTokenPrefix());
        verify(auditService).recordEvent(eq(7L), eq("Home Tailnet"), eq("RELAY_AGENT_CREATE"), eq("SUCCESS"), anyString());
    }

    @Test
    void authenticateToken_MatchesHashedTokenAndUpdatesLastSeen() {
        String raw = "coa_testtoken123456789";
        String hash = relayAgentService.hashToken(raw);
        RelayAgent stored = RelayAgent.builder()
                .id(11L)
                .userId(3L)
                .name("Lab Bridge")
                .tokenHash(hash)
                .tokenPrefix("coa_testtoke")
                .build();

        when(relayAgentRepository.findByTokenHash(hash)).thenReturn(Optional.of(stored));
        when(relayAgentRepository.save(any(RelayAgent.class))).thenAnswer(inv -> inv.getArgument(0));

        Optional<RelayAgent> result = relayAgentService.authenticateToken(raw);

        assertTrue(result.isPresent());
        assertEquals(11L, result.get().getId());
        assertNotNull(stored.getLastSeenAt());
        verify(relayAgentRepository).save(stored);
    }

    @Test
    void revokeAgent_DisconnectsLiveSessionAndDeletesRow() throws Exception {
        RelayAgent stored = RelayAgent.builder()
                .id(15L)
                .userId(5L)
                .name("Office Pi")
                .tokenHash("abc")
                .tokenPrefix("coa_12345678")
                .build();
        when(relayAgentRepository.findByIdAndUserId(15L, 5L)).thenReturn(Optional.of(stored));

        WebSocketSession ws = mock(WebSocketSession.class);
        when(ws.isOpen()).thenReturn(true);
        relayBridgeManager.registerAgent(15L, 5L, ws);
        assertTrue(relayBridgeManager.isOnline(15L));

        relayAgentService.revokeAgent(5L, 15L);

        assertFalse(relayBridgeManager.isOnline(15L));
        verify(ws).close(any());
        verify(relayAgentRepository).delete(stored);
        verify(auditService).recordEvent(eq(5L), eq("Office Pi"), eq("RELAY_AGENT_REVOKE"), eq("SUCCESS"), anyString());
    }

    @Test
    void handshakeInterceptor_RejectsMissingAndInvalidToken() {
        ServerHttpRequest req = mock(ServerHttpRequest.class);
        ServerHttpResponse res = mock(ServerHttpResponse.class);
        when(req.getHeaders()).thenReturn(new HttpHeaders());
        when(req.getURI()).thenReturn(URI.create("ws://localhost:8080/ws/agent"));

        Map<String, Object> attrs = new HashMap<>();
        assertFalse(handshakeInterceptor.beforeHandshake(req, res, null, attrs));
        verify(res).setStatusCode(HttpStatus.UNAUTHORIZED);

        when(req.getURI()).thenReturn(URI.create("ws://localhost:8080/ws/agent?token=coa_bad"));
        when(relayAgentRepository.findByTokenHash(relayAgentService.hashToken("coa_bad"))).thenReturn(Optional.empty());
        assertFalse(handshakeInterceptor.beforeHandshake(req, res, null, attrs));
        verify(res, times(2)).setStatusCode(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void handshakeInterceptor_AuthorizesValidBearerToken() {
        String raw = "coa_valid_bearer";
        String hash = relayAgentService.hashToken(raw);
        RelayAgent agent = RelayAgent.builder().id(9L).userId(2L).name("VPS").tokenHash(hash).build();
        when(relayAgentRepository.findByTokenHash(hash)).thenReturn(Optional.of(agent));
        when(relayAgentRepository.save(any(RelayAgent.class))).thenAnswer(inv -> inv.getArgument(0));

        HttpHeaders headers = new HttpHeaders();
        headers.set(HttpHeaders.AUTHORIZATION, "Bearer " + raw);
        ServerHttpRequest req = mock(ServerHttpRequest.class);
        ServerHttpResponse res = mock(ServerHttpResponse.class);
        when(req.getHeaders()).thenReturn(headers);
        when(req.getURI()).thenReturn(URI.create("ws://localhost:8080/ws/agent"));

        Map<String, Object> attrs = new HashMap<>();
        assertTrue(handshakeInterceptor.beforeHandshake(req, res, null, attrs));
        assertEquals(9L, attrs.get("agentId"));
        assertEquals(2L, attrs.get("userId"));
    }

    @Test
    void openBridge_RejectsOfflineAgentAndWrongOwner() {
        assertThrows(IOException.class, () ->
                relayBridgeManager.openBridge(999L, 1L, "100.64.0.1", 22, 3000));

        WebSocketSession ws = mock(WebSocketSession.class);
        when(ws.isOpen()).thenReturn(true);
        relayBridgeManager.registerAgent(50L, 1L, ws);

        assertThrows(SecurityException.class, () ->
                relayBridgeManager.openBridge(50L, 2L, "100.64.0.1", 22, 3000));
    }

    @Test
    void openBridge_PropagatesAgentErrorFrame() throws Exception {
        WebSocketSession ws = mock(WebSocketSession.class);
        when(ws.isOpen()).thenReturn(true);
        doAnswer(inv -> {
            BinaryMessage msg = inv.getArgument(0);
            ByteBuffer buf = msg.getPayload();
            byte type = buf.get();
            int streamId = buf.getInt();
            if (type == RelayBridgeManager.FRAME_OPEN) {
                CompletableFuture.runAsync(() -> {
                    byte[] err = "target blocked by allow-cidr".getBytes(StandardCharsets.UTF_8);
                    ByteBuffer reply = ByteBuffer.allocate(5 + err.length);
                    reply.put(RelayBridgeManager.FRAME_ERROR);
                    reply.putInt(streamId);
                    reply.put(err);
                    reply.flip();
                    relayBridgeManager.handleBinaryFrame(60L, reply);
                });
            }
            return null;
        }).when(ws).sendMessage(any(BinaryMessage.class));

        relayBridgeManager.registerAgent(60L, 1L, ws);

        IOException ex = assertThrows(IOException.class, () ->
                relayBridgeManager.openBridge(60L, 1L, "10.0.0.5", 22, 3000));
        assertTrue(ex.getMessage().contains("target blocked by allow-cidr"));
    }

    @Test
    void openBridge_ProxiesEarlyDataAndClientBytesOverLoopback() throws Exception {
        WebSocketSession ws = mock(WebSocketSession.class);
        when(ws.isOpen()).thenReturn(true);

        CompletableFuture<byte[]> clientPayloadReceived = new CompletableFuture<>();
        byte[] banner = "SSH-2.0-TestBanner\r\n".getBytes(StandardCharsets.UTF_8);

        doAnswer(inv -> {
            BinaryMessage msg = inv.getArgument(0);
            ByteBuffer buf = msg.getPayload();
            byte type = buf.get();
            int streamId = buf.getInt();
            byte[] body = new byte[buf.remaining()];
            buf.get(body);

            if (type == RelayBridgeManager.FRAME_OPEN) {
                CompletableFuture.runAsync(() -> {
                    ByteBuffer ok = ByteBuffer.allocate(5);
                    ok.put(RelayBridgeManager.FRAME_OPEN_OK);
                    ok.putInt(streamId);
                    ok.flip();
                    relayBridgeManager.handleBinaryFrame(70L, ok);

                    // Send early banner immediately before loopback client connects
                    ByteBuffer data = ByteBuffer.allocate(5 + banner.length);
                    data.put(RelayBridgeManager.FRAME_DATA);
                    data.putInt(streamId);
                    data.put(banner);
                    data.flip();
                    relayBridgeManager.handleBinaryFrame(70L, data);
                });
            } else if (type == RelayBridgeManager.FRAME_DATA) {
                clientPayloadReceived.complete(body);
            }
            return null;
        }).when(ws).sendMessage(any(BinaryMessage.class));

        relayBridgeManager.registerAgent(70L, 1L, ws);

        try (RelayBridgeManager.RelayBridge bridge = relayBridgeManager.openBridge(70L, 1L, "100.64.0.9", 22, 3000);
             Socket client = new Socket("127.0.0.1", bridge.getLocalPort())) {
            client.setSoTimeout(3000);
            InputStream in = client.getInputStream();
            OutputStream out = client.getOutputStream();

            byte[] received = in.readNBytes(banner.length);
            assertArrayEquals(banner, received);

            byte[] ping = "CLIENT-HELLO".getBytes(StandardCharsets.UTF_8);
            out.write(ping);
            out.flush();

            assertArrayEquals(ping, clientPayloadReceived.get(3, TimeUnit.SECONDS));
        }
    }

    @Test
    void serverController_ValidatesRelayOwnershipAndClearsRelayAgent() {
        UserPrincipal principal = new UserPrincipal(1L, "owner@example.com", "Owner");
        ServerCreateRequest req = ServerCreateRequest.builder()
                .name("Private Pi")
                .hostname("100.64.0.12")
                .port(22)
                .username("pi")
                .authType("PASSWORD")
                .relayAgentId(88L)
                .build();

        // Reject agent owned by another user / not found
        when(relayAgentRepository.findByIdAndUserId(88L, 1L)).thenReturn(Optional.empty());
        assertThrows(IllegalArgumentException.class, () -> serverController.createServer(principal, req));

        // Accept agent owned by current user and enrich response
        RelayAgent agent = RelayAgent.builder().id(88L).userId(1L).name("Home Bridge").build();
        when(relayAgentRepository.findByIdAndUserId(88L, 1L)).thenReturn(Optional.of(agent));
        when(relayAgentRepository.findById(88L)).thenReturn(Optional.of(agent));
        when(serverRepository.save(any(ServerProfile.class))).thenAnswer(inv -> {
            ServerProfile s = inv.getArgument(0);
            if (s.getId() == null) s.setId(501L);
            return s;
        });

        ResponseEntity<ServerResponse> created = serverController.createServer(principal, req);
        assertEquals(200, created.getStatusCode().value());
        assertEquals(88L, created.getBody().getRelayAgentId());
        assertEquals("Home Bridge", created.getBody().getRelayAgentName());
        assertEquals(Boolean.FALSE, created.getBody().getRelayAgentOnline());

        // Clear relay agent on update
        ServerProfile existing = ServerProfile.builder()
                .id(501L)
                .userId(1L)
                .name("Private Pi")
                .hostname("100.64.0.12")
                .port(22)
                .username("pi")
                .authType("PASSWORD")
                .relayAgentId(88L)
                .build();
        when(serverRepository.findByIdAndUserId(501L, 1L)).thenReturn(Optional.of(existing));
        when(serverRepository.findByUserId(1L)).thenReturn(List.of(existing));
        when(groupRepository.findByUserId(1L)).thenReturn(Collections.emptyList());
        when(tagRepository.findByUserId(1L)).thenReturn(Collections.emptyList());

        ServerUpdateRequest updateReq = ServerUpdateRequest.builder().clearRelayAgent(true).build();
        ResponseEntity<ServerResponse> updated = serverController.updateServer(principal, 501L, updateReq);
        assertEquals(200, updated.getStatusCode().value());
        assertNull(updated.getBody().getRelayAgentId());
        assertNull(updated.getBody().getRelayAgentName());
        assertNull(updated.getBody().getRelayAgentOnline());
    }
}
