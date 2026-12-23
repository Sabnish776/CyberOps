package com.cyberops.service;

import com.cyberops.dto.AuthDtos.*;
import com.cyberops.model.User;
import com.cyberops.model.UserRole;
import com.cyberops.repository.UserRepository;
import com.cyberops.security.JwtUtil;
import com.cyberops.security.TokenBlacklistService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
@Slf4j
public class AuthService {

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtUtil jwtUtil;
    private final TokenBlacklistService tokenBlacklistService;
    private final AuditService auditService;

    @Transactional
    public AuthResponse register(RegisterRequest request) {
        if (userRepository.existsByEmail(request.getEmail())) {
            throw new IllegalArgumentException("Email is already registered");
        }

        User user = User.builder()
                .name(request.getName().trim())
                .email(request.getEmail().trim().toLowerCase())
                .passwordHash(passwordEncoder.encode(request.getPassword()))
                .role(UserRole.USER)
                .enabled(true)
                .build();

        user = userRepository.save(user);
        auditService.recordEvent(user.getId(), null, "USER_REGISTER", "SUCCESS", "New user registered: " + user.getEmail());

        String token = jwtUtil.generateToken(user.getId(), user.getEmail());
        return AuthResponse.builder()
                .token(token)
                .user(toUserDto(user))
                .build();
    }

    public AuthResponse login(LoginRequest request) {
        User user = userRepository.findByEmail(request.getEmail().trim().toLowerCase())
                .orElseThrow(() -> {
                    auditService.recordEvent(null, null, "USER_LOGIN", "FAILED", "Attempted login for unknown email: " + request.getEmail());
                    return new IllegalArgumentException("Invalid email or password");
                });

        if (!passwordEncoder.matches(request.getPassword(), user.getPasswordHash())) {
            auditService.recordEvent(user.getId(), null, "USER_LOGIN", "FAILED", "Invalid credentials for email: " + user.getEmail());
            throw new IllegalArgumentException("Invalid email or password");
        }

        if (!user.isAccountEnabled()) {
            auditService.recordEvent(user.getId(), null, "USER_LOGIN", "FAILED", "Disabled account attempted login: " + user.getEmail());
            throw new IllegalArgumentException("Account is disabled. Please contact an administrator.");
        }

        auditService.recordEvent(user.getId(), null, "USER_LOGIN", "SUCCESS", "User authenticated: " + user.getEmail());
        String token = jwtUtil.generateToken(user.getId(), user.getEmail());

        return AuthResponse.builder()
                .token(token)
                .user(toUserDto(user))
                .build();
    }

    @Transactional(readOnly = true)
    public UserDto getUserProfile(Long userId) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new IllegalArgumentException("User not found"));
        return toUserDto(user);
    }

    @Transactional
    public AuthResponse updateProfile(Long userId, UpdateProfileRequest request, String currentToken) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new IllegalArgumentException("User not found"));

        String normalizedName = request.getName().trim();
        if (normalizedName.length() < 2) {
            throw new IllegalArgumentException("Name must be at least 2 characters");
        }
        String normalizedEmail = request.getEmail().trim().toLowerCase();
        boolean emailChanged = !normalizedEmail.equalsIgnoreCase(user.getEmail());

        if (emailChanged) {
            if (request.getCurrentPassword() == null || request.getCurrentPassword().isBlank()) {
                throw new IllegalArgumentException("Current password is required to change your email address");
            }
            if (!passwordEncoder.matches(request.getCurrentPassword(), user.getPasswordHash())) {
                auditService.recordEvent(user.getId(), null, "PROFILE_UPDATE", "FAILED", "Invalid password supplied for email change");
                throw new IllegalArgumentException("Current password is incorrect");
            }
            boolean takenByOther = userRepository.findByEmail(normalizedEmail)
                    .map(existing -> !existing.getId().equals(userId))
                    .orElse(false);
            if (takenByOther) {
                throw new IllegalArgumentException("Email is already registered to another account");
            }
            user.setEmail(normalizedEmail);
        }

        user.setName(normalizedName);
        user = userRepository.save(user);

        String responseToken = currentToken;
        if (emailChanged) {
            revokeTokenSafely(currentToken);
            responseToken = jwtUtil.generateToken(user.getId(), user.getEmail());
        } else if (responseToken == null || responseToken.isBlank()) {
            responseToken = jwtUtil.generateToken(user.getId(), user.getEmail());
        }

        auditService.recordEvent(
                user.getId(),
                null,
                "PROFILE_UPDATE",
                "SUCCESS",
                emailChanged ? "User updated profile details and email: " + user.getEmail() : "User updated display name"
        );

        return AuthResponse.builder()
                .token(responseToken)
                .user(toUserDto(user))
                .build();
    }

    @Transactional
    public AuthResponse changePassword(Long userId, ChangePasswordRequest request, String currentToken) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new IllegalArgumentException("User not found"));

        if (!passwordEncoder.matches(request.getCurrentPassword(), user.getPasswordHash())) {
            auditService.recordEvent(user.getId(), null, "PASSWORD_CHANGE", "FAILED", "Incorrect current password supplied");
            throw new IllegalArgumentException("Current password is incorrect");
        }

        if (passwordEncoder.matches(request.getNewPassword(), user.getPasswordHash())) {
            throw new IllegalArgumentException("New password must be different from your current password");
        }

        user.setPasswordHash(passwordEncoder.encode(request.getNewPassword()));
        user = userRepository.save(user);

        revokeTokenSafely(currentToken);
        String newToken = jwtUtil.generateToken(user.getId(), user.getEmail());

        auditService.recordEvent(user.getId(), null, "PASSWORD_CHANGE", "SUCCESS", "User password updated; previous token revoked");

        return AuthResponse.builder()
                .token(newToken)
                .user(toUserDto(user))
                .build();
    }

    public void logout(String token) {
        if (token != null && !token.isBlank()) {
            try {
                long expirationTime = jwtUtil.getExpirationTimeFromToken(token);
                Long userId = jwtUtil.getUserIdFromToken(token);
                tokenBlacklistService.blacklistToken(token, expirationTime);
                auditService.recordEvent(userId, null, "USER_LOGOUT", "SUCCESS", "User logged out; token invalidated");
                log.info("Token blacklisted successfully for user id: {}", userId);
            } catch (Exception e) {
                // If token cannot be fully parsed, blacklist it anyway for 24h
                tokenBlacklistService.blacklistToken(token, System.currentTimeMillis() + 86400000L);
                log.warn("Token blacklisted with fallback expiry: {}", e.getMessage());
            }
        }
    }

    private void revokeTokenSafely(String token) {
        if (token == null || token.isBlank()) {
            return;
        }
        try {
            long expirationTime = jwtUtil.getExpirationTimeFromToken(token);
            tokenBlacklistService.blacklistToken(token, expirationTime);
        } catch (Exception e) {
            tokenBlacklistService.blacklistToken(token, System.currentTimeMillis() + 86400000L);
            log.warn("Token revoked with fallback expiry: {}", e.getMessage());
        }
    }

    private UserDto toUserDto(User user) {
        return UserDto.builder()
                .id(user.getId())
                .name(user.getName())
                .email(user.getEmail())
                .role(user.effectiveRole().name())
                .enabled(user.isAccountEnabled())
                .createdAt(user.getCreatedAt())
                .updatedAt(user.getUpdatedAt())
                .build();
    }
}
