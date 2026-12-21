import React, { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight } from 'lucide-react';
import { MENU_LINKS } from '../../content/landing';
import { useReducedMotion } from '../../hooks/useReducedMotion';

export interface MenuOverlayProps {
  open: boolean;
  onClose: () => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
}

/**
 * Full-width animated navigation drawer with 40ms staggered items, Esc/outside-click/route-change
 * dismissal, body scroll locking, and focus management returning to the hamburger trigger.
 */
export function MenuOverlay({ open, onClose, triggerRef }: MenuOverlayProps) {
  const reduced = useReducedMotion();
  const location = useLocation();
  const panelRef = useRef<HTMLDivElement>(null);
  const firstLinkRef = useRef<HTMLAnchorElement>(null);
  const prevPathRef = useRef(location.pathname);

  // Close automatically on route change
  useEffect(() => {
    if (prevPathRef.current !== location.pathname) {
      prevPathRef.current = location.pathname;
      if (open) onClose();
    }
  }, [location.pathname, open, onClose]);

  // Body scroll lock, Esc key, focus handoff & restore
  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const rafId = window.requestAnimationFrame(() => {
      firstLinkRef.current?.focus();
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      triggerRef.current?.focus();
    };
  }, [open, onClose, triggerRef]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          id="kestrel-menu-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Site navigation"
          className="fixed inset-x-0 top-[var(--k-header-h)] bottom-0 z-40"
          style={{ backgroundColor: 'var(--k-overlay-backdrop)' }}
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reduced ? undefined : { opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.18 }}
          onMouseDown={(e) => {
            if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
              onClose();
            }
          }}
        >
          <motion.nav
            ref={panelRef}
            aria-label="Primary menu"
            className="w-full border-b border-[var(--k-border-strong)] bg-[var(--k-bg-alt)] shadow-[var(--k-shadow-modal)]"
            initial={reduced ? false : { opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? undefined : { opacity: 0, y: -12 }}
            transition={{ duration: reduced ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="mx-auto max-w-[var(--k-container-max)] px-4 py-6 sm:px-6">
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
                {MENU_LINKS.map((item, idx) => (
                  <motion.li
                    key={item.to}
                    initial={reduced ? false : { opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduced ? undefined : { opacity: 0, y: 6 }}
                    transition={{
                      duration: reduced ? 0 : 0.2,
                      delay: reduced ? 0 : idx * 0.04,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                  >
                    <Link
                      ref={idx === 0 ? firstLinkRef : undefined}
                      to={item.to}
                      onClick={onClose}
                      className="group flex h-full flex-col justify-between rounded-[var(--k-radius-lg)] border border-[var(--k-border)] bg-[var(--k-surface)] p-4 transition-colors hover:border-[var(--k-border-strong)] hover:bg-[var(--k-surface-hover)] kestrel-focus-ring"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[var(--k-text)]">
                          {item.label}
                        </span>
                        <ArrowUpRight
                          className="h-4 w-4 text-[var(--k-text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--k-accent)]"
                          aria-hidden="true"
                        />
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-[var(--k-text-secondary)]">
                        {item.description}
                      </p>
                    </Link>
                  </motion.li>
                ))}
              </ul>
            </div>
          </motion.nav>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
