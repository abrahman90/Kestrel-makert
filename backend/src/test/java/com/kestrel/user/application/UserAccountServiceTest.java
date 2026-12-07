package com.kestrel.user.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.AuthenticatedUser;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.common.security.SsrfUrlValidator;
import com.kestrel.common.util.Timeframe;
import com.kestrel.user.domain.UserConnectedAccountRepository;
import com.kestrel.user.domain.UserEntity;
import com.kestrel.user.domain.UserRepository;
import com.kestrel.user.domain.UserRole;
import com.kestrel.user.domain.UserSettingsEntity;
import com.kestrel.user.domain.UserSettingsRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class UserAccountServiceTest {

    @Mock
    private UserRepository userRepository;
    @Mock
    private UserSettingsRepository userSettingsRepository;
    @Mock
    private UserConnectedAccountRepository connectedAccountRepository;
    @Mock
    private AvatarStorage avatarStorage;

    private final PasswordEncoder passwordEncoder = new BCryptPasswordEncoder();
    private UserAccountService service;
    private UUID userAId;
    private UUID userBId;

    @BeforeEach
    void setUp() {
        service = new UserAccountService(
                userRepository,
                userSettingsRepository,
                connectedAccountRepository,
                new CurrentUser(),
                passwordEncoder,
                new SsrfUrlValidator(new KestrelProperties()),
                avatarStorage);
        userAId = UUID.randomUUID();
        userBId = UUID.randomUUID();
        authenticateAs(userAId, "usera@kestrel.test", "USER");
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void validatesTimezoneFormats() {
        assertThat(UserAccountService.isValidTimezone("UTC")).isTrue();
        assertThat(UserAccountService.isValidTimezone("America/New_York")).isTrue();
        assertThat(UserAccountService.isValidTimezone("America/New_York (EST)")).isTrue();
        assertThat(UserAccountService.isValidTimezone("Europe/London (GMT)")).isTrue();
        assertThat(UserAccountService.isValidTimezone("Asia/Tokyo (JST)")).isTrue();
        assertThat(UserAccountService.isValidTimezone("Mars/Phobos")).isFalse();
        assertThat(UserAccountService.isValidTimezone("INVALID")).isFalse();
    }

    @Test
    void forbidsReadingOrUpdatingAnotherUsersSettings() {
        assertThatThrownBy(() -> service.getSettings(userBId))
                .isInstanceOf(KestrelException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.FORBIDDEN);

        assertThatThrownBy(() -> service.updateSettings(
                userBId, "Hacker", null, null, null,
                "UTC", "USD", Timeframe.H1,
                true, true, false, 60,
                true, true, false, true, "English (US)"))
                .isInstanceOf(KestrelException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    void requiresCurrentPasswordToChangeEmail() {
        UserEntity user = UserEntity.builder()
                .id(userAId)
                .email("usera@kestrel.test")
                .passwordHash(passwordEncoder.encode("CorrectPass123"))
                .fullName("User A")
                .roleTitle("Analyst")
                .role(UserRole.USER)
                .enabled(true)
                .build();
        when(userRepository.findById(userAId)).thenReturn(Optional.of(user));

        // Missing password -> 401
        assertThatThrownBy(() -> service.updateProfile(userAId, null, "newemail@kestrel.test", null, null))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> {
                    KestrelException ke = (KestrelException) ex;
                    assertThat(ke.getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED);
                    assertThat(ke.getCode()).isEqualTo("CURRENT_PASSWORD_REQUIRED");
                });

        // Wrong password -> 401
        assertThatThrownBy(() -> service.updateProfile(userAId, null, "newemail@kestrel.test", "WrongPass123", null))
                .isInstanceOf(KestrelException.class)
                .extracting("code")
                .isEqualTo("CURRENT_PASSWORD_REQUIRED");

        // Correct password -> succeeds
        when(userRepository.existsByEmailIgnoreCase("newemail@kestrel.test")).thenReturn(false);
        when(userRepository.save(any(UserEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        UserAccountSnapshot updated = service.updateProfile(
                userAId, null, "NewEmail@Kestrel.Test", "CorrectPass123", null);
        assertThat(updated.email()).isEqualTo("newemail@kestrel.test");
    }

    @Test
    void rejectsEnablingTwoFactorViaSettingsPut() {
        when(userRepository.findById(userAId)).thenReturn(Optional.of(UserEntity.builder()
                .id(userAId)
                .email("usera@kestrel.test")
                .fullName("User A")
                .role(UserRole.USER)
                .enabled(true)
                .build()));
        when(userSettingsRepository.findById(userAId)).thenReturn(Optional.of(UserSettingsEntity.builder()
                .userId(userAId)
                .twoFactorEnabled(false)
                .build()));

        assertThatThrownBy(() -> service.updateSettings(
                userAId, "User A", "usera@kestrel.test", null, "Analyst",
                "America/New_York (EST)", "USD", Timeframe.H1,
                true, true, true, 60,
                true, true, false, true, "English (US)"))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> {
                    KestrelException ke = (KestrelException) ex;
                    assertThat(ke.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST);
                    assertThat(ke.getCode()).isEqualTo("TWO_FACTOR_READ_ONLY");
                });
    }

    @Test
    void rejectsInvalidTimezoneBaseCurrencyAndSessionTimeout() {
        assertThatThrownBy(() -> service.updateSettings(
                userAId, null, null, null, null,
                "Not/AZone", "USD", Timeframe.H1,
                true, true, false, 60,
                true, true, false, true, "English (US)"))
                .isInstanceOf(KestrelException.class)
                .extracting("code")
                .isEqualTo("INVALID_TIMEZONE");

        assertThatThrownBy(() -> service.updateSettings(
                userAId, null, null, null, null,
                "UTC", "BTC", Timeframe.H1,
                true, true, false, 60,
                true, true, false, true, "English (US)"))
                .isInstanceOf(KestrelException.class)
                .extracting("code")
                .isEqualTo("INVALID_BASE_CURRENCY");

        assertThatThrownBy(() -> service.updateSettings(
                userAId, null, null, null, null,
                "UTC", "USD", Timeframe.H1,
                true, true, false, 2,
                true, true, false, true, "English (US)"))
                .isInstanceOf(KestrelException.class)
                .extracting("code")
                .isEqualTo("INVALID_SESSION_TIMEOUT");
    }

    private void authenticateAs(UUID id, String email, String role) {
        AuthenticatedUser principal = new AuthenticatedUser(id, email, role);
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(principal, null, List.of()));
    }
}
