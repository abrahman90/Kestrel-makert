-- Add account verification lifecycle to users and DB-backed hashed OTP store

ALTER TABLE users
    ADD COLUMN account_status    VARCHAR(32) NOT NULL DEFAULT 'ACTIVE'
        CHECK (account_status IN ('PENDING_VERIFICATION', 'ACTIVE', 'DISABLED')),
    ADD COLUMN email_verified    BOOLEAN     NOT NULL DEFAULT TRUE,
    ADD COLUMN email_verified_at TIMESTAMPTZ;

CREATE INDEX idx_users_account_status ON users (account_status);

CREATE TABLE email_verification_otps (
    id            UUID         PRIMARY KEY,
    user_id       UUID         REFERENCES users (id) ON DELETE CASCADE,
    email         VARCHAR(255) NOT NULL,
    purpose       VARCHAR(32)  NOT NULL
        CHECK (purpose IN ('REGISTRATION_VERIFY', 'EMAIL_CODE_LOGIN', 'PASSWORD_RESET')),
    otp_hash      VARCHAR(64)  NOT NULL,
    expires_at    TIMESTAMPTZ  NOT NULL,
    attempt_count INT          NOT NULL DEFAULT 0,
    max_attempts  INT          NOT NULL DEFAULT 5,
    used          BOOLEAN      NOT NULL DEFAULT FALSE,
    used_at       TIMESTAMPTZ,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_email_otps_email_purpose_created
    ON email_verification_otps (LOWER(email), purpose, created_at DESC);

CREATE INDEX idx_email_otps_user_purpose
    ON email_verification_otps (user_id, purpose)
    WHERE used = FALSE;

CREATE INDEX idx_email_otps_expires_at
    ON email_verification_otps (expires_at);
