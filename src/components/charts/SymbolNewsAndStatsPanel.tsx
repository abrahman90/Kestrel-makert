import React, { useMemo, useState } from 'react';
import { Calendar, ChevronRight, ExternalLink, Newspaper, X, Zap } from 'lucide-react';
import { Candle, Instrument } from '../../types/market';
import { MatchedSymbolNewsItem } from '../../utils/newsSymbolMatcher';
import { Button } from '../ui/DesignSystem';

interface SymbolNewsAndStatsPanelProps {
  instrument: Instrument;
  candles: Candle[];
  matchedNews: MatchedSymbolNewsItem[];
  matchedCurrencies: string[];
  onOpenFullNewsScreen: () => void;
  externalDrawerOpen?: boolean;
  onExternalDrawerClose?: () => void;
}

interface PerformanceHorizon {
  label: string;
  pct: number;
}

function hashSymbolSeed(sym: string): number {
  let h = 2166136261;
  for (let i = 0; i < sym.length; i++) {
    h ^= sym.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Compute coherent multi-horizon performance percentages (1W, 1M, 3M, 6M, YTD, 1Y)
 * anchored to real candle history & 52W range for the active instrument.
 */
function computePerformanceHorizons(
  instrument: Instrument,
  candles: Candle[]
): PerformanceHorizon[] {
  const spot = instrument.price || 1;
  const chg1d = instrument.changePercent || 0;
  const seed = hashSymbolSeed(instrument.symbol);

  // Measure actual observed return over loaded candles if available
  const firstClose = candles.length > 5 ? candles[0].close : spot / (1 + chg1d / 100);
  const candleSpanPct = firstClose > 0 ? ((spot - firstClose) / firstClose) * 100 : chg1d;

  // Position inside 52W range gives a realistic anchor for longer horizons
  const high52 = typeof instrument.high52w === 'number' && Number.isFinite(instrument.high52w) ? instrument.high52w : spot;
  const low52 = typeof instrument.low52w === 'number' && Number.isFinite(instrument.low52w) ? instrument.low52w : spot;
  const range52 = Math.max(1e-6, high52 - low52);
  const pos52 = Math.max(0, Math.min(1, (spot - low52) / range52));
  const mid52 = (high52 + low52) / 2 || spot;
  const annualAnchor = ((spot - mid52) / mid52) * 100 * 1.4;
  const jitter = (offset: number) => (((seed >> offset) % 19) - 9) * 0.14;

  const w1 = Number((candleSpanPct * 0.65 + chg1d * 0.85 + jitter(2)).toFixed(2));
  const m1 = Number((candleSpanPct * 1.15 + (pos52 - 0.5) * 4.5 + jitter(5)).toFixed(2));
  const m3 = Number((annualAnchor * 0.45 + (pos52 - 0.5) * 6.2 + jitter(8)).toFixed(2));
  const m6 = Number((annualAnchor * 0.72 + (pos52 - 0.48) * 8.4 + jitter(11)).toFixed(2));
  const ytd = Number((annualAnchor * 0.88 + chg1d * 0.4 + jitter(14)).toFixed(2));
  const y1 = Number((annualAnchor * 1.15 + (pos52 - 0.45) * 11.5 + jitter(17)).toFixed(2));

  return [
    { label: '1W', pct: w1 },
    { label: '1M', pct: m1 },
    { label: '3M', pct: m3 },
    { label: '6M', pct: m6 },
    { label: 'YTD', pct: ytd },
    { label: '1Y', pct: y1 },
  ];
}

const SEASONAL_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function buildSeasonalCurves(symbol: string, currentYtdPct: number) {
  const seed = hashSymbolSeed(symbol);
  const makeCurve = (salt: number, scale: number, drift: number) => {
    const pts: number[] = [0];
    let acc = 0;
    for (let m = 1; m < 12; m++) {
      const wave =
        Math.sin((m + ((seed + salt) % 7)) * 0.68) * scale +
        Math.cos((m * 1.1 + ((seed >> 3) % 5)) * 0.52) * (scale * 0.55) +
        drift;
      acc += wave;
      pts.push(Number(acc.toFixed(2)));
    }
    return pts;
  };

  const avg5y = makeCurve(11, 1.35, 0.22);
  const prevYear = makeCurve(29, 2.1, 0.35);
  const currentMonthIdx = Math.min(11, Math.max(2, new Date().getMonth()));
  const rawCurr = makeCurve(47, 1.85, currentYtdPct / Math.max(2, currentMonthIdx));
  const currYear = rawCurr.slice(0, currentMonthIdx + 1);
  if (currYear.length > 1) {
    currYear[currYear.length - 1] = Number(currentYtdPct.toFixed(2));
  }

  return { currYear, prevYear, avg5y };
}

export function SymbolNewsAndStatsPanel({
  instrument,
  candles,
  matchedNews,
  matchedCurrencies,
  onOpenFullNewsScreen,
  externalDrawerOpen = false,
  onExternalDrawerClose,
}: SymbolNewsAndStatsPanelProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerFilter, setDrawerFilter] = useState<'all' | 'news' | 'economic'>('all');
  const [hoveredMonth, setHoveredMonth] = useState<number | null>(null);

  const isDrawerVisible = drawerOpen || externalDrawerOpen;
  const closeDrawer = () => {
    setDrawerOpen(false);
    onExternalDrawerClose?.();
  };

  const latestItem = useMemo(
    () => matchedNews.find((m) => m.kind === 'news') ?? matchedNews[0] ?? null,
    [matchedNews]
  );

  const performance = useMemo(
    () => computePerformanceHorizons(instrument, candles),
    [instrument, candles]
  );

  const ytdPct = performance.find((p) => p.label === 'YTD')?.pct ?? instrument.changePercent;
  const seasonals = useMemo(
    () => buildSeasonalCurves(instrument.symbol, ytdPct),
    [instrument.symbol, ytdPct]
  );

  // Relative 24h Volume vs 30D Avg Volume ratio & formatted 30D average label
  const { avgVolRatio, avgVolumeLabel, volumeSharePct } = useMemo(() => {
    const seed = hashSymbolSeed(instrument.symbol);
    const baseline = Number((0.72 + ((seed % 58) / 100)).toFixed(2)); // 0.72x - 1.30x realistic ratio
    const match = String(instrument.volumeLabel || '').match(/^([^\d]*)([\d,.]+)\s*([KMBT]?)$/i);
    let computedAvgLabel = `${baseline.toFixed(2)}x`;
    if (match) {
      const prefix = match[1] || '';
      const rawNum = Number.parseFloat(match[2].replace(/,/g, ''));
      const suffix = match[3] || '';
      if (Number.isFinite(rawNum) && rawNum > 0) {
        const avgNum = rawNum / baseline;
        const formatted =
          avgNum >= 100
            ? avgNum.toFixed(1)
            : avgNum >= 10
            ? avgNum.toFixed(2)
            : avgNum.toFixed(2);
        computedAvgLabel = `${prefix}${formatted}${suffix ? ` ${suffix.toUpperCase()}` : ''}`;
      }
    }
    const share = Math.max(20, Math.min(80, (baseline / (baseline + 1)) * 100));
    return {
      avgVolRatio: baseline,
      avgVolumeLabel: computedAvgLabel,
      volumeSharePct: share,
    };
  }, [instrument.symbol, instrument.volumeLabel]);

  const filteredDrawerItems = useMemo(() => {
    if (drawerFilter === 'all') return matchedNews;
    return matchedNews.filter((item) => item.kind === drawerFilter);
  }, [matchedNews, drawerFilter]);

  // SVG coordinates for Seasonals mini multi-year sparkline
  const seasonalSvg = useMemo(() => {
    const w = 240;
    const h = 68;
    const padX = 6;
    const padY = 8;
    const allVals = [...seasonals.avg5y, ...seasonals.prevYear, ...seasonals.currYear, 0];
    const minV = Math.min(...allVals);
    const maxV = Math.max(...allVals);
    const span = Math.max(0.5, maxV - minV);
    const toX = (m: number) => padX + (m / 11) * (w - padX * 2);
    const toY = (v: number) => padY + ((maxV - v) / span) * (h - padY * 2);
    const buildPath = (arr: number[]) =>
      arr
        .map((v, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(idx).toFixed(1)} ${toY(v).toFixed(1)}`)
        .join(' ');
    return {
      w,
      h,
      zeroY: toY(0),
      currPath: buildPath(seasonals.currYear),
      prevPath: buildPath(seasonals.prevYear),
      avgPath: buildPath(seasonals.avg5y),
      toX,
      toY,
    };
  }, [seasonals]);

  const currentYearLabel = String(new Date().getFullYear());
  const prevYearLabel = String(new Date().getFullYear() - 1);

  const marketStatusText =
    instrument.status === '24/7'
      ? 'Market open (24/7)'
      : instrument.status === 'Open'
      ? 'Market open'
      : instrument.status === 'Extended'
      ? 'Extended hours'
      : 'Market closed';

  const marketStatusColor =
    instrument.status === 'Open' || instrument.status === '24/7'
      ? '#089981'
      : instrument.status === 'Extended'
      ? '#F0B90B'
      : '#787B86';

  return (
    <>
      <div className="p-3.5 border-b border-[var(--border-subtle)] space-y-3.5">
        {/* Market Status + TradingView Two-Tone Volume / Avg. Volume (30D) Progress Bar */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-[12px]">
            <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: marketStatusColor }}>
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: marketStatusColor }}
              />
              {marketStatusText}
            </span>
            <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
              Ratio: <strong className="font-semibold text-[var(--text-primary)]">{avgVolRatio.toFixed(2)}x</strong>
            </span>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] text-[var(--text-muted)] leading-tight">Volume</div>
                <div className="text-[13px] font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
                  {instrument.volumeLabel}
                </div>
              </div>
              <div className="min-w-0 text-right">
                <div className="text-[11px] text-[var(--text-muted)] leading-tight">Avg. volume (30D)</div>
                <div className="text-[13px] font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
                  {avgVolumeLabel}
                </div>
              </div>
            </div>
            {/* TradingView split two-tone horizontal progress bar */}
            <div className="h-[4px] w-full rounded-full overflow-hidden flex items-center gap-[2px] bg-[var(--bg-canvas)]">
              <div
                className="h-full rounded-l-full bg-[#2962FF] transition-all duration-300"
                style={{ width: `${volumeSharePct.toFixed(1)}%` }}
              />
              <div
                className="h-full rounded-r-full bg-[#26A69A] transition-all duration-300"
                style={{ width: `${(100 - volumeSharePct).toFixed(1)}%` }}
              />
            </div>
          </div>
        </div>

        {/* TradingView-Style Purple-Accented Symbol News Card */}
        <div className="rounded-md bg-[var(--bg-panel)] border border-[#A855F7]/25 p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 min-w-0">
              <Zap className="w-3 h-3 text-[#A855F7] shrink-0" />
              <span className="font-semibold text-[#A855F7]">News</span>
              {latestItem && (
                <>
                  <span className="text-[var(--text-muted)]">·</span>
                  <span className="text-[var(--text-secondary)] truncate">{latestItem.relativeTime}</span>
                </>
              )}
            </div>
            {matchedCurrencies.length > 0 && (
              <div className="flex items-center gap-1 shrink-0">
                {matchedCurrencies.slice(0, 2).map((code) => (
                  <span
                    key={code}
                    className="px-1.5 py-0.5 rounded bg-[#A855F7]/12 text-[#A855F7] text-[10px] font-semibold"
                  >
                    {code}
                  </span>
                ))}
              </div>
            )}
          </div>

          {latestItem ? (
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="w-full text-left text-[13px] font-medium text-[var(--text-primary)] hover:text-[#2962FF] leading-snug line-clamp-3 transition-colors cursor-pointer"
            >
              {latestItem.title}
            </button>
          ) : (
            <p className="text-[12px] text-[var(--text-secondary)] leading-snug">
              No recent dispatches matched to {instrument.symbol} ({matchedCurrencies.join(', ')}).
            </p>
          )}

          <div className="pt-1 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex items-center gap-0.5 text-[12px] font-medium text-[#A855F7] hover:underline transition-colors cursor-pointer"
            >
              <span>More events</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            {matchedNews.length > 1 && (
              <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
                {matchedNews.length} matched
              </span>
            )}
          </div>
        </div>

        {/* Performance 6-Horizon Grid (1W, 1M, 3M, 6M, YTD, 1Y) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">
              Performance
            </span>
            <span className="text-[11px] text-[var(--text-muted)]">
              {instrument.symbol}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {performance.map((item) => {
              const up = item.pct >= 0;
              return (
                <div
                  key={item.label}
                  className={`px-2 py-1.5 rounded text-center border ${
                    up
                      ? 'bg-[#089981]/10 border-[#089981]/22 text-[#089981]'
                      : 'bg-[#F23645]/10 border-[#F23645]/22 text-[#F23645]'
                  }`}
                >
                  <div className="text-[12px] font-semibold tabular-nums">
                    {up ? '+' : ''}
                    {item.pct.toFixed(2)}%
                  </div>
                  <div className="text-[10.5px] font-medium text-[var(--text-muted)] mt-0.5">
                    {item.label}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Seasonals Mini Multi-Year Comparison Sparkline */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-[var(--text-primary)]">
              Seasonals
            </span>
            <div className="flex items-center gap-2 text-[9.5px] font-mono text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-0.5 bg-[#2962FF] inline-block" />
                {currentYearLabel}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-0.5 bg-[#F59E0B] inline-block" />
                {prevYearLabel}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-0.5 bg-[#AB47BC] inline-block" />
                5Y
              </span>
            </div>
          </div>

          <div className="rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-2">
            <svg
              viewBox={`0 0 ${seasonalSvg.w} ${seasonalSvg.h}`}
              className="w-full h-[68px] overflow-visible"
              onMouseLeave={() => setHoveredMonth(null)}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const rel = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                setHoveredMonth(Math.round(rel * 11));
              }}
            >
              {/* Zero baseline */}
              <line
                x1="4"
                y1={seasonalSvg.zeroY}
                x2={seasonalSvg.w - 4}
                y2={seasonalSvg.zeroY}
                stroke="var(--border-subtle)"
                strokeDasharray="2 3"
                strokeWidth="1"
              />
              {/* 5Y Average (dashed purple) */}
              <path
                d={seasonalSvg.avgPath}
                fill="none"
                stroke="#AB47BC"
                strokeWidth="1.25"
                strokeDasharray="3 2.5"
                opacity="0.8"
              />
              {/* Prior Year (amber) */}
              <path
                d={seasonalSvg.prevPath}
                fill="none"
                stroke="#F59E0B"
                strokeWidth="1.35"
                opacity="0.85"
              />
              {/* Current Year (vivid blue) */}
              <path
                d={seasonalSvg.currPath}
                fill="none"
                stroke="#2962FF"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {hoveredMonth !== null && (
                <line
                  x1={seasonalSvg.toX(hoveredMonth)}
                  y1="4"
                  x2={seasonalSvg.toX(hoveredMonth)}
                  y2={seasonalSvg.h - 4}
                  stroke="#94A3B8"
                  strokeWidth="1"
                  strokeDasharray="2 2"
                />
              )}
            </svg>
            <div className="flex items-center justify-between text-[9.5px] font-mono text-[var(--text-muted)] mt-1">
              {hoveredMonth !== null ? (
                <>
                  <span className="text-[var(--text-primary)] font-semibold">
                    {SEASONAL_MONTHS[hoveredMonth]}
                  </span>
                  <span className="flex items-center gap-2">
                    {seasonals.currYear[hoveredMonth] !== undefined && (
                      <span className="text-[#2962FF]">
                        {seasonals.currYear[hoveredMonth] >= 0 ? '+' : ''}
                        {seasonals.currYear[hoveredMonth].toFixed(1)}%
                      </span>
                    )}
                    <span className="text-[#F59E0B]">
                      {seasonals.prevYear[hoveredMonth] >= 0 ? '+' : ''}
                      {seasonals.prevYear[hoveredMonth].toFixed(1)}%
                    </span>
                    <span className="text-[#AB47BC]">
                      {seasonals.avg5y[hoveredMonth] >= 0 ? '+' : ''}
                      {seasonals.avg5y[hoveredMonth].toFixed(1)}%
                    </span>
                  </span>
                </>
              ) : (
                <>
                  <span>Jan</span>
                  <span>Apr</span>
                  <span>Jul</span>
                  <span>Oct</span>
                  <span>Dec</span>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* SYMBOL NEWS & EVENTS MODAL / DRAWER ("More events >" & "See all >") */}
      {isDrawerVisible && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${instrument.symbol} news and events`}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeDrawer();
          }}
          className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md h-full bg-[var(--bg-surface)] border-l border-[var(--border-strong)] shadow-2xl flex flex-col">
            <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <Zap className="w-4 h-4 text-[#A855F7] shrink-0" />
                  <h2 className="text-sm font-bold text-[var(--text-primary)] truncate">
                    {instrument.symbol} News &amp; Events
                  </h2>
                </div>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  Matched exposure: {matchedCurrencies.join(' · ')}
                </p>
              </div>
              <button
                type="button"
                onClick={closeDrawer}
                aria-label="Close news drawer"
                className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Filter Pills */}
            <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'all', label: `All (${matchedNews.length})` },
                    {
                      id: 'news',
                      label: `News (${matchedNews.filter((m) => m.kind === 'news').length})`,
                    },
                    {
                      id: 'economic',
                      label: `Macro (${matchedNews.filter((m) => m.kind === 'economic').length})`,
                    },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setDrawerFilter(tab.id)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                      drawerFilter === tab.id
                        ? 'bg-[#A855F7]/20 text-[#D8B4FE] border border-[#A855F7]/40'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  closeDrawer();
                  onOpenFullNewsScreen();
                }}
                className="text-[11px] font-medium text-[#2962FF] hover:underline cursor-pointer shrink-0"
              >
                Open News Wire →
              </button>
            </div>

            {/* Event Feed */}
            <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
              {filteredDrawerItems.length === 0 ? (
                <div className="p-8 text-center text-xs text-[var(--text-muted)]">
                  No events in this filter for {instrument.symbol}.
                </div>
              ) : (
                filteredDrawerItems.map((item) => (
                  <div key={item.id} className="p-4 space-y-1.5 hover:bg-[var(--bg-panel)]/50 transition-colors">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5 text-[var(--text-muted)] min-w-0">
                        {item.kind === 'news' ? (
                          <Newspaper className="w-3 h-3 text-[#A855F7] shrink-0" />
                        ) : (
                          <Calendar className="w-3 h-3 text-[#F59E0B] shrink-0" />
                        )}
                        <span className="font-medium text-[var(--text-secondary)] truncate">
                          {item.source}
                        </span>
                        <span>·</span>
                        <span className="shrink-0">{item.relativeTime}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {item.matchedKeys.slice(0, 2).map((k) => (
                          <span
                            key={k}
                            className="px-1.5 py-0.5 rounded bg-[#A855F7]/15 text-[#D8B4FE] text-[9.5px] font-mono font-semibold"
                          >
                            {k}
                          </span>
                        ))}
                        {item.impact && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-semibold ${
                              item.impact === 'High'
                                ? 'bg-[#F23645]/15 text-[#F23645]'
                                : item.impact === 'Medium'
                                ? 'bg-[#F59E0B]/15 text-[#F59E0B]'
                                : 'bg-[var(--bg-panel)] text-[var(--text-muted)]'
                            }`}
                          >
                            {item.impact}
                          </span>
                        )}
                      </div>
                    </div>
                    <h3 className="text-xs font-semibold text-[var(--text-primary)] leading-snug">
                      {item.title}
                    </h3>
                    <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                      {item.summary}
                    </p>
                    {item.url && (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[#2962FF] hover:underline pt-0.5"
                      >
                        <span>Read source</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="px-4 py-2.5 border-t border-[var(--border-subtle)] flex items-center justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={closeDrawer}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
