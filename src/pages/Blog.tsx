import React from 'react';
import { FileText, ArrowRight } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Reveal } from '../components/ui/Reveal';

const SAMPLE_POSTS = [
  {
    date: 'Release Note',
    title: '5,000-bar history with background prefetch & Web Worker indicators',
    summary: 'How Kestrel keeps first paint fast while streaming deep history off the main thread.',
  },
  {
    date: 'Engineering',
    title: 'Eliminating timeframe-switch candle spikes with a single chart context',
    summary: 'Why strict requestId gating and one live-tick builder beat competing WebSocket streams.',
  },
];

export function Blog() {
  return (
    <section className="mx-auto max-w-[var(--k-container-max)] px-4 py-16 sm:px-6 sm:py-24">
      <Reveal>
        <div className="max-w-2xl space-y-4">
          <span className="inline-flex items-center gap-2 rounded-[var(--k-radius-pill)] border border-[var(--k-border-strong)] bg-[var(--k-surface)] px-3 py-1 text-xs font-medium text-[#7da2ff]">
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            Kestrel Blog
          </span>
          <h1 className="text-3xl font-bold tracking-tight text-[var(--k-text)] sm:text-4xl">
            Engineering notes &amp; product releases.
          </h1>
          <p className="text-sm leading-relaxed text-[var(--k-text-secondary)] sm:text-base">
            Deep dives into charting performance, market data pipelines, and risk tooling.
          </p>
        </div>
      </Reveal>

      <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2">
        {SAMPLE_POSTS.map((post) => (
          <Reveal key={post.title}>
            <article className="flex h-full flex-col justify-between rounded-[var(--k-radius-lg)] border border-[var(--k-border)] bg-[var(--k-surface)] p-6">
              <div>
                <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--k-accent)]">
                  {post.date}
                </p>
                <h2 className="mt-2 text-lg font-semibold text-[var(--k-text)]">{post.title}</h2>
                <p className="mt-2 text-sm leading-relaxed text-[var(--k-text-secondary)]">
                  {post.summary}
                </p>
              </div>
              <div className="mt-5">
                <Button to="/chart" variant="secondary" size="sm">
                  Try it in the Chart
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </article>
          </Reveal>
        ))}
      </div>
    </section>
  );
}
