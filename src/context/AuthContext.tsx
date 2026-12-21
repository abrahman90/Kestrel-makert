import React, { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AuthUserDto, kestrelApi, KestrelApiError } from '../api/kestrelApi';
import { usePlatform } from './PlatformContext';

export type AuthErrorCode = 'popup_blocked' | 'cancelled' | 'network' | 'not_configured' | 'unknown';

export interface AuthErrorState {
  code: AuthErrorCode;
  message: string;
}

export interface AuthUserSummary {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: string;
}

export interface AuthContextValue {
  user: AuthUserSummary | null;
  loading: boolean;
  signingIn: boolean;
  googleConfigured: boolean;
  authModalOpen: boolean;
  authError: AuthErrorState | null;
  openAuthModal: () => void;
  closeAuthModal: () => void;
  clearAuthError: () => void;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
}

interface GooglePromptMoment {
  isNotDisplayed?: () => boolean;
  isSkippedMoment?: () => boolean;
  isDismissedMoment?: () => boolean;
  getNotDisplayedReason?: () => string;
  getDismissedReason?: () => string;
}

interface GoogleIdentityApi {
  initialize: (config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    ux_mode?: 'popup' | 'redirect';
  }) => void;
  prompt: (momentListener?: (notification: GooglePromptMoment) => void) => void;
  cancel?: () => void;
}

const GOOGLE_CLIENT_ID: string =
  (typeof import.meta !== 'undefined' &&
    typeof import.meta.env?.VITE_GOOGLE_CLIENT_ID === 'string' &&
    import.meta.env.VITE_GOOGLE_CLIENT_ID.trim()) ||
  '';

export const AuthContext = createContext<AuthContextValue | null>(null);

function toUserSummary(profile: AuthUserDto | null): AuthUserSummary | null {
  if (!profile) return null;
  return {
    id: profile.id,
    name: profile.fullName || profile.email.split('@')[0] || 'Trader',
    email: profile.email,
    avatarUrl: profile.avatarUrl ?? null,
    role: profile.role || 'USER',
  };
}

function loadGoogleIdentityScript(): Promise<GoogleIdentityApi> {
  return new Promise((resolve, reject) => {
    const existing = (window as unknown as { google?: { accounts?: { id?: GoogleIdentityApi } } })
      .google?.accounts?.id;
    if (existing) {
      resolve(existing);
      return;
    }

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existingScript) {
      existingScript.addEventListener(
        'load',
        () => {
          const api = (window as unknown as { google?: { accounts?: { id?: GoogleIdentityApi } } })
            .google?.accounts?.id;
          if (api) resolve(api);
          else reject(new Error('Google Identity script loaded without API'));
        },
        { once: true }
      );
      existingScript.addEventListener(
        'error',
        () => reject(new Error('Network error loading Google sign-in script')),
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => {
      const api = (window as unknown as { google?: { accounts?: { id?: GoogleIdentityApi } } })
        .google?.accounts?.id;
      if (api) resolve(api);
      else reject(new Error('Google Identity script loaded without API'));
    };
    script.onerror = () => reject(new Error('Network error loading Google sign-in script'));
    document.head.appendChild(script);
  });
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { authReady, authUser, completeAuth, logout } = usePlatform();
  const navigate = useNavigate();

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<AuthErrorState | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const user = useMemo(() => toUserSummary(authUser), [authUser]);

  const openAuthModal = useCallback(() => {
    setAuthError(null);
    setAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setAuthModalOpen(false);
    setAuthError(null);
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);

    if (!GOOGLE_CLIENT_ID) {
      setAuthError({
        code: 'not_configured',
        message:
          'Google Sign-In is not configured yet (set VITE_GOOGLE_CLIENT_ID in .env). You can still sign in with email inside the chart workspace.',
      });
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setAuthError({
        code: 'network',
        message: 'You appear to be offline. Check your connection and try again.',
      });
      return;
    }

    setSigningIn(true);
    try {
      const gsi = await loadGoogleIdentityScript();
      const credential = await new Promise<string>((resolve, reject) => {
        let settled = false;
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          fn();
        };

        gsi.initialize({
          client_id: GOOGLE_CLIENT_ID,
          ux_mode: 'popup',
          callback: (resp) => {
            if (resp.credential) {
              finish(() => resolve(resp.credential!));
            } else {
              finish(() => reject({ code: 'cancelled', message: 'Sign-in was cancelled.' }));
            }
          },
        });

        gsi.prompt((moment) => {
          if (moment.isNotDisplayed?.()) {
            const reason = moment.getNotDisplayedReason?.() || '';
            const blocked =
              reason.includes('suppressed') ||
              reason.includes('browser_not_supported') ||
              reason.includes('opt_out');
            finish(() =>
              reject({
                code: blocked ? 'popup_blocked' : 'cancelled',
                message: blocked
                  ? 'Google sign-in popup was blocked by your browser. Please allow popups or continue via /chart.'
                  : 'Google sign-in prompt could not be displayed. Please try again or continue via /chart.',
              })
            );
          } else if (moment.isDismissedMoment?.()) {
            const reason = moment.getDismissedReason?.() || '';
            if (reason !== 'credential_returned') {
              finish(() =>
                reject({
                  code: 'cancelled',
                  message: 'Google sign-in was cancelled before completing.',
                })
              );
            }
          } else if (moment.isSkippedMoment?.()) {
            finish(() =>
              reject({
                code: 'cancelled',
                message: 'Google sign-in was closed. Try again whenever you are ready.',
              })
            );
          }
        });
      });

      const authResponse = await kestrelApi.loginWithGoogle(credential);
      if (!mountedRef.current) return;
      completeAuth(authResponse);
      setAuthModalOpen(false);
      setAuthError(null);
      navigate('/chart');
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      if (
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        'message' in err &&
        typeof (err as { message: unknown }).message === 'string'
      ) {
        const typed = err as { code: AuthErrorCode; message: string };
        setAuthError({ code: typed.code, message: typed.message });
      } else if (err instanceof KestrelApiError) {
        setAuthError({ code: 'network', message: err.message });
      } else if (err instanceof Error && err.message.toLowerCase().includes('network')) {
        setAuthError({
          code: 'network',
          message: 'Network error contacting Google Sign-In. Please check your connection.',
        });
      } else {
        setAuthError({
          code: 'unknown',
          message: err instanceof Error ? err.message : 'Unable to complete Google sign-in.',
        });
      }
    } finally {
      if (mountedRef.current) {
        setSigningIn(false);
      }
    }
  }, [completeAuth, navigate]);

  const signOut = useCallback(async () => {
    await logout();
  }, [logout]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading: !authReady,
      signingIn,
      googleConfigured: Boolean(GOOGLE_CLIENT_ID),
      authModalOpen,
      authError,
      openAuthModal,
      closeAuthModal,
      clearAuthError,
      signInWithGoogle,
      signOut,
    }),
    [
      user,
      authReady,
      signingIn,
      authModalOpen,
      authError,
      openAuthModal,
      closeAuthModal,
      clearAuthError,
      signInWithGoogle,
      signOut,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
