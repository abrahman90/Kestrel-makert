import React, { useMemo, useState } from 'react';
import { Instrument } from '../../types/market';
import {
  computeSymbolDistribution,
  DistributionSlice,
} from '../../utils/watchlistPreferences';
import { Panel } from '../ui/DesignSystem';

interface SymbolDistributionDonutsProps {
  instruments: Instrument[];
  onSelectSymbol?: (symbol: string) => void;
}

function polarToCartesian(cx: number, cy: number, radius: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(rad),
    y: cy + radius * Math.sin(rad),
  };
}

function describeDonutArc(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startDeg: number,
  endDeg: number
): string {
  const sweep = Math.min(359.8, Math.max(0.5, endDeg - startDeg));
  const actualEnd = startDeg + sweep;
  const largeArc = sweep > 180 ? 1 : 0;

  const p1 = polarToCartesian(cx, cy, outerR, startDeg);
  const p2 = polarToCartesian(cx, cy, outerR, actualEnd);
  const p3 = polarToCartesian(cx, cy, innerR, actualEnd);
  const p4 = polarToCartesian(cx, cy, innerR, startDeg);

  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function InteractiveDonutCard({
  title,
  centerCount,
  centerLabel,
  slices,
  onSelectSymbol,
}: {
  title: string;
  centerCount: number;
  centerLabel: string;
  slices: DistributionSlice[];
  onSelectSymbol?: (symbol: string) => void;
}) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const cx = 180;
  const cy = 112;
  const outerR = 66;
  const innerR = 44;

  const arcs = useMemo(() => {
    const total = slices.reduce((sum, s) => sum + s.count, 0);
    if (total === 0) return [];
    let currentAngle = 0;
    return slices.map((slice) => {
      const spanDeg = (slice.count / total) * 360;
      const startDeg = currentAngle;
      const endDeg = currentAngle + spanDeg;
      const midDeg = startDeg + spanDeg / 2;
      currentAngle = endDeg;

      const labelR = outerR + 18;
      const lp = polarToCartesian(cx, cy, labelR, midDeg);
      const isRightSide = lp.x >= cx;
      return {
        slice,
        startDeg,
        endDeg,
        midDeg,
        labelX: lp.x,
        labelY: lp.y,
        isRightSide,
      };
    });
  }, [slices]);

  const hoveredSlice = useMemo(
    () => slices.find((s) => s.key === hoveredKey) ?? null,
    [slices, hoveredKey]
  );

  return (
    <div className="relative flex flex-col items-center p-4 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
      <div className="w-full flex items-center justify-between mb-1">
        <span className="text-xs font-semibold text-[var(--text-primary)]">{title}</span>
        <span className="text-[11px] font-mono text-[var(--text-muted)]">
          {centerCount} {centerLabel.toLowerCase()}
        </span>
      </div>

      <div className="relative w-full max-w-[380px]">
        <svg viewBox="0 0 360 224" className="w-full h-[216px] overflow-visible">
          {arcs.map(({ slice, startDeg, endDeg, labelX, labelY, isRightSide }) => {
            const isHovered = hoveredKey === slice.key;
            const dimmed = hoveredKey !== null && !isHovered;
            const rOuter = isHovered ? outerR + 5 : outerR;
            const gap = arcs.length > 1 ? 1.4 : 0;
            const path = describeDonutArc(
              cx,
              cy,
              rOuter,
              innerR,
              startDeg + gap / 2,
              endDeg - gap / 2
            );
            return (
              <g
                key={slice.key}
                onMouseEnter={() => setHoveredKey(slice.key)}
                onMouseLeave={() => setHoveredKey(null)}
                className="cursor-pointer transition-opacity duration-150"
                style={{ opacity: dimmed ? 0.42 : 1 }}
              >
                <path
                  d={path}
                  fill={slice.color}
                  className="transition-all duration-150"
                />
                {/* Outer category + percentage label */}
                {slice.percentage >= 5 && (
                  <text
                    x={isRightSide ? labelX + 4 : labelX - 4}
                    y={labelY}
                    textAnchor={isRightSide ? 'start' : 'end'}
                    dominantBaseline="middle"
                    className="fill-[var(--text-secondary)] text-[11px] font-medium select-none"
                  >
                    <tspan className="font-mono font-semibold fill-[var(--text-primary)]">
                      {slice.percentage}%
                    </tspan>{' '}
                    {slice.label}
                  </text>
                )}
              </g>
            );
          })}

          {/* Centered Summary Text */}
          <text
            x={cx}
            y={cy - 6}
            textAnchor="middle"
            dominantBaseline="middle"
            className="fill-[var(--text-primary)] text-[20px] font-mono font-bold select-none"
          >
            {hoveredSlice ? `${hoveredSlice.percentage}%` : centerCount}
          </text>
          <text
            x={cx}
            y={cy + 14}
            textAnchor="middle"
            dominantBaseline="middle"
            className="fill-[var(--text-muted)] text-[11px] font-medium select-none"
          >
            {hoveredSlice ? hoveredSlice.label : centerLabel}
          </text>
        </svg>

        {/* Interactive Hover Tooltip with Exact Count & Matching Tickers */}
        {hoveredSlice && (
          <div
            role="tooltip"
            className="mt-1 p-2.5 rounded-md bg-[#1E222D] text-[#F1F5F9] border border-[#363A45] shadow-xl text-xs space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: hoveredSlice.color }}
                />
                {hoveredSlice.label}
              </span>
              <span className="font-mono text-[11px] text-[#B2B5BE]">
                {hoveredSlice.count} {hoveredSlice.count === 1 ? 'symbol' : 'symbols'} ({hoveredSlice.percentage}%)
              </span>
            </div>
            <div className="flex flex-wrap gap-1">
              {hoveredSlice.symbols.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => onSelectSymbol?.(sym)}
                  className="px-1.5 py-0.5 rounded bg-[#2A2E39] hover:bg-[#2962FF] text-[10px] font-mono text-[#E5E7EB] hover:text-white transition-colors cursor-pointer"
                >
                  {sym}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Compact Legend Strip */}
      <div className="w-full mt-2 pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5">
        {slices.map((s) => (
          <button
            key={s.key}
            type="button"
            onMouseEnter={() => setHoveredKey(s.key)}
            onMouseLeave={() => setHoveredKey(null)}
            className={`inline-flex items-center gap-1.5 text-[11px] transition-opacity cursor-pointer ${
              hoveredKey && hoveredKey !== s.key ? 'opacity-45' : 'opacity-100'
            }`}
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: s.color }}
            />
            <span className="text-[var(--text-secondary)]">{s.label}</span>
            <span className="font-mono font-semibold text-[var(--text-primary)]">
              {s.percentage}%
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function SymbolDistributionDonuts({
  instruments,
  onSelectSymbol,
}: SymbolDistributionDonutsProps) {
  const distribution = useMemo(
    () => computeSymbolDistribution(instruments),
    [instruments]
  );

  if (distribution.total === 0) return null;

  return (
    <Panel className="p-4 lg:p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-[var(--text-primary)] tracking-tight">
            Symbol distribution
          </h2>
          <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
            Live allocation breakdown across {distribution.total}{' '}
            {distribution.total === 1 ? 'instrument' : 'instruments'} in this watchlist
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <InteractiveDonutCard
          title="Symbol types"
          centerCount={distribution.symbolTypes.uniqueCount}
          centerLabel={distribution.symbolTypes.uniqueCount === 1 ? 'Symbol type' : 'Symbol types'}
          slices={distribution.symbolTypes.slices}
          onSelectSymbol={onSelectSymbol}
        />
        <InteractiveDonutCard
          title="Exchanges"
          centerCount={distribution.exchanges.uniqueCount}
          centerLabel={distribution.exchanges.uniqueCount === 1 ? 'Exchange' : 'Exchanges'}
          slices={distribution.exchanges.slices}
          onSelectSymbol={onSelectSymbol}
        />
      </div>
    </Panel>
  );
}
