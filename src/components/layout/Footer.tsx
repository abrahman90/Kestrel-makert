import React from 'react';
import { Link } from 'react-router-dom';
import { TrendingUp } from 'lucide-react';
import { FOOTER_COLUMNS, SITE_BRAND } from '../../content/landing';

export function Footer() {
  return (
    <footer className="border-t border-[var(--k-border)] bg-[var(--k-bg-alt)]">
      <div className="mx-auto max-w-[var(--k-container-max)] px-4 py-12 sm:px-6">
        <div className="grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-3">
            <Link
              to="/"
              className="inline-flex items-center gap-2 text-base font-bold tracking-tight text-[var(--k-text)] kestrel-focus-ring rounded-[var(--k-radius-sm)]"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-[var(--k-radius-sm)] bg-[var(--k-accent)] text-white">
                <TrendingUp className="h-4 w-4" aria-hidden="true" />
              </span>
              <span>{SITE_BRAND.name}</span>
            </Link>
            <p className="max-w-xs text-xs leading-relaxed text-[var(--k-text-secondary)]">
              {SITE_BRAND.tagline}
            </p>
          </div>

          {FOOTER_COLUMNS.map((col) => (
            <div key={col.heading} className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--k-text-muted)]">
                {col.heading}
              </h2>
              <ul className="space-y-2">
                {col.links.map((link) => (
                  <li key={link.label}>
                    <Link
                      to={link.to}
                      className="text-sm text-[var(--k-text-secondary)] transition-colors hover:text-[var(--k-text)] kestrel-focus-ring rounded-[var(--k-radius-sm)]"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-3 border-t border-[var(--k-border)] pt-6 text-xs text-[var(--k-text-muted)] sm:flex-row sm:items-center">
          <p>{SITE_BRAND.copyright}</p>
          <p>Market data is for analytical and educational purposes only.</p>
        </div>
      </div>
    </footer>
  );
}
