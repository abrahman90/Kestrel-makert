import React, { memo } from 'react';
import { LayoutGrid } from 'lucide-react';
import { MULTICHART_CONTENT } from '../../content/landing';
import { Reveal } from '../ui/Reveal';

export const MultiChart = memo(function MultiChart() {
  return (
    <section
      aria-labelledby="multichart-heading"
      className="border-b border-[var(--k-border)] py-16 sm:py-24"
    >
      <div className="mx-auto max-w-[var(--k-container-max)] px-4 sm:px-6">
        <Reveal>
          <div className="max-w-2xl space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--k-purple)]">
              {MULTICHART_CONTENT.eyebrow}
            </p>
            <h2
              id="multichart-heading"
              className="text-2xl font-bold tracking-tight text-[var(--k-text)] sm:text-3xl"
            >
              {MULTICHART_CONTENT.heading}
            </h2>
            <p className="text-sm leading-relaxed text-[var(--k-text-secondary)] sm:text-base">
              {MULTICHART_CONTENT.description}
            </p>
          </div>
        </Reveal>

        <Reveal delay={0.08}>
          <div className="mt-8 grid grid-cols-1 gap-3 rounded-[var(--k-radius-xl)] border border-[var(--k-border-strong)] bg-[var(--k-bg-alt)] p-3 sm:grid-cols-2">
            {MULTICHART_CONTENT.panes.map((pane, idx) => (
              <div
                key={pane.symbol}
                className="flex flex-col justify-between rounded-[var(--k-radius-lg)] border border-[var(--k-border)] bg-[var(--k-surface)] p-4"
              >
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="inline-flex items-center gap-2 font-semibold text-[var(--k-text)]">
                    <LayoutGrid className="h-3.5 w-3.5 text-[var(--k-text-muted)]" aria-hidden="true" />
                    {pane.symbol} · {pane.tf}
                  </span>
                  <span className={pane.positive ? 'text-[#26c9ad]' : 'text-[#ff7380]'}>
                    {pane.change}
                  </span>
                </div>

                {/* Stylized lightweight SVG candlestick preview per pane */}
                <svg
                  viewBox="0 0 240 68"
                  className="mt-4 h-16 w-full"
                  aria-hidden="true"
                >
                  {Array.from({ length: 16 }).map((_, b) => {
                    const x = 8 + b * 14.5;
                    const wave = Math.sin((b + idx * 2.1) * 0.55);
                    const h = 10 + Math.abs(wave) * 18;
                    const y = 34 - wave * 14 - h / 2;
                    const up = (b + idx) % 3 !== 0;
                    const fill = up ? '#089981' : '#f23645';
                    return (
                      <g key={b}>
                        <line
                          x1={x + 4}
                          x2={x + 4}
                          y1={Math.max(4, y - 6)}
                          y2={Math.min(64, y + h + 6)}
                          stroke={fill}
                          strokeWidth="1.2"
                        />
                        <rect x={x} y={y} width="8" height={Math.max(4, h)} rx="1" fill={fill} />
                      </g>
                    );
                  })}
                </svg>
              </div>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  );
});

export default MultiChart;
