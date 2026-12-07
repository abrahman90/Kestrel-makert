# Kestrel Markets — Gmail SMTP, TLS/SSL & Render Deployment Guide

## 1. Gmail SMTP Configuration

Kestrel Markets uses Spring Boot `JavaMailSender` with UTF-8 MIME HTML + plain-text OTP delivery (`AuthEmailService`, `EmailOtpService`, `SmtpMailConfig`).

### Recommended Configuration: STARTTLS (Port 587)
- **SMTP Host (`MAIL_HOST`)**: `smtp.gmail.com`
- **SMTP Port (`MAIL_PORT`)**: `587`
- **SMTP Auth (`MAIL_SMTP_AUTH`)**: `true`
- **STARTTLS Enable (`MAIL_SMTP_STARTTLS_ENABLE`)**: `true`
- **STARTTLS Required (`MAIL_SMTP_STARTTLS_REQUIRED`)**: `true`
- **Implicit SSL (`MAIL_SMTP_SSL_ENABLE`)**: `false`

### Alternative Configuration: Implicit SSL (Port 465)
- **SMTP Host (`MAIL_HOST`)**: `smtp.gmail.com`
- **SMTP Port (`MAIL_PORT`)**: `465`
- **SMTP Auth (`MAIL_SMTP_AUTH`)**: `true`
- **Implicit SSL (`MAIL_SMTP_SSL_ENABLE`)**: `true`
- **STARTTLS Enable (`MAIL_SMTP_STARTTLS_ENABLE`)**: `false`
- **STARTTLS Required (`MAIL_SMTP_STARTTLS_REQUIRED`)**: `false`

> **Security Safeguard:** `SmtpMailConfig.validateTransportSecurity` refuses startup if `mail.smtp.ssl.enable=true` and STARTTLS (`starttls.enable`/`starttls.required`) are enabled simultaneously, or if port `465`/`587` mismatches its encryption mode.

---

## 2. Google App Password Setup

Gmail rejects standard account passwords over SMTP (`535-5.7.8 Username and Password not accepted`). Create an App Password:
1. Enable **2-Step Verification** on the sending Google Account.
2. Open **Google Account -> Security -> App passwords**.
3. Generate an App Password for **Mail / Kestrel Markets**.
4. Set `MAIL_USERNAME` to the Gmail address and `MAIL_PASSWORD` to the generated 16-character App Password (spaces are stripped automatically if pasted in `xxxx xxxx xxxx xxxx` format, and passwords are never logged or exposed).

---

## 3. Environment Variables Required (Local `.env` and Render)

| Variable | Local / Recommended Value | Required in Prod | Description |
| --- | --- | --- | --- |
| `MAIL_ENABLED` | `true` | Yes (`application-prod.yml` defaults `true`) | Enables SMTP email delivery |
| `MAIL_HOST` | `smtp.gmail.com` | Yes | SMTP server hostname |
| `MAIL_PORT` | `587` (or `465` for SSL) | Yes | SMTP port (`587` TLS or `465` SSL) |
| `MAIL_USERNAME` | `your-sender@gmail.com` | Yes | Gmail address authenticating SMTP |
| `MAIL_PASSWORD` | `<16-char Google App Password>` | Yes | App Password (secret — never commit) |
| `MAIL_FROM` | Optional (blank uses `MAIL_USERNAME`) | Optional | Sender address shown in `From` header |
| `MAIL_SMTP_AUTH` | `true` | Yes | Enables SMTP AUTH |
| `MAIL_SMTP_STARTTLS_ENABLE` | `true` (`false` on port 465) | Yes | Enables STARTTLS upgrade on port 587 |
| `MAIL_SMTP_STARTTLS_REQUIRED` | `true` (`false` on port 465) | Yes | Requires TLS before sending credentials |
| `MAIL_SMTP_SSL_ENABLE` | `false` (`true` on port 465) | Yes | Enables implicit SSL/SMTPS |
| `AUTH_OTP_TTL_SECONDS` | `300` | Optional | 6-digit OTP lifetime (5 minutes) |
| `AUTH_OTP_MAX_ATTEMPTS` | `5` | Optional | Max wrong OTP entries before lockout |
| `AUTH_OTP_RESEND_COOLDOWN_SECONDS` | `60` | Optional | Minimum seconds between OTP resends |
| `AUTH_OTP_MAX_SENDS_PER_HOUR` | `10` | Optional | Max OTP sends per email/purpose per hour |

Never commit `.env` or secret credentials to GitHub (`.gitignore` excludes `.env*` while keeping `.env.example`).

---

## 4. Render Outbound SMTP & Provider Notes

- **Render Outbound Ports**:
  - Render Web Services block outbound port `25` by default, while **port `587` (STARTTLS)** and **port `465` (SMTPS)** are generally permitted on paid instances. Note that **free Render web service instances** have restricted/rate-limited outbound SMTP or stricter network policies depending on account/region and may fail with connection timeouts or `MailSendException` on ports `587`/`465`.
  - Test after deploying to Render: register with a real Gmail address and verify backend logs show `Dispatched REGISTRATION_VERIFY OTP email via SMTP` rather than `EMAIL_DELIVERY_FAILED` / connection timeout.
- **Alternative Transactional Email Providers (Recommended if Render restricts SMTP or for high-volume production)**:
  - **Resend (`https://api.resend.com/emails`)**, **SendGrid (`https://api.sendgrid.com/v3/mail/send`)**, **Postmark**, or **Mailgun HTTPS API** deliver over outbound **HTTPS (port 443)** — which is never blocked by cloud PaaS SMTP restrictions — with domain SPF/DKIM/DMARC authentication, higher daily sending quotas than personal Gmail (`500/day`), and bounce/delivery webhooks.
