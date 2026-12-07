package com.kestrel.user.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.util.Timeframe;
import com.kestrel.user.domain.ConnectedAccountStatus;
import com.kestrel.user.domain.UserConnectedAccountEntity;
import com.kestrel.user.domain.UserConnectedAccountRepository;
import com.kestrel.user.domain.UserEntity;
import com.kestrel.user.domain.UserRepository;
import com.kestrel.user.domain.UserRole;
import com.kestrel.user.domain.UserSettingsEntity;
import com.kestrel.user.domain.UserSettingsRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

/**
 * Dev-only seeder creating the demo user (with read-only mock connected account metadata)
 * and dev admin account. Never loaded in production.
 */
@Slf4j
@Component
@Profile("dev")
@Order(2)
@RequiredArgsConstructor
public class DevUserSeeder implements ApplicationRunner {

    private final KestrelProperties properties;
    private final UserRepository userRepository;
    private final UserSettingsRepository userSettingsRepository;
    private final UserConnectedAccountRepository connectedAccountRepository;
    private final PasswordEncoder passwordEncoder;

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        if (!properties.getDevSeed().isEnabled()) {
            return;
        }

        seedDemoUser();
        seedDevAdmin();
    }

    private void seedDemoUser() {
        String email = UserAccountService.normalizeEmail(properties.getDevSeed().getDemoUserEmail());
        String password = properties.getDevSeed().getDemoUserPassword();
        if (email.isEmpty() || password == null || password.isBlank()) {
            return;
        }
        if (userRepository.existsByEmailIgnoreCase(email)) {
            return;
        }

        UserEntity user = userRepository.save(UserEntity.builder()
                .email(email)
                .passwordHash(passwordEncoder.encode(password))
                .fullName("Sadik Dickson")
                .roleTitle("Senior Quantitative Analyst")
                .role(UserRole.USER)
                .enabled(true)
                .build());

        userSettingsRepository.save(UserSettingsEntity.builder()
                .userId(user.getId())
                .timezone("America/New_York (EST)")
                .baseCurrency("USD")
                .defaultTimeframe(Timeframe.H1)
                .confirmOrderTicket(true)
                .liveTickSimulation(true)
                .twoFactorEnabled(false)
                .sessionTimeoutMins(60)
                .notifyInApp(true)
                .notifyEmail(true)
                .notifySound(false)
                .notifyEconomicHigh(true)
                .language("English (US)")
                .build());

        connectedAccountRepository.saveAll(List.of(
                UserConnectedAccountEntity.builder()
                        .userId(user.getId())
                        .provider("Interactive Brokers")
                        .accountLabel("U8841290 (Institutional Margin)")
                        .status(ConnectedAccountStatus.CONNECTED)
                        .lastSync("2 mins ago")
                        .build(),
                UserConnectedAccountEntity.builder()
                        .userId(user.getId())
                        .provider("Coinbase Prime")
                        .accountLabel("Custody Vault #04")
                        .status(ConnectedAccountStatus.CONNECTED)
                        .lastSync("5 mins ago")
                        .build(),
                UserConnectedAccountEntity.builder()
                        .userId(user.getId())
                        .provider("OANDA FX Desk")
                        .accountLabel("FX Spot Feed")
                        .status(ConnectedAccountStatus.DISCONNECTED)
                        .lastSync("Nov 19, 2026")
                        .build()
        ));

        log.info("Seeded dev demo user {}", email);
    }

    private void seedDevAdmin() {
        String email = UserAccountService.normalizeEmail(properties.getDevSeed().getDemoAdminEmail());
        String password = properties.getDevSeed().getDemoAdminPassword();
        if (email.isEmpty() || password == null || password.isBlank()) {
            return;
        }
        if (userRepository.existsByEmailIgnoreCase(email)) {
            return;
        }

        UserEntity admin = userRepository.save(UserEntity.builder()
                .email(email)
                .passwordHash(passwordEncoder.encode(password))
                .fullName("Kestrel Dev Admin")
                .roleTitle("Platform Administrator")
                .role(UserRole.ADMIN)
                .enabled(true)
                .build());

        userSettingsRepository.save(UserSettingsEntity.builder()
                .userId(admin.getId())
                .twoFactorEnabled(false)
                .build());

        log.info("Seeded dev admin user {}", email);
    }
}
