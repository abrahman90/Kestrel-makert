import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Check, Clock, Globe, Info, Search, X } from 'lucide-react';
import { CHART_RANGE_PRESETS, ChartRangePreset } from '../../utils/chartRanges';
import {
  COMMON_TIMEZONES,
  formatClockTime,
  formatUtcOffsetLabel,
  getBrowserTimeZone,
  getExchangeTimeZone,
  resolveEffectiveTimeZone,
} from '../../utils/chartTimezones';

export interface ChartBottomBarProps {
  activeRange: ChartRangePreset | null;
  onSelectRange: (preset: ChartRangePreset) => void;
  onGoToDate: (epochSeconds: number) => void;
  historyNotice: string | null;
  onDismissHistoryNotice?: () => void;
  timezone: string;
  onChangeTimezone: (tz: string) => void;
  exchange?: string;
  category?: string;
  logScale: boolean;
  percentScale: boolean;
  autoScale: boolean;
  scaleModesVisibility?: 'always' | 'hover' | 'hidden';
  onToggleLogScale: () => void;
  onTogglePercentScale: () => void;
  onResetAutoScale: () => void;
}

export function ChartBottomBar({
  activeRange,
  onSelectRange,
  onGoToDate,
  historyNotice,
  onDismissHistoryNotice,
  timezone,
  onChangeTimezone,
  exchange,
  category,
  logScale,
  percentScale,
  autoScale,
  scaleModesVisibility = 'always',
  onToggleLogScale,
  onTogglePercentScale,
  onResetAutoScale,
}: ChartBottomBarProps) {
  const [now, setNow] = useState<Date>(() => new Date());
  const [tzOpen, setTzOpen] = useState(false);
  const [tzQuery, setTzQuery] = useState('');
  const [goToOpen, setGoToOpen] = useState(false);
  const [dateInput, setDateInput] = useState(() => new Date().toISOString().slice(0, 10));
  const [timeInput, setTimeInput] = useState('00:00');

  const tzRef = useRef<HTMLDivElement>(null);
  const goToRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!tzOpen && !goToOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (tzOpen && tzRef.current && !tzRef.current.contains(e.target as Node)) {
        setTzOpen(false);
      }
      if (goToOpen && goToRef.current && !goToRef.current.contains(e.target as Node)) {
        setGoToOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTzOpen(false);
        setGoToOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onEsc);
    };
  }, [tzOpen, goToOpen]);

  const browserTz = useMemo(() => getBrowserTimeZone(), []);
  const exchangeTz = useMemo(() => getExchangeTimeZone(exchange, category), [exchange, category]);
  const effectiveTz = useMemo(
    () => resolveEffectiveTimeZone(timezone, exchange, category),
    [timezone, exchange, category]
  );

  const clockStr = formatClockTime(now, effectiveTz);
  const offsetLabel = formatUtcOffsetLabel(effectiveTz, now);

  const filteredZones = useMemo(() => {
    const q = tzQuery.trim().toLowerCase();
    if (!q) return COMMON_TIMEZONES;
    return COMMON_TIMEZONES.filter(
      (z) =>
        z.iana.toLowerCase().includes(q) ||
        z.label.toLowerCase().includes(q) ||
        z.region.toLowerCase().includes(q)
    );
  }, [tzQuery]);

  const handleSubmitGoTo = (e: React.FormEvent) => {
    e.preventDefault();
    if (!dateInput) return;
    const iso = `${dateInput}T${timeInput || '00:00'}:00Z`;
    const ms = Date.parse(iso);
    if (!Number.isNaN(ms)) {
      onGoToDate(Math.floor(ms / 1000));
      setGoToOpen(false);
    }
  };

  return (
    <div className="hidden sm:flex shrink-0 h-9 px-2.5 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] items-center justify-between gap-2 select-none relative z-20">
      {/* LEFT: Range Presets + Go-to-Date + Optional History Notice */}
      <div className="flex items-center gap-0.5 min-w-0">
        <div
          className="flex items-center gap-0.5 overflow-x-auto no-scrollbar"
          role="group"
          aria-label="Chart date range presets"
        >
          {CHART_RANGE_PRESETS.map((preset) => {
            const isActive = activeRange === preset;
            return (
              <button
                key={preset}
                type="button"
                aria-pressed={isActive}
                onClick={() => onSelectRange(preset)}
                className={`h-7 px-2 text-[11px] font-medium rounded transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
                  isActive
                    ? 'bg-[#2962FF]/18 text-[#2962FF] font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
                }`}
              >
                {preset}
              </button>
            );
          })}
        </div>

        <div className="h-4 w-px bg-[var(--border-subtle)] mx-1 shrink-0" />

        {/* Go-to-date Popover Trigger */}
        <div className="relative shrink-0" ref={goToRef}>
          <button
            type="button"
            title="Go to date..."
            aria-label="Go to date"
            aria-expanded={goToOpen}
            onClick={() => {
              setGoToOpen((v) => !v);
              setTzOpen(false);
            }}
            className={`h-7 w-7 flex items-center justify-center rounded transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
              goToOpen
                ? 'bg-[#2962FF]/18 text-[#2962FF]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
          </button>

          {goToOpen && (
            <form
              onSubmit={handleSubmitGoTo}
              className="absolute bottom-full left-0 mb-2 w-64 p-3 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl z-50 space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text-primary)]">Go to date (UTC)</span>
                <button
                  type="button"
                  onClick={() => setGoToOpen(false)}
                  aria-label="Close go to date"
                  className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                <input
                  type="date"
                  value={dateInput}
                  onChange={(e) => setDateInput(e.target.value)}
                  required
                  aria-label="Target date"
                  className="col-span-3 h-8 px-2 text-xs font-mono bg-[var(--bg-canvas)] text-[var(--text-primary)] border border-[var(--border-subtle)] rounded focus:outline-none focus:border-[#2962FF]"
                />
                <input
                  type="time"
                  value={timeInput}
                  onChange={(e) => setTimeInput(e.target.value)}
                  aria-label="Target time UTC"
                  className="col-span-2 h-8 px-1.5 text-xs font-mono bg-[var(--bg-canvas)] text-[var(--text-primary)] border border-[var(--border-subtle)] rounded focus:outline-none focus:border-[#2962FF]"
                />
              </div>
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setGoToOpen(false)}
                  className="h-7 px-2.5 text-[11px] rounded text-[var(--text-secondary)] hover:bg-[var(--bg-panel)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-7 px-3 text-[11px] font-medium rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white cursor-pointer"
                >
                  Go to
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Short History Notice */}
        {historyNotice && (
          <div
            role="status"
            aria-live="polite"
            className="hidden md:inline-flex items-center gap-1.5 ml-2 px-2 py-0.5 rounded bg-[#F0B90B]/12 border border-[#F0B90B]/30 text-[10.5px] text-[#F0B90B] whitespace-nowrap truncate max-w-[260px]"
          >
            <Info className="w-3 h-3 shrink-0" />
            <span className="truncate">{historyNotice}</span>
            {onDismissHistoryNotice && (
              <button
                type="button"
                onClick={onDismissHistoryNotice}
                aria-label="Dismiss history notice"
                className="opacity-75 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* RIGHT: Live Clock + Timezone Selector + Price-Scale Toggles */}
      <div className="flex items-center gap-1 shrink-0">
        {/* Live Clock & Timezone Picker */}
        <div className="relative" ref={tzRef}>
          <button
            type="button"
            onClick={() => {
              setTzOpen((v) => !v);
              setGoToOpen(false);
            }}
            aria-expanded={tzOpen}
            aria-label={`Chart timezone ${effectiveTz}`}
            title="Change chart display timezone. Daily, weekly, and monthly candles are bucketed in UTC by the backend."
            className={`h-7 px-2 flex items-center gap-1.5 rounded text-[11px] font-mono tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
              tzOpen
                ? 'bg-[#2962FF]/18 text-[#2962FF]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
            }`}
          >
            <Clock className="w-3 h-3 opacity-80 hidden sm:block" />
            <span>{clockStr}</span>
            <span className="text-[var(--text-muted)]">
              {timezone === 'exchange' ? `${offsetLabel} (Exch)` : offsetLabel}
            </span>
          </button>

          {tzOpen && (
            <div className="absolute bottom-full right-0 mb-2 w-80 max-h-[380px] flex flex-col rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl z-50 overflow-hidden">
              <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] space-y-2 shrink-0">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5 text-[#2962FF]" />
                    Chart Timezone
                  </span>
                  <button
                    type="button"
                    onClick={() => setTzOpen(false)}
                    aria-label="Close timezone picker"
                    className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={tzQuery}
                    onChange={(e) => setTzQuery(e.target.value)}
                    placeholder="Search city or IANA timezone..."
                    className="w-full h-7 pl-8 pr-2 text-xs bg-[var(--bg-canvas)] text-[var(--text-primary)] border border-[var(--border-subtle)] rounded focus:outline-none focus:border-[#2962FF]"
                  />
                </div>
              </div>

              <div className="overflow-y-auto flex-1 py-1">
                {!tzQuery.trim() && (
                  <div className="pb-1 mb-1 border-b border-[var(--border-subtle)]">
                    <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Quick Select
                    </div>

                    {/* UTC */}
                    <button
                      type="button"
                      onClick={() => {
                        onChangeTimezone('UTC');
                        setTzOpen(false);
                      }}
                      className={`w-full px-3 py-1.5 flex items-center justify-between text-xs transition-colors cursor-pointer ${
                        timezone === 'UTC'
                          ? 'bg-[#2962FF]/15 text-[#2962FF] font-medium'
                          : 'text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
                      }`}
                    >
                      <span>UTC</span>
                      <span className="flex items-center gap-1.5 font-mono text-[10.5px] text-[var(--text-muted)]">
                        UTC
                        {timezone === 'UTC' && <Check className="w-3.5 h-3.5 text-[#2962FF]" />}
                      </span>
                    </button>

                    {/* Browser Local */}
                    <button
                      type="button"
                      onClick={() => {
                        onChangeTimezone(browserTz);
                        setTzOpen(false);
                      }}
                      className={`w-full px-3 py-1.5 flex items-center justify-between text-xs transition-colors cursor-pointer ${
                        timezone === browserTz && browserTz !== 'UTC'
                          ? 'bg-[#2962FF]/15 text-[#2962FF] font-medium'
                          : 'text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
                      }`}
                    >
                      <span className="truncate">Local ({browserTz})</span>
                      <span className="flex items-center gap-1.5 font-mono text-[10.5px] text-[var(--text-muted)] shrink-0">
                        {formatUtcOffsetLabel(browserTz, now)}
                        {timezone === browserTz && browserTz !== 'UTC' && (
                          <Check className="w-3.5 h-3.5 text-[#2962FF]" />
                        )}
                      </span>
                    </button>

                    {/* Exchange Time */}
                    {exchangeTz && (
                      <button
                        type="button"
                        onClick={() => {
                          onChangeTimezone('exchange');
                          setTzOpen(false);
                        }}
                        className={`w-full px-3 py-1.5 flex items-center justify-between text-xs transition-colors cursor-pointer ${
                          timezone === 'exchange'
                            ? 'bg-[#2962FF]/15 text-[#2962FF] font-medium'
                            : 'text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
                        }`}
                      >
                        <span className="truncate">Exchange ({exchangeTz.label})</span>
                        <span className="flex items-center gap-1.5 font-mono text-[10.5px] text-[var(--text-muted)] shrink-0">
                          {formatUtcOffsetLabel(exchangeTz.iana, now)}
                          {timezone === 'exchange' && <Check className="w-3.5 h-3.5 text-[#2962FF]" />}
                        </span>
                      </button>
                    )}
                  </div>
                )}

                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Common IANA Timezones
                </div>
                {filteredZones.map((z) => {
                  const selected = timezone === z.iana;
                  const off = formatUtcOffsetLabel(z.iana, now);
                  return (
                    <button
                      key={z.iana}
                      type="button"
                      onClick={() => {
                        onChangeTimezone(z.iana);
                        setTzOpen(false);
                      }}
                      className={`w-full px-3 py-1.5 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#2962FF]/15 text-[#2962FF] font-medium'
                          : 'text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
                      }`}
                    >
                      <span className="truncate text-left">
                        <span className="block truncate">{z.label}</span>
                        <span className="block text-[10px] font-mono text-[var(--text-muted)]">
                          {z.iana}
                        </span>
                      </span>
                      <span className="flex items-center gap-1.5 font-mono text-[10.5px] text-[var(--text-muted)] shrink-0">
                        {off}
                        {selected && <Check className="w-3.5 h-3.5 text-[#2962FF]" />}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="px-3 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[10px] text-[var(--text-muted)] leading-snug shrink-0">
                Changes axis labels, crosshair time, and clock only. Daily, weekly, and monthly candles are bucketed in UTC by the backend.
              </div>
            </div>
          )}
        </div>

        {scaleModesVisibility !== 'hidden' && (
          <>
            <div className="h-4 w-px bg-[var(--border-subtle)] mx-1 hidden sm:block" />

            {/* Price Scale Toggles: %, log, auto */}
            <div
              className={`hidden sm:flex items-center gap-0.5 transition-opacity ${
                scaleModesVisibility === 'hover' ? 'opacity-20 hover:opacity-100 focus-within:opacity-100' : ''
              }`}
              role="group"
              aria-label="Price scale mode"
            >
              <button
                type="button"
                aria-pressed={percentScale}
                title="Percentage Price Scale"
                onClick={onTogglePercentScale}
                className={`h-7 px-1.5 text-[11px] font-mono font-medium rounded transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
                  percentScale
                    ? 'bg-[#2962FF]/18 text-[#2962FF]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
                }`}
              >
                %
              </button>
              <button
                type="button"
                aria-pressed={logScale}
                title="Logarithmic Price Scale"
                onClick={onToggleLogScale}
                className={`h-7 px-1.5 text-[11px] font-mono font-medium rounded transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
                  logScale
                    ? 'bg-[#2962FF]/18 text-[#2962FF]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
                }`}
              >
                log
              </button>
              <button
                type="button"
                aria-pressed={autoScale}
                title="Auto-Fit Price Scale"
                onClick={onResetAutoScale}
                className={`h-7 px-1.5 text-[11px] font-mono font-medium rounded transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
                  autoScale
                    ? 'bg-[#2962FF]/18 text-[#2962FF]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
                }`}
              >
                auto
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
