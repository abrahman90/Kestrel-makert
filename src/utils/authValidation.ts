export function validatePasswordStrength(password: string): string | null {
  if (password.length < 10 || password.length > 64) {
    return 'Password must be 10–64 characters with uppercase, lowercase, and a digit.';
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
    return 'Password must contain at least one uppercase letter, one lowercase letter, and one digit.';
  }
  return null;
}

export function validateEmailAddressFormat(rawEmail: string): string | null {
  const trimmed = rawEmail.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return 'Please enter a valid email address.';
  }
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0 || atIndex !== trimmed.lastIndexOf('@')) {
    return 'Please enter a valid email address.';
  }
  const domain = trimmed.slice(atIndex + 1);
  if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) {
    return 'Please enter an email address with a valid domain.';
  }
  return null;
}

export function formatOtpCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
