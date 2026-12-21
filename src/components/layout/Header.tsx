import React, { useCallback, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Menu, TrendingUp, X } from 'lucide-react';
import { SITE_BRAND } from '../../content/landing';
import { useAuth } from '../../hooks/useAuth';
import { useScrolled } from '../../hooks/useScrolled';
import { Button } from '../ui/Button';
import { UserMenu } from '../auth/UserMenu';
import { MenuOverlay } from './MenuOverlay';

/**
 * Sticky public header: transparent at top, blurred dark surface after 40px scroll.
 * Strictly two primary actions ("Launch Chart" + "Sign up" or <UserMenu />) plus hamburger menu.
 */
export function Header() {
  const scrolled = useScrolled(40);
  const { user, loading, openAuthModal } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const hamburgerRef = useRef<HTMLButtonElement>(null);

  const closeMenu = useCallback(() => setMenuOpen(false), []);

  return (
    <>
      <header
        className={`sticky top-0 z-50 h-[var(--k-header-h)] w-full transition-colors duration-200 ${
          scrolled || menuOpen
            ? 'border-b border-[var(--k-border)] bg-[var(--k-header-blur)] backdrop-blur-md'
            : 'border-b border-transparent bg-transparent'
        }`}
      >
        <div className="mx-auto flex h-full max-w-[var(--k-container-max)] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              ref={hamburgerRef}
              type="button"
              aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={menuOpen}
              aria-controls="kestrel-menu-overlay"
              onClick={() => setMenuOpen((prev) => !prev)}
              className="flex h-9 w-9 items-center justify-center rounded-[var(--k-radius-md)] border border-[var(--k-border)] bg-[var(--k-surface)]/80 text-[var(--k-text)] transition-colors hover:bg-[var(--k-surface-hover)] cursor-pointer kestrel-focus-ring"
            >
              {menuOpen ? <X className="h-4 w-4" aria-hidden="true" /> : <Menu className="h-4 w-4" aria-hidden="true" />}
            </button>

            <Link
              to="/"
              className="flex items-center gap-2 text-base font-bold tracking-tight text-[var(--k-text)] kestrel-focus-ring rounded-[var(--k-radius-sm)]"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-[var(--k-radius-sm)] bg-[var(--k-accent)] text-white shadow-sm">
                <TrendingUp className="h-4 w-4" aria-hidden="true" />
              </span>
              <span>{SITE_BRAND.name}</span>
            </Link>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5">
            <Button to="/chart" variant="secondary" size="sm">
              Launch Chart
            </Button>

            {!loading && user ? (
              <UserMenu />
            ) : (
              <Button variant="primary" size="sm" onClick={openAuthModal}>
                Sign up
              </Button>
            )}
          </div>
        </div>
      </header>

      <MenuOverlay open={menuOpen} onClose={closeMenu} triggerRef={hamburgerRef} />
    </>
  );
}
