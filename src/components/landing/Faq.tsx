import React, { memo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown } from 'lucide-react';
import { FAQ_ITEMS } from '../../content/landing';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { Reveal } from '../ui/Reveal';

/**
 * Accessible FAQ accordion: strictly one item open at a time, animated with Framer Motion,
 * complete aria-expanded / aria-controls semantics, respecting prefers-reduced-motion.
 */
export const Faq = memo(function Faq() {
  const [openId, setOpenId] = useState<string | null>(FAQ_ITEMS[0]?.id ?? null);
  const reduced = useReducedMotion();

  return (
    <section
      aria-labelledby="faq-heading"
      className="border-b border-[var(--k-border)] bg-[var(--k-bg-alt)] py-16 sm:py-24"
    >
      <div className="mx-auto max-w-3xl px-4 sm:px-6">
        <Reveal>
          <div className="text-center">
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--k-accent)]">
              FAQ
            </p>
            <h2
              id="faq-heading"
              className="mt-2 text-2xl font-bold tracking-tight text-[var(--k-text)] sm:text-3xl"
            >
              Frequently asked questions
            </h2>
          </div>
        </Reveal>

        <div className="mt-8 space-y-3">
          {FAQ_ITEMS.map((item) => {
            const isOpen = openId === item.id;
            const panelId = `${item.id}-panel`;
            return (
              <div
                key={item.id}
                className="overflow-hidden rounded-[var(--k-radius-lg)] border border-[var(--k-border)] bg-[var(--k-surface)]"
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => setOpenId((prev) => (prev === item.id ? null : item.id))}
                  className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold text-[var(--k-text)] transition-colors hover:bg-[var(--k-surface-hover)] cursor-pointer kestrel-focus-ring"
                >
                  <span>{item.question}</span>
                  <ChevronDown
                    aria-hidden="true"
                    className={`h-4 w-4 shrink-0 text-[var(--k-text-secondary)] transition-transform duration-200 ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      id={panelId}
                      role="region"
                      initial={reduced ? false : { height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={reduced ? undefined : { height: 0, opacity: 0 }}
                      transition={{ duration: reduced ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
                      className="overflow-hidden"
                    >
                      <p className="border-t border-[var(--k-border)] px-5 py-4 text-sm leading-relaxed text-[var(--k-text-secondary)]">
                        {item.answer}
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
});

export default Faq;
