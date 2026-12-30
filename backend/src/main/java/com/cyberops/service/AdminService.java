package com.cyberops.service;

import com.cyberops.dto.AdminDtos.AdminUserDto;
import com.cyberops.dto.AdminDtos.AuditLogDto;
import com.cyberops.model.AuditLog;
import com.cyberops.model.ServerProfile;
import com.cyberops.model.User;
import com.cyberops.model.UserRole;
import com.cyberops.repository.*;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
@Slf4j
public class AdminService {

    private final UserRepository userRepository;
    private final ServerProfileRepository serverRepository;
    private final CredentialRepository credentialRepository;
    private final ServerGroupRepository groupRepository;
    private final TagRepository tagRepository;
    private final SessionRecordRepository sessionRecordRepository;
    private final AuditLogRepository auditLogRepository;
    private final SshSessionManager sshSessionManager;
    private final TunnelService tunnelService;
    private final PasswordEncoder passwordEncoder;
    private final AuditService auditService;

    @Autowired(required = false)
    private RelayAgentService relayAgentService;

    @Transactional(readOnly = true)
    public List<AdminUserDto> listUsers() {
        return userRepository.findAllByOrderByCreatedAtDesc().stream()
                .map(this::toAdminUserDto)
                .collect(Collectors.toList());
    }

    @Transactional
    public AdminUserDto updateUserRole(Long adminId, Long targetUserId, String roleValue) {
        UserRole newRole;
        try {
            newRole = UserRole.valueOf(roleValue.trim().toUpperCase());
        } catch (Exception e) {
            throw new IllegalArgumentException("Invalid role. Allowed values: USER, ADMIN");
        }

        User target = userRepository.findById(targetUserId)
                .orElseThrow(() -> new IllegalArgumentException("User not found"));

        if (target.getId().equals(adminId) && newRole != UserRole.ADMIN) {
            throw new IllegalArgumentException("You cannot remove your own admin privileges");
        }

        if (target.effectiveRole() == UserRole.ADMIN && newRole != UserRole.ADMIN) {
            long adminCount = userRepository.findAll().stream()
                    .filter(u -> u.effectiveRole() == UserRole.ADMIN)
                    .count();
            if (adminCount <= 1) {
                throw new IllegalArgumentException("Cannot demote the last remaining administrator");
            }
        }

        target.setRole(newRole);
        target = userRepository.save(target);

        auditService.recordEvent(
                adminId,
                null,
                "ADMIN_ROLE_UPDATE",
                "SUCCESS",
                "Updated role for user #" + target.getId() + " (" + target.getEmail() + ") to " + newRole.name()
        );

        return toAdminUserDto(target);
    }

    @Transactional
    public AdminUserDto updateUserStatus(Long adminId, Long targetUserId, boolean enabled) {
        User target = userRepository.findById(targetUserId)
                .orElseThrow(() -> new IllegalArgumentException("User not found"));

        if (target.getId().equals(adminId) && !enabled) {
            throw new IllegalArgumentException("You cannot disable your own account");
        }

        if (!enabled && target.effectiveRole() == UserRole.ADMIN) {
            long activeAdmins = userRepository.findAll().stream()
                    .filter(u -> u.effectiveRole() == UserRole.ADMIN && u.isAccountEnabled())
                    .count();
            if (activeAdmins <= 1) {
                throw new IllegalArgumentException("Cannot disable the last active administrator");
            }
        }

        target.setEnabled(enabled);
        target = userRepository.save(target);

        if (!enabled) {
            cleanupLiveConnectionsForUser(target.getId());
            if (relayAgentService != null) {
                relayAgentService.disconnectAgentsForUser(target.getId());
            }
        }

        auditService.recordEvent(
                adminId,
                null,
                "ADMIN_USER_STATUS",
                "SUCCESS",
                (enabled ? "Enabled" : "Disabled") + " user #" + target.getId() + " (" + target.getEmail() + ")"
        );

        return toAdminUserDto(target);
    }

    @Transactional
    public void resetUserPassword(Long adminId, Long targetUserId, String newPassword) {
        User target = userRepository.findById(targetUserId)
                .orElseThrow(() -> new IllegalArgumentException("User not found"));

        target.setPasswordHash(passwordEncoder.encode(newPassword));
        userRepository.save(target);

        auditService.recordEvent(
                adminId,
                null,
                "ADMIN_PASSWORD_RESET",
                "SUCCESS",
                "Administrator reset password for user #" + target.getId() + " (" + target.getEmail() + ")"
        );
    }

    @Transactional
    public void deleteUser(Long adminId, Long targetUserId) {
        if (adminId.equals(targetUserId)) {
            throw new IllegalArgumentException("You cannot delete your own account");
        }

        User target = userRepository.findById(targetUserId)
                .orElseThrow(() -> new IllegalArgumentException("User not found"));

        if (target.effectiveRole() == UserRole.ADMIN) {
            long adminCount = userRepository.findAll().stream()
                    .filter(u -> u.effectiveRole() == UserRole.ADMIN)
                    .count();
            if (adminCount <= 1) {
                throw new IllegalArgumentException("Cannot delete the last remaining administrator");
            }
        }

        // 1. Terminate active SSH sessions & tunnels for every server owned by the user
        List<ServerProfile> userServers = serverRepository.findByUserId(targetUserId);
        for (ServerProfile server : userServers) {
            sshSessionManager.terminateSessionsForServer(server.getId());
            tunnelService.cleanupTunnelsForServer(server.getId(), targetUserId);
        }

        // 2. Delete user-owned resources cleanly
        serverRepository.deleteAll(userServers);
        credentialRepository.deleteByUserId(targetUserId);
        sessionRecordRepository.deleteByUserId(targetUserId);
        groupRepository.deleteByUserId(targetUserId);
        tagRepository.deleteByUserId(targetUserId);
        if (relayAgentService != null) {
            relayAgentService.deleteAgentsForUser(targetUserId);
        }

        String deletedEmail = target.getEmail();
        userRepository.delete(target);

        auditService.recordEvent(
                adminId,
                null,
                "ADMIN_USER_DELETE",
                "SUCCESS",
                "Deleted user #" + targetUserId + " (" + deletedEmail + ") and " + userServers.size() + " server profile(s)"
        );
    }

    @Transactional(readOnly = true)
    public List<AuditLogDto> listAuditLogs() {
        return auditLogRepository.findTop100ByOrderByTimestampDesc().stream()
                .map(this::toAuditLogDto)
                .collect(Collectors.toList());
    }

    private void cleanupLiveConnectionsForUser(Long userId) {
        List<ServerProfile> userServers = serverRepository.findByUserId(userId);
        for (ServerProfile server : userServers) {
            try {
                sshSessionManager.terminateSessionsForServer(server.getId());
                tunnelService.cleanupTunnelsForServer(server.getId(), userId);
            } catch (Exception e) {
                log.warn("Failed to cleanup live connections for server {} of user {}: {}", server.getId(), userId, e.getMessage());
            }
        }
    }

    private AdminUserDto toAdminUserDto(User user) {
        return AdminUserDto.builder()
                .id(user.getId())
                .name(user.getName())
                .email(user.getEmail())
                .role(user.effectiveRole().name())
                .enabled(user.isAccountEnabled())
                .serverCount(serverRepository.countByUserId(user.getId()))
                .createdAt(user.getCreatedAt())
                .updatedAt(user.getUpdatedAt())
                .build();
    }

    private AuditLogDto toAuditLogDto(AuditLog logEntry) {
        return AuditLogDto.builder()
                .id(logEntry.getId())
                .userId(logEntry.getUserId())
                .serverName(logEntry.getServerName())
                .action(logEntry.getAction())
                .result(logEntry.getResult())
                .details(logEntry.getDetails())
                .timestamp(logEntry.getTimestamp())
                .build();
    }
}
