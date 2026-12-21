import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, CandlestickChart, ChevronDown, LogOut } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';

function getInitials(name: string, email: string): string {
  const source = name.trim() || email.trim();
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase() || 'KT';
}

export function UserMenu() {
  const { user, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!user) return null;

  const initials = getInitials(user.name, user.email);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex h-9 items-center gap-2 rounded-[var(--k-radius-pill)] border border-[var(--k-border-strong)] bg-[var(--k-surface)] pl-1.5 pr-2.5 text-xs font-semibold text-[var(--k-text)] transition-colors hover:bg-[var(--k-surface-hover)] cursor-pointer kestrel-focus-ring"
      >
        {user.avatarUrl ? (
          <img
            src={user.avatarUrl}
            alt={user.name}
            className="h-6 w-6 rounded-full object-cover"
          />
        ) : (
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--k-accent)] text-[10px] font-bold text-white">
            {initials}
          </span>
        )}
        <span className="hidden sm:inline max-w-[110px] truncate">{user.name}</span>
        <ChevronDown className="h-3.5 w-3.5 text-[var(--k-text-secondary)]" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-52 rounded-[var(--k-radius-lg)] border border-[var(--k-border-strong)] bg-[var(--k-surface)] p-1.5 shadow-[var(--k-shadow-card)] z-50"
        >
          <div className="border-b border-[var(--k-border)] px-2.5 py-2">
            <p className="truncate text-xs font-semibold text-[var(--k-text)]">{user.name}</p>
            <p className="truncate text-[11px] text-[var(--k-text-muted)]">{user.email}</p>
          </div>

          <div className="py-1">
            <Link
              to="/chart"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-[var(--k-radius-sm)] px-2.5 py-2 text-xs font-medium text-[var(--k-text)] hover:bg-[var(--k-surface-hover)] kestrel-focus-ring"
            >
              <CandlestickChart className="h-4 w-4 text-[var(--k-accent)]" aria-hidden="true" />
              Chart
            </Link>
            <Link
              to="/journal"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-[var(--k-radius-sm)] px-2.5 py-2 text-xs font-medium text-[var(--k-text)] hover:bg-[var(--k-surface-hover)] kestrel-focus-ring"
            >
              <BookOpen className="h-4 w-4 text-[var(--k-up)]" aria-hidden="true" />
              Journal
            </Link>
          </div>

          <div className="border-t border-[var(--k-border)] pt-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                void signOut();
              }}
              className="flex w-full items-center gap-2.5 rounded-[var(--k-radius-sm)] px-2.5 py-2 text-xs font-medium text-[#ff9aa4] hover:bg-[var(--k-down-soft)] cursor-pointer kestrel-focus-ring"
            >
              <LogOut className="h-4 w-4 text-[var(--k-down)]" aria-hidden="true" />
              Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
