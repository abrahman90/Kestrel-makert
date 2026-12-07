package com.kestrel.common.config;

import jakarta.annotation.PostConstruct;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Configuration;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;

import java.util.Locale;
import java.util.Properties;

/**
 * Validates SMTP TLS vs SSL security settings and normalizes Gmail App Passwords
 * without ever logging credentials.
 */
@Slf4j
@Configuration
public class SmtpMailConfig {

    private final ObjectProvider<JavaMailSender> mailSenderProvider;

    public SmtpMailConfig(ObjectProvider<JavaMailSender> mailSenderProvider) {
        this.mailSenderProvider = mailSenderProvider;
    }

    @PostConstruct
    public void validateAndNormalizeMailSender() {
        JavaMailSender sender = mailSenderProvider.getIfAvailable();
        if (!(sender instanceof JavaMailSenderImpl impl)) {
            return;
        }

        Properties javaMailProps = impl.getJavaMailProperties();
        validateTransportSecurity(impl.getHost(), impl.getPort(), javaMailProps);

        // Google displays 16-char App Passwords in 4-char space-separated groups; normalize if pasted as-is.
        String host = impl.getHost() == null ? "" : impl.getHost().trim().toLowerCase(Locale.ROOT);
        String password = impl.getPassword();
        if (host.endsWith("gmail.com") && password != null && password.contains(" ")) {
            String compact = password.replaceAll("\\s+", "");
            if (compact.length() == 16) {
                impl.setPassword(compact);
            }
        }

        boolean starttls = parseBoolean(javaMailProps.getProperty("mail.smtp.starttls.enable"), false);
        boolean ssl = parseBoolean(javaMailProps.getProperty("mail.smtp.ssl.enable"), false);
        boolean credsPresent = impl.getUsername() != null && !impl.getUsername().isBlank()
                && impl.getPassword() != null && !impl.getPassword().isBlank();
        log.info("Configured JavaMailSender (host={}, port={}, starttls={}, ssl={}, credentialsConfigured={})",
                impl.getHost(), impl.getPort(), starttls, ssl, credsPresent);
    }

    /**
     * Ensures STARTTLS (port 587) and implicit SSL (port 465) are never combined incompatibly.
     */
    public static void validateTransportSecurity(String host, int port, Properties mailProps) {
        if (mailProps == null) {
            return;
        }
        boolean starttlsEnable = parseBoolean(mailProps.getProperty("mail.smtp.starttls.enable"), false);
        boolean starttlsRequired = parseBoolean(mailProps.getProperty("mail.smtp.starttls.required"), false);
        boolean sslEnable = parseBoolean(mailProps.getProperty("mail.smtp.ssl.enable"), false);

        if (sslEnable && (starttlsEnable || starttlsRequired)) {
            throw new IllegalStateException(
                    "SMTP_CONFIG_ERROR: Incompatible SMTP security configuration — mail.smtp.ssl.enable=true "
                            + "cannot be combined with STARTTLS (mail.smtp.starttls.enable/required=true). "
                            + "Use either port 587 with STARTTLS (ssl.enable=false) or port 465 with SSL (starttls.enable=false).");
        }
        if (port == 465 && (!sslEnable || starttlsEnable || starttlsRequired)) {
            throw new IllegalStateException(
                    "SMTP_CONFIG_ERROR: Port 465 requires mail.smtp.ssl.enable=true and STARTTLS disabled.");
        }
        if (port == 587 && sslEnable) {
            throw new IllegalStateException(
                    "SMTP_CONFIG_ERROR: Port 587 uses STARTTLS and must have mail.smtp.ssl.enable=false.");
        }
    }

    private static boolean parseBoolean(String value, boolean defaultValue) {
        if (value == null || value.isBlank()) {
            return defaultValue;
        }
        return Boolean.parseBoolean(value.trim());
    }
}
