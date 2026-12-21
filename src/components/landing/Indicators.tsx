import React, { memo, useEffect, useRef, useState } from 'react';
import { useInView } from 'motion/react';
import { Code2 } from 'lucide-react';
import { INDICATORS_CONTENT } from '../../content/landing';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { Reveal } from '../ui/Reveal';

/**
 * Indicators section featuring a line-by-line typing code card that triggers once in view
 * and immediately renders complete code when `prefers-reduced-motion` is active.
 */
export const Indicators = memo(function Indicators() {
  const codeCardRef = useRef<HTMLDivElement>(null);
  const inView = useInView(codeCardRef, { once: true, margin: '-40px' });
  const reduced = useReducedMotion();

  const totalLines = INDICATORS_CONTENT.codeLines.length;
  const [visibleLines, setVisibleLines] = useState<number>(() => (reduced ? totalLines : 0));

  useEffect(() => {
    if (reduced) {
      setVisibleLines(totalLines);
      return;
    }
    if (!inView) return;

    let current = 0;
    const intervalId = window.setInterval(() => {
      current += 1;
      setVisibleLines(current);
      if (current >= totalLines) {
        window.clearInterval(intervalId);
      }
    }, 240);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [inView, reduced, totalLines]);

  return (
    <section
      aria-labelledby="indicators-heading"
      className="border-b border-[var(--k-border)] py-16 sm:py-24"
    >
      <div className="mx-auto max-w-[var(--k-container-max)] px-4 sm:px-6">
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <Reveal className="space-y-5 lg:col-span-5">
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--k-amber)]">
              {INDICATORS_CONTENT.eyebrow}
            </p>
            <h2
              id="indicators-heading"
              className="text-2xl font-bold tracking-tight text-[var(--k-text)] sm:text-3xl"
            >
              {INDICATORS_CONTENT.heading}
            </h2>
            <p className="text-sm leading-relaxed text-[var(--k-text-secondary)] sm:text-base">
              {INDICATORS_CONTENT.description}
            </p>
          </Reveal>

          <Reveal delay={0.08} className="lg:col-span-7">
            <div
              ref={codeCardRef}
              className="overflow-hidden rounded-[var(--k-radius-xl)] border border-[var(--k-border-strong)] bg-[#0c1018] shadow-[var(--k-shadow-card)]"
            >
              <div className="flex items-center justify-between border-b border-[var(--k-border)] bg-[var(--k-surface)] px-4 py-2.5 text-xs">
                <span className="inline-flex items-center gap-2 font-mono text-[var(--k-text-secondary)]">
                  <Code2 className="h-3.5 w-3.5 text-[var(--k-accent)]" aria-hidden="true" />
                  {INDICATORS_CONTENT.codeTitle}
                </span>
                <span className="font-mono text-[10px] text-[var(--k-up)]">Web Worker · O(1) tick</span>
              </div>

              <pre className="min-h-[224px] overflow-x-auto p-4 font-mono text-xs leading-6 text-[#d6e0f5] sm:p-5 sm:text-[13px]">
                <code>
                  {INDICATORS_CONTENT.codeLines.slice(0, visibleLines).map((line, idx) => (
                    <div key={line} className="flex gap-4">
                      <span
                        aria-hidden="true"
                        className="w-5 shrink-0 select-none text-right text-[var(--k-text-muted)]"
                      >
                        {idx + 1}
                      </span>
                      <span className="whitespace-pre">{line}</span>
                    </div>
                  ))}
                  {!reduced && visibleLines < totalLines && (
                    <div className="flex gap-4">
                      <span aria-hidden="true" className="w-5 shrink-0 text-right text-[var(--k-text-muted)]">
                        {visibleLines + 1}
                      </span>
                      <span
                        aria-hidden="true"
                        className="inline-block h-4 w-2 translate-y-1 bg-[var(--k-accent)]"
                      />
                    </div>
                  )}
                </code>
              </pre>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
});

export default Indicators;
