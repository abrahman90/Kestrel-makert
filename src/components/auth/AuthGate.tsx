import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock, KeyRound, Lock, LogIn, Mail, PencilLine, ShieldCheck, UserPlus } from 'lucide-react';
import { AuthResponse, kestrelApi, KestrelApiError } from '../../api/kestrelApi';
import { formatOtpCountdown, validateEmailAddressFormat, validatePasswordStrength } from '../../utils/authValidation';
import { Button, Input, Panel } from '../ui/DesignSystem';
import { KestrelLoader } from '../ui/KestrelLoader';

interface AuthGateProps {
  onAuthenticated: (auth: AuthResponse) => void;
}

type AuthMode = 'login' | 'email_code' | 'register' | 'forgot_password';
type VerificationFlow = 'register' | 'email_code' | 'forgot_password';

interface GoogleAccountsId {
  initialize: (config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: { theme?: string; size?: string; width?: number; text?: string }
  ) => void;
  prompt: () => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsId;
      };
    };
  }
}

const GOOGLE_CLIENT_ID =
  ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_GOOGLE_CLIENT_ID || '').trim();

function GoogleLogoSvg() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.29A7.22 7.22 0 0 1 4.9 12c0-.79.14-1.56.38-2.29v-3.1H1.28a12 12 0 0 0 0 10.78l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.94 1.19 15.23 0 12 0 7.31 0 3.25 2.69 1.28 6.61l4 3.1C6.23 6.87 8.88 4.76 12 4.76Z"
      />
    </svg>
  );
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [roleTitle, setRoleTitle] = useState('Quantitative Trader');

  const [verificationFlow, setVerificationFlow] = useState<VerificationFlow | null>(null);
  const [verificationCode, setVerificationCode] = useState('');
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [pendingLoginVerificationEmail, setPendingLoginVerificationEmail] = useState<string | null>(null);

  // OTP countdown + resend cooldown timers
  const [otpSecondsRemaining, setOtpSecondsRemaining] = useState(0);
  const [resendCooldownSeconds, setResendCooldownSeconds] = useState(0);

  // Inline change-email controls during registration verification
  const [editingPendingEmail, setEditingPendingEmail] = useState(false);
  const [replacementEmail, setReplacementEmail] = useState('');
  const [replacementEmailPassword, setReplacementEmailPassword] = useState('');

  // Forgot password reset fields
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const googleBtnRef = useRef<HTMLDivElement>(null);

  const verificationStep = verificationFlow !== null;

  // Tick OTP expiration & resend cooldown countdowns every second while on verification screen
  useEffect(() => {
    if (!verificationStep) return;
    const timer = window.setInterval(() => {
      setOtpSecondsRemaining((prev) => (prev > 0 ? prev - 1 : 0));
      setResendCooldownSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [verificationStep]);

  // Load Google Identity Services button when VITE_GOOGLE_CLIENT_ID is configured
  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) return;
    let cancelled = false;

    const initGoogle = () => {
      const gsi = window.google?.accounts?.id;
      if (cancelled || !gsi || !googleBtnRef.current) return;
      gsi.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: async (resp) => {
          if (!resp.credential) return;
          setError(null);
          setLoading(true);
          try {
            const auth = await kestrelApi.loginWithGoogle(resp.credential);
            onAuthenticated(auth);
          } catch (err) {
            setError(err instanceof KestrelApiError ? err.message : 'Google sign-in failed.');
          } finally {
            setLoading(false);
          }
        },
      });
      googleBtnRef.current.innerHTML = '';
      gsi.renderButton(googleBtnRef.current, {
        theme: 'filled_black',
        size: 'large',
        width: 360,
        text: 'continue_with',
      });
    };

    if (window.google?.accounts?.id) {
      initGoogle();
      return () => {
        cancelled = true;
      };
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = initGoogle;
    document.head.appendChild(script);

    return () => {
      cancelled = true;
    };
  }, [onAuthenticated]);

  const formatApiError = (err: unknown, fallback: string) => {
    if (err instanceof KestrelApiError) {
      const detail = err.details && err.details.length > 0 ? ` (${err.details.join(', ')})` : '';
      return `${err.message}${detail}`;
    }
    return fallback;
  };

  const resetVerificationState = () => {
    setVerificationFlow(null);
    setVerificationCode('');
    setOtpSecondsRemaining(0);
    setResendCooldownSeconds(0);
    setEditingPendingEmail(false);
    setReplacementEmail('');
    setReplacementEmailPassword('');
    setResetNewPassword('');
    setResetConfirmPassword('');
    setPendingLoginVerificationEmail(null);
  };

  const handleModeSwitch = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    setInfoNotice(null);
    resetVerificationState();
  };

  const handleResendCode = async () => {
    if (!verificationFlow || resendCooldownSeconds > 0 || loading) return;
    setError(null);
    setInfoNotice(null);
    setLoading(true);
    try {
      const trimmedEmail = email.trim();
      const res =
        verificationFlow === 'register'
          ? await kestrelApi.resendRegistrationCode(trimmedEmail)
          : verificationFlow === 'email_code'
          ? await kestrelApi.sendEmailLoginCode(trimmedEmail)
          : await kestrelApi.forgotPassword(trimmedEmail);

      setVerificationCode('');
      setOtpSecondsRemaining(res.expiresInSeconds);
      setResendCooldownSeconds(res.resendCooldownSeconds);
      setInfoNotice(res.message);
    } catch (err) {
      setError(formatApiError(err, 'Unable to resend verification code right now.'));
    } finally {
      setLoading(false);
    }
  };

  const handleChangePendingEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoNotice(null);

    const newEmailErr = validateEmailAddressFormat(replacementEmail);
    if (newEmailErr) {
      setError(newEmailErr);
      return;
    }

    const effectivePassword = replacementEmailPassword || password;
    if (!effectivePassword) {
      setError('Enter your registration password to update your pending email address.');
      return;
    }

    setLoading(true);
    try {
      const res = await kestrelApi.changePendingRegistrationEmail({
        currentEmail: email.trim(),
        newEmail: replacementEmail.trim(),
        password: effectivePassword,
      });
      setEmail(res.email);
      setPassword(effectivePassword);
      setVerificationCode('');
      setEditingPendingEmail(false);
      setReplacementEmail('');
      setReplacementEmailPassword('');
      setOtpSecondsRemaining(res.expiresInSeconds);
      setResendCooldownSeconds(res.resendCooldownSeconds);
      setInfoNotice(res.message);
    } catch (err) {
      setError(formatApiError(err, 'Unable to update email address.'));
    } finally {
      setLoading(false);
    }
  };

  const handleResumePendingVerification = async (pendingEmail: string) => {
    setError(null);
    setInfoNotice(null);
    setLoading(true);
    try {
      const res = await kestrelApi.resendRegistrationCode(pendingEmail.trim());
      setMode('register');
      setEmail(res.email);
      setVerificationFlow('register');
      setVerificationCode('');
      setPendingLoginVerificationEmail(null);
      setOtpSecondsRemaining(res.expiresInSeconds);
      setResendCooldownSeconds(res.resendCooldownSeconds);
      setInfoNotice(res.message);
    } catch (err) {
      // Even if cooldown is still active, navigate them to the verification screen so they can type their existing code
      if (err instanceof KestrelApiError && err.code === 'OTP_RESEND_COOLDOWN') {
        setMode('register');
        setEmail(pendingEmail.trim());
        setVerificationFlow('register');
        setVerificationCode('');
        setPendingLoginVerificationEmail(null);
        setOtpSecondsRemaining(300);
        setInfoNotice(`Enter the 6-digit verification code previously sent to ${pendingEmail.trim()}.`);
      } else {
        setError(formatApiError(err, 'Unable to resume email verification.'));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setPendingLoginVerificationEmail(null);

    // Verification Step Submissions (Sign-Up Verification, Email Code Login, Password Reset)
    if (verificationStep) {
      if (otpSecondsRemaining <= 0) {
        setError('This verification code has expired. Request a new 6-digit code below.');
        return;
      }

      if (verificationFlow === 'forgot_password') {
        const pwdErr = validatePasswordStrength(resetNewPassword);
        if (pwdErr) {
          setError(pwdErr);
          return;
        }
        if (resetNewPassword !== resetConfirmPassword) {
          setError('New password and confirm password do not match.');
          return;
        }
        setLoading(true);
        try {
          const res = await kestrelApi.resetPassword({
            email: email.trim(),
            code: verificationCode.trim(),
            newPassword: resetNewPassword,
            confirmPassword: resetConfirmPassword,
          });
          resetVerificationState();
          setMode('login');
          setPassword('');
          setInfoNotice(res.message);
        } catch (err) {
          setError(formatApiError(err, 'Password reset failed. Check the code and try again.'));
        } finally {
          setLoading(false);
        }
        return;
      }

      setLoading(true);
      try {
        const auth =
          verificationFlow === 'register'
            ? await kestrelApi.verifyRegistrationEmail({
                email: email.trim(),
                code: verificationCode.trim(),
              })
            : await kestrelApi.verifyEmailLoginCode({
                email: email.trim(),
                code: verificationCode.trim(),
              });
        onAuthenticated(auth);
      } catch (err) {
        setError(formatApiError(err, 'Verification failed. Please check the code and try again.'));
      } finally {
        setLoading(false);
      }
      return;
    }

    const emailErr = validateEmailAddressFormat(email);
    if (emailErr) {
      setError(emailErr);
      return;
    }

    // 1) Sign Up -> create PENDING_VERIFICATION account & send real email OTP
    if (mode === 'register') {
      if (!fullName.trim()) {
        setError('Full name is required.');
        return;
      }
      const pwdErr = validatePasswordStrength(password);
      if (pwdErr) {
        setError(pwdErr);
        return;
      }
      if (password !== confirmPassword) {
        setError('Password and confirm password do not match.');
        return;
      }

      setLoading(true);
      setInfoNotice(null);
      try {
        const res = await kestrelApi.register({
          email: email.trim(),
          password,
          confirmPassword,
          fullName: fullName.trim(),
          roleTitle: roleTitle.trim() || undefined,
        });
        if (res.accessToken && res.refreshToken && res.user) {
          onAuthenticated({
            accessToken: res.accessToken,
            refreshToken: res.refreshToken,
            tokenType: res.tokenType || 'Bearer',
            expiresIn: res.expiresIn ?? 900,
            user: res.user,
          });
          return;
        }
        setEmail(res.email);
        setVerificationFlow('register');
        setVerificationCode('');
        setOtpSecondsRemaining(res.expiresInSeconds);
        setResendCooldownSeconds(res.resendCooldownSeconds);
        setInfoNotice(res.message);
      } catch (err) {
        setError(formatApiError(err, 'Registration failed. Check SMTP/email configuration and try again.'));
      } finally {
        setLoading(false);
      }
      return;
    }

    // 2) Independent Email Code Login
    if (mode === 'email_code') {
      setLoading(true);
      setInfoNotice(null);
      try {
        const res = await kestrelApi.sendEmailLoginCode(email.trim());
        setEmail(res.email);
        setVerificationFlow('email_code');
        setVerificationCode('');
        setOtpSecondsRemaining(res.expiresInSeconds);
        setResendCooldownSeconds(res.resendCooldownSeconds);
        setInfoNotice(res.message);
      } catch (err) {
        setError(formatApiError(err, 'Unable to send sign-in code. Verify SMTP email delivery is configured.'));
      } finally {
        setLoading(false);
      }
      return;
    }

    // 3) Independent Forgot Password
    if (mode === 'forgot_password') {
      setLoading(true);
      setInfoNotice(null);
      try {
        const res = await kestrelApi.forgotPassword(email.trim());
        setEmail(res.email);
        setVerificationFlow('forgot_password');
        setVerificationCode('');
        setOtpSecondsRemaining(res.expiresInSeconds);
        setResendCooldownSeconds(res.resendCooldownSeconds);
        setInfoNotice(res.message);
      } catch (err) {
        setError(formatApiError(err, 'Unable to send password reset code.'));
      } finally {
        setLoading(false);
      }
      return;
    }

    // 4) Standard Password Sign In
    setLoading(true);
    try {
      const auth = await kestrelApi.login(email.trim(), password);
      onAuthenticated(auth);
    } catch (err) {
      if (err instanceof KestrelApiError && err.code === 'EMAIL_NOT_VERIFIED') {
        setPendingLoginVerificationEmail(email.trim());
      }
      setError(formatApiError(err, 'Unable to reach the Kestrel backend. Verify the server is running.'));
    } finally {
      setLoading(false);
    }
  };

  const handleFallbackGoogleClick = () => {
    setError(null);
    setInfoNotice(
      'To enable live Google Sign-In, add VITE_GOOGLE_CLIENT_ID=<your-google-oauth-client-id> in Kestrel-makert/.env and GOOGLE_CLIENT_ID=<same-id> in backend/.env, then restart.'
    );
  };

  return (
    <div className="min-h-screen w-screen flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-primary)] p-4">
      {loading && <KestrelLoader variant="fullscreen" label="Authenticating with Kestrel Markets..." />}
      <Panel className="w-full max-w-md p-6 space-y-4">
        <div className="flex items-center gap-3">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect width="24" height="24" rx="4" fill="#2962FF" />
            <path
              d="M6 16.5L10.2 11.5L13.5 13.8L18 7.5"
              stroke="white"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M15 7.5H18V10.5"
              stroke="white"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <div>
            <h1 className="text-base font-bold tracking-tight">Kestrel Markets</h1>
            <p className="text-xs text-[var(--text-secondary)]">
              {verificationStep
                ? verificationFlow === 'register'
                  ? 'Verify your email address to activate your account'
                  : verificationFlow === 'forgot_password'
                  ? 'Enter the reset code and choose a new password'
                  : 'Enter your 6-digit email sign-in code'
                : mode === 'login'
                ? 'Sign in with Google, email code, or password'
                : mode === 'email_code'
                ? 'Receive a 6-digit sign-in code via email'
                : mode === 'forgot_password'
                ? 'Reset your Kestrel Markets account password'
                : 'Create and verify your workspace account'}
            </p>
          </div>
        </div>

        {/* Google Sign-In & Tab Switcher */}
        {!verificationStep && mode !== 'forgot_password' && (
          <div className="space-y-3">
            {GOOGLE_CLIENT_ID ? (
              <div ref={googleBtnRef} className="flex justify-center" />
            ) : (
              <button
                type="button"
                onClick={handleFallbackGoogleClick}
                disabled={loading}
                className="w-full h-9 px-3 flex items-center justify-center gap-2.5 rounded border border-[var(--border-strong)] bg-[var(--bg-panel)] hover:bg-[var(--bg-elevated)] text-xs font-semibold text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <GoogleLogoSvg />
                <span>Continue with Google</span>
              </button>
            )}

            <div className="flex items-center gap-2 text-[10px] text-[var(--text-muted)]">
              <div className="h-px flex-1 bg-[var(--border-subtle)]" />
              <span>OR CONTINUE WITH EMAIL</span>
              <div className="h-px flex-1 bg-[var(--border-subtle)]" />
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 rounded bg-[var(--bg-panel)] border border-[var(--border-subtle)]">
              {(
                [
                  { id: 'login', label: 'Password' },
                  { id: 'email_code', label: 'Email Code' },
                  { id: 'register', label: 'Sign Up' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleModeSwitch(t.id)}
                  className={`py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                    mode === t.id
                      ? 'bg-[#2962FF] text-white'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div className="p-3 rounded border border-[#F23645]/40 bg-[#F23645]/10 text-xs text-[#F23645] space-y-2">
            <div>{error}</div>
            {pendingLoginVerificationEmail && (
              <button
                type="button"
                onClick={() => handleResumePendingVerification(pendingLoginVerificationEmail)}
                className="text-xs font-semibold text-[#2962FF] hover:underline cursor-pointer"
              >
                Verify {pendingLoginVerificationEmail} now &rarr;
              </button>
            )}
          </div>
        )}

        {infoNotice && (
          <div className="p-3 rounded border border-[#2962FF]/40 bg-[#2962FF]/10 text-xs text-[var(--text-primary)]">
            <div className="flex items-center gap-1.5 font-medium text-[#2962FF]">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{infoNotice}</span>
            </div>
          </div>
        )}

        {/* Inline Change Email panel for pending registration */}
        {verificationStep && verificationFlow === 'register' && editingPendingEmail ? (
          <form onSubmit={handleChangePendingEmailSubmit} className="space-y-3 p-3 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-primary)]">Update Pending Email Address</span>
              <button
                type="button"
                onClick={() => {
                  setEditingPendingEmail(false);
                  setError(null);
                }}
                className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Cancel
              </button>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                New Email Address
              </label>
              <Input
                type="email"
                value={replacementEmail}
                onChange={(e) => setReplacementEmail(e.target.value)}
                placeholder="you@gmail.com"
                required
              />
            </div>
            {!password && (
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Account Password
                </label>
                <Input
                  type="password"
                  value={replacementEmailPassword}
                  onChange={(e) => setReplacementEmailPassword(e.target.value)}
                  placeholder="••••••••••••"
                  required
                />
              </div>
            )}
            <Button type="submit" variant="primary" className="w-full justify-center" disabled={loading}>
              <Mail className="w-3.5 h-3.5" />
              Update Email & Send New Code
            </Button>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            {verificationStep ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  {verificationFlow === 'register' ? (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingPendingEmail(true);
                        setReplacementEmail(email);
                        setError(null);
                      }}
                      className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <PencilLine className="w-3.5 h-3.5" />
                      Change email
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        resetVerificationState();
                        setError(null);
                      }}
                      className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Change email
                    </button>
                  )}
                  <span className="text-[11px] font-mono text-[var(--text-muted)] truncate">{email}</span>
                </div>

                {/* Live 5-minute expiration indicator */}
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded bg-[var(--bg-panel)] border border-[var(--border-subtle)] text-[11px]">
                  <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <Clock className="w-3.5 h-3.5 text-[#2962FF]" />
                    Code validity
                  </span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      otpSecondsRemaining > 0 ? 'text-[#089981]' : 'text-[#F23645]'
                    }`}
                  >
                    {otpSecondsRemaining > 0
                      ? `Expires in ${formatOtpCountdown(otpSecondsRemaining)}`
                      : 'Expired'}
                  </span>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                    6-Digit Verification Code
                  </label>
                  <Input
                    value={verificationCode}
                    onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    className="font-mono text-center text-base tracking-[0.4em]"
                    required
                  />
                </div>

                {verificationFlow === 'forgot_password' && (
                  <>
                    <div>
                      <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                        New Password
                      </label>
                      <Input
                        type="password"
                        value={resetNewPassword}
                        onChange={(e) => setResetNewPassword(e.target.value)}
                        placeholder="••••••••••••"
                        autoComplete="new-password"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                        Confirm New Password
                      </label>
                      <Input
                        type="password"
                        value={resetConfirmPassword}
                        onChange={(e) => setResetConfirmPassword(e.target.value)}
                        placeholder="••••••••••••"
                        autoComplete="new-password"
                        required
                      />
                      <p className="text-[10px] text-[var(--text-muted)] mt-1">
                        10–64 characters with at least one uppercase letter, lowercase letter, and digit.
                      </p>
                    </div>
                  </>
                )}

                <Button
                  type="submit"
                  variant="primary"
                  className="w-full justify-center"
                  disabled={loading || verificationCode.length !== 6 || otpSecondsRemaining <= 0}
                >
                  {verificationFlow === 'forgot_password' ? (
                    <KeyRound className="w-3.5 h-3.5" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  )}
                  {loading
                    ? 'Verifying...'
                    : verificationFlow === 'forgot_password'
                    ? 'Verify Code & Reset Password'
                    : 'Verify & Enter Workspace'}
                </Button>

                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={handleResendCode}
                    disabled={loading || resendCooldownSeconds > 0}
                    className={`text-xs ${
                      resendCooldownSeconds > 0
                        ? 'text-[var(--text-muted)] cursor-not-allowed'
                        : 'text-[#2962FF] hover:underline cursor-pointer'
                    }`}
                  >
                    {resendCooldownSeconds > 0
                      ? `Resend code in ${resendCooldownSeconds}s`
                      : 'Resend verification code'}
                  </button>

                  {verificationFlow === 'register' && (
                    <button
                      type="button"
                      onClick={() => handleModeSwitch('register')}
                      className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Back to Sign Up
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                {mode === 'forgot_password' && (
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('login')}
                    className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to Sign In
                  </button>
                )}

                {mode === 'register' && (
                  <>
                    <div>
                      <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                        Full Name
                      </label>
                      <Input
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Alex Mercer"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                        Role / Desk Title
                      </label>
                      <Input
                        value={roleTitle}
                        onChange={(e) => setRoleTitle(e.target.value)}
                        placeholder="Quantitative Trader"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                    Email Address
                  </label>
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="trader@kestrel.local"
                    autoComplete="email"
                    required
                  />
                </div>

                {(mode === 'login' || mode === 'register') && (
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                        Password
                      </label>
                      {mode === 'login' && (
                        <button
                          type="button"
                          onClick={() => handleModeSwitch('forgot_password')}
                          className="text-[11px] text-[#2962FF] hover:underline cursor-pointer"
                        >
                          Forgot password?
                        </button>
                      )}
                    </div>
                    <Input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••••••"
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      required
                    />
                  </div>
                )}

                {mode === 'register' && (
                  <div>
                    <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                      Confirm Password
                    </label>
                    <Input
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="••••••••••••"
                      autoComplete="new-password"
                      required
                    />
                    <p className="text-[10px] text-[var(--text-muted)] mt-1">
                      10–64 characters with at least one uppercase letter, lowercase letter, and digit.
                    </p>
                  </div>
                )}

                <Button type="submit" variant="primary" className="w-full justify-center" disabled={loading}>
                  {mode === 'login' ? (
                    <LogIn className="w-3.5 h-3.5" />
                  ) : mode === 'email_code' ? (
                    <Mail className="w-3.5 h-3.5" />
                  ) : mode === 'forgot_password' ? (
                    <KeyRound className="w-3.5 h-3.5" />
                  ) : (
                    <UserPlus className="w-3.5 h-3.5" />
                  )}
                  {loading
                    ? 'Sending...'
                    : mode === 'login'
                    ? 'Sign In'
                    : mode === 'email_code'
                    ? 'Send Sign-In Verification Code'
                    : mode === 'forgot_password'
                    ? 'Send Password Reset Code'
                    : 'Sign Up & Verify Email'}
                </Button>
              </>
            )}
          </form>
        )}

        <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)] pt-2 border-t border-[var(--border-subtle)]">
          <Lock className="w-3 h-3 shrink-0" />
          <span>Protected by Google ID verification, 6-digit email OTP & short-lived JWTs.</span>
        </div>
      </Panel>
    </div>
  );
}
