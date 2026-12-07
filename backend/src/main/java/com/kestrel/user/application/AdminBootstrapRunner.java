package com.kestrel.user.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.user.domain.UserEntity;
import com.kestrel.user.domain.UserRepository;
import com.kestrel.user.domain.UserRole;
import com.kestrel.user.domain.UserSettingsEntity;
import com.kestrel.user.domain.UserSettingsRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Provisions an administrator account strictly from environment variables
 * ({@code ADMIN_EMAIL} and {@code ADMIN_PASSWORD}). Contains no hardcoded default password.
 */
@Slf4j
@Component
@Order(1)
@RequiredArgsConstructor
public class AdminBootstrapRunner implements ApplicationRunner {

    private static final int MIN_ADMIN_PASSWORD_LENGTH = 10;
    private static final int MAX_ADMIN_PASSWORD_LENGTH = 64;

    private final KestrelProperties properties;
    private final UserRepository userRepository;
    private final UserSettingsRepository userSettingsRepository;
    private final PasswordEncoder passwordEncoder;

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        String email = properties.getAdmin().getBootstrapEmail();
        String password = properties.getAdmin().getBootstrapPassword();

        boolean emailProvided = email != null && !email.isBlank();
        boolean passwordProvided = password != null && !password.isBlank();

        if (!emailProvided && !passwordProvided) {
            return;
        }
        if (!emailProvided || !passwordProvided) {
            throw new IllegalStateException(
                    "Both ADMIN_EMAIL and ADMIN_PASSWORD must be provided together to bootstrap an admin user");
        }
        if (password.length() < MIN_ADMIN_PASSWORD_LENGTH || password.length() > MAX_ADMIN_PASSWORD_LENGTH) {
            throw new IllegalStateException(
                    "ADMIN_PASSWORD must be between " + MIN_ADMIN_PASSWORD_LENGTH
                            + " and " + MAX_ADMIN_PASSWORD_LENGTH + " characters long");
        }

        String normalizedEmail = UserAccountService.normalizeEmail(email);
        if (userRepository.existsByEmailIgnoreCase(normalizedEmail)) {
            log.info("Admin bootstrap account already exists for email {}", normalizedEmail);
            return;
        }

        String fullName = properties.getAdmin().getBootstrapFullName();
        UserEntity admin = userRepository.save(UserEntity.builder()
                .email(normalizedEmail)
                .passwordHash(passwordEncoder.encode(password))
                .fullName(fullName == null || fullName.isBlank() ? "Kestrel Administrator" : fullName.trim())
                .roleTitle("Platform Administrator")
                .role(UserRole.ADMIN)
                .enabled(true)
                .build());

        userSettingsRepository.save(UserSettingsEntity.builder()
                .userId(admin.getId())
                .twoFactorEnabled(false)
                .build());

        log.info("Bootstrapped admin account for email {}", normalizedEmail);
    }
}
