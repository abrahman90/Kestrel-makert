import React, { memo, useEffect, useRef } from 'react';
import { useInView } from 'motion/react';
import { ArrowRight, Play } from 'lucide-react';
import { HERO_CONTENT } from '../../content/landing';
import { useAuth } from '../../hooks/useAuth';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { Button } from '../ui/Button';
import { Counter } from '../ui/Counter';
import { Reveal } from '../ui/Reveal';

interface HeroBar {
  open: number;
  high: number;
  low: number;
  close: number;
}

function createInitialBars(count = 48): HeroBar[] {
  const bars: HeroBar[] = [];
  let price = 1.0732;
  for (let i = 0; i < count; i++) {
    const drift = Math.sin(i * 0.24) * 0.00055 + Math.cos(i * 0.11) * 0.00028;
    const open = price;
    const close = Number((open + drift).toFixed(5));
    const wickUp = 0.00022 + ((i * 7) % 5) * 0.00009;
    const wickDown = 0.0002 + ((i * 11) % 5) * 0.00008;
    bars.push({
      open,
      high: Number((Math.max(open, close) + wickUp).toFixed(5)),
      low: Number((Math.min(open, close) - wickDown).toFixed(5)),
      close,
    });
    price = close;
  }
  return bars;
}

const HeroCanvas = memo(function HeroCanvas({ active }: { active: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();

  // Mutable refs only — zero setState inside rAF!
  const barsRef = useRef<HeroBar[]>(createInitialBars(48));
  const phaseRef = useRef(0);
  const lastStepRef = useRef(0);
  const sizeRef = useRef({ width: 640, height: 340 });

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const updateCanvasSize = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(280, Math.floor(rect.width));
      const height = Math.max(240, Math.floor(rect.height));
      sizeRef.current = { width, height };
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawFrame = () => {
      const { width, height } = sizeRef.current;
      const bars = barsRef.current;
      if (bars.length === 0) return;

      const axisW = 62;
      const padTop = 18;
      const padBottom = 26;
      const plotW = Math.max(120, width - axisW);
      const plotH = Math.max(120, height - padTop - padBottom);

      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = '#0f131c';
      ctx.fillRect(0, 0, width, height);

      // Auto-fit strictly to visible bars with 8% margins
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < bars.length; i++) {
        if (bars[i].low < lo) lo = bars[i].low;
        if (bars[i].high > hi) hi = bars[i].high;
      }
      const span = Math.max(hi - lo, 0.001);
      const totalSpan = span / 0.84;
      const minP = lo - totalSpan * 0.08;
      const maxP = hi + totalSpan * 0.08;
      const priceToY = (p: number) => padTop + plotH - ((p - minP) / (maxP - minP)) * plotH;

      // Subtle horizontal grid + right price axis ticks
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.10)';
      ctx.lineWidth = 1;
      ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace';
      ctx.fillStyle = '#8b97ac';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      const rows = 5;
      for (let r = 0; r <= rows; r++) {
        const y = Math.round(padTop + (plotH / rows) * r) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();

        const pVal = maxP - ((maxP - minP) / rows) * r;
        ctx.fillText(pVal.toFixed(5), plotW + 6, y);
      }

      // Axis separator
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
      ctx.beginPath();
      ctx.moveTo(plotW + 0.5, 0);
      ctx.lineTo(plotW + 0.5, height);
      ctx.stroke();

      // Smooth EMA-12 overlay line
      ctx.beginPath();
      let ema = bars[0].close;
      const k = 2 / (12 + 1);
      const slotW = plotW / (bars.length + 3);
      for (let i = 0; i < bars.length; i++) {
        ema = i === 0 ? bars[i].close : bars[i].close * k + ema * (1 - k);
        const x = (i + 0.5) * slotW;
        const y = priceToY(ema);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = 'rgba(41, 98, 255, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Draw candlesticks (body ~76% of slot)
      const bodyW = Math.max(3, Math.min(12, slotW * 0.76));
      for (let i = 0; i < bars.length; i++) {
        const bar = bars[i];
        const x = (i + 0.5) * slotW;
        const isUp = bar.close >= bar.open;
        const color = isUp ? '#089981' : '#f23645';

        const yHigh = priceToY(bar.high);
        const yLow = priceToY(bar.low);
        const yOpen = priceToY(bar.open);
        const yClose = priceToY(bar.close);

        ctx.strokeStyle = color;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, yHigh);
        ctx.lineTo(Math.round(x) + 0.5, yLow);
        ctx.stroke();

        const top = Math.min(yOpen, yClose);
        const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
        ctx.fillStyle = color;
        ctx.fillRect(x - bodyW / 2, top, bodyW, bodyH);
      }

      // Live last-price dashed line + Y-axis pill
      const last = bars[bars.length - 1];
      const yCur = priceToY(last.close);
      const pillColor = last.close >= last.open ? '#089981' : '#f23645';
      ctx.save();
      ctx.strokeStyle = pillColor;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, Math.round(yCur) + 0.5);
      ctx.lineTo(plotW, Math.round(yCur) + 0.5);
      ctx.stroke();
      ctx.restore();

      const pillH = 20;
      const pillY = Math.max(padTop, Math.min(padTop + plotH - pillH, yCur - pillH / 2));
      ctx.fillStyle = pillColor;
      ctx.fillRect(plotW + 1, pillY, axisW - 2, pillH);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 10px "IBM Plex Mono", ui-monospace, monospace';
      ctx.fillText(last.close.toFixed(5), plotW + 6, pillY + pillH / 2);
    };

    updateCanvasSize();
    drawFrame();

    const ro = new ResizeObserver(() => {
      updateCanvasSize();
      drawFrame();
    });
    ro.observe(container);

    let rafId: number | null = null;
    let hidden = typeof document !== 'undefined' ? document.hidden : false;

    const tick = (now: number) => {
      if (hidden || !active || reduced) {
        rafId = null;
        return;
      }

      // Gentle forming-bar oscillation every ~90ms; roll a fresh bar every ~2.8s
      if (now - lastStepRef.current >= 90) {
        lastStepRef.current = now;
        phaseRef.current += 1;
        const bars = barsRef.current;
        const last = bars[bars.length - 1];

        if (phaseRef.current % 32 === 0) {
          const prevClose = last.close;
          const nextClose = Number(
            (prevClose + Math.sin(phaseRef.current * 0.13) * 0.00018).toFixed(5)
          );
          bars.push({
            open: prevClose,
            high: Math.max(prevClose, nextClose),
            low: Math.min(prevClose, nextClose),
            close: nextClose,
          });
          if (bars.length > 48) bars.shift();
        } else {
          const micro = Math.sin(phaseRef.current * 0.45) * 0.00009 + Math.cos(phaseRef.current * 0.19) * 0.00005;
          const nextClose = Number((last.close + micro).toFixed(5));
          last.close = nextClose;
          if (nextClose > last.high) last.high = nextClose;
          if (nextClose < last.low) last.low = nextClose;
        }
        drawFrame();
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (rafId !== null || hidden || !active || reduced) return;
      rafId = window.requestAnimationFrame(tick);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const onVisibilityChange = () => {
      hidden = document.hidden;
      if (hidden) stopLoop();
      else startLoop();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    startLoop();

    return () => {
      stopLoop();
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [active, reduced]);

  return (
    <div className="overflow-hidden rounded-[var(--k-radius-xl)] border border-[var(--k-border-strong)] bg-[var(--k-bg-alt)] shadow-[var(--k-shadow-card)]">
      <div className="flex items-center justify-between border-b border-[var(--k-border)] px-4 py-2.5 text-xs">
        <div className="flex items-center gap-2 font-mono">
          <span className="font-semibold text-[var(--k-text)]">EUR/USD</span>
          <span className="rounded bg-[var(--k-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[#7da2ff]">
            15m
          </span>
          <span className="inline-flex items-center gap-1 text-[10px] text-[var(--k-up)]">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--k-up)]" aria-hidden="true" />
            Canvas 60fps
          </span>
        </div>
        <span className="font-mono text-[10px] text-[var(--k-text-muted)]">
          Illustrative preview
        </span>
      </div>
      <div ref={containerRef} className="h-[270px] w-full sm:h-[340px]">
        <canvas
          ref={canvasRef}
          aria-label="Animated EUR/USD candlestick chart preview"
          className="block h-full w-full"
        />
      </div>
    </div>
  );
});

export function Hero() {
  const sectionRef = useRef<HTMLElement>(null);
  const inView = useInView(sectionRef, { margin: '100px' });
  const { user, openAuthModal } = useAuth();

  return (
    <section
      ref={sectionRef}
      aria-labelledby="hero-heading"
      className="relative overflow-hidden border-b border-[var(--k-border)] pb-16 pt-10 sm:pb-24 sm:pt-16"
    >
      {/* Subtle radial accent glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 h-[380px] w-[760px] -translate-x-1/2 rounded-full opacity-25 blur-3xl"
        style={{
          background:
            'radial-gradient(circle, rgba(41, 98, 255, 0.55) 0%, rgba(8, 153, 129, 0.20) 48%, transparent 72%)',
        }}
      />

      <div className="relative mx-auto max-w-[var(--k-container-max)] px-4 sm:px-6">
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
          <div className="space-y-6 lg:col-span-6">
            <Reveal>
              <span className="inline-flex items-center gap-2 rounded-[var(--k-radius-pill)] border border-[var(--k-border-strong)] bg-[var(--k-surface)] px-3 py-1 text-xs font-medium text-[var(--k-text-secondary)]">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--k-up)]" aria-hidden="true" />
                {HERO_CONTENT.eyebrow}
              </span>
            </Reveal>

            <Reveal delay={0.05}>
              <h1
                id="hero-heading"
                className="text-3xl font-bold tracking-tight text-[var(--k-text)] sm:text-5xl sm:leading-[1.08]"
              >
                {HERO_CONTENT.headline}
              </h1>
            </Reveal>

            <Reveal delay={0.1}>
              <p className="max-w-xl text-base leading-relaxed text-[var(--k-text-secondary)] sm:text-lg">
                {HERO_CONTENT.subheadline}
              </p>
            </Reveal>

            <Reveal delay={0.15}>
              <div className="flex flex-wrap items-center gap-3">
                <Button to="/chart" variant="primary" size="lg">
                  {HERO_CONTENT.primaryCta}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
                {!user && (
                  <Button variant="secondary" size="lg" onClick={openAuthModal}>
                    <Play className="h-4 w-4 text-[var(--k-up)]" aria-hidden="true" />
                    {HERO_CONTENT.secondaryCta}
                  </Button>
                )}
              </div>
            </Reveal>

            <Reveal delay={0.2}>
              <dl className="grid grid-cols-2 gap-4 border-t border-[var(--k-border)] pt-6 sm:grid-cols-4">
                {HERO_CONTENT.metrics.map((metric) => (
                  <div key={metric.label}>
                    <dt className="text-[11px] text-[var(--k-text-muted)]">{metric.label}</dt>
                    <dd className="mt-1 font-mono text-xl font-bold text-[var(--k-text)]">
                      <Counter
                        value={metric.value}
                        prefix={metric.prefix}
                        suffix={metric.suffix}
                      />
                    </dd>
                  </div>
                ))}
              </dl>
            </Reveal>
          </div>

          <div className="lg:col-span-6">
            <Reveal delay={0.12}>
              <HeroCanvas active={inView} />
            </Reveal>
          </div>
        </div>
      </div>
    </section>
  );
}
