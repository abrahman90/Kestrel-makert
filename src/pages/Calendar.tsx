import React from 'react';
import { CalendarDays, ArrowRight } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Reveal } from '../components/ui/Reveal';

export function Calendar() {
  return (
    <section className="mx-auto max-w-[var(--k-container-max)] px-4 py-16 sm:px-6 sm:py-24">
      <Reveal>
        <div className="max-w-2xl space-y-4">
          <span className="inline-flex items-center gap-2 rounded-[var(--k-radius-pill)] border border-[var(--k-border-strong)] bg-[var(--k-surface)] px-3 py-1 text-xs font-medium text-[var(--k-amber)]">
            <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
            Economic Calendar
          </span>
          <h1 className="text-3xl font-bold tracking-tight text-[var(--k-text)] sm:text-4xl">
            High-impact macro releases synchronized to your timezone.
          </h1>
          <p className="text-sm leading-relaxed text-[var(--k-text-secondary)] sm:text-base">
            Monitor CPI, NFP, central bank rate decisions, and PMI releases right beside live FX
            and index charts inside the Kestrel workspace.
          </p>
          <div className="pt-2">
            <Button to="/chart" variant="primary" size="md">
              Open Live Calendar in Workspace
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
