import React, { memo } from 'react';
import { Bell, Mail, Volume2 } from 'lucide-react';
import { ALERTS_CONTENT } from '../../content/landing';
import { Reveal } from '../ui/Reveal';

export const Alerts = memo(function Alerts() {
  return (
    <section
      aria-labelledby="alerts-heading"
      className="border-b border-[var(--k-border)] bg-[var(--k-bg-alt)] py-16 sm:py-24"
    >
      <div className="mx-auto max-w-[var(--k-container-max)] px-4 sm:px-6">
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <Reveal className="order-2 lg:order-1 lg:col-span-6">
            <div className="space-y-3">
              {ALERTS_CONTENT.items.map((item) => {
                const triggered = item.status === 'Triggered';
                return (
                  <div
                    key={`${item.symbol}-${item.condition}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--k-radius-lg)] border border-[var(--k-border-strong)] bg-[var(--k-surface)] p-4"
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--k-radius-md)] ${
                          triggered
                            ? 'bg-[var(--k-up-soft)] text-[var(--k-up)]'
                            : 'bg-[var(--k-accent-soft)] text-[#7da2ff]'
                        }`}
                      >
                        <Bell className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div>
                        <p className="font-mono text-xs font-bold text-[var(--k-text)]">
                          {item.symbol} · {item.condition}
                        </p>
                        <p className="mt-1 inline-flex items-center gap-2 text-xs text-[var(--k-text-secondary)]">
                          <Volume2 className="h-3.5 w-3.5 text-[var(--k-text-muted)]" aria-hidden="true" />
                          <Mail className="h-3.5 w-3.5 text-[var(--k-text-muted)]" aria-hidden="true" />
                          {item.channel}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`rounded-[var(--k-radius-pill)] px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                        triggered
                          ? 'bg-[var(--k-up-soft)] text-[#26c9ad]'
                          : 'bg-[var(--k-bg-alt)] text-[var(--k-text-secondary)]'
                      }`}
                    >
                      {item.status}
                    </span>
                  </div>
                );
              })}
            </div>
          </Reveal>

          <Reveal delay={0.08} className="order-1 space-y-5 lg:order-2 lg:col-span-6">
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--k-cyan)]">
              {ALERTS_CONTENT.eyebrow}
            </p>
            <h2
              id="alerts-heading"
              className="text-2xl font-bold tracking-tight text-[var(--k-text)] sm:text-3xl"
            >
              {ALERTS_CONTENT.heading}
            </h2>
            <p className="text-sm leading-relaxed text-[var(--k-text-secondary)] sm:text-base">
              {ALERTS_CONTENT.description}
            </p>
          </Reveal>
        </div>
      </div>
    </section>
  );
});

export default Alerts;
