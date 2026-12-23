package com.cyberops.config;

import com.cyberops.model.User;
import com.cyberops.model.UserRole;
import com.cyberops.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.CommandLineRunner;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

@Component
@RequiredArgsConstructor
@Slf4j
public class DataInitializer implements CommandLineRunner {

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;

    @Value("${app.admin.bootstrap-email:}")
    private String adminBootstrapEmail;

    @Override
    @Transactional
    public void run(String... args) {
        if (userRepository.count() == 0) {
            log.info("SQLite database is empty. Seeding initial admin user...");

            User admin = User.builder()
                    .name("Admin User")
                    .email("admin@example.com")
                    .passwordHash(passwordEncoder.encode("password123"))
                    .role(UserRole.ADMIN)
                    .enabled(true)
                    .build();
            userRepository.save(admin);

            log.info("Seeded initial admin account (admin@example.com / password123).");
        } else {
            // Backfill legacy rows created before role/enabled columns existed
            List<User> existingUsers = userRepository.findAll();
            boolean changed = false;
            for (User u : existingUsers) {
                if (u.getRole() == null) {
                    u.setRole(UserRole.USER);
                    changed = true;
                }
                if (u.getEnabled() == null) {
                    u.setEnabled(true);
                    changed = true;
                }
            }
            if (changed) {
                userRepository.saveAll(existingUsers);
                log.info("Backfilled default role/enabled values for existing users.");
            }
        }

        // Optional explicit bootstrap via ADMIN_EMAIL env var
        if (adminBootstrapEmail != null && !adminBootstrapEmail.isBlank()) {
            String normalizedEmail = adminBootstrapEmail.trim().toLowerCase();
            userRepository.findByEmail(normalizedEmail).ifPresentOrElse(
                    user -> {
                        if (user.effectiveRole() != UserRole.ADMIN || !user.isAccountEnabled()) {
                            user.setRole(UserRole.ADMIN);
                            user.setEnabled(true);
                            userRepository.save(user);
                            log.info("Promoted bootstrap admin user: {}", normalizedEmail);
                        }
                    },
                    () -> log.warn("ADMIN_EMAIL '{}' did not match any existing user account.", normalizedEmail)
            );
        }
    }
}
