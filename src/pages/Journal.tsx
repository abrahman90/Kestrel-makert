import React from 'react';
import { BookOpen, ArrowRight } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Reveal } from '../components/ui/Reveal';

export function Journal() {
  return (
    <section className="mx-auto max-w-[var(--k-container-max)] px-4 py-16 sm:px-6 sm:py-24">
      <Reveal>
        <div className="max-w-2xl space-y-4">
          <span className="inline-flex items-center gap-2 rounded-[var(--k-radius-pill)] border border-[var(--k-border-strong)] bg-[var(--k-surface)] px-3 py-1 text-xs font-medium text-[var(--k-up)]">
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            Trade Journal
          </span>
          <h1 className="text-3xl font-bold tracking-tight text-[var(--k-text)] sm:text-4xl">
            Structured execution logs tied directly to your charts.
          </h1>
          <p className="text-sm leading-relaxed text-[var(--k-text-secondary)] sm:text-base">
            Tag setups by session, attach saved chart snapshots, track realized R-multiples, and
            audit win rate across pairs and timeframes. Full standalone journal workspace coming
            soon.
          </p>
          <div className="pt-2">
            <Button to="/chart" variant="primary" size="md">
              Launch Chart Workspace
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
