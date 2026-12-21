import React from 'react';
import { Handshake, ArrowRight } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Reveal } from '../components/ui/Reveal';

export function Affiliate() {
  return (
    <section className="mx-auto max-w-[var(--k-container-max)] px-4 py-16 sm:px-6 sm:py-24">
      <Reveal>
        <div className="max-w-2xl space-y-4">
          <span className="inline-flex items-center gap-2 rounded-[var(--k-radius-pill)] border border-[var(--k-border-strong)] bg-[var(--k-surface)] px-3 py-1 text-xs font-medium text-[var(--k-cyan)]">
            <Handshake className="h-3.5 w-3.5" aria-hidden="true" />
            Affiliate Program
          </span>
          <h1 className="text-3xl font-bold tracking-tight text-[var(--k-text)] sm:text-4xl">
            Partner with Kestrel and grow with active traders.
          </h1>
          <p className="text-sm leading-relaxed text-[var(--k-text-secondary)] sm:text-base">
            Educators, trading communities, and tool builders can share Kestrel layouts and earn
            transparent recurring referral rewards once Pro plans launch.
          </p>
          <div className="pt-2">
            <Button to="/contact?topic=affiliate" variant="primary" size="md">
              Apply for Early Access
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
