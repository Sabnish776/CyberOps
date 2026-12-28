package com.cyberops;

import com.cyberops.controller.ServerController;
import com.cyberops.model.ServerGroup;
import com.cyberops.model.ServerProfile;
import com.cyberops.model.Tag;
import com.cyberops.model.User;
import com.cyberops.repository.*;
import com.cyberops.security.UserPrincipal;
import com.cyberops.service.AuditService;
import com.cyberops.service.EncryptionService;
import com.cyberops.service.SshClientService;
import com.cyberops.service.SshSessionManager;
import com.cyberops.service.TunnelService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.ResponseEntity;

import java.util.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class ServerControllerTagTest {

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
    @Mock
    private AuditService auditService;

    @InjectMocks
    private ServerController serverController;

    private UserPrincipal principal;
    private Tag tagProd;
    private Tag tagWeb;
    private ServerProfile server1;
    private ServerProfile server2;

    @BeforeEach
    void setUp() {
        principal = new UserPrincipal(1L, "user@example.com", "User");

        tagProd = Tag.builder().id(10L).userId(1L).name("production").build();
        tagWeb = Tag.builder().id(20L).userId(1L).name("web").build();

        Set<Tag> tags1 = new HashSet<>();
        tags1.add(tagProd);
        tags1.add(tagWeb);

        server1 = ServerProfile.builder()
                .id(100L)
                .userId(1L)
                .name("Web Server 1")
                .hostname("192.168.1.10")
                .port(22)
                .username("root")
                .authType("PASSWORD")
                .tags(tags1)
                .build();

        Set<Tag> tags2 = new HashSet<>();
        tags2.add(tagProd);

        server2 = ServerProfile.builder()
                .id(200L)
                .userId(1L)
                .name("DB Server 2")
                .hostname("192.168.1.20")
                .port(22)
                .username("root")
                .authType("PASSWORD")
                .tags(tags2)
                .build();
    }

    @Test
    void testDeleteTagGlobally_RemovesFromAllServersAndDeletesTag() {
        when(tagRepository.findByUserIdAndName(1L, "production")).thenReturn(Optional.of(tagProd));
        when(serverRepository.findByUserId(1L)).thenReturn(List.of(server1, server2));

        ResponseEntity<?> response = serverController.deleteTagGlobally(principal, "#production");

        assertEquals(200, response.getStatusCode().value());
        // Verify tagProd was removed from both servers
        assertFalse(server1.getTags().contains(tagProd));
        assertTrue(server1.getTags().contains(tagWeb));
        assertFalse(server2.getTags().contains(tagProd));
        assertEquals(0, server2.getTags().size());

        verify(serverRepository).save(server1);
        verify(serverRepository).save(server2);
        verify(tagRepository).delete(tagProd);
        verify(auditService).recordEvent(eq(1L), eq("production"), eq("TAG_DELETE"), eq("SUCCESS"), anyString());
    }

    @Test
    void testRemoveTagFromServer_RemovesOnlyFromSpecificServer() {
        when(serverRepository.findByIdAndUserId(100L, 1L)).thenReturn(Optional.of(server1));
        when(serverRepository.save(any(ServerProfile.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(serverRepository.findByUserId(1L)).thenReturn(List.of(server1, server2));
        when(tagRepository.findByUserId(1L)).thenReturn(List.of(tagProd, tagWeb));

        var response = serverController.removeTagFromServer(principal, 100L, "#production");

        assertEquals(200, response.getStatusCode().value());
        assertNotNull(response.getBody());
        // Verify production tag was removed from server1, but web tag remains
        assertFalse(response.getBody().getTags().contains("production"));
        assertTrue(response.getBody().getTags().contains("web"));

        verify(serverRepository).save(server1);
        verify(tagRepository, never()).deleteAll(anyList());
        verify(auditService).recordEvent(eq(1L), eq("Web Server 1"), eq("TAG_REMOVE"), eq("SUCCESS"), anyString());
    }

    @Test
    void testRemoveLastUsageOfTag_DeletesOrphanTag() {
        when(serverRepository.findByIdAndUserId(100L, 1L)).thenReturn(Optional.of(server1));
        when(serverRepository.save(any(ServerProfile.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(serverRepository.findByUserId(1L)).thenReturn(List.of(server1, server2));
        when(tagRepository.findByUserId(1L)).thenReturn(List.of(tagProd, tagWeb));

        var response = serverController.removeTagFromServer(principal, 100L, "web");

        assertEquals(200, response.getStatusCode().value());
        assertNotNull(response.getBody());
        assertFalse(response.getBody().getTags().contains("web"));
        verify(tagRepository).deleteAll(List.of(tagWeb));
    }

    @Test
    void testGetTags_DeletesOrphanTagsAndReturnsOnlyUsedTags() {
        Tag orphanTag = Tag.builder().id(30L).userId(1L).name("unused").build();
        when(serverRepository.findByUserId(1L)).thenReturn(List.of(server1, server2));
        when(tagRepository.findByUserId(1L)).thenReturn(List.of(tagProd, tagWeb, orphanTag));

        ResponseEntity<List<String>> response = serverController.getTags(principal);

        assertEquals(200, response.getStatusCode().value());
        assertEquals(List.of("production", "web"), response.getBody());
        verify(tagRepository).deleteAll(List.of(orphanTag));
    }

    @Test
    void testDeleteServer_DeletesTagsWithZeroRemainingServers() {
        when(serverRepository.findByIdAndUserId(100L, 1L)).thenReturn(Optional.of(server1));
        // After deleting server1, only server2 (which has only tagProd) remains
        when(serverRepository.findByUserId(1L)).thenReturn(List.of(server2));
        when(tagRepository.findByUserId(1L)).thenReturn(List.of(tagProd, tagWeb));

        ResponseEntity<?> response = serverController.deleteServer(principal, 100L);

        assertEquals(200, response.getStatusCode().value());
        verify(serverRepository).delete(server1);
        verify(tagRepository).deleteAll(List.of(tagWeb));
    }

    @Test
    void testGetGroups_DeletesOrphanGroupsAndReturnsOnlyUsedGroups() {
        ServerGroup usedGroup = ServerGroup.builder().id(1L).userId(1L).name("home").build();
        ServerGroup orphanGroup = ServerGroup.builder().id(2L).userId(1L).name("home2").build();
        server1.setGroupId(1L);

        when(serverRepository.findByUserId(1L)).thenReturn(List.of(server1, server2));
        when(groupRepository.findByUserId(1L)).thenReturn(List.of(usedGroup, orphanGroup));

        ResponseEntity<List<String>> response = serverController.getGroups(principal);

        assertEquals(200, response.getStatusCode().value());
        assertEquals(List.of("home"), response.getBody());
        verify(groupRepository).deleteAll(List.of(orphanGroup));
    }
}
