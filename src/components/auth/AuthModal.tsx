import React from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { Modal } from '../ui/Modal';
import { GoogleButton } from './GoogleButton';

export function AuthModal() {
  const { authModalOpen, closeAuthModal, signInWithGoogle, signingIn, authError } = useAuth();

  return (
    <Modal
      open={authModalOpen}
      onClose={closeAuthModal}
      title="Create your Kestrel account"
      description="Start charting with 5,000-bar history, bar replay, and synced layouts."
    >
      <div className="space-y-4">
        {authError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-[var(--k-radius-md)] border border-[var(--k-down)]/40 bg-[var(--k-down-soft)] p-3 text-xs text-[#ffb4bc]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--k-down)]" aria-hidden="true" />
            <div className="space-y-1">
              <p className="leading-relaxed">{authError.message}</p>
              {(authError.code === 'not_configured' || authError.code === 'popup_blocked') && (
                <Link
                  to="/chart"
                  onClick={closeAuthModal}
                  className="inline-block font-semibold text-white underline underline-offset-2 kestrel-focus-ring"
                >
                  Open workspace sign-in (Email / Password) →
                </Link>
              )}
            </div>
          </div>
        )}

        <GoogleButton onClick={() => void signInWithGoogle()} loading={signingIn} />

        <div className="text-center text-xs text-[var(--k-text-secondary)]">
          Already have an account?{' '}
          <button
            type="button"
            disabled={signingIn}
            onClick={() => void signInWithGoogle()}
            className="font-semibold text-[var(--k-text)] underline underline-offset-4 hover:text-[var(--k-accent-hover)] disabled:opacity-50 cursor-pointer kestrel-focus-ring"
          >
            Sign in
          </button>
        </div>

        <p className="border-t border-[var(--k-border)] pt-4 text-center text-[11px] leading-relaxed text-[var(--k-text-muted)]">
          By continuing, you agree to Kestrel&apos;s{' '}
          <Link
            to="/contact?topic=terms"
            onClick={closeAuthModal}
            className="text-[var(--k-text-secondary)] underline underline-offset-2 hover:text-[var(--k-text)] kestrel-focus-ring"
          >
            Terms
          </Link>{' '}
          and{' '}
          <Link
            to="/contact?topic=privacy"
            onClick={closeAuthModal}
            className="text-[var(--k-text-secondary)] underline underline-offset-2 hover:text-[var(--k-text)] kestrel-focus-ring"
          >
            Privacy Policy
          </Link>
          .
        </p>
      </div>
    </Modal>
  );
}
