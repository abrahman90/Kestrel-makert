import React from 'react';
import { Loader2 } from 'lucide-react';

export interface GoogleButtonProps {
  onClick: () => void;
  loading?: boolean;
  label?: string;
  className?: string;
}

export function GoogleButton({
  onClick,
  loading = false,
  label = 'Continue with Google',
  className = '',
}: GoogleButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={loading}
      className={`flex h-12 w-full items-center justify-center gap-3 rounded-[var(--k-radius-md)] border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-900 shadow-sm transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer kestrel-focus-ring ${className}`}
    >
      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin text-slate-700" aria-hidden="true" />
      ) : (
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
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
      )}
      <span>{loading ? 'Connecting to Google…' : label}</span>
    </button>
  );
}
