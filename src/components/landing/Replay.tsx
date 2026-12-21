import React, { memo } from 'react';
import { CheckCircle2, FastForward, Pause, Play, Rewind } from 'lucide-react';
import { REPLAY_CONTENT } from '../../content/landing';
import { Reveal } from '../ui/Reveal';

export const Replay = memo(function Replay() {
  return (
    <section
      aria-labelledby="replay-heading"
      className="border-b border-[var(--k-border)] py-16 sm:py-24"
    >
      <div className="mx-auto max-w-[var(--k-container-max)] px-4 sm:px-6">
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <Reveal className="space-y-5 lg:col-span-6">
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--k-accent)]">
              {REPLAY_CONTENT.eyebrow}
            </p>
            <h2
              id="replay-heading"
              className="text-2xl font-bold tracking-tight text-[var(--k-text)] sm:text-3xl"
            >
              {REPLAY_CONTENT.heading}
            </h2>
            <p className="text-sm leading-relaxed text-[var(--k-text-secondary)] sm:text-base">
              {REPLAY_CONTENT.description}
            </p>
            <ul className="space-y-2.5 pt-1">
              {REPLAY_CONTENT.bullets.map((bullet) => (
                <li
                  key={bullet}
                  className="flex items-start gap-2.5 text-sm text-[var(--k-text)]"
                >
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--k-up)]"
                    aria-hidden="true"
                  />
                  <span>{bullet}</span>
                </li>
              ))}
            </ul>
          </Reveal>

          <Reveal delay={0.1} className="lg:col-span-6">
            <div className="rounded-[var(--k-radius-xl)] border border-[var(--k-border-strong)] bg-[var(--k-surface)] p-5 shadow-[var(--k-shadow-card)]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--k-border)] pb-4">
                <div className="flex items-center gap-2 font-mono text-xs">
                  <span className="rounded bg-[var(--k-accent-soft)] px-2 py-0.5 font-semibold text-[#7da2ff]">
                    REPLAY MODE
                  </span>
                  <span className="text-[var(--k-text-secondary)]">GBP/JPY · 15m</span>
                </div>
                <div className="flex items-center gap-1.5 text-[var(--k-text-secondary)]" aria-hidden="true">
                  <span className="rounded border border-[var(--k-border)] bg-[var(--k-bg-alt)] p-1.5">
                    <Rewind className="h-3.5 w-3.5" />
                  </span>
                  <span className="rounded bg-[var(--k-accent)] p-1.5 text-white">
                    <Play className="h-3.5 w-3.5" />
                  </span>
                  <span className="rounded border border-[var(--k-border)] bg-[var(--k-bg-alt)] p-1.5">
                    <Pause className="h-3.5 w-3.5" />
                  </span>
                  <span className="rounded border border-[var(--k-border)] bg-[var(--k-bg-alt)] p-1.5">
                    <FastForward className="h-3.5 w-3.5" />
                  </span>
                </div>
              </div>

              {/* Progress scrubber visual */}
              <div className="my-6 space-y-2">
                <div className="flex items-center justify-between font-mono text-[11px] text-[var(--k-text-muted)]">
                  <span>Bar 1,420 / 5,000</span>
                  <span className="text-[var(--k-up)]">Speed: 3×</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--k-bg-alt)]">
                  <div className="h-full w-[64%] rounded-full bg-gradient-to-r from-[var(--k-accent)] to-[var(--k-up)]" />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                {REPLAY_CONTENT.stats.map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-[var(--k-radius-md)] border border-[var(--k-border)] bg-[var(--k-bg-alt)] p-3"
                  >
                    <p className="text-[11px] text-[var(--k-text-muted)]">{stat.label}</p>
                    <p className="mt-1 font-mono text-sm font-bold text-[var(--k-text)]">
                      {stat.value}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
});

export default Replay;
