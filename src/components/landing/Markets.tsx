import React, { memo, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { MarketCardSeed, MARKETS_CONTENT } from '../../content/landing';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { Reveal } from '../ui/Reveal';

interface LivePreviewCard extends MarketCardSeed {
  flash: 'up' | 'down' | null;
}

/**
 * Single-interval fake ticker hook with clean unmount teardown and reduced-motion/hidden-tab pause.
 */
function useFakeTicker(seeds: MarketCardSeed[], paused: boolean): LivePreviewCard[] {
  const [cards, setCards] = useState<LivePreviewCard[]>(() =>
    seeds.map((s) => ({ ...s, flash: null }))
  );

  useEffect(() => {
    if (paused) {
      setCards((prev) => prev.map((c) => (c.flash ? { ...c, flash: null } : c)));
      return;
    }

    let stepTick = 0;
    const intervalId = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      stepTick += 1;
      const targetIdx = stepTick % seeds.length;

      setCards((prev) =>
        prev.map((card, idx) => {
          if (idx !== targetIdx) {
            return card.flash ? { ...card, flash: null } : card;
          }
          const direction = Math.sin(stepTick * 1.7 + idx * 2.3) >= 0 ? 1 : -1;
          const nextPrice = Number(
            Math.max(card.step, card.price + direction * card.step).toFixed(card.decimals)
          );
          const nextChangePct = Number(
            (card.changePct + direction * 0.02).toFixed(2)
          );
          const nextSpark = [...card.sparkline.slice(1), nextPrice];
          return {
            ...card,
            price: nextPrice,
            changePct: nextChangePct,
            sparkline: nextSpark,
            flash: direction > 0 ? 'up' : 'down',
          };
        })
      );
    }, 1450);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [seeds, paused]);

  return cards;
}

const MiniSparkline = memo(function MiniSparkline({
  points,
  positive,
}: {
  points: number[];
  positive: boolean;
}) {
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = Math.max(max - min, 1e-6);
  const w = 112;
  const h = 32;
  const d = points
    .map((v, i) => {
      const x = (i / Math.max(1, points.length - 1)) * w;
      const y = h - 3 - ((v - min) / span) * (h - 6);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" className="overflow-visible">
      <path
        d={d}
        fill="none"
        stroke={positive ? 'var(--k-up)' : 'var(--k-down)'}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
});

export const Markets = memo(function Markets() {
  const reduced = useReducedMotion();
  const cards = useFakeTicker(MARKETS_CONTENT.cards, reduced);

  return (
    <section
      aria-labelledby="markets-heading"
      className="border-b border-[var(--k-border)] py-16 sm:py-24"
    >
      <div className="mx-auto max-w-[var(--k-container-max)] px-4 sm:px-6">
        <Reveal>
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div className="max-w-2xl space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--k-accent)]">
                {MARKETS_CONTENT.eyebrow}
              </p>
              <h2
                id="markets-heading"
                className="text-2xl font-bold tracking-tight text-[var(--k-text)] sm:text-3xl"
              >
                {MARKETS_CONTENT.heading}
              </h2>
              <p className="text-sm leading-relaxed text-[var(--k-text-secondary)]">
                {MARKETS_CONTENT.subheading}
              </p>
            </div>
            <Link
              to="/chart"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#7da2ff] hover:text-white kestrel-focus-ring rounded-[var(--k-radius-sm)]"
            >
              Open full screener &amp; charts
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </Reveal>

        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((card, idx) => {
            const positive = card.changePct >= 0;
            const flashStyle =
              card.flash === 'up'
                ? 'border-[var(--k-up)]/60 bg-[var(--k-up-soft)]'
                : card.flash === 'down'
                ? 'border-[var(--k-down)]/60 bg-[var(--k-down-soft)]'
                : 'border-[var(--k-border)] bg-[var(--k-surface)]';

            return (
              <Reveal key={card.symbol} delay={idx * 0.04}>
                <Link
                  to="/chart"
                  className={`group flex flex-col justify-between rounded-[var(--k-radius-lg)] border p-4 transition-colors duration-300 hover:border-[var(--k-border-strong)] kestrel-focus-ring ${flashStyle}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-bold text-[var(--k-text)]">
                          {card.symbol}
                        </span>
                        <span className="rounded bg-[var(--k-bg-alt)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--k-text-muted)]">
                          {card.category}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--k-text-secondary)]">{card.name}</p>
                    </div>
                    <span
                      className={`rounded-[var(--k-radius-sm)] px-2 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                        positive
                          ? 'bg-[var(--k-up-soft)] text-[#26c9ad]'
                          : 'bg-[var(--k-down-soft)] text-[#ff7380]'
                      }`}
                    >
                      {positive ? '+' : ''}
                      {card.changePct.toFixed(2)}%
                    </span>
                  </div>

                  <div className="mt-5 flex items-end justify-between gap-3">
                    <span
                      className={`font-mono text-xl font-bold tabular-nums transition-colors duration-300 ${
                        card.flash === 'up'
                          ? 'text-[#26c9ad]'
                          : card.flash === 'down'
                          ? 'text-[#ff7380]'
                          : 'text-[var(--k-text)]'
                      }`}
                    >
                      {card.price.toFixed(card.decimals)}
                    </span>
                    <MiniSparkline points={card.sparkline} positive={positive} />
                  </div>
                </Link>
              </Reveal>
            );
          })}
        </div>

        <p className="mt-4 text-xs text-[var(--k-text-muted)]">{MARKETS_CONTENT.disclaimer}</p>
      </div>
    </section>
  );
});
