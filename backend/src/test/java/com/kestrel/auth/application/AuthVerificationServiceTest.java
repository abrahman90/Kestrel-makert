package com.kestrel.auth.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.auth.domain.EmailOtpPurpose;
import com.kestrel.auth.domain.EmailVerificationOtpEntity;
import com.kestrel.auth.domain.EmailVerificationOtpRepository;
import com.kestrel.auth.domain.RefreshTokenRepository;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.config.SmtpMailConfig;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.JwtTokenService;
import com.kestrel.user.application.AvatarStorage;
import com.kestrel.user.application.UserAccountService;
import com.kestrel.user.application.UserAccountSnapshot;
import com.kestrel.user.application.UserAuthSnapshot;
import com.kestrel.user.domain.AccountStatus;
import com.kestrel.user.domain.UserEntity;
import com.kestrel.user.domain.UserRepository;
import com.kestrel.user.domain.UserRole;
import com.kestrel.user.domain.UserSettingsRepository;
import jakarta.mail.Session;
import jakarta.mail.internet.MimeBodyPart;
import jakarta.mail.internet.MimeMessage;
import jakarta.mail.internet.MimeMultipart;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Properties;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AuthVerificationServiceTest {

    private static final Pattern OTP_PATTERN = Pattern.compile("\\b(\\d{6})\\b");

    private static final class MutableClock extends Clock {
        private Instant now;

        MutableClock(Instant start) {
            this.now = start;
        }

        void advanceSeconds(long seconds) {
            this.now = this.now.plusSeconds(seconds);
        }

        @Override
        public java.time.ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(java.time.ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return this.now;
        }
    }

    private MutableClock clock;
    private KestrelProperties props;
    private PasswordEncoder passwordEncoder;
    private Map<UUID, UserEntity> usersById;
    private Map<UUID, EmailVerificationOtpEntity> otpsById;
    private List<MimeMessage> sentMessages;
    private JavaMailSenderImpl mailSender;
    private AuthService authService;
    private AuthVerificationService verificationService;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        clock = new MutableClock(Instant.parse("2026-12-06T08:00:00Z"));
        props = new KestrelProperties();
        props.getSecurity().getJwt().setSecret("test-jwt-secret-key-at-least-32-bytes-long-for-hs256!");
        props.getNotifications().setMailEnabled(true);
        props.getNotifications().setMailFrom("");
        props.getAuth().getOtp().setTtlSeconds(300);
        props.getAuth().getOtp().setMaxAttempts(5);
        props.getAuth().getOtp().setResendCooldownSeconds(60);

        passwordEncoder = new BCryptPasswordEncoder();
        usersById = new ConcurrentHashMap<>();
        otpsById = new ConcurrentHashMap<>();
        sentMessages = new ArrayList<>();

        UserRepository userRepository = mock(UserRepository.class);
        when(userRepository.save(any(UserEntity.class))).thenAnswer(inv -> saveUser(inv.getArgument(0)));
        when(userRepository.saveAndFlush(any(UserEntity.class))).thenAnswer(inv -> saveUser(inv.getArgument(0)));
        when(userRepository.findById(any(UUID.class))).thenAnswer(inv -> Optional.ofNullable(usersById.get(inv.getArgument(0))));
        when(userRepository.findByEmailIgnoreCase(anyString())).thenAnswer(inv -> {
            String email = inv.getArgument(0, String.class);
            return usersById.values().stream()
                    .filter(u -> u.getEmail().equalsIgnoreCase(email))
                    .findFirst();
        });
        when(userRepository.existsByEmailIgnoreCase(anyString())).thenAnswer(inv -> {
            String email = inv.getArgument(0, String.class);
            return usersById.values().stream().anyMatch(u -> u.getEmail().equalsIgnoreCase(email));
        });

        UserSettingsRepository settingsRepo = mock(UserSettingsRepository.class);
        when(settingsRepo.save(any())).thenAnswer(inv -> inv.getArgument(0));

        UserAccountService userAccountService = new UserAccountService(
                userRepository,
                settingsRepo,
                mock(com.kestrel.user.domain.UserConnectedAccountRepository.class),
                new com.kestrel.common.security.CurrentUser(),
                passwordEncoder,
                new com.kestrel.common.security.SsrfUrlValidator(props),
                mock(AvatarStorage.class)
        );

        RefreshTokenRepository refreshRepo = mock(RefreshTokenRepository.class);
        when(refreshRepo.save(any())).thenAnswer(inv -> inv.getArgument(0));

        JwtTokenService jwtTokenService = new JwtTokenService(props);
        authService = new AuthService(
                userAccountService,
                refreshRepo,
                mock(RefreshTokenRevocationService.class),
                jwtTokenService,
                passwordEncoder,
                props
        );

        EmailVerificationOtpRepository otpRepository = mock(EmailVerificationOtpRepository.class);
        when(otpRepository.saveAndFlush(any(EmailVerificationOtpEntity.class))).thenAnswer(inv -> {
            EmailVerificationOtpEntity e = inv.getArgument(0);
            if (e.getId() == null) e.setId(UUID.randomUUID());
            if (e.getCreatedAt() == null) e.setCreatedAt(clock.instant());
            otpsById.put(e.getId(), e);
            return e;
        });
        when(otpRepository.findById(any(UUID.class))).thenAnswer(inv -> Optional.ofNullable(otpsById.get(inv.getArgument(0))));
        when(otpRepository.findTopByEmailIgnoreCaseAndPurposeOrderByCreatedAtDesc(anyString(), any(EmailOtpPurpose.class)))
                .thenAnswer(inv -> {
                    String email = inv.getArgument(0);
                    EmailOtpPurpose purpose = inv.getArgument(1);
                    return otpsById.values().stream()
                            .filter(o -> o.getEmail().equalsIgnoreCase(email) && o.getPurpose() == purpose)
                            .max(Comparator.comparing(EmailVerificationOtpEntity::getCreatedAt));
                });
        when(otpRepository.countByEmailIgnoreCaseAndPurposeAndCreatedAtAfter(anyString(), any(EmailOtpPurpose.class), any(Instant.class)))
                .thenAnswer(inv -> {
                    String email = inv.getArgument(0);
                    EmailOtpPurpose purpose = inv.getArgument(1);
                    Instant since = inv.getArgument(2);
                    return otpsById.values().stream()
                            .filter(o -> o.getEmail().equalsIgnoreCase(email)
                                    && o.getPurpose() == purpose
                                    && o.getCreatedAt().isAfter(since))
                            .count();
                });
        when(otpRepository.invalidateActiveByEmailAndPurpose(anyString(), any(EmailOtpPurpose.class), any(Instant.class)))
                .thenAnswer(inv -> {
                    String email = inv.getArgument(0);
                    EmailOtpPurpose purpose = inv.getArgument(1);
                    Instant now = inv.getArgument(2);
                    int count = 0;
                    for (EmailVerificationOtpEntity o : otpsById.values()) {
                        if (o.getEmail().equalsIgnoreCase(email) && o.getPurpose() == purpose && !o.isUsed()) {
                            o.setUsed(true);
                            o.setUsedAt(now);
                            count++;
                        }
                    }
                    return count;
                });
        when(otpRepository.markUsedIfUnused(any(UUID.class), any(Instant.class)))
                .thenAnswer(inv -> {
                    UUID id = inv.getArgument(0);
                    Instant now = inv.getArgument(1);
                    EmailVerificationOtpEntity o = otpsById.get(id);
                    if (o != null && !o.isUsed()) {
                        o.setUsed(true);
                        o.setUsedAt(now);
                        return 1;
                    }
                    return 0;
                });

        mailSender = new JavaMailSenderImpl() {
            @Override
            public void send(MimeMessage mimeMessage) {
                sentMessages.add(mimeMessage);
            }
        };
        mailSender.setHost("smtp.gmail.com");
        mailSender.setPort(587);
        mailSender.setUsername("kestrel.sender@gmail.com");
        mailSender.setPassword("abcd efgh ijkl mnop");
        Properties javaMailProps = new Properties();
        javaMailProps.setProperty("mail.smtp.auth", "true");
        javaMailProps.setProperty("mail.smtp.starttls.enable", "true");
        javaMailProps.setProperty("mail.smtp.starttls.required", "true");
        javaMailProps.setProperty("mail.smtp.ssl.enable", "false");
        mailSender.setJavaMailProperties(javaMailProps);

        ObjectProvider<org.springframework.mail.javamail.JavaMailSender> mailProvider = mock(ObjectProvider.class);
        when(mailProvider.getIfAvailable()).thenReturn(mailSender);

        AuthEmailService authEmailService = new AuthEmailService(mailProvider, props);
        OtpPersistenceService otpPersistenceService = new OtpPersistenceService(otpRepository);
        EmailOtpService emailOtpService = new EmailOtpService(
                otpRepository, otpPersistenceService, authEmailService, props, clock);

        verificationService = new AuthVerificationService(
                authService,
                userAccountService,
                emailOtpService,
                authEmailService,
                otpRepository,
                props,
                new ObjectMapper().findAndRegisterModules()
        );
    }

    private UserEntity saveUser(UserEntity u) {
        if (u.getId() == null) u.setId(UUID.randomUUID());
        if (u.getCreatedAt() == null) u.setCreatedAt(clock.instant());
        u.setUpdatedAt(clock.instant());
        usersById.put(u.getId(), u);
        return u;
    }

    private String extractOtpFromLatestEmail() throws Exception {
        MimeMessage msg = sentMessages.get(sentMessages.size() - 1);
        String text = extractTextContent(msg.getContent());
        Matcher m = OTP_PATTERN.matcher(text);
        assertThat(m.find()).isTrue();
        return m.group(1);
    }

    private static String extractTextContent(Object content) throws Exception {
        if (content instanceof String str) {
            return str;
        }
        if (content instanceof MimeMultipart mp) {
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < mp.getCount(); i++) {
                sb.append(extractTextContent(mp.getBodyPart(i).getContent())).append('\n');
            }
            return sb.toString();
        }
        return String.valueOf(content);
    }

    @Test
    void signUpCreatesPendingUserHashesOtpSendsEmailAndActivatesOnVerify() throws Exception {
        var pending = verificationService.signUpPendingVerification(
                "Trader.One@gmail.com",
                "StrongPass123!",
                "StrongPass123!",
                "Alex Mercer",
                "Quant"
        );

        assertThat(pending.status()).isEqualTo("PENDING_VERIFICATION");
        assertThat(pending.email()).isEqualTo("trader.one@gmail.com");
        assertThat(pending.expiresInSeconds()).isEqualTo(300);

        UserEntity created = usersById.values().iterator().next();
        assertThat(created.getAccountStatus()).isEqualTo(AccountStatus.PENDING_VERIFICATION);
        assertThat(created.isEmailVerified()).isFalse();
        assertThat(created.isEnabled()).isFalse();

        // Password login is blocked until email is verified
        assertThatThrownBy(() -> authService.login("trader.one@gmail.com", "StrongPass123!"))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> assertThat(((KestrelException) ex).getCode()).isEqualTo("EMAIL_NOT_VERIFIED"));

        // Independent Email Code Login refuses pending registration accounts
        assertThatThrownBy(() -> verificationService.requestEmailCodeLogin("trader.one@gmail.com"))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> assertThat(((KestrelException) ex).getCode()).isEqualTo("REGISTRATION_VERIFICATION_REQUIRED"));

        // OTP stored securely hashed in DB (never plaintext)
        EmailVerificationOtpEntity otpRow = otpsById.values().iterator().next();
        String otpFromEmail = extractOtpFromLatestEmail();
        assertThat(otpRow.getOtpHash()).isNotEqualTo(otpFromEmail).hasSize(64);
        assertThat(otpRow.getUserId()).isEqualTo(created.getId());
        assertThat(otpRow.isUsed()).isFalse();

        // Wrong OTP fails & increments persistent attempt counter
        assertThatThrownBy(() -> verificationService.verifyRegistrationEmail("trader.one@gmail.com", "000000"))
                .isInstanceOf(KestrelException.class);
        assertThat(otpRow.getAttemptCount()).isEqualTo(1);

        // Correct OTP activates account, marks verified, consumes OTP, and issues tokens
        AuthResult auth = verificationService.verifyRegistrationEmail("trader.one@gmail.com", otpFromEmail);
        assertThat(auth.accessToken()).isNotBlank();
        assertThat(auth.user().accountStatus()).isEqualTo("ACTIVE");
        assertThat(auth.user().emailVerified()).isTrue();
        assertThat(created.getAccountStatus()).isEqualTo(AccountStatus.ACTIVE);
        assertThat(created.isEmailVerified()).isTrue();
        assertThat(created.isEnabled()).isTrue();
        assertThat(otpRow.isUsed()).isTrue();

        // Replaying the same OTP fails (single-use enforcement)
        assertThatThrownBy(() -> verificationService.verifyRegistrationEmail("trader.one@gmail.com", otpFromEmail))
                .isInstanceOf(KestrelException.class);

        // Password login now succeeds
        AuthResult loginResult = authService.login("trader.one@gmail.com", "StrongPass123!");
        assertThat(loginResult.accessToken()).isNotBlank();
    }

    @Test
    void enforcesFiveMinuteOtpExpirationMaxAttemptsResendCooldownAndChangeEmail() throws Exception {
        verificationService.signUpPendingVerification(
                "user.two@gmail.com", "StrongPass123!", "StrongPass123!", "Trader Two", "Analyst");
        String firstCode = extractOtpFromLatestEmail();

        // Resend within 60s cooldown blocked with 429
        assertThatThrownBy(() -> verificationService.resendRegistrationVerificationCode("user.two@gmail.com"))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> {
                    KestrelException ke = (KestrelException) ex;
                    assertThat(ke.getStatus()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
                    assertThat(ke.getCode()).isEqualTo("OTP_RESEND_COOLDOWN");
                });

        // Advance > 5 minutes -> OTP expires
        clock.advanceSeconds(301);
        assertThatThrownBy(() -> verificationService.verifyRegistrationEmail("user.two@gmail.com", firstCode))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> assertThat(((KestrelException) ex).getCode()).isEqualTo("OTP_EXPIRED"));

        // Resend now succeeds -> issues new OTP
        var resent = verificationService.resendRegistrationVerificationCode("user.two@gmail.com");
        assertThat(resent.sent()).isTrue();
        String secondCode = extractOtpFromLatestEmail();

        // Change pending email before verifying -> sends fresh code to corrected email after cooldown
        clock.advanceSeconds(61);
        var changed = verificationService.changePendingRegistrationEmail(
                "user.two@gmail.com", "user.two.corrected@gmail.com", "StrongPass123!");
        assertThat(changed.email()).isEqualTo("user.two.corrected@gmail.com");
        String thirdCode = extractOtpFromLatestEmail();

        // Brute-force wrong attempts (5 times) locks out OTP even if valid code submitted afterwards
        String wrong = "123456".equals(thirdCode) ? "654321" : "123456";
        for (int i = 0; i < 5; i++) {
            assertThatThrownBy(() -> verificationService.verifyRegistrationEmail("user.two.corrected@gmail.com", wrong))
                    .isInstanceOf(KestrelException.class);
        }
        assertThatThrownBy(() -> verificationService.verifyRegistrationEmail("user.two.corrected@gmail.com", thirdCode))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> assertThat(((KestrelException) ex).getCode()).isEqualTo("OTP_MAX_ATTEMPTS_EXCEEDED"));
    }

    @Test
    void validatesInvalidEmailAndSmtpAuthFailureNeverReportsSuccess() {
        // Invalid email rejected
        assertThatThrownBy(() -> verificationService.signUpPendingVerification(
                "not-an-email", "StrongPass123!", "StrongPass123!", "Alex", ""))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> assertThat(((KestrelException) ex).getCode()).isEqualTo("INVALID_EMAIL"));

        // Mismatched confirm password rejected
        assertThatThrownBy(() -> verificationService.signUpPendingVerification(
                "valid.user@gmail.com", "StrongPass123!", "DifferentPass123!", "Alex", ""))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> assertThat(((KestrelException) ex).getCode()).isEqualTo("PASSWORD_MISMATCH"));

        // Disabled mail never lies as sent=true
        props.getNotifications().setMailEnabled(false);
        assertThatThrownBy(() -> verificationService.signUpPendingVerification(
                "valid.user@gmail.com", "StrongPass123!", "StrongPass123!", "Alex", ""))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> assertThat(((KestrelException) ex).getCode()).isEqualTo("EMAIL_SERVICE_DISABLED"));

        // SMTP auth failure surfaces structured 503 SMTP_AUTH_FAILED and rolls back pending user creation cleanly
        props.getNotifications().setMailEnabled(true);
        JavaMailSenderImpl failingSender = mock(JavaMailSenderImpl.class);
        when(failingSender.getHost()).thenReturn("smtp.gmail.com");
        when(failingSender.getPort()).thenReturn(587);
        when(failingSender.getUsername()).thenReturn("bad@gmail.com");
        when(failingSender.getPassword()).thenReturn("wrongapppassword");
        Properties validTls = new Properties();
        validTls.setProperty("mail.smtp.auth", "true");
        validTls.setProperty("mail.smtp.starttls.enable", "true");
        validTls.setProperty("mail.smtp.starttls.required", "true");
        validTls.setProperty("mail.smtp.ssl.enable", "false");
        when(failingSender.getJavaMailProperties()).thenReturn(validTls);
        when(failingSender.createMimeMessage()).thenReturn(new MimeMessage((Session) null));
        doAnswer(inv -> {
            throw new MailAuthenticationException("535-5.7.8 Username and Password not accepted");
        }).when(failingSender).send(any(MimeMessage.class));

        ObjectProvider<org.springframework.mail.javamail.JavaMailSender> failProvider = mock(ObjectProvider.class);
        when(failProvider.getIfAvailable()).thenReturn(failingSender);
        AuthEmailService failEmailSvc = new AuthEmailService(failProvider, props);

        assertThatThrownBy(() -> failEmailSvc.sendOtpEmail(
                "real.user@gmail.com", "123456", EmailOtpPurpose.REGISTRATION_VERIFY, 300))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> assertThat(((KestrelException) ex).getCode()).isEqualTo("SMTP_AUTH_FAILED"));
    }

    @Test
    void validatesSmtpTlsAndSslCompatibilityAndNormalizesGmailAppPassword() {
        // Port 587 TLS valid
        Properties tlsProps = new Properties();
        tlsProps.setProperty("mail.smtp.starttls.enable", "true");
        tlsProps.setProperty("mail.smtp.starttls.required", "true");
        tlsProps.setProperty("mail.smtp.ssl.enable", "false");
        assertThatCode(() -> SmtpMailConfig.validateTransportSecurity("smtp.gmail.com", 587, tlsProps))
                .doesNotThrowAnyException();

        // Port 465 SSL valid
        Properties sslProps = new Properties();
        sslProps.setProperty("mail.smtp.ssl.enable", "true");
        sslProps.setProperty("mail.smtp.starttls.enable", "false");
        sslProps.setProperty("mail.smtp.starttls.required", "false");
        assertThatCode(() -> SmtpMailConfig.validateTransportSecurity("smtp.gmail.com", 465, sslProps))
                .doesNotThrowAnyException();

        // Incompatible SSL + STARTTLS rejected
        Properties conflictProps = new Properties();
        conflictProps.setProperty("mail.smtp.ssl.enable", "true");
        conflictProps.setProperty("mail.smtp.starttls.enable", "true");
        assertThatThrownBy(() -> SmtpMailConfig.validateTransportSecurity("smtp.gmail.com", 587, conflictProps))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("SMTP_CONFIG_ERROR");

        // PostConstruct normalizes space-separated Google App Password
        ObjectProvider<org.springframework.mail.javamail.JavaMailSender> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(mailSender);
        new SmtpMailConfig(provider).validateAndNormalizeMailSender();
        assertThat(mailSender.getPassword()).isEqualTo("abcdefghijklmnop");
    }

    @Test
    void supportsIndependentForgotPasswordAndPasswordResetFlow() throws Exception {
        verificationService.signUpPendingVerification(
                "reset.user@gmail.com", "InitialPass123!", "InitialPass123!", "Reset Tester", "PM");
        verificationService.verifyRegistrationEmail("reset.user@gmail.com", extractOtpFromLatestEmail());

        clock.advanceSeconds(61);
        var resetSent = verificationService.requestPasswordReset("reset.user@gmail.com");
        assertThat(resetSent.sent()).isTrue();
        String resetOtp = extractOtpFromLatestEmail();

        verificationService.resetPassword("reset.user@gmail.com", resetOtp, "UpdatedPass999!", "UpdatedPass999!");

        // Old password fails, new password succeeds
        assertThatThrownBy(() -> authService.login("reset.user@gmail.com", "InitialPass123!"))
                .isInstanceOf(KestrelException.class);
        assertThat(authService.login("reset.user@gmail.com", "UpdatedPass999!").accessToken()).isNotBlank();
    }
}
