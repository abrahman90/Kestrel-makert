import React, { memo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, BookOpen } from 'lucide-react';
import { JOURNAL_SECTION_CONTENT } from '../../content/landing';
import { Reveal } from '../ui/Reveal';

export const JournalSection = memo(function JournalSection() {
  return (
    <section
      aria-labelledby="journal-section-heading"
      className="border-b border-[var(--k-border)] bg-[var(--k-bg-alt)] py-16 sm:py-24"
    >
      <div className="mx-auto max-w-[var(--k-container-max)] px-4 sm:px-6">
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <Reveal className="order-2 lg:order-1 lg:col-span-6">
            <div className="overflow-hidden rounded-[var(--k-radius-xl)] border border-[var(--k-border-strong)] bg-[var(--k-surface)] shadow-[var(--k-shadow-card)]">
              <div className="flex items-center justify-between border-b border-[var(--k-border)] px-4 py-3 text-xs">
                <span className="inline-flex items-center gap-2 font-semibold text-[var(--k-text)]">
                  <BookOpen className="h-4 w-4 text-[var(--k-up)]" aria-hidden="true" />
                  Recent Trade Reviews
                </span>
                <span className="font-mono text-[11px] text-[var(--k-up)]">Win rate 75%</span>
              </div>
              <div className="divide-y divide-[var(--k-border)]">
                {JOURNAL_SECTION_CONTENT.entries.map((entry) => {
                  const isWin = entry.outcome === 'Win';
                  return (
                    <div
                      key={`${entry.pair}-${entry.setup}`}
                      className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 font-mono">
                          <span className="font-semibold text-[var(--k-text)]">{entry.pair}</span>
                          <span className="rounded bg-[var(--k-bg-alt)] px-1.5 py-0.5 text-[10px] text-[var(--k-text-muted)]">
                            {entry.tf}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[var(--k-text-secondary)]">
                          {entry.setup}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-[var(--k-radius-sm)] px-2 py-1 font-mono text-xs font-semibold tabular-nums ${
                          isWin
                            ? 'bg-[var(--k-up-soft)] text-[#26c9ad]'
                            : 'bg-[var(--k-down-soft)] text-[#ff7380]'
                        }`}
                      >
                        {entry.rr}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </Reveal>

          <Reveal delay={0.08} className="order-1 space-y-5 lg:order-2 lg:col-span-6">
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--k-up)]">
              {JOURNAL_SECTION_CONTENT.eyebrow}
            </p>
            <h2
              id="journal-section-heading"
              className="text-2xl font-bold tracking-tight text-[var(--k-text)] sm:text-3xl"
            >
              {JOURNAL_SECTION_CONTENT.heading}
            </h2>
            <p className="text-sm leading-relaxed text-[var(--k-text-secondary)] sm:text-base">
              {JOURNAL_SECTION_CONTENT.description}
            </p>
            <Link
              to="/journal"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#7da2ff] hover:text-white kestrel-focus-ring rounded-[var(--k-radius-sm)]"
            >
              Explore Kestrel Journal
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Reveal>
        </div>
      </div>
    </section>
  );
});

export default JournalSection;
