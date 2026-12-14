import React, { useState } from 'react';

export interface DonutSegment {
  key: string;
  label: string;
  value: number;
  color: string;
  hint?: string;
}

export interface HistogramBar {
  key: string;
  label: string;
  value: number;
  color?: string;
  sublabel?: string;
}

export interface HorizontalBarItem {
  key: string;
  label: string;
  value: number;
  max?: number;
  color: string;
  rightLabel?: string;
  sublabel?: string;
  title?: string;
}

export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${Math.round(value / 1_000)}k`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return Math.round(value).toLocaleString();
}

export function DonutChart({
  segments,
  centerLabel,
  centerValue,
  size = 132,
  thickness = 18,
  emptyMessage = 'No data recorded yet.',
}: {
  segments: DonutSegment[];
  centerLabel: string;
  centerValue: string;
  size?: number;
  thickness?: number;
  emptyMessage?: string;
}) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const positiveSegments = segments.filter((s) => Number.isFinite(s.value) && s.value > 0);
  const total = positiveSegments.reduce((acc, s) => acc + s.value, 0);

  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  const cx = size / 2;
  const cy = size / 2;

  const hovered = hoveredKey ? positiveSegments.find((s) => s.key === hoveredKey) ?? null : null;

  if (total <= 0) {
    return (
      <div className="flex items-center gap-4 py-2">
        <div
          className="shrink-0 relative flex items-center justify-center"
          style={{ width: size, height: size }}
        >
          <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
            <circle
              cx={cx}
              cy={cy}
              r={radius}
              fill="none"
              stroke="var(--border-subtle)"
              strokeWidth={thickness}
              strokeDasharray="4 4"
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-2">
            <span className="text-base font-bold font-mono tabular-nums text-[var(--text-muted)]">
              0
            </span>
            <span className="text-[10px] text-[var(--text-muted)]">{centerLabel}</span>
          </div>
        </div>
        <p className="text-xs text-[var(--text-muted)]">{emptyMessage}</p>
      </div>
    );
  }

  let cumulativeFraction = 0;
  const gapPx = positiveSegments.length > 1 ? 1.5 : 0;

  return (
    <div className="flex flex-col sm:flex-row items-center gap-4">
      <div
        className="shrink-0 relative flex items-center justify-center"
        style={{ width: size, height: size }}
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          role="img"
          aria-label={`${centerLabel}: ${centerValue}`}
          className="overflow-visible"
        >
          <circle
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke="var(--bg-canvas)"
            strokeWidth={thickness}
          />
          <g transform={`rotate(-90 ${cx} ${cy})`}>
            {positiveSegments.map((seg) => {
              const fraction = seg.value / total;
              const rawLen = fraction * circumference;
              const dashLen = Math.max(2, rawLen - gapPx);
              const dashOffset = -(cumulativeFraction * circumference);
              cumulativeFraction += fraction;
              const isHovered = hoveredKey === seg.key;
              const isDimmed = hoveredKey !== null && !isHovered;

              return (
                <circle
                  key={seg.key}
                  cx={cx}
                  cy={cy}
                  r={radius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={isHovered ? thickness + 3 : thickness}
                  strokeDasharray={`${dashLen} ${Math.max(0, circumference - dashLen)}`}
                  strokeDashoffset={dashOffset}
                  strokeLinecap="butt"
                  opacity={isDimmed ? 0.35 : 1}
                  className="transition-all duration-150 cursor-pointer"
                  onMouseEnter={() => setHoveredKey(seg.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                >
                  <title>
                    {seg.label}: {seg.value.toLocaleString()} ({((seg.value / total) * 100).toFixed(1)}%)
                  </title>
                </circle>
              );
            })}
          </g>
        </svg>

        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-3">
          <span className="text-base font-bold font-mono tabular-nums text-[var(--text-primary)] leading-tight">
            {hovered ? formatCompactNumber(hovered.value) : centerValue}
          </span>
          <span className="text-[10px] text-[var(--text-muted)] truncate max-w-full mt-0.5">
            {hovered
              ? `${hovered.label} · ${((hovered.value / total) * 100).toFixed(0)}%`
              : centerLabel}
          </span>
        </div>
      </div>

      <div className="flex-1 w-full space-y-1.5 min-w-0">
        {segments.map((seg) => {
          const pct = total > 0 ? (seg.value / total) * 100 : 0;
          const isHovered = hoveredKey === seg.key;
          return (
            <div
              key={seg.key}
              onMouseEnter={() => seg.value > 0 && setHoveredKey(seg.key)}
              onMouseLeave={() => setHoveredKey(null)}
              className={`flex items-center justify-between gap-2 text-xs px-1.5 py-0.5 rounded transition-colors ${
                isHovered ? 'bg-[var(--bg-canvas)]' : ''
              }`}
              title={seg.hint}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-sm shrink-0"
                  style={{ backgroundColor: seg.color }}
                />
                <span className="text-[var(--text-secondary)] truncate">{seg.label}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                <span className="font-semibold text-[var(--text-primary)]">
                  {seg.value.toLocaleString()}
                </span>
                <span className="text-[10px] text-[var(--text-muted)] w-10 text-right">
                  {pct.toFixed(1)}%
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function VerticalHistogram({
  bars,
  height = 192,
  barColor = '#2962FF',
  valueFormatter = formatCompactNumber,
  emptyMessage = 'No data available.',
}: {
  bars: HistogramBar[];
  height?: number;
  barColor?: string;
  valueFormatter?: (value: number) => string;
  emptyMessage?: string;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (bars.length === 0) {
    return <p className="text-xs text-[var(--text-muted)] py-6 text-center">{emptyMessage}</p>;
  }

  const total = bars.reduce((acc, b) => acc + Math.max(0, b.value), 0);
  const rawMax = Math.max(...bars.map((b) => Math.max(0, b.value)), 1);
  const niceStep = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const maxVal = Math.ceil(rawMax / niceStep) * niceStep || 1;

  const svgWidth = 560;
  const padLeft = 46;
  const padRight = 12;
  const padTop = 20;
  const padBottom = 26;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const slotW = plotW / bars.length;
  const barW = Math.min(38, Math.max(12, slotW * 0.62));
  const yTicks = [0, 0.25, 0.5, 0.75, 1];

  const hovered = hoveredIdx !== null ? bars[hoveredIdx] : null;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] font-mono text-[var(--text-muted)] min-h-[18px]">
        {hovered ? (
          <div className="flex items-center gap-2 text-[var(--text-primary)]">
            <span
              className="w-2 h-2 rounded-xs inline-block"
              style={{ backgroundColor: hovered.color || barColor }}
            />
            <span className="font-semibold">{hovered.label}</span>
            <span className="tabular-nums">{hovered.value.toLocaleString()}</span>
            {total > 0 && (
              <span className="text-[var(--text-muted)]">
                ({((hovered.value / total) * 100).toFixed(1)}% of total)
              </span>
            )}
            {hovered.sublabel && (
              <span className="text-[var(--text-muted)]">· {hovered.sublabel}</span>
            )}
          </div>
        ) : (
          <span>Hover a bar for exact count and share</span>
        )}
        <span className="tabular-nums">Total: {total.toLocaleString()}</span>
      </div>

      <svg
        viewBox={`0 0 ${svgWidth} ${height}`}
        className="w-full h-auto block select-none"
        role="img"
        aria-label="Distribution histogram"
      >
        {/* Y-axis gridlines */}
        {yTicks.map((t) => {
          const val = maxVal * t;
          const y = padTop + plotH - t * plotH;
          return (
            <g key={t}>
              <line
                x1={padLeft}
                x2={svgWidth - padRight}
                y1={y}
                y2={y}
                stroke="var(--border-subtle)"
                strokeDasharray={t === 0 ? undefined : '3 3'}
                strokeOpacity={t === 0 ? 0.9 : 0.65}
              />
              <text
                x={padLeft - 6}
                y={y + 3}
                textAnchor="end"
                fontSize="10"
                fill="var(--text-muted)"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {valueFormatter(val)}
              </text>
            </g>
          );
        })}

        {/* Histogram columns */}
        {bars.map((bar, idx) => {
          const val = Math.max(0, bar.value);
          const ratio = maxVal > 0 ? val / maxVal : 0;
          const barH = val > 0 ? Math.max(3, ratio * plotH) : 0;
          const x = padLeft + idx * slotW + (slotW - barW) / 2;
          const y = padTop + plotH - barH;
          const color = bar.color || barColor;
          const isHovered = hoveredIdx === idx;
          const isDimmed = hoveredIdx !== null && !isHovered;

          return (
            <g
              key={bar.key}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
            >
              {/* Invisible full-slot hit area */}
              <rect
                x={padLeft + idx * slotW}
                y={padTop}
                width={slotW}
                height={plotH + padBottom}
                fill="transparent"
              />
              {/* Hover highlight band */}
              {isHovered && (
                <rect
                  x={x - 3}
                  y={padTop}
                  width={barW + 6}
                  height={plotH}
                  rx="4"
                  fill="var(--bg-canvas)"
                  opacity="0.7"
                />
              )}
              {/* Bar */}
              <rect
                x={x}
                y={y}
                width={barW}
                height={barH}
                rx="3"
                fill={color}
                fillOpacity={isDimmed ? 0.35 : isHovered ? 1 : 0.85}
                className="transition-all duration-150"
              >
                <title>
                  {bar.label}: {val.toLocaleString()}
                  {total > 0 ? ` (${((val / total) * 100).toFixed(1)}%)` : ''}
                </title>
              </rect>
              {/* Value label above bar */}
              {val > 0 && (
                <text
                  x={x + barW / 2}
                  y={Math.max(11, y - 5)}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontWeight={isHovered ? '700' : '500'}
                  fill={isHovered ? 'var(--text-primary)' : 'var(--text-secondary)'}
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                >
                  {valueFormatter(val)}
                </text>
              )}
              {/* X-axis tick label */}
              <text
                x={x + barW / 2}
                y={height - 7}
                textAnchor="middle"
                fontSize="10.5"
                fontWeight={isHovered ? '700' : '500'}
                fill={isHovered ? 'var(--text-primary)' : 'var(--text-muted)'}
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {bar.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function HorizontalHistogramBars({
  items,
  emptyMessage = 'No data available.',
}: {
  items: HorizontalBarItem[];
  emptyMessage?: string;
}) {
  if (items.length === 0) {
    return <p className="text-xs text-[var(--text-muted)]">{emptyMessage}</p>;
  }

  const computedMax = Math.max(...items.map((item) => item.max ?? item.value), 1);

  return (
    <div className="space-y-2">
      {items.map((item) => {
        const denominator = item.max ?? computedMax;
        const pct = denominator > 0 ? Math.min(100, Math.max(0, (item.value / denominator) * 100)) : 0;
        const widthPct = item.value > 0 ? Math.max(2, pct) : 0;

        return (
          <div key={item.key} className="space-y-1" title={item.title}>
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[var(--text-primary)] truncate">{item.label}</span>
                {item.sublabel && (
                  <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                    {item.sublabel}
                  </span>
                )}
              </div>
              <span className="text-[var(--text-secondary)] tabular-nums shrink-0">
                {item.rightLabel ?? item.value.toLocaleString()}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-[var(--bg-panel)] overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{ width: `${widthPct}%`, backgroundColor: item.color }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function StackedDistributionBar({
  segments,
  height = 8,
}: {
  segments: DonutSegment[];
  height?: number;
}) {
  const positive = segments.filter((s) => s.value > 0);
  const total = positive.reduce((acc, s) => acc + s.value, 0);

  if (total <= 0) {
    return (
      <div
        className="w-full rounded-full bg-[var(--bg-panel)]"
        style={{ height }}
      />
    );
  }

  return (
    <div
      className="w-full rounded-full bg-[var(--bg-panel)] overflow-hidden flex gap-px"
      style={{ height }}
      role="img"
      aria-label="Proportional distribution bar"
    >
      {positive.map((seg) => {
        const pct = (seg.value / total) * 100;
        return (
          <div
            key={seg.key}
            style={{
              width: `${pct}%`,
              backgroundColor: seg.color,
              minWidth: '3px',
            }}
            title={`${seg.label}: ${seg.value.toLocaleString()} (${pct.toFixed(1)}%)`}
          />
        );
      })}
    </div>
  );
}

export function MiniProgressBar({
  value,
  max,
  color = '#2962FF',
  height = 5,
}: {
  value: number;
  max: number;
  color?: string;
  height?: number;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div
      className="w-full rounded-full bg-[var(--bg-panel)] overflow-hidden"
      style={{ height }}
    >
      <div
        className="h-full rounded-full transition-all duration-300"
        style={{ width: `${pct}%`, backgroundColor: color }}
      />
    </div>
  );
}
