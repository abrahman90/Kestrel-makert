package com.kestrel.auth.application;

import com.kestrel.auth.domain.EmailOtpPurpose;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.config.SmtpMailConfig;
import com.kestrel.common.exception.KestrelException;
import jakarta.mail.MessagingException;
import jakarta.mail.internet.AddressException;
import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeMessage;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.MailException;
import org.springframework.mail.MailSendException;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Properties;

/**
 * Production SMTP delivery service for Kestrel authentication OTPs.
 * Validates SMTP configuration and recipient syntax, surfaces real transport/auth errors
 * without ever reporting false success, and never logs OTPs or passwords.
 */
@Slf4j
@Service
public class AuthEmailService {

    private final ObjectProvider<JavaMailSender> mailSenderProvider;
    private final KestrelProperties properties;

    public AuthEmailService(
            ObjectProvider<JavaMailSender> mailSenderProvider,
            KestrelProperties properties) {
        this.mailSenderProvider = mailSenderProvider;
        this.properties = properties;
    }

    /**
     * Validates that the recipient email address has strict RFC syntax and a valid domain.
     */
    public String validateAndNormalizeEmail(String rawEmail) {
        if (rawEmail == null || rawEmail.isBlank()) {
            throw KestrelException.badRequest("INVALID_EMAIL", "A valid email address is required");
        }
        String normalized = rawEmail.trim().toLowerCase(Locale.ROOT);
        if (normalized.length() > 255 || normalized.chars().anyMatch(Character::isWhitespace)) {
            throw KestrelException.badRequest("INVALID_EMAIL", "Please enter a valid email address");
        }
        int atIdx = normalized.indexOf('@');
        if (atIdx <= 0 || atIdx != normalized.lastIndexOf('@')) {
            throw KestrelException.badRequest("INVALID_EMAIL", "Please enter a valid email address");
        }
        String domain = normalized.substring(atIdx + 1);
        if (!domain.contains(".") || domain.startsWith(".") || domain.endsWith(".")) {
            throw KestrelException.badRequest("INVALID_EMAIL", "Please enter an email address with a valid domain");
        }
        try {
            InternetAddress address = new InternetAddress(normalized, true);
            address.validate();
        } catch (AddressException ex) {
            throw KestrelException.badRequest("INVALID_EMAIL", "Please enter a valid email address");
        }
        return normalized;
    }

    /**
     * Sends a 6-digit OTP email for the given purpose and returns only once the SMTP server accepts it.
     */
    public void sendOtpEmail(String rawRecipient, String code, EmailOtpPurpose purpose, long ttlSeconds) {
        String recipient = validateAndNormalizeEmail(rawRecipient);
        JavaMailSender sender = requireConfiguredSender();
        String fromAddress = resolveFromAddress(sender);

        long minutes = Math.max(1L, Math.round(ttlSeconds / 60.0));
        String subject = switch (purpose) {
            case REGISTRATION_VERIFY -> "Verify your Kestrel Markets account";
            case EMAIL_CODE_LOGIN -> "Your Kestrel Markets sign-in code";
            case PASSWORD_RESET -> "Reset your Kestrel Markets password";
        };
        String heading = switch (purpose) {
            case REGISTRATION_VERIFY -> "Confirm your email address";
            case EMAIL_CODE_LOGIN -> "Sign in to Kestrel Markets";
            case PASSWORD_RESET -> "Password reset verification";
        };
        String actionSummary = switch (purpose) {
            case REGISTRATION_VERIFY -> "Enter this 6-digit verification code to activate your Kestrel Markets account:";
            case EMAIL_CODE_LOGIN -> "Enter this 6-digit code to sign in to your Kestrel Markets workspace:";
            case PASSWORD_RESET -> "Enter this 6-digit code to reset your Kestrel Markets password:";
        };

        String plainText = heading + "\n\n"
                + actionSummary + "\n\n"
                + "    " + code + "\n\n"
                + "This code expires in " + minutes + " minutes and can only be used once.\n"
                + "If you did not request this email, you can safely ignore it.";

        String html = buildOtpHtml(heading, actionSummary, code, minutes);

        try {
            MimeMessage mimeMessage = sender.createMimeMessage();
            MimeMessageHelper helper = new MimeMessageHelper(mimeMessage, true, StandardCharsets.UTF_8.name());
            helper.setFrom(fromAddress, "Kestrel Markets");
            helper.setTo(recipient);
            helper.setSubject(subject);
            helper.setText(plainText, html);

            sender.send(mimeMessage);
            log.info("Dispatched {} OTP email via SMTP to {}", purpose, maskEmail(recipient));
        } catch (MailAuthenticationException ex) {
            logSmtpError("SMTP_AUTH_FAILED", sender, ex);
            throw KestrelException.serviceUnavailable(
                    "SMTP_AUTH_FAILED",
                    "Email server authentication failed. Verify MAIL_USERNAME and your Gmail App Password.");
        } catch (MailSendException ex) {
            logSmtpError("SMTP_SEND_FAILED", sender, ex);
            throw KestrelException.serviceUnavailable(
                    "EMAIL_DELIVERY_FAILED",
                    "Unable to deliver verification email via SMTP. Check your email address and SMTP connectivity.");
        } catch (MessagingException | MailException ex) {
            logSmtpError("EMAIL_DELIVERY_ERROR", sender, ex);
            throw KestrelException.serviceUnavailable(
                    "EMAIL_DELIVERY_FAILED",
                    "Unable to deliver verification email right now. Please try again shortly.");
        } catch (Exception ex) {
            logSmtpError("EMAIL_DELIVERY_ERROR", sender, ex);
            throw KestrelException.serviceUnavailable(
                    "EMAIL_DELIVERY_FAILED",
                    "Unable to deliver verification email right now. Please try again shortly.");
        }
    }

    public JavaMailSender requireConfiguredSender() {
        if (!properties.getNotifications().isMailEnabled()) {
            log.warn("Email delivery rejected because kestrel.notifications.mail-enabled=false (MAIL_ENABLED=false)");
            throw KestrelException.serviceUnavailable(
                    "EMAIL_SERVICE_DISABLED",
                    "Email delivery is disabled on the server. Enable MAIL_ENABLED=true and configure Gmail SMTP.");
        }
        JavaMailSender sender = mailSenderProvider.getIfAvailable();
        if (sender == null) {
            log.error("Email delivery failed because no JavaMailSender bean is available (check spring.mail.host)");
            throw KestrelException.serviceUnavailable(
                    "SMTP_NOT_CONFIGURED",
                    "SMTP mail sender is not configured on the server.");
        }
        if (sender instanceof JavaMailSenderImpl impl) {
            if (impl.getHost() == null || impl.getHost().isBlank()) {
                log.error("Email delivery failed because spring.mail.host (MAIL_HOST) is blank");
                throw KestrelException.serviceUnavailable(
                        "SMTP_NOT_CONFIGURED",
                        "SMTP host is not configured on the server (set MAIL_HOST=smtp.gmail.com).");
            }
            Properties mailProps = impl.getJavaMailProperties();
            SmtpMailConfig.validateTransportSecurity(impl.getHost(), impl.getPort(), mailProps);
            boolean authEnabled = Boolean.parseBoolean(mailProps.getProperty("mail.smtp.auth", "true"));
            if (authEnabled && (impl.getUsername() == null || impl.getUsername().isBlank()
                    || impl.getPassword() == null || impl.getPassword().isBlank())) {
                log.error("SMTP authentication enabled for host={} port={} but MAIL_USERNAME or MAIL_PASSWORD is blank",
                        impl.getHost(), impl.getPort());
                throw KestrelException.serviceUnavailable(
                        "SMTP_CREDENTIALS_MISSING",
                        "SMTP credentials are missing. Configure MAIL_USERNAME and MAIL_PASSWORD (Gmail App Password).");
            }
        }
        return sender;
    }

    private String resolveFromAddress(JavaMailSender sender) {
        String configuredFrom = properties.getNotifications().getMailFrom();
        if (configuredFrom != null && !configuredFrom.isBlank()
                && !configuredFrom.trim().toLowerCase(Locale.ROOT).endsWith(".local")) {
            return configuredFrom.trim();
        }
        if (sender instanceof JavaMailSenderImpl impl
                && impl.getUsername() != null && !impl.getUsername().isBlank()) {
            return impl.getUsername().trim();
        }
        if (configuredFrom != null && !configuredFrom.isBlank()) {
            return configuredFrom.trim();
        }
        throw KestrelException.serviceUnavailable(
                "SMTP_FROM_MISSING",
                "Sender email address is not configured. Set MAIL_USERNAME or MAIL_FROM.");
    }

    private void logSmtpError(String errorCode, JavaMailSender sender, Throwable ex) {
        String host = sender instanceof JavaMailSenderImpl impl ? impl.getHost() : "unknown";
        int port = sender instanceof JavaMailSenderImpl impl ? impl.getPort() : -1;
        Throwable root = rootCause(ex);
        log.error("{} host={} port={} exception={} rootCause={} detail={}",
                errorCode,
                host,
                port,
                ex.getClass().getSimpleName(),
                root.getClass().getSimpleName(),
                sanitizeDiagnostic(root.getMessage()));
    }

    private static Throwable rootCause(Throwable ex) {
        Throwable curr = ex;
        while (curr.getCause() != null && curr.getCause() != curr) {
            curr = curr.getCause();
        }
        return curr;
    }

    private static String sanitizeDiagnostic(String message) {
        if (message == null || message.isBlank()) {
            return "none";
        }
        return message.replaceAll("[\\r\\n]+", " ").trim();
    }

    private static String maskEmail(String email) {
        int at = email.indexOf('@');
        if (at <= 1) {
            return "***" + (at >= 0 ? email.substring(at) : "");
        }
        return email.charAt(0) + "***" + email.substring(at);
    }

    private static String buildOtpHtml(String heading, String summary, String code, long minutes) {
        return """
                <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#0b0e14; color:#e5e7eb; padding:32px 16px;">
                  <div style="max-width:460px; margin:0 auto; background:#131722; border:1px solid #2a2e39; border-radius:8px; padding:28px;">
                    <div style="font-size:15px; font-weight:700; color:#ffffff; margin-bottom:6px;">Kestrel Markets</div>
                    <h2 style="font-size:18px; font-weight:600; color:#ffffff; margin:0 0 12px 0;">%s</h2>
                    <p style="font-size:14px; line-height:1.5; color:#b2b5be; margin:0 0 20px 0;">%s</p>
                    <div style="background:#0b0e14; border:1px solid #2962ff; border-radius:6px; padding:16px; text-align:center; margin-bottom:20px;">
                      <span style="font-family: 'Courier New', monospace; font-size:28px; font-weight:700; letter-spacing:8px; color:#ffffff;">%s</span>
                    </div>
                    <p style="font-size:12px; line-height:1.5; color:#787b86; margin:0;">
                      This verification code expires in <strong>%d minutes</strong> and is valid for one-time use only.
                      If you did not initiate this request, you can safely ignore this message.
                    </p>
                  </div>
                </div>
                """.formatted(heading, summary, code, minutes);
    }
}
