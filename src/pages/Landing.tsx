import React, { lazy, Suspense } from 'react';
import { Hero } from '../components/landing/Hero';
import { Markets } from '../components/landing/Markets';

const Replay = lazy(() => import('../components/landing/Replay'));
const JournalSection = lazy(() => import('../components/landing/JournalSection'));
const Indicators = lazy(() => import('../components/landing/Indicators'));
const Alerts = lazy(() => import('../components/landing/Alerts'));
const MultiChart = lazy(() => import('../components/landing/MultiChart'));
const Faq = lazy(() => import('../components/landing/Faq'));
const FinalCta = lazy(() => import('../components/landing/FinalCta'));

function SectionFallback({ minHeightClass }: { minHeightClass: string }) {
  return (
    <div
      aria-hidden="true"
      className={`w-full border-b border-[var(--k-border)] bg-[var(--k-bg)] ${minHeightClass}`}
    />
  );
}

export function Landing() {
  return (
    <>
      <Hero />
      <Markets />

      <Suspense fallback={<SectionFallback minHeightClass="min-h-[420px]" />}>
        <Replay />
      </Suspense>

      <Suspense fallback={<SectionFallback minHeightClass="min-h-[420px]" />}>
        <JournalSection />
      </Suspense>

      <Suspense fallback={<SectionFallback minHeightClass="min-h-[400px]" />}>
        <Indicators />
      </Suspense>

      <Suspense fallback={<SectionFallback minHeightClass="min-h-[420px]" />}>
        <Alerts />
      </Suspense>

      <Suspense fallback={<SectionFallback minHeightClass="min-h-[460px]" />}>
        <MultiChart />
      </Suspense>

      <Suspense fallback={<SectionFallback minHeightClass="min-h-[480px]" />}>
        <Faq />
      </Suspense>

      <Suspense fallback={<SectionFallback minHeightClass="min-h-[300px]" />}>
        <FinalCta />
      </Suspense>
    </>
  );
}
