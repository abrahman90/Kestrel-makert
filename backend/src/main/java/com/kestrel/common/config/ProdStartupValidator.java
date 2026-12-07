package com.kestrel.common.config;

import jakarta.annotation.PostConstruct;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Fail-fast production startup guard. Active ONLY under the {@code prod} profile.
 * Refuses to boot the application if secrets are missing/weak/placeholder, CORS contains
 * wildcards, the first start lacks admin bootstrap credentials, or the simulated market
 * data provider is enabled without an explicit override flag.
 */
@Component
@Profile("prod")
public class ProdStartupValidator {

    private static final Set<String> FORBIDDEN_PLACEHOLDERS = Set.of(
            "change_me_local_dev_jwt_secret_at_least_32_bytes_long!",
            "change_me_local_dev_password",
            "changeme",
            "password",
            "secret"
    );

    private final KestrelProperties properties;
    private final JdbcTemplate jdbcTemplate;
    private final String datasourcePassword;

    public ProdStartupValidator(
            KestrelProperties properties,
            JdbcTemplate jdbcTemplate,
            @Value("${spring.datasource.password:}") String datasourcePassword) {
        this.properties = properties;
        this.jdbcTemplate = jdbcTemplate;
        this.datasourcePassword = datasourcePassword;
    }

    @PostConstruct
    public void validateOnStartup() {
        long existingAdminCount = countEnabledAdmins();
        validateConfiguration(properties, datasourcePassword, existingAdminCount);
    }

    public static void validateConfiguration(
            KestrelProperties props,
            String dbPassword,
            long existingEnabledAdminCount) {
        // 1. JWT secret (>= 32 bytes, not placeholder)
        String jwtSecret = props.getSecurity().getJwt().getSecret();
        if (jwtSecret == null || jwtSecret.isBlank()) {
            throw new IllegalStateException("PROD_CONFIG_ERROR: JWT_SECRET must be configured in prod");
        }
        if (jwtSecret.getBytes(StandardCharsets.UTF_8).length < 32) {
            throw new IllegalStateException("PROD_CONFIG_ERROR: JWT_SECRET must be at least 32 bytes in prod");
        }
        if (isPlaceholder(jwtSecret)) {
            throw new IllegalStateException("PROD_CONFIG_ERROR: JWT_SECRET must not use a placeholder or .env.example value");
        }

        // 2. Database password
        if (dbPassword == null || dbPassword.isBlank() || isPlaceholder(dbPassword)) {
            throw new IllegalStateException("PROD_CONFIG_ERROR: DB_PASSWORD must be a strong non-placeholder value in prod");
        }

        // 3. First-start admin credentials
        if (existingEnabledAdminCount == 0) {
            String adminEmail = props.getAdmin().getBootstrapEmail();
            String adminPass = props.getAdmin().getBootstrapPassword();
            if (adminEmail == null || adminEmail.isBlank()
                    || adminPass == null || adminPass.length() < 12 || isPlaceholder(adminPass)) {
                throw new IllegalStateException(
                        "PROD_CONFIG_ERROR: ADMIN_EMAIL and strong ADMIN_PASSWORD (>= 12 chars) are required on first prod start");
            }
        }

        // 4. CORS origins (non-empty, no wildcard)
        List<String> origins = props.getSecurity().getCors().getAllowedOrigins();
        if (origins == null || origins.isEmpty()) {
            throw new IllegalStateException("PROD_CONFIG_ERROR: CORS_ALLOWED_ORIGINS must not be empty in prod");
        }
        for (String origin : origins) {
            if (origin == null || origin.isBlank() || origin.contains("*")) {
                throw new IllegalStateException("PROD_CONFIG_ERROR: Wildcard or blank CORS origin is forbidden in prod");
            }
        }

        // 5. Simulated provider guard in prod
        String provider = props.getMarketdata().getProvider();
        boolean isSimulated = provider == null || provider.isBlank() || "simulated".equalsIgnoreCase(provider.trim());
        if (isSimulated && !props.getMarketdata().isAllowSimulatedInProd()) {
            throw new IllegalStateException(
                    "PROD_CONFIG_ERROR: Simulated market data provider is blocked in prod unless "
                            + "kestrel.marketdata.allow-simulated-in-prod=true is explicitly set");
        }
    }

    private long countEnabledAdmins() {
        try {
            Long count = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM users WHERE role = 'ADMIN' AND enabled = true", Long.class);
            return count == null ? 0L : count;
        } catch (Exception ex) {
            return 0L;
        }
    }

    private static boolean isPlaceholder(String value) {
        String lower = value.trim().toLowerCase(Locale.ROOT);
        if (FORBIDDEN_PLACEHOLDERS.contains(lower)) {
            return true;
        }
        return lower.contains("change_me") || lower.contains("example");
    }
}
