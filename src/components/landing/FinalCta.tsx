import React, { memo } from 'react';
import { ArrowRight } from 'lucide-react';
import { FINAL_CTA_CONTENT } from '../../content/landing';
import { useAuth } from '../../hooks/useAuth';
import { Button } from '../ui/Button';
import { Reveal } from '../ui/Reveal';

export const FinalCta = memo(function FinalCta() {
  const { user, openAuthModal } = useAuth();

  return (
    <section aria-labelledby="final-cta-heading" className="py-16 sm:py-24">
      <div className="mx-auto max-w-[var(--k-container-max)] px-4 sm:px-6">
        <Reveal>
          <div className="rounded-[var(--k-radius-xl)] border border-[var(--k-border-strong)] bg-gradient-to-br from-[var(--k-surface)] via-[var(--k-bg-alt)] to-[var(--k-surface)] px-6 py-12 text-center shadow-[var(--k-shadow-card)] sm:px-12 sm:py-16">
            <h2
              id="final-cta-heading"
              className="text-2xl font-bold tracking-tight text-[var(--k-text)] sm:text-4xl"
            >
              {FINAL_CTA_CONTENT.heading}
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-[var(--k-text-secondary)] sm:text-base">
              {FINAL_CTA_CONTENT.subheading}
            </p>
            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <Button to="/chart" variant="primary" size="lg">
                {FINAL_CTA_CONTENT.primaryCta}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
              {!user && (
                <Button variant="secondary" size="lg" onClick={openAuthModal}>
                  {FINAL_CTA_CONTENT.secondaryCta}
                </Button>
              )}
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
});

export default FinalCta;
