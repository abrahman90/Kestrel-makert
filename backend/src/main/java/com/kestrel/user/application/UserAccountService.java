package com.kestrel.user.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.common.security.SsrfUrlValidator;
import com.kestrel.common.security.UserActiveChecker;
import com.kestrel.common.util.Timeframe;
import com.kestrel.common.util.UserPlan;
import com.kestrel.user.domain.AccountStatus;
import com.kestrel.user.domain.UserConnectedAccountEntity;
import com.kestrel.user.domain.UserConnectedAccountRepository;
import com.kestrel.user.domain.UserEntity;
import com.kestrel.user.domain.UserRepository;
import com.kestrel.user.domain.UserRole;
import com.kestrel.user.domain.UserSettingsEntity;
import com.kestrel.user.domain.UserSettingsRepository;
import jakarta.persistence.criteria.Predicate;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

@Service
public class UserAccountService implements UserActiveChecker {

    private static final Set<String> ALLOWED_BASE_CURRENCIES = Set.of("USD", "EUR", "GBP", "JPY");
    private static final Set<String> ALLOWED_LANGUAGES = Set.of(
            "English (US)", "English (UK)", "Deutsch", "Français", "日本語"
    );
    private static final Set<String> AVAILABLE_ZONE_IDS = ZoneId.getAvailableZoneIds();
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    private final UserRepository userRepository;
    private final UserSettingsRepository userSettingsRepository;
    private final UserConnectedAccountRepository connectedAccountRepository;
    private final CurrentUser currentUser;
    private final PasswordEncoder passwordEncoder;
    private final SsrfUrlValidator ssrfUrlValidator;
    private final AvatarStorage avatarStorage;
    private final KestrelProperties properties;

    private record CachedPlan(UserPlan plan, long expiresAtMs) {
    }

    private final java.util.concurrent.ConcurrentMap<UUID, CachedPlan> planCache =
            new java.util.concurrent.ConcurrentHashMap<>();

    @Autowired
    public UserAccountService(
            UserRepository userRepository,
            UserSettingsRepository userSettingsRepository,
            UserConnectedAccountRepository connectedAccountRepository,
            CurrentUser currentUser,
            PasswordEncoder passwordEncoder,
            SsrfUrlValidator ssrfUrlValidator,
            AvatarStorage avatarStorage,
            ObjectProvider<KestrelProperties> propertiesProvider) {
        this.userRepository = userRepository;
        this.userSettingsRepository = userSettingsRepository;
        this.connectedAccountRepository = connectedAccountRepository;
        this.currentUser = currentUser;
        this.passwordEncoder = passwordEncoder;
        this.ssrfUrlValidator = ssrfUrlValidator;
        this.avatarStorage = avatarStorage;
        this.properties = propertiesProvider != null
                ? propertiesProvider.getIfAvailable(KestrelProperties::new)
                : new KestrelProperties();
    }

    public UserAccountService(
            UserRepository userRepository,
            UserSettingsRepository userSettingsRepository,
            UserConnectedAccountRepository connectedAccountRepository,
            CurrentUser currentUser,
            PasswordEncoder passwordEncoder,
            SsrfUrlValidator ssrfUrlValidator,
            AvatarStorage avatarStorage) {
        this(userRepository, userSettingsRepository, connectedAccountRepository, currentUser,
                passwordEncoder, ssrfUrlValidator, avatarStorage, null);
    }

    @Transactional(readOnly = true)
    public UserPlan resolvePlan(UUID userId) {
        if (userId == null) {
            return UserPlan.FREE;
        }
        long nowMs = System.currentTimeMillis();
        CachedPlan cached = planCache.get(userId);
        if (cached != null && nowMs < cached.expiresAtMs()) {
            return cached.plan();
        }
        UserPlan plan = userRepository.findById(userId)
                .map(u -> u.getPlanTier() != null ? u.getPlanTier() : UserPlan.FREE)
                .orElse(UserPlan.FREE);
        planCache.put(userId, new CachedPlan(plan, nowMs + 60_000L));
        return plan;
    }

    @Transactional(readOnly = true)
    public int resolveMaxHistoryBars(UUID userId) {
        return properties.getPlans().maxHistoryBarsFor(resolvePlan(userId));
    }

    public record UserPageView(
            List<UserAccountSnapshot> items,
            int page,
            int size,
            long totalElements,
            int totalPages
    ) {
    }

    public record AdminUserUpdateResult(
            UserAccountSnapshot user,
            boolean wasDisabled
    ) {
    }

    public record UserCountsView(
            long totalUsers,
            long enabledUsers,
            long enabledAdmins
    ) {
    }

    @Transactional(readOnly = true)
    public UserPageView listUsersForAdmin(String q, String rawRole, Boolean enabled, int page, int size) {
        int safePage = Math.max(0, page);
        int safeSize = Math.min(Math.max(1, size), 100);

        UserRole parsedRole = null;
        if (rawRole != null && !rawRole.isBlank()) {
            try {
                parsedRole = UserRole.valueOf(rawRole.trim().toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException ex) {
                throw KestrelException.badRequest("INVALID_ROLE", "Role must be USER or ADMIN");
            }
        }
        final UserRole roleFilter = parsedRole;
        final String queryFilter = (q == null || q.isBlank()) ? null : "%" + q.trim().toLowerCase(Locale.ROOT) + "%";

        Specification<UserEntity> spec = (root, query, cb) -> {
            List<Predicate> predicates = new ArrayList<>();
            if (queryFilter != null) {
                predicates.add(cb.or(
                        cb.like(cb.lower(root.get("email")), queryFilter),
                        cb.like(cb.lower(root.get("fullName")), queryFilter)
                ));
            }
            if (roleFilter != null) {
                predicates.add(cb.equal(root.get("role"), roleFilter));
            }
            if (enabled != null) {
                predicates.add(cb.equal(root.get("enabled"), enabled));
            }
            return cb.and(predicates.toArray(new Predicate[0]));
        };

        Page<UserEntity> result = userRepository.findAll(
                spec, PageRequest.of(safePage, safeSize, Sort.by(Sort.Direction.DESC, "createdAt")));
        return new UserPageView(
                result.getContent().stream().map(this::toSnapshot).toList(),
                result.getNumber(),
                result.getSize(),
                result.getTotalElements(),
                result.getTotalPages()
        );
    }

    @Transactional(readOnly = true)
    public UserAccountSnapshot getUserForAdmin(UUID userId) {
        return toSnapshot(requireUser(userId));
    }

    @Transactional
    public AdminUserUpdateResult updateUserForAdmin(
            UUID actorAdminId,
            UUID targetUserId,
            Boolean enabled,
            String rawRole) {
        UserEntity target = requireUser(targetUserId);

        UserRole newRole = target.getRole();
        if (rawRole != null && !rawRole.isBlank()) {
            try {
                newRole = UserRole.valueOf(rawRole.trim().toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException ex) {
                throw KestrelException.badRequest("INVALID_ROLE", "Role must be USER or ADMIN");
            }
        }
        boolean newEnabled = enabled != null ? enabled : target.isEnabled();

        // Safeguard 1: an admin cannot disable or demote themselves
        if (actorAdminId.equals(targetUserId)) {
            if (!newEnabled) {
                throw KestrelException.badRequest(
                        "ADMIN_SELF_MODIFICATION_FORBIDDEN", "An admin cannot disable their own account");
            }
            if (target.getRole() == UserRole.ADMIN && newRole != UserRole.ADMIN) {
                throw KestrelException.badRequest(
                        "ADMIN_SELF_MODIFICATION_FORBIDDEN", "An admin cannot demote their own role");
            }
        }

        // Safeguard 2: the last remaining enabled admin can never be disabled or demoted
        boolean removingEnabledAdmin = target.getRole() == UserRole.ADMIN && target.isEnabled()
                && (!newEnabled || newRole != UserRole.ADMIN);
        if (removingEnabledAdmin && userRepository.countByRoleAndEnabledTrue(UserRole.ADMIN) <= 1) {
            throw KestrelException.badRequest(
                    "LAST_ADMIN_PROTECTED", "Cannot disable or demote the last remaining enabled administrator");
        }

        boolean wasDisabled = target.isEnabled() && !newEnabled;
        target.setEnabled(newEnabled);
        target.setRole(newRole);
        target.setAccountStatus(newEnabled
                ? (target.isEmailVerified() ? AccountStatus.ACTIVE : AccountStatus.PENDING_VERIFICATION)
                : AccountStatus.DISABLED);
        UserEntity saved = userRepository.saveAndFlush(target);
        return new AdminUserUpdateResult(toSnapshot(saved), wasDisabled);
    }

    @Transactional(readOnly = true)
    public UserCountsView countUsersForAdmin() {
        return new UserCountsView(
                userRepository.count(),
                userRepository.countByEnabledTrue(),
                userRepository.countByRoleAndEnabledTrue(UserRole.ADMIN)
        );
    }

    @Override
    @Transactional(readOnly = true)
    public boolean isUserEnabled(UUID userId) {
        return userRepository.findById(userId)
                .map(u -> u.isEnabled() && u.getAccountStatus() == AccountStatus.ACTIVE)
                .orElse(false);
    }

    /**
     * Cross-module read-only lookup used by the notification dispatcher.
     * Never exposes credentials or logs webhook URLs/secrets.
     */
    @Transactional(readOnly = true)
    public Optional<UserNotificationTarget> findNotificationTarget(UUID userId) {
        return userRepository.findById(userId).map(user -> {
            UserSettingsEntity settings = userSettingsRepository.findById(userId)
                    .orElseGet(() -> UserSettingsEntity.builder().userId(userId).build());
            return new UserNotificationTarget(
                    user.getId(),
                    user.getEmail(),
                    user.isEnabled(),
                    settings.isNotifyInApp(),
                    settings.isNotifyEmail(),
                    settings.getWebhookUrl(),
                    settings.getWebhookSecret(),
                    settings.getTimezone()
            );
        });
    }

    @Transactional
    public UserAccountSnapshot createUserAccount(
            String rawEmail,
            String passwordHash,
            String fullName,
            String roleTitle,
            String roleName) {
        String normalizedEmail = normalizeEmail(rawEmail);
        if (userRepository.existsByEmailIgnoreCase(normalizedEmail)) {
            throw KestrelException.conflict("EMAIL_ALREADY_EXISTS", "An account with this email already exists");
        }

        UserRole role = UserRole.valueOf(roleName.toUpperCase(Locale.ROOT));
        UserEntity user = userRepository.save(UserEntity.builder()
                .email(normalizedEmail)
                .passwordHash(passwordHash)
                .fullName(fullName.trim())
                .roleTitle(roleTitle == null ? "" : roleTitle.trim())
                .role(role)
                .enabled(true)
                .accountStatus(AccountStatus.ACTIVE)
                .emailVerified(true)
                .emailVerifiedAt(java.time.Instant.now())
                .build());

        userSettingsRepository.save(UserSettingsEntity.builder()
                .userId(user.getId())
                .twoFactorEnabled(false)
                .build());

        return toSnapshot(user);
    }

    /**
     * Creates a new account in {@link AccountStatus#PENDING_VERIFICATION} for the email-OTP sign-up flow,
     * or updates an existing unverified {@code PENDING_VERIFICATION} signup for the same email.
     */
    @Transactional
    public UserAccountSnapshot createOrRefreshPendingUserAccount(
            String rawEmail,
            String passwordHash,
            String fullName,
            String roleTitle) {
        String normalizedEmail = normalizeEmail(rawEmail);
        Optional<UserEntity> existingOpt = userRepository.findByEmailIgnoreCase(normalizedEmail);
        if (existingOpt.isPresent()) {
            UserEntity existing = existingOpt.get();
            if (existing.getAccountStatus() != AccountStatus.PENDING_VERIFICATION) {
                throw KestrelException.conflict("EMAIL_ALREADY_EXISTS", "An account with this email already exists");
            }
            existing.setPasswordHash(passwordHash);
            existing.setFullName(fullName.trim());
            existing.setRoleTitle(roleTitle == null ? "" : roleTitle.trim());
            existing.setEnabled(false);
            existing.setEmailVerified(false);
            existing.setEmailVerifiedAt(null);
            return toSnapshot(userRepository.saveAndFlush(existing));
        }

        UserEntity user = userRepository.save(UserEntity.builder()
                .email(normalizedEmail)
                .passwordHash(passwordHash)
                .fullName(fullName.trim())
                .roleTitle(roleTitle == null ? "" : roleTitle.trim())
                .role(UserRole.USER)
                .enabled(false)
                .accountStatus(AccountStatus.PENDING_VERIFICATION)
                .emailVerified(false)
                .emailVerifiedAt(null)
                .build());

        userSettingsRepository.save(UserSettingsEntity.builder()
                .userId(user.getId())
                .twoFactorEnabled(false)
                .build());

        return toSnapshot(user);
    }

    /**
     * Activates a {@link AccountStatus#PENDING_VERIFICATION} account once email ownership has been proven.
     */
    @Transactional
    public UserAccountSnapshot activateVerifiedUser(UUID userId) {
        UserEntity user = requireUser(userId);
        if (user.getAccountStatus() == AccountStatus.DISABLED) {
            throw KestrelException.unauthorized("ACCOUNT_DISABLED", "This account has been disabled");
        }
        user.setAccountStatus(AccountStatus.ACTIVE);
        user.setEmailVerified(true);
        if (user.getEmailVerifiedAt() == null) {
            user.setEmailVerifiedAt(java.time.Instant.now());
        }
        user.setEnabled(true);
        return toSnapshot(userRepository.saveAndFlush(user));
    }

    /**
     * Updates the email address of an unverified {@link AccountStatus#PENDING_VERIFICATION} account
     * after verifying its registration password.
     */
    @Transactional
    public UserAccountSnapshot changePendingUserEmail(UUID userId, String newRawEmail, String rawPassword) {
        UserEntity user = requireUser(userId);
        if (user.getAccountStatus() != AccountStatus.PENDING_VERIFICATION) {
            throw KestrelException.badRequest("ACCOUNT_ALREADY_VERIFIED", "Only pending accounts can change email here");
        }
        if (rawPassword == null || rawPassword.isBlank() || !passwordEncoder.matches(rawPassword, user.getPasswordHash())) {
            throw KestrelException.unauthorized("INVALID_CREDENTIALS", "Incorrect password for pending registration");
        }
        String normalizedNew = normalizeEmail(newRawEmail);
        if (!normalizedNew.equalsIgnoreCase(user.getEmail())
                && userRepository.existsByEmailIgnoreCase(normalizedNew)) {
            throw KestrelException.conflict("EMAIL_ALREADY_EXISTS", "An account with this email already exists");
        }
        user.setEmail(normalizedNew);
        return toSnapshot(userRepository.saveAndFlush(user));
    }

    @Transactional
    public void updatePasswordById(UUID userId, String encodedPassword) {
        UserEntity user = requireUser(userId);
        user.setPasswordHash(encodedPassword);
        userRepository.saveAndFlush(user);
    }

    @Transactional(readOnly = true)
    public Optional<UserAuthSnapshot> findAuthByEmail(String rawEmail) {
        String normalizedEmail = normalizeEmail(rawEmail);
        return userRepository.findByEmailIgnoreCase(normalizedEmail)
                .map(this::toAuthSnapshot);
    }

    @Transactional(readOnly = true)
    public Optional<UserAccountSnapshot> findById(UUID userId) {
        return userRepository.findById(userId).map(this::toSnapshot);
    }

    @Transactional(readOnly = true)
    public UserAccountSnapshot getProfile(UUID targetUserId) {
        currentUser.requireOwnership(targetUserId);
        UserEntity user = requireUser(targetUserId);
        return toSnapshot(user);
    }

    @Transactional
    public UserAccountSnapshot updateProfile(
            UUID targetUserId,
            String fullName,
            String email,
            String currentPassword,
            String roleTitle) {
        currentUser.requireOwnership(targetUserId);
        UserEntity user = requireUser(targetUserId);

        if (fullName != null) {
            String trimmed = fullName.trim();
            if (trimmed.isEmpty()) {
                throw KestrelException.badRequest("INVALID_FULL_NAME", "Full name must not be blank");
            }
            user.setFullName(trimmed);
        }

        if (email != null) {
            String normalized = normalizeEmail(email);
            if (!normalized.equalsIgnoreCase(user.getEmail())) {
                verifyCurrentPasswordForEmailChange(currentPassword, user.getPasswordHash());
                if (userRepository.existsByEmailIgnoreCase(normalized)) {
                    throw KestrelException.conflict("EMAIL_ALREADY_EXISTS", "An account with this email already exists");
                }
                user.setEmail(normalized);
            }
        }

        if (roleTitle != null) {
            user.setRoleTitle(roleTitle.trim());
        }

        return toSnapshot(userRepository.save(user));
    }

    @Transactional(readOnly = true)
    public UserSettingsView getSettings(UUID targetUserId) {
        currentUser.requireOwnership(targetUserId);
        UserEntity user = requireUser(targetUserId);
        UserSettingsEntity settings = userSettingsRepository.findById(targetUserId)
                .orElseGet(() -> UserSettingsEntity.builder().userId(targetUserId).build());
        List<UserConnectedAccountEntity> accounts =
                connectedAccountRepository.findByUserIdOrderByCreatedAtAsc(targetUserId);
        return toSettingsView(user, settings, accounts);
    }

    @Transactional
    public UserSettingsView updateSettings(
            UUID targetUserId,
            String fullName,
            String email,
            String currentPassword,
            String roleTitle,
            String timezone,
            String baseCurrency,
            Timeframe defaultTimeframe,
            boolean confirmOrderTicket,
            boolean liveTickSimulation,
            Boolean twoFactorEnabled,
            int sessionTimeoutMins,
            boolean notifyInApp,
            boolean notifyEmail,
            boolean notifySound,
            boolean notifyEconomicHigh,
            String language) {
        return updateSettings(
                targetUserId, fullName, email, currentPassword, roleTitle,
                timezone, baseCurrency, defaultTimeframe, confirmOrderTicket, liveTickSimulation,
                twoFactorEnabled, sessionTimeoutMins, notifyInApp, notifyEmail, notifySound,
                notifyEconomicHigh, language, null
        );
    }

    @Transactional
    public UserSettingsView updateSettings(
            UUID targetUserId,
            String fullName,
            String email,
            String currentPassword,
            String roleTitle,
            String timezone,
            String baseCurrency,
            Timeframe defaultTimeframe,
            boolean confirmOrderTicket,
            boolean liveTickSimulation,
            Boolean twoFactorEnabled,
            int sessionTimeoutMins,
            boolean notifyInApp,
            boolean notifyEmail,
            boolean notifySound,
            boolean notifyEconomicHigh,
            String language,
            String webhookUrl) {
        return updateSettings(
                targetUserId, fullName, email, currentPassword, roleTitle,
                timezone, baseCurrency, defaultTimeframe, confirmOrderTicket, liveTickSimulation,
                twoFactorEnabled, sessionTimeoutMins, notifyInApp, notifyEmail, notifySound,
                null, notifyEconomicHigh, language, webhookUrl
        );
    }

    @Transactional
    public UserSettingsView updateSettings(
            UUID targetUserId,
            String fullName,
            String email,
            String currentPassword,
            String roleTitle,
            String timezone,
            String baseCurrency,
            Timeframe defaultTimeframe,
            boolean confirmOrderTicket,
            boolean liveTickSimulation,
            Boolean twoFactorEnabled,
            int sessionTimeoutMins,
            boolean notifyInApp,
            boolean notifyEmail,
            boolean notifySound,
            Integer notifySoundVolume,
            boolean notifyEconomicHigh,
            String language,
            String webhookUrl) {

        currentUser.requireOwnership(targetUserId);
        validateSettings(timezone, baseCurrency, defaultTimeframe, sessionTimeoutMins, language);

        String validatedWebhookUrl = null;
        boolean updateWebhook = webhookUrl != null;
        if (updateWebhook && !webhookUrl.isBlank()) {
            validatedWebhookUrl = ssrfUrlValidator.validateWebhookUrl(webhookUrl).toString();
        }

        UserEntity user = requireUser(targetUserId);
        UserSettingsEntity settings = userSettingsRepository.findById(targetUserId)
                .orElseGet(() -> UserSettingsEntity.builder().userId(targetUserId).build());

        // twoFactorEnabled is read-only until a real TOTP enrollment flow is implemented
        if (Boolean.TRUE.equals(twoFactorEnabled) && !settings.isTwoFactorEnabled()) {
            throw KestrelException.badRequest(
                    "TWO_FACTOR_READ_ONLY",
                    "twoFactorEnabled is read-only and cannot be enabled without a 2FA enrollment flow");
        }

        if (fullName != null && !fullName.isBlank()) {
            user.setFullName(fullName.trim());
        }
        if (email != null && !email.isBlank()) {
            String normalized = normalizeEmail(email);
            if (!normalized.equalsIgnoreCase(user.getEmail())) {
                verifyCurrentPasswordForEmailChange(currentPassword, user.getPasswordHash());
                if (userRepository.existsByEmailIgnoreCase(normalized)) {
                    throw KestrelException.conflict("EMAIL_ALREADY_EXISTS", "An account with this email already exists");
                }
                user.setEmail(normalized);
            }
        }
        if (roleTitle != null) {
            user.setRoleTitle(roleTitle.trim());
        }
        userRepository.save(user);

        settings.setTimezone(timezone.trim());
        settings.setBaseCurrency(baseCurrency.trim().toUpperCase(Locale.ROOT));
        settings.setDefaultTimeframe(defaultTimeframe);
        settings.setConfirmOrderTicket(confirmOrderTicket);
        settings.setLiveTickSimulation(liveTickSimulation);
        settings.setSessionTimeoutMins(sessionTimeoutMins);
        settings.setNotifyInApp(notifyInApp);
        settings.setNotifyEmail(notifyEmail);
        settings.setNotifySound(notifySound);
        if (notifySoundVolume != null) {
            settings.setAlertSoundVolume(Math.max(0, Math.min(100, notifySoundVolume)));
        }
        settings.setNotifyEconomicHigh(notifyEconomicHigh);
        settings.setLanguage(language.trim());

        if (updateWebhook) {
            if (validatedWebhookUrl == null) {
                // Explicit empty string clears the webhook URL
                settings.setWebhookUrl(null);
            } else {
                settings.setWebhookUrl(validatedWebhookUrl);
                if (settings.getWebhookSecret() == null || settings.getWebhookSecret().isBlank()) {
                    settings.setWebhookSecret(generateWebhookSecret());
                }
            }
        }
        userSettingsRepository.save(settings);

        // connectedAccounts are mock read-only metadata and are never modified via settings PUT
        List<UserConnectedAccountEntity> accounts =
                connectedAccountRepository.findByUserIdOrderByCreatedAtAsc(targetUserId);

        return toSettingsView(user, settings, accounts);
    }

    /**
     * Generates and stores a new 256-bit hex HMAC-SHA256 webhook signing secret for the
     * authenticated user, returning the secret once to the caller.
     */
    @Transactional
    public String rotateWebhookSecret(UUID targetUserId) {
        currentUser.requireOwnership(targetUserId);
        requireUser(targetUserId);
        UserSettingsEntity settings = userSettingsRepository.findById(targetUserId)
                .orElseGet(() -> UserSettingsEntity.builder().userId(targetUserId).build());
        String newSecret = generateWebhookSecret();
        settings.setWebhookSecret(newSecret);
        userSettingsRepository.save(settings);
        return newSecret;
    }

    private static String generateWebhookSecret() {
        byte[] bytes = new byte[32];
        SECURE_RANDOM.nextBytes(bytes);
        return HexFormat.of().formatHex(bytes);
    }

    private void verifyCurrentPasswordForEmailChange(String currentPassword, String passwordHash) {
        if (currentPassword == null || currentPassword.isBlank()
                || !passwordEncoder.matches(currentPassword, passwordHash)) {
            throw KestrelException.unauthorized(
                    "CURRENT_PASSWORD_REQUIRED",
                    "Valid currentPassword is required to change your email address");
        }
    }

    public static String normalizeEmail(String rawEmail) {
        if (rawEmail == null) {
            return "";
        }
        return rawEmail.trim().toLowerCase(Locale.ROOT);
    }

    private void validateSettings(
            String timezone,
            String baseCurrency,
            Timeframe defaultTimeframe,
            int sessionTimeoutMins,
            String language) {
        if (timezone == null || timezone.isBlank() || !isValidTimezone(timezone)) {
            throw KestrelException.badRequest("INVALID_TIMEZONE", "Invalid timezone: " + timezone);
        }
        if (baseCurrency == null || !ALLOWED_BASE_CURRENCIES.contains(baseCurrency.trim().toUpperCase(Locale.ROOT))) {
            throw KestrelException.badRequest("INVALID_BASE_CURRENCY", "baseCurrency must be one of USD, EUR, GBP, JPY");
        }
        if (defaultTimeframe == null) {
            throw KestrelException.badRequest("INVALID_TIMEFRAME", "defaultTimeframe is required");
        }
        if (sessionTimeoutMins < 5 || sessionTimeoutMins > 1440) {
            throw KestrelException.badRequest(
                    "INVALID_SESSION_TIMEOUT", "sessionTimeoutMins must be between 5 and 1440");
        }
        if (language == null || !ALLOWED_LANGUAGES.contains(language.trim())) {
            throw KestrelException.badRequest("INVALID_LANGUAGE", "Unsupported display language: " + language);
        }
    }

    /**
     * Accepts standard IANA zone IDs (e.g. "America/New_York", "UTC") as well as the frontend's
     * labeled format (e.g. "America/New_York (EST)").
     */
    static boolean isValidTimezone(String timezone) {
        String trimmed = timezone.trim();
        String ianaCandidate = trimmed.contains(" ") ? trimmed.substring(0, trimmed.indexOf(' ')).trim() : trimmed;
        return AVAILABLE_ZONE_IDS.contains(ianaCandidate);
    }

    private UserEntity requireUser(UUID userId) {
        return userRepository.findById(userId)
                .orElseThrow(() -> KestrelException.notFound("USER_NOT_FOUND", "User not found"));
    }

    @Transactional
    public void deleteUser(UUID userId) {
        UserEntity user = requireUser(userId);
        String avatarKey = user.getAvatarStorageKey();
        userRepository.delete(user);
        userRepository.flush();
        if (avatarKey != null && !avatarKey.isBlank()) {
            avatarStorage.delete(avatarKey);
        }
    }

    private UserAccountSnapshot toSnapshot(UserEntity user) {
        UserPlan plan = user.getPlanTier() != null ? user.getPlanTier() : UserPlan.FREE;
        int maxHistoryBars = properties.getPlans().maxHistoryBarsFor(plan);
        return new UserAccountSnapshot(
                user.getId(),
                user.getEmail(),
                user.getFullName(),
                user.getRoleTitle(),
                user.getRole().name(),
                user.isEnabled(),
                user.getCreatedAt(),
                AvatarService.buildAvatarUrl(user),
                user.getAvatarVersion(),
                user.getAccountStatus().name(),
                user.isEmailVerified(),
                plan.name(),
                maxHistoryBars
        );
    }

    private UserAuthSnapshot toAuthSnapshot(UserEntity user) {
        return new UserAuthSnapshot(
                user.getId(),
                user.getEmail(),
                user.getPasswordHash(),
                user.getFullName(),
                user.getRoleTitle(),
                user.getRole().name(),
                user.isEnabled(),
                user.getCreatedAt(),
                AvatarService.buildAvatarUrl(user),
                user.getAvatarVersion(),
                user.getAccountStatus().name(),
                user.isEmailVerified()
        );
    }

    private UserSettingsView toSettingsView(
            UserEntity user,
            UserSettingsEntity settings,
            List<UserConnectedAccountEntity> accounts) {
        List<UserSettingsView.ConnectedAccountView> accountViews = accounts.stream()
                .map(acc -> new UserSettingsView.ConnectedAccountView(
                        acc.getId(),
                        acc.getProvider(),
                        acc.getAccountLabel(),
                        acc.getStatus(),
                        acc.getLastSync()))
                .toList();

        return new UserSettingsView(
                user.getFullName(),
                user.getEmail(),
                user.getRoleTitle(),
                settings.getTimezone(),
                settings.getBaseCurrency(),
                settings.getDefaultTimeframe(),
                settings.isConfirmOrderTicket(),
                settings.isLiveTickSimulation(),
                settings.isTwoFactorEnabled(),
                settings.getSessionTimeoutMins(),
                settings.isNotifyInApp(),
                settings.isNotifyEmail(),
                settings.isNotifySound(),
                Math.max(0, Math.min(100, settings.getAlertSoundVolume())),
                settings.isNotifyEconomicHigh(),
                settings.getLanguage(),
                accountViews,
                settings.getWebhookUrl(),
                settings.getWebhookSecret() != null && !settings.getWebhookSecret().isBlank()
        );
    }
}
