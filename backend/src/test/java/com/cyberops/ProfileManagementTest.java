package com.cyberops;

import com.cyberops.controller.AuthController;
import com.cyberops.dto.AuthDtos.*;
import com.cyberops.model.User;
import com.cyberops.repository.UserRepository;
import com.cyberops.security.JwtUtil;
import com.cyberops.security.TokenBlacklistService;
import com.cyberops.security.UserPrincipal;
import com.cyberops.service.AuditService;
import com.cyberops.service.AuthService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.ResponseEntity;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.OffsetDateTime;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
public class ProfileManagementTest {

    @Mock
    private UserRepository userRepository;

    @Mock
    private JwtUtil jwtUtil;

    @Mock
    private TokenBlacklistService tokenBlacklistService;

    @Mock
    private AuditService auditService;

    @Mock
    private HttpServletRequest httpRequest;

    private PasswordEncoder passwordEncoder;
    private AuthService authService;
    private AuthController authController;

    private User existingUser;

    @BeforeEach
    void setUp() {
        passwordEncoder = new BCryptPasswordEncoder();
        authService = new AuthService(userRepository, passwordEncoder, jwtUtil, tokenBlacklistService, auditService);
        authController = new AuthController(authService);

        existingUser = User.builder()
                .id(10L)
                .name("Sabnish")
                .email("sabnish@example.com")
                .passwordHash(passwordEncoder.encode("OldPass123!"))
                .createdAt(OffsetDateTime.now().minusDays(30))
                .updatedAt(OffsetDateTime.now().minusDays(1))
                .build();
    }

    @Test
    @DisplayName("getUserProfile returns user DTO with timestamps")
    void testGetUserProfile() {
        when(userRepository.findById(10L)).thenReturn(Optional.of(existingUser));

        UserDto dto = authService.getUserProfile(10L);

        assertEquals(10L, dto.getId());
        assertEquals("Sabnish", dto.getName());
        assertEquals("sabnish@example.com", dto.getEmail());
        assertNotNull(dto.getCreatedAt());
        assertNotNull(dto.getUpdatedAt());
    }

    @Test
    @DisplayName("updateProfile updates display name without password and preserves current token")
    void testUpdateDisplayNameOnly() {
        when(userRepository.findById(10L)).thenReturn(Optional.of(existingUser));
        when(userRepository.save(any(User.class))).thenAnswer(inv -> inv.getArgument(0));

        UpdateProfileRequest req = UpdateProfileRequest.builder()
                .name("  Sabnish Updated  ")
                .email("SABNISH@EXAMPLE.COM")
                .build();

        AuthResponse res = authService.updateProfile(10L, req, "existing-jwt");

        assertEquals("existing-jwt", res.getToken());
        assertEquals("Sabnish Updated", res.getUser().getName());
        assertEquals("sabnish@example.com", res.getUser().getEmail());
        verify(tokenBlacklistService, never()).blacklistToken(anyString(), anyLong());
        verify(auditService).recordEvent(eq(10L), isNull(), eq("PROFILE_UPDATE"), eq("SUCCESS"), anyString());
    }

    @Test
    @DisplayName("updateProfile rejects email change when current password is missing")
    void testEmailChangeRequiresPassword() {
        when(userRepository.findById(10L)).thenReturn(Optional.of(existingUser));

        UpdateProfileRequest req = UpdateProfileRequest.builder()
                .name("Sabnish")
                .email("new@example.com")
                .build();

        IllegalArgumentException ex = assertThrows(
                IllegalArgumentException.class,
                () -> authService.updateProfile(10L, req, "existing-jwt")
        );
        assertTrue(ex.getMessage().toLowerCase().contains("password"));
        verify(userRepository, never()).save(any(User.class));
    }

    @Test
    @DisplayName("updateProfile rejects email change when current password is wrong")
    void testEmailChangeRejectsWrongPassword() {
        when(userRepository.findById(10L)).thenReturn(Optional.of(existingUser));

        UpdateProfileRequest req = UpdateProfileRequest.builder()
                .name("Sabnish")
                .email("new@example.com")
                .currentPassword("WrongPass!")
                .build();

        assertThrows(
                IllegalArgumentException.class,
                () -> authService.updateProfile(10L, req, "existing-jwt")
        );
        verify(auditService).recordEvent(eq(10L), isNull(), eq("PROFILE_UPDATE"), eq("FAILED"), anyString());
        verify(userRepository, never()).save(any(User.class));
    }

    @Test
    @DisplayName("updateProfile rejects email already registered to another user")
    void testEmailChangeRejectsDuplicateEmail() {
        User otherUser = User.builder().id(99L).email("taken@example.com").build();
        when(userRepository.findById(10L)).thenReturn(Optional.of(existingUser));
        when(userRepository.findByEmail("taken@example.com")).thenReturn(Optional.of(otherUser));

        UpdateProfileRequest req = UpdateProfileRequest.builder()
                .name("Sabnish")
                .email("TAKEN@example.com")
                .currentPassword("OldPass123!")
                .build();

        assertThrows(
                IllegalArgumentException.class,
                () -> authService.updateProfile(10L, req, "existing-jwt")
        );
        verify(userRepository, never()).save(any(User.class));
    }

    @Test
    @DisplayName("updateProfile updates email, revokes old token, and returns new JWT")
    void testEmailChangeSuccess() {
        when(userRepository.findById(10L)).thenReturn(Optional.of(existingUser));
        when(userRepository.findByEmail("new@example.com")).thenReturn(Optional.empty());
        when(userRepository.save(any(User.class))).thenAnswer(inv -> inv.getArgument(0));
        when(jwtUtil.getExpirationTimeFromToken("old-jwt")).thenReturn(999999999L);
        when(jwtUtil.generateToken(10L, "new@example.com")).thenReturn("new-jwt");

        UpdateProfileRequest req = UpdateProfileRequest.builder()
                .name("Sabnish New")
                .email("  NEW@Example.com ")
                .currentPassword("OldPass123!")
                .build();

        AuthResponse res = authService.updateProfile(10L, req, "old-jwt");

        assertEquals("new-jwt", res.getToken());
        assertEquals("Sabnish New", res.getUser().getName());
        assertEquals("new@example.com", res.getUser().getEmail());
        verify(tokenBlacklistService).blacklistToken("old-jwt", 999999999L);
        verify(auditService).recordEvent(eq(10L), isNull(), eq("PROFILE_UPDATE"), eq("SUCCESS"), anyString());
    }

    @Test
    @DisplayName("changePassword rejects incorrect current password")
    void testChangePasswordWrongCurrent() {
        when(userRepository.findById(10L)).thenReturn(Optional.of(existingUser));

        ChangePasswordRequest req = ChangePasswordRequest.builder()
                .currentPassword("BadPass!")
                .newPassword("NewPass456!")
                .build();

        assertThrows(
                IllegalArgumentException.class,
                () -> authService.changePassword(10L, req, "old-jwt")
        );
        verify(auditService).recordEvent(eq(10L), isNull(), eq("PASSWORD_CHANGE"), eq("FAILED"), anyString());
        verify(userRepository, never()).save(any(User.class));
    }

    @Test
    @DisplayName("changePassword rejects reusing current password")
    void testChangePasswordSameAsCurrent() {
        when(userRepository.findById(10L)).thenReturn(Optional.of(existingUser));

        ChangePasswordRequest req = ChangePasswordRequest.builder()
                .currentPassword("OldPass123!")
                .newPassword("OldPass123!")
                .build();

        assertThrows(
                IllegalArgumentException.class,
                () -> authService.changePassword(10L, req, "old-jwt")
        );
        verify(userRepository, never()).save(any(User.class));
    }

    @Test
    @DisplayName("changePassword hashes new password, revokes old token, and issues fresh JWT")
    void testChangePasswordSuccess() {
        when(userRepository.findById(10L)).thenReturn(Optional.of(existingUser));
        when(userRepository.save(any(User.class))).thenAnswer(inv -> inv.getArgument(0));
        when(jwtUtil.getExpirationTimeFromToken("old-jwt")).thenReturn(999999999L);
        when(jwtUtil.generateToken(10L, "sabnish@example.com")).thenReturn("fresh-jwt");

        ChangePasswordRequest req = ChangePasswordRequest.builder()
                .currentPassword("OldPass123!")
                .newPassword("NewPass456!")
                .build();

        AuthResponse res = authService.changePassword(10L, req, "old-jwt");

        assertEquals("fresh-jwt", res.getToken());
        assertTrue(passwordEncoder.matches("NewPass456!", existingUser.getPasswordHash()));
        assertFalse(passwordEncoder.matches("OldPass123!", existingUser.getPasswordHash()));
        verify(tokenBlacklistService).blacklistToken("old-jwt", 999999999L);
        verify(auditService).recordEvent(eq(10L), isNull(), eq("PASSWORD_CHANGE"), eq("SUCCESS"), anyString());
    }

    @Test
    @DisplayName("AuthController returns 401 when principal is null on profile endpoints")
    void testControllerRequiresPrincipal() {
        ResponseEntity<UserDto> meRes = authController.getCurrentUser(null);
        ResponseEntity<AuthResponse> updateRes = authController.updateProfile(
                null,
                UpdateProfileRequest.builder().name("A").email("a@b.com").build(),
                httpRequest
        );
        ResponseEntity<AuthResponse> pwdRes = authController.changePassword(
                null,
                ChangePasswordRequest.builder().currentPassword("a").newPassword("bbbbbb").build(),
                httpRequest
        );

        assertEquals(401, meRes.getStatusCode().value());
        assertEquals(401, updateRes.getStatusCode().value());
        assertEquals(401, pwdRes.getStatusCode().value());
    }

    @Test
    @DisplayName("AuthController delegates authenticated profile update with extracted bearer token")
    void testControllerDelegatesBearerToken() {
        UserPrincipal principal = new UserPrincipal(10L, "sabnish@example.com", "Sabnish");
        when(httpRequest.getHeader("Authorization")).thenReturn("Bearer my-token");
        when(userRepository.findById(10L)).thenReturn(Optional.of(existingUser));
        when(userRepository.save(any(User.class))).thenAnswer(inv -> inv.getArgument(0));

        ResponseEntity<AuthResponse> res = authController.updateProfile(
                principal,
                UpdateProfileRequest.builder().name("Sabnish K").email("sabnish@example.com").build(),
                httpRequest
        );

        assertEquals(200, res.getStatusCode().value());
        assertNotNull(res.getBody());
        assertEquals("my-token", res.getBody().getToken());
        assertEquals("Sabnish K", res.getBody().getUser().getName());
    }
}
