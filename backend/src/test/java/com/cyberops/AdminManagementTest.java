package com.cyberops;

import com.cyberops.config.DataInitializer;
import com.cyberops.dto.AdminDtos.AdminUserDto;
import com.cyberops.dto.AuthDtos.LoginRequest;
import com.cyberops.model.ServerProfile;
import com.cyberops.model.User;
import com.cyberops.model.UserRole;
import com.cyberops.repository.*;
import com.cyberops.security.JwtUtil;
import com.cyberops.security.TokenBlacklistService;
import com.cyberops.security.UserPrincipal;
import com.cyberops.service.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
public class AdminManagementTest {

    @Mock private UserRepository userRepository;
    @Mock private ServerProfileRepository serverRepository;
    @Mock private CredentialRepository credentialRepository;
    @Mock private ServerGroupRepository groupRepository;
    @Mock private TagRepository tagRepository;
    @Mock private SessionRecordRepository sessionRecordRepository;
    @Mock private AuditLogRepository auditLogRepository;
    @Mock private SshSessionManager sshSessionManager;
    @Mock private TunnelService tunnelService;
    @Mock private AuditService auditService;
    @Mock private JwtUtil jwtUtil;
    @Mock private TokenBlacklistService tokenBlacklistService;

    private PasswordEncoder passwordEncoder;
    private AdminService adminService;
    private AuthService authService;
    private User adminUser;
    private User regularUser;

    @BeforeEach
    void setUp() {
        passwordEncoder = new BCryptPasswordEncoder();
        adminService = new AdminService(
                userRepository,
                serverRepository,
                credentialRepository,
                groupRepository,
                tagRepository,
                sessionRecordRepository,
                auditLogRepository,
                sshSessionManager,
                tunnelService,
                passwordEncoder,
                auditService
        );
        authService = new AuthService(userRepository, passwordEncoder, jwtUtil, tokenBlacklistService, auditService);

        adminUser = User.builder()
                .id(1L)
                .name("Admin")
                .email("admin@example.com")
                .passwordHash(passwordEncoder.encode("AdminPass1!"))
                .role(UserRole.ADMIN)
                .enabled(true)
                .createdAt(OffsetDateTime.now().minusDays(10))
                .build();

        regularUser = User.builder()
                .id(2L)
                .name("Alice")
                .email("alice@example.com")
                .passwordHash(passwordEncoder.encode("AlicePass1!"))
                .role(UserRole.USER)
                .enabled(true)
                .createdAt(OffsetDateTime.now().minusDays(2))
                .build();
    }

    @Test
    @DisplayName("UserPrincipal exposes ROLE_ADMIN and ROLE_USER authorities")
    void testUserPrincipalAuthorities() {
        UserPrincipal adminPrincipal = new UserPrincipal(1L, "admin@example.com", "Admin", UserRole.ADMIN, true);
        UserPrincipal userPrincipal = new UserPrincipal(2L, "alice@example.com", "Alice", UserRole.USER, false);

        assertTrue(adminPrincipal.getAuthorities().stream().anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN")));
        assertTrue(adminPrincipal.isEnabled());

        assertTrue(userPrincipal.getAuthorities().stream().anyMatch(a -> a.getAuthority().equals("ROLE_USER")));
        assertFalse(userPrincipal.isEnabled());
    }

    @Test
    @DisplayName("AuthService rejects login for disabled user accounts")
    void testDisabledUserCannotLogin() {
        regularUser.setEnabled(false);
        when(userRepository.findByEmail("alice@example.com")).thenReturn(Optional.of(regularUser));

        IllegalArgumentException ex = assertThrows(
                IllegalArgumentException.class,
                () -> authService.login(LoginRequest.builder().email("alice@example.com").password("AlicePass1!").build())
        );
        assertTrue(ex.getMessage().toLowerCase().contains("disabled"));
        verify(jwtUtil, never()).generateToken(anyLong(), anyString());
    }

    @Test
    @DisplayName("AdminService prevents admin from demoting, disabling, or deleting self")
    void testSelfProtectionGuards() {
        when(userRepository.findById(1L)).thenReturn(Optional.of(adminUser));

        assertThrows(IllegalArgumentException.class, () -> adminService.updateUserRole(1L, 1L, "USER"));
        assertThrows(IllegalArgumentException.class, () -> adminService.updateUserStatus(1L, 1L, false));
        assertThrows(IllegalArgumentException.class, () -> adminService.deleteUser(1L, 1L));
    }

    @Test
    @DisplayName("AdminService prevents demoting or deleting the last remaining admin")
    void testLastAdminGuard() {
        User secondAdmin = User.builder().id(3L).email("other@example.com").role(UserRole.ADMIN).enabled(true).build();
        when(userRepository.findById(3L)).thenReturn(Optional.of(secondAdmin));
        when(userRepository.findAll()).thenReturn(List.of(secondAdmin));

        assertThrows(IllegalArgumentException.class, () -> adminService.updateUserRole(1L, 3L, "USER"));
        assertThrows(IllegalArgumentException.class, () -> adminService.updateUserStatus(1L, 3L, false));
        assertThrows(IllegalArgumentException.class, () -> adminService.deleteUser(1L, 3L));
    }

    @Test
    @DisplayName("AdminService promotes user to ADMIN and records audit log")
    void testPromoteUser() {
        when(userRepository.findById(2L)).thenReturn(Optional.of(regularUser));
        when(userRepository.save(any(User.class))).thenAnswer(inv -> inv.getArgument(0));
        when(serverRepository.countByUserId(2L)).thenReturn(3L);

        AdminUserDto dto = adminService.updateUserRole(1L, 2L, "ADMIN");

        assertEquals("ADMIN", dto.getRole());
        assertEquals(3L, dto.getServerCount());
        verify(auditService).recordEvent(eq(1L), isNull(), eq("ADMIN_ROLE_UPDATE"), eq("SUCCESS"), anyString());
    }

    @Test
    @DisplayName("AdminService disables user and terminates their active SSH sessions and tunnels")
    void testDisableUserCleansUpConnections() {
        ServerProfile srv = ServerProfile.builder().id(55L).userId(2L).name("prod-1").build();
        when(userRepository.findById(2L)).thenReturn(Optional.of(regularUser));
        when(userRepository.save(any(User.class))).thenAnswer(inv -> inv.getArgument(0));
        when(serverRepository.findByUserId(2L)).thenReturn(List.of(srv));
        when(serverRepository.countByUserId(2L)).thenReturn(1L);

        AdminUserDto dto = adminService.updateUserStatus(1L, 2L, false);

        assertFalse(dto.getEnabled());
        verify(sshSessionManager).terminateSessionsForServer(55L);
        verify(tunnelService).cleanupTunnelsForServer(55L, 2L);
        verify(auditService).recordEvent(eq(1L), isNull(), eq("ADMIN_USER_STATUS"), eq("SUCCESS"), anyString());
    }

    @Test
    @DisplayName("AdminService deletes user and cleans up servers, credentials, sessions, groups, and tags")
    void testDeleteUserCascade() {
        ServerProfile srv = ServerProfile.builder().id(77L).userId(2L).name("db-1").build();
        when(userRepository.findById(2L)).thenReturn(Optional.of(regularUser));
        when(serverRepository.findByUserId(2L)).thenReturn(List.of(srv));

        adminService.deleteUser(1L, 2L);

        verify(sshSessionManager).terminateSessionsForServer(77L);
        verify(tunnelService).cleanupTunnelsForServer(77L, 2L);
        verify(serverRepository).deleteAll(List.of(srv));
        verify(credentialRepository).deleteByUserId(2L);
        verify(sessionRecordRepository).deleteByUserId(2L);
        verify(groupRepository).deleteByUserId(2L);
        verify(tagRepository).deleteByUserId(2L);
        verify(userRepository).delete(regularUser);
        verify(auditService).recordEvent(eq(1L), isNull(), eq("ADMIN_USER_DELETE"), eq("SUCCESS"), anyString());
    }

    @Test
    @DisplayName("AdminService resets user password using BCrypt without logging password")
    void testResetPassword() {
        when(userRepository.findById(2L)).thenReturn(Optional.of(regularUser));

        adminService.resetUserPassword(1L, 2L, "TempPass999!");

        assertTrue(passwordEncoder.matches("TempPass999!", regularUser.getPasswordHash()));
        verify(userRepository).save(regularUser);
        verify(auditService).recordEvent(
                eq(1L),
                isNull(),
                eq("ADMIN_PASSWORD_RESET"),
                eq("SUCCESS"),
                argThat(details -> !details.contains("TempPass999!"))
        );
    }

    @Test
    @DisplayName("DataInitializer backfills null role/enabled and promotes ADMIN_EMAIL user")
    void testDataInitializerBootstrap() {
        User legacy = User.builder()
                .id(5L)
                .name("Sabnish")
                .email("sabu@example.com")
                .passwordHash("hash")
                .role(null)
                .enabled(null)
                .build();

        when(userRepository.count()).thenReturn(1L);
        when(userRepository.findAll()).thenReturn(List.of(legacy));
        when(userRepository.findByEmail("sabu@example.com")).thenReturn(Optional.of(legacy));

        DataInitializer init = new DataInitializer(userRepository, passwordEncoder);
        ReflectionTestUtils.setField(init, "adminBootstrapEmail", "  SABU@Example.com ");

        init.run();

        assertEquals(UserRole.ADMIN, legacy.getRole());
        assertEquals(Boolean.TRUE, legacy.getEnabled());
        verify(userRepository).saveAll(List.of(legacy));
        verify(userRepository).save(legacy);
    }
}
