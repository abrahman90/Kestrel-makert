import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  ChevronsDown,
  ChevronsUp,
  CloudUpload,
  Download,
  Equal,
  Grid2x2,
  LayoutGrid,
  LineChart,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  SlidersHorizontal,
  Table2,
  X,
} from 'lucide-react';
import { kestrelApi } from '../../api/kestrelApi';
import { usePlatform } from '../../context/PlatformContext';
import { Instrument, MarketCategory, ScreenerPreset } from '../../types/market';
import { formatPrice } from '../../utils/indicators';
import { Button, EmptyState, Input, Modal, Select } from '../ui/DesignSystem';
import { getInstrumentServerName, InstrumentLogo } from '../ui/InstrumentLogo';

type SortKey = 'symbol' | 'price' | 'changePercent' | 'volume24h' | 'rsi14' | 'marketCap';
type ScreenerTab = 'overview' | 'performance' | 'technicals' | 'extended' | 'valuation';
type ScreenerViewMode = 'table' | 'heatmap' | 'charts';
type RefreshIntervalOption = 'manual' | '5' | '10' | '30';
type SettingsSection = 'general' | 'table' | 'charts' | 'heatmap';

interface QuickPreset {
  id: string;
  label: string;
  category?: MarketCategory;
  minChangePct?: string;
  maxChangePct?: string;
  minRsi?: string;
  maxRsi?: string;
  maFilter?: ScreenerPreset['maFilter'];
  sortKey?: SortKey;
  sortDir?: 'asc' | 'desc';
}

const BUILTIN_QUICK_PRESETS: QuickPreset[] = [
  { id: 'all', label: 'All markets', category: 'All', sortKey: 'volume24h', sortDir: 'desc' },
  { id: 'gainers', label: 'Top gainers', minChangePct: '0.1', sortKey: 'changePercent', sortDir: 'desc' },
  { id: 'losers', label: 'Top losers', maxChangePct: '-0.1', sortKey: 'changePercent', sortDir: 'asc' },
  { id: 'strong_buy', label: 'Strong buy', maFilter: 'Strong Buy', sortKey: 'changePercent', sortDir: 'desc' },
  { id: 'high_vol', label: 'High volume', sortKey: 'volume24h', sortDir: 'desc' },
  { id: 'oversold', label: 'Oversold RSI (<45)', maxRsi: '45', sortKey: 'rsi14', sortDir: 'asc' },
  { id: 'overbought', label: 'Overbought RSI (>55)', minRsi: '55', sortKey: 'rsi14', sortDir: 'desc' },
  { id: 'forex', label: 'Forex majors & crosses', category: 'Forex', sortKey: 'volume24h', sortDir: 'desc' },
  { id: 'crypto', label: 'Crypto live', category: 'Crypto', sortKey: 'volume24h', sortDir: 'desc' },
];

const SCREENER_TABS: { id: ScreenerTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'performance', label: 'Performance' },
  { id: 'technicals', label: 'Technicals' },
  { id: 'extended', label: 'Extended hours' },
  { id: 'valuation', label: 'Valuation' },
];

const SCREENER_MARKET_OPTIONS: { value: MarketCategory; title: string; badge: string }[] = [
  { value: 'All', title: 'Market Screener', badge: 'All' },
  { value: 'Forex', title: 'Forex Screener', badge: 'FX' },
  { value: 'Crypto', title: 'Crypto Screener', badge: 'Crypto' },
  { value: 'Stocks', title: 'Stock Screener', badge: 'US' },
  { value: 'Indices', title: 'Index Screener', badge: 'Idx' },
  { value: 'Commodities', title: 'Commodity Screener', badge: 'Cmdty' },
];

function RatingCell({ signal }: { signal: Instrument['maSignal'] }) {
  if (signal === 'Strong Buy') {
    return (
      <span className="inline-flex items-center gap-1 text-[#26B59C] font-medium whitespace-nowrap">
        <ChevronsUp className="w-3.5 h-3.5" />
        <span>Strong buy</span>
      </span>
    );
  }
  if (signal === 'Buy') {
    return (
      <span className="inline-flex items-center gap-1 text-[#089981] font-medium whitespace-nowrap">
        <ChevronUp className="w-3.5 h-3.5" />
        <span>Buy</span>
      </span>
    );
  }
  if (signal === 'Strong Sell') {
    return (
      <span className="inline-flex items-center gap-1 text-[#FF5C67] font-medium whitespace-nowrap">
        <ChevronsDown className="w-3.5 h-3.5" />
        <span>Strong sell</span>
      </span>
    );
  }
  if (signal === 'Sell') {
    return (
      <span className="inline-flex items-center gap-1 text-[#F23645] font-medium whitespace-nowrap">
        <ChevronDown className="w-3.5 h-3.5" />
        <span>Sell</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[var(--text-secondary)] whitespace-nowrap">
      <Equal className="w-3.5 h-3.5" />
      <span>Neutral</span>
    </span>
  );
}

function getQuoteUnit(inst: Instrument): string {
  if (inst.symbol.includes('/')) {
    return inst.symbol.split('/')[1].toUpperCase();
  }
  return 'USD';
}

function deriveOscillatorSignal(rsi: number | null | undefined): Instrument['maSignal'] {
  if (typeof rsi !== 'number' || !Number.isFinite(rsi)) return 'Neutral';
  if (rsi <= 32) return 'Strong Buy';
  if (rsi <= 44) return 'Buy';
  if (rsi >= 68) return 'Strong Sell';
  if (rsi >= 56) return 'Sell';
  return 'Neutral';
}

function formatOptionalFixed(value: number | null | undefined, digits: number, suffix = ''): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${value.toFixed(digits)}${suffix}`;
}

function SparklineSvg({ points, positive }: { points: number[]; positive: boolean }) {
  if (!points || points.length < 2) {
    return <span className="text-[var(--text-muted)]">—</span>;
  }
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = Math.max(1e-9, max - min);
  const w = 120;
  const h = 36;
  const coords = points
    .map((v, i) => {
      const x = (i / (points.length - 1)) * w;
      const y = h - 4 - ((v - min) / span) * (h - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const stroke = positive ? '#089981' : '#F23645';
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-9 block">
      <polyline fill="none" stroke={stroke} strokeWidth="1.75" points={coords} />
    </svg>
  );
}

export function ScreenerScreen() {
  const {
    instruments,
    watchlists,
    screenerPresets,
    saveScreenerPreset,
    deleteScreenerPreset,
    openChart,
  } = usePlatform();

  const [category, setCategory] = useState<MarketCategory>('All');
  const [selectedWatchlistId, setSelectedWatchlistId] = useState<string>('ALL');
  const [activeQuickPresetId, setActiveQuickPresetId] = useState<string>('all');
  const [activeTab, setActiveTab] = useState<ScreenerTab>('overview');
  const [viewMode, setViewMode] = useState<ScreenerViewMode>('table');

  const [query, setQuery] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [minChangePct, setMinChangePct] = useState('');
  const [maxChangePct, setMaxChangePct] = useState('');
  const [minRsi, setMinRsi] = useState('');
  const [maxRsi, setMaxRsi] = useState('');
  const [maFilter, setMaFilter] = useState<ScreenerPreset['maFilter']>('All');

  const [sortKey, setSortKey] = useState<SortKey>('volume24h');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const [viewDropdownOpen, setViewDropdownOpen] = useState(false);
  const [marketDropdownOpen, setMarketDropdownOpen] = useState(false);
  const [watchlistDropdownOpen, setWatchlistDropdownOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [refreshMenuOpen, setRefreshMenuOpen] = useState(false);

  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('general');

  // Screener settings (matches TradingView Screener Settings modal)
  const [refreshRate, setRefreshRate] = useState<RefreshIntervalOption>('manual');
  const [draftRefreshRate, setDraftRefreshRate] = useState<RefreshIntervalOption>('manual');
  const [convertCurrency, setConvertCurrency] = useState(false);
  const [displayCurrency, setDisplayCurrency] = useState<'USD' | 'EUR' | 'GBP' | 'JPY'>('USD');
  const [showLogos, setShowLogos] = useState(true);
  const [compactRows, setCompactRows] = useState(false);
  const [heatmapShowPercent, setHeatmapShowPercent] = useState(true);
  const [countdownSec, setCountdownSec] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [serverItems, setServerItems] = useState<Instrument[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);

  // Run backend screener (POST /api/v1/screener/run)
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    kestrelApi
      .runScreener({
        category,
        minPrice,
        maxPrice,
        minChangePct,
        maxChangePct,
        minRsi,
        maxRsi,
        maFilter,
        sortBy: sortKey,
        sortDir,
        page: 0,
        size: 100,
      })
      .then((items) => {
        if (!cancelled) setServerItems(items);
      })
      .catch(() => {
        if (!cancelled) setServerItems(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [category, minPrice, maxPrice, minChangePct, maxChangePct, minRsi, maxRsi, maFilter, sortKey, sortDir, refreshTick]);

  // Auto-refresh countdown timer when enabled (5s / 10s / 30s)
  useEffect(() => {
    if (refreshRate === 'manual') {
      setCountdownSec(null);
      return;
    }
    const intervalSec = Number(refreshRate);
    setCountdownSec(intervalSec);
    const id = window.setInterval(() => {
      setCountdownSec((prev) => {
        if (prev === null || prev <= 1) {
          setRefreshTick((t) => t + 1);
          return intervalSec;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [refreshRate]);

  // Close popovers on Esc
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setViewDropdownOpen(false);
        setMarketDropdownOpen(false);
        setWatchlistDropdownOpen(false);
        setMoreMenuOpen(false);
        setRefreshMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const applyQuickPreset = (preset: QuickPreset) => {
    setActiveQuickPresetId(preset.id);
    setCategory(preset.category ?? 'All');
    setMinPrice('');
    setMaxPrice('');
    setMinChangePct(preset.minChangePct ?? '');
    setMaxChangePct(preset.maxChangePct ?? '');
    setMinRsi(preset.minRsi ?? '');
    setMaxRsi(preset.maxRsi ?? '');
    setMaFilter(preset.maFilter ?? 'All');
    if (preset.sortKey) setSortKey(preset.sortKey);
    if (preset.sortDir) setSortDir(preset.sortDir);
  };

  const applySavedPreset = (p: ScreenerPreset) => {
    setActiveQuickPresetId(`saved:${p.id}`);
    setCategory(p.category);
    setMinPrice(p.minPrice);
    setMaxPrice(p.maxPrice);
    setMinChangePct(p.minChangePct);
    setMaxChangePct(p.maxChangePct);
    setMinRsi(p.minRsi);
    setMaxRsi(p.maxRsi);
    setMaFilter(p.maFilter);
  };

  const resetFilters = () => {
    setActiveQuickPresetId('all');
    setCategory('All');
    setSelectedWatchlistId('ALL');
    setQuery('');
    setMinPrice('');
    setMaxPrice('');
    setMinChangePct('');
    setMaxChangePct('');
    setMinRsi('');
    setMaxRsi('');
    setMaFilter('All');
    setSortKey('volume24h');
    setSortDir('desc');
  };

  const activeWatchlistSymbols = useMemo(() => {
    if (selectedWatchlistId === 'ALL') return null;
    const wl = watchlists.find((w) => w.id === selectedWatchlistId);
    return wl ? new Set(wl.symbols) : null;
  }, [selectedWatchlistId, watchlists]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let baseList: Instrument[];

    if (serverItems !== null) {
      const liveBySym = new Map(instruments.map((i) => [i.symbol, i]));
      baseList = serverItems.map((item) => {
        const live = liveBySym.get(item.symbol);
        return live
          ? {
              ...item,
              price: live.price,
              bid: live.bid,
              ask: live.ask,
              change: live.change,
              changePercent: live.changePercent,
              high24h: live.high24h,
              low24h: live.low24h,
              rsi14: live.rsi14,
              maSignal: live.maSignal,
              status: live.status,
              lastUpdatedAt: live.lastUpdatedAt,
            }
          : item;
      });
    } else {
      baseList = instruments.filter((inst) => {
        if (category !== 'All' && inst.category !== category) return false;
        if (minPrice !== '' && (typeof inst.price !== 'number' || inst.price < parseFloat(minPrice))) return false;
        if (maxPrice !== '' && (typeof inst.price !== 'number' || inst.price > parseFloat(maxPrice))) return false;
        if (minChangePct !== '' && (typeof inst.changePercent !== 'number' || inst.changePercent < parseFloat(minChangePct))) return false;
        if (maxChangePct !== '' && (typeof inst.changePercent !== 'number' || inst.changePercent > parseFloat(maxChangePct))) return false;
        if (minRsi !== '' && (typeof inst.rsi14 !== 'number' || inst.rsi14 < parseFloat(minRsi))) return false;
        if (maxRsi !== '' && (typeof inst.rsi14 !== 'number' || inst.rsi14 > parseFloat(maxRsi))) return false;
        if (maFilter !== 'All' && inst.maSignal !== maFilter) return false;
        return true;
      });
    }

    const searched = baseList.filter((inst) => {
      if (activeWatchlistSymbols && !activeWatchlistSymbols.has(inst.symbol)) return false;
      if (!q) return true;
      return (
        inst.symbol.toLowerCase().includes(q) ||
        inst.name.toLowerCase().includes(q) ||
        inst.exchange.toLowerCase().includes(q) ||
        inst.sectorOrBase.toLowerCase().includes(q)
      );
    });

    return [...searched].sort((a, b) => {
      const av =
        sortKey === 'symbol'
          ? a.symbol
          : sortKey === 'marketCap'
            ? a.marketCap ?? -1
            : a[sortKey];
      const bv =
        sortKey === 'symbol'
          ? b.symbol
          : sortKey === 'marketCap'
            ? b.marketCap ?? -1
            : b[sortKey];
      if (typeof av === 'string' && typeof bv === 'string') {
        return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
      }
      return sortDir === 'asc' ? Number(av) - Number(bv) : Number(bv) - Number(av);
    });
  }, [
    instruments,
    category,
    query,
    minPrice,
    maxPrice,
    minChangePct,
    maxChangePct,
    minRsi,
    maxRsi,
    maFilter,
    sortKey,
    sortDir,
    serverItems,
    activeWatchlistSymbols,
  ]);

  const activeFilterCount = [
    minPrice,
    maxPrice,
    minChangePct,
    maxChangePct,
    minRsi,
    maxRsi,
    maFilter !== 'All' ? maFilter : '',
  ].filter(Boolean).length;

  const currentMarketMeta =
    SCREENER_MARKET_OPTIONS.find((m) => m.value === category) ?? SCREENER_MARKET_OPTIONS[0];

  const handleExportCsv = () => {
    const headers = ['Symbol', 'Name', 'Category', 'Price', 'Change', 'Change%', 'Volume', 'RSI14', 'Signal'];
    const rows = filtered.map((i) => [
      i.symbol,
      `"${i.name.replace(/"/g, '""')}"`,
      i.category,
      formatPrice(i.price, i.decimals),
      formatPrice(i.change, i.decimals),
      formatOptionalFixed(i.changePercent, 2, '%'),
      i.volumeLabel,
      formatOptionalFixed(i.rsi14, 1),
      i.maSignal,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kestrel-screener-${category.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setMoreMenuOpen(false);
  };

  const handleToggleFullscreen = () => {
    if (!document.fullscreenElement && containerRef.current?.requestFullscreen) {
      containerRef.current.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    } else {
      setIsFullscreen((v) => !v);
    }
  };

  const SortIndicator = ({ col }: { col: SortKey }) => {
    if (sortKey !== col) return null;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 inline ml-0.5 text-[#2962FF]" />
    ) : (
      <ArrowDown className="w-3 h-3 inline ml-0.5 text-[#2962FF]" />
    );
  };

  const rowPadClass = compactRows ? 'py-1.5' : 'py-2.5';

  return (
    <div
      ref={containerRef}
      className={`flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] ${
        isFullscreen ? 'fixed inset-0 z-50 h-screen' : 'h-full min-h-[calc(100vh-48px)]'
      } overflow-hidden`}
    >
      {/* TOP BAR: Screener Selector + Title + Save + Settings */}
      <div className="px-4 pt-3 pb-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] space-y-2.5 shrink-0">
        {/* Line 1: Screener breadcrumb + right utility icons */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {/* Market Screener Type Switcher */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setMarketDropdownOpen((o) => !o)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <span>{currentMarketMeta.title}</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
              {marketDropdownOpen && (
                <div className="absolute left-0 top-full mt-1.5 w-48 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg shadow-2xl py-1 z-40">
                  {SCREENER_MARKET_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setCategory(opt.value);
                        setActiveQuickPresetId(opt.value === 'All' ? 'all' : opt.value.toLowerCase());
                        setMarketDropdownOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-1.5 text-xs text-left cursor-pointer ${
                        category === opt.value
                          ? 'bg-[#2962FF]/15 text-[var(--text-primary)] font-semibold'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span>{opt.title}</span>
                      <span className="text-[10px] font-mono text-[var(--text-muted)]">{opt.badge}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={resetFilters}
              aria-label="Reset screener filters"
              className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setDraftRefreshRate(refreshRate);
                setSettingsSection('general');
                setSettingsModalOpen(true);
              }}
              aria-label="Screener settings"
              className="w-8 h-8 rounded-md border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] transition-colors cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Line 2: Large Title + Save Configuration */}
        <div className="flex items-center gap-3 flex-wrap">
          <h1 className="text-lg font-bold tracking-tight text-[var(--text-primary)]">
            {category === 'All' ? 'All instruments' : `All ${category.toLowerCase()}`}
          </h1>
          <button
            type="button"
            onClick={() => setSaveModalOpen(true)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#3B82F6] hover:text-[#60A5FA] cursor-pointer"
          >
            <CloudUpload className="w-4 h-4" />
            <span>Save</span>
          </button>
        </div>

        {/* Line 3: TradingView Quick Preset Pills */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {BUILTIN_QUICK_PRESETS.map((preset) => {
            const active = activeQuickPresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyQuickPreset(preset)}
                className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors cursor-pointer shrink-0 border ${
                  active
                    ? 'bg-[var(--text-primary)] text-[var(--bg-canvas)] border-transparent font-semibold'
                    : 'bg-transparent text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:border-[var(--text-muted)]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}

          {screenerPresets.map((p) => {
            const active = activeQuickPresetId === `saved:${p.id}`;
            return (
              <div
                key={p.id}
                className={`group inline-flex items-center rounded-full border shrink-0 transition-colors ${
                  active
                    ? 'bg-[var(--text-primary)] text-[var(--bg-canvas)] border-transparent'
                    : 'bg-transparent text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--text-muted)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => applySavedPreset(p)}
                  className="pl-3 pr-2 py-1 text-xs font-medium whitespace-nowrap cursor-pointer"
                >
                  {p.name}
                </button>
                <button
                  type="button"
                  onClick={() => deleteScreenerPreset(p.id)}
                  aria-label={`Delete preset ${p.name}`}
                  className="pr-2 py-1 opacity-60 hover:opacity-100 hover:text-[#F23645] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>

        {/* Line 4: Market pill, Watchlist filter, + Add filter */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Market badge selector */}
          <Select
            value={category}
            onChange={(e) => {
              const v = e.target.value as MarketCategory;
              setCategory(v);
              setActiveQuickPresetId(v === 'All' ? 'all' : v.toLowerCase());
            }}
            className="h-8 text-xs font-medium rounded-lg"
          >
            <option value="All">All Markets</option>
            <option value="Forex">Forex</option>
            <option value="Crypto">Crypto</option>
            <option value="Stocks">Stocks</option>
            <option value="Indices">Indices</option>
            <option value="Commodities">Commodities</option>
          </Select>

          {/* Watchlist filter dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setWatchlistDropdownOpen((o) => !o)}
              className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                selectedWatchlistId !== 'ALL'
                  ? 'border-[#2962FF] bg-[#2962FF]/15 text-[var(--text-primary)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
              }`}
            >
              <span>
                {selectedWatchlistId === 'ALL'
                  ? 'Watchlist'
                  : watchlists.find((w) => w.id === selectedWatchlistId)?.name ?? 'Watchlist'}
              </span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
            {watchlistDropdownOpen && (
              <div className="absolute left-0 top-full mt-1.5 w-48 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg shadow-2xl py-1 z-40">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedWatchlistId('ALL');
                    setWatchlistDropdownOpen(false);
                  }}
                  className={`w-full px-3 py-1.5 text-left text-xs cursor-pointer ${
                    selectedWatchlistId === 'ALL'
                      ? 'bg-[#2962FF]/15 text-[var(--text-primary)] font-semibold'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-panel)]'
                  }`}
                >
                  All symbols
                </button>
                {watchlists.map((wl) => (
                  <button
                    key={wl.id}
                    type="button"
                    onClick={() => {
                      setSelectedWatchlistId(wl.id);
                      setWatchlistDropdownOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-1.5 text-left text-xs cursor-pointer ${
                      selectedWatchlistId === wl.id
                        ? 'bg-[#2962FF]/15 text-[var(--text-primary)] font-semibold'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-panel)]'
                    }`}
                  >
                    <span className="truncate">{wl.name}</span>
                    <span className="text-[10px] font-mono text-[var(--text-muted)]">{wl.symbols.length}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="w-px h-5 bg-[var(--border-subtle)]" />

          {/* + Add filter */}
          <button
            type="button"
            onClick={() => setFilterDrawerOpen((o) => !o)}
            className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              filterDrawerOpen || activeFilterCount > 0
                ? 'border-[#2962FF] bg-[#2962FF]/15 text-[var(--text-primary)]'
                : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add filter</span>
            {activeFilterCount > 0 && (
              <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-[#2962FF] text-white text-[10px] font-mono font-bold">
                {activeFilterCount}
              </span>
            )}
          </button>

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={resetFilters}
              className="h-8 px-2.5 rounded-lg text-xs text-[var(--text-muted)] hover:text-[#F23645] hover:bg-[#F23645]/10 cursor-pointer"
            >
              Clear filters
            </button>
          )}
        </div>

        {/* Collapsible Filter Drawer */}
        {filterDrawerOpen && (
          <div className="pt-2.5 pb-1 border-t border-[var(--border-subtle)] grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] text-[var(--text-secondary)] mb-1">Price Range</label>
              <div className="flex items-center gap-1.5">
                <Input
                  type="number"
                  placeholder="Min"
                  value={minPrice}
                  onChange={(e) => setMinPrice(e.target.value)}
                  className="font-mono h-8 text-xs"
                />
                <Input
                  type="number"
                  placeholder="Max"
                  value={maxPrice}
                  onChange={(e) => setMaxPrice(e.target.value)}
                  className="font-mono h-8 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-[var(--text-secondary)] mb-1">Change %</label>
              <div className="flex items-center gap-1.5">
                <Input
                  type="number"
                  placeholder="Min %"
                  value={minChangePct}
                  onChange={(e) => setMinChangePct(e.target.value)}
                  className="font-mono h-8 text-xs"
                />
                <Input
                  type="number"
                  placeholder="Max %"
                  value={maxChangePct}
                  onChange={(e) => setMaxChangePct(e.target.value)}
                  className="font-mono h-8 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-[var(--text-secondary)] mb-1">RSI (14)</label>
              <div className="flex items-center gap-1.5">
                <Input
                  type="number"
                  placeholder="Min"
                  value={minRsi}
                  onChange={(e) => setMinRsi(e.target.value)}
                  className="font-mono h-8 text-xs"
                />
                <Input
                  type="number"
                  placeholder="Max"
                  value={maxRsi}
                  onChange={(e) => setMaxRsi(e.target.value)}
                  className="font-mono h-8 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-[var(--text-secondary)] mb-1">Technical Rating</label>
              <Select
                value={maFilter}
                onChange={(e) => setMaFilter(e.target.value as ScreenerPreset['maFilter'])}
                className="w-full h-8 text-xs"
              >
                <option value="All">Any Rating</option>
                <option value="Strong Buy">Strong Buy</option>
                <option value="Buy">Buy</option>
                <option value="Neutral">Neutral</option>
                <option value="Sell">Sell</option>
                <option value="Strong Sell">Strong Sell</option>
              </Select>
            </div>
          </div>
        )}

        {/* Line 5: View Mode Switcher + TradingView Tabs (Overview | Performance | Technicals | Extended hours | Valuation | More) + Auto-Refresh */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {/* Table / Heatmap / Charts Dropdown */}
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setViewDropdownOpen((o) => !o)}
                className="h-8 px-2.5 rounded-md inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
              >
                {viewMode === 'table' && <Table2 className="w-4 h-4" />}
                {viewMode === 'heatmap' && <LayoutGrid className="w-4 h-4" />}
                {viewMode === 'charts' && <LineChart className="w-4 h-4" />}
                <span className="capitalize">{viewMode}</span>
                <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              </button>
              {viewDropdownOpen && (
                <div className="absolute left-0 top-full mt-1 w-36 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg shadow-2xl py-1 z-40">
                  {(
                    [
                      { id: 'table', label: 'Table', icon: Table2 },
                      { id: 'heatmap', label: 'Heatmap', icon: LayoutGrid },
                      { id: 'charts', label: 'Charts', icon: LineChart },
                    ] as const
                  ).map((v) => {
                    const Icon = v.icon;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => {
                          setViewMode(v.id);
                          setViewDropdownOpen(false);
                        }}
                        className={`w-full flex items-center gap-2 px-3 py-1.5 text-xs cursor-pointer ${
                          viewMode === v.id
                            ? 'bg-[#2962FF]/15 text-[var(--text-primary)] font-semibold'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-panel)]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{v.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="w-px h-5 bg-[var(--border-subtle)] mx-1 shrink-0" />

            {/* Column-Set Tabs */}
            {SCREENER_TABS.map((tab) => {
              const active = activeTab === tab.id && viewMode === 'table';
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.id);
                    if (viewMode !== 'table') setViewMode('table');
                  }}
                  className={`h-8 px-3 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                    active
                      ? 'bg-[var(--bg-panel)] text-[var(--text-primary)] font-semibold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]/50'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}

            {/* More Dropdown */}
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setMoreMenuOpen((o) => !o)}
                className="h-8 px-2.5 rounded-md inline-flex items-center gap-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]/50 cursor-pointer"
              >
                <span>More</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
              {moreMenuOpen && (
                <div className="absolute left-0 top-full mt-1 w-44 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg shadow-2xl py-1 z-40">
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                    <span>Export CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCompactRows((c) => !c);
                      setMoreMenuOpen(false);
                    }}
                    className="w-full flex items-center justify-between px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
                  >
                    <span>Compact rows</span>
                    <span className="text-[10px] font-mono text-[var(--text-muted)]">
                      {compactRows ? 'ON' : 'OFF'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      resetFilters();
                      setMoreMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-panel)] cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset all</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Right Controls: Auto-Refresh Countdown + Fullscreen */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="relative flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
              <button
                type="button"
                onClick={() => setRefreshTick((t) => t + 1)}
                disabled={loading}
                aria-label="Refresh screener"
                className="relative h-7 px-2 flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-[#2962FF]' : ''}`} />
                {countdownSec !== null && (
                  <span className="absolute -top-2 -left-1.5 px-1 rounded bg-[var(--bg-panel)] border border-[var(--border-subtle)] text-[9px] font-mono text-[var(--text-secondary)] leading-tight">
                    {countdownSec}s
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setRefreshMenuOpen((o) => !o)}
                aria-label="Choose auto-refresh cadence"
                className="h-7 px-1 border-l border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <ChevronDown className="w-3 h-3" />
              </button>
              {refreshMenuOpen && (
                <div className="absolute right-0 top-full mt-1 w-36 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg shadow-2xl py-1 z-40">
                  {(
                    [
                      { id: 'manual', label: 'Manual' },
                      { id: '5', label: 'Every 5s' },
                      { id: '10', label: 'Every 10s' },
                      { id: '30', label: 'Every 30s' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setRefreshRate(opt.id);
                        setRefreshMenuOpen(false);
                      }}
                      className={`w-full px-3 py-1.5 text-left text-xs cursor-pointer ${
                        refreshRate === opt.id
                          ? 'bg-[#2962FF]/15 text-[var(--text-primary)] font-semibold'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-panel)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleToggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen screener'}
              className="w-7 h-7 rounded-md border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>

      {/* MAIN CONTENT: TABLE / HEATMAP / MINI-CHARTS */}
      <div className="flex-1 min-h-0 overflow-auto tv-scroll">
        {filtered.length === 0 ? (
          <div className="p-10">
            <EmptyState
              title="No instruments match these conditions"
              description="Widen your RSI, price, or percentage change filters to see matching markets."
              action={
                <Button variant="secondary" onClick={resetFilters}>
                  Reset All Filters
                </Button>
              }
            />
          </div>
        ) : viewMode === 'heatmap' ? (
          /* TRADINGVIEW HEATMAP VIEW */
          <div className="p-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2">
            {filtered.map((inst) => {
              const pct = inst.changePercent;
              const bg =
                pct >= 1.5
                  ? 'bg-[#089981] text-white'
                  : pct >= 0.25
                    ? 'bg-[#089981]/70 text-white'
                    : pct > 0
                      ? 'bg-[#089981]/35 text-[var(--text-primary)]'
                      : pct <= -1.5
                        ? 'bg-[#F23645] text-white'
                        : pct <= -0.25
                          ? 'bg-[#F23645]/70 text-white'
                          : pct < 0
                            ? 'bg-[#F23645]/35 text-[var(--text-primary)]'
                            : 'bg-[var(--bg-panel)] text-[var(--text-primary)]';
              return (
                <button
                  key={inst.symbol}
                  type="button"
                  onClick={() => openChart(inst.symbol)}
                  className={`p-3.5 rounded-lg border border-white/10 text-left flex flex-col justify-between min-h-[108px] transition-transform hover:scale-[1.01] cursor-pointer ${bg}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-sm">{inst.symbol}</span>
                    <span className="text-[10px] opacity-80">{inst.category}</span>
                  </div>
                  <div className="mt-3">
                    <div className="font-mono text-xs opacity-90 tabular-nums">
                      {formatPrice(inst.price, inst.decimals)}
                    </div>
                    {heatmapShowPercent && (
                      <div className="font-mono text-base font-bold tabular-nums">
                        {pct >= 0 ? '+' : ''}
                        {pct.toFixed(2)}%
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        ) : viewMode === 'charts' ? (
          /* MINI-CHARTS CARDS VIEW */
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {filtered.map((inst) => {
              const up = inst.changePercent >= 0;
              return (
                <button
                  key={inst.symbol}
                  type="button"
                  onClick={() => openChart(inst.symbol)}
                  className="p-3.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[#2962FF]/70 text-left space-y-2.5 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {showLogos && <InstrumentLogo symbol={inst.symbol} category={inst.category} size={22} />}
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-xs text-[var(--text-primary)] truncate">
                          {inst.symbol}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate">{inst.name}</div>
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <div className="text-xs font-semibold text-[var(--text-primary)]">
                        {formatPrice(inst.price, inst.decimals)}
                      </div>
                      <div className={`text-[11px] font-medium ${typeof inst.changePercent !== 'number' ? 'text-[var(--text-muted)]' : up ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                        {typeof inst.changePercent === 'number' && Number.isFinite(inst.changePercent)
                          ? `${up ? '+' : ''}${inst.changePercent.toFixed(2)}%`
                          : '—'}
                      </div>
                    </div>
                  </div>
                  <SparklineSvg points={inst.sparkline} positive={up} />
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[var(--text-muted)]">RSI {formatOptionalFixed(inst.rsi14, 1)}</span>
                    <RatingCell signal={inst.maSignal} />
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          /* TRADINGVIEW DATA TABLE VIEW */
          <table className="w-full text-xs border-collapse">
            <thead className="sticky top-0 z-10 bg-[var(--bg-canvas)] border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)]">
              <tr>
                {/* Symbol column with embedded TradingView search input + matched count */}
                <th className="text-left font-medium px-4 py-2 min-w-[210px] sticky left-0 bg-[var(--bg-canvas)] z-20">
                  <div className="flex items-center gap-2">
                    <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                    <div className="flex flex-col min-w-0">
                      <input
                        type="text"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Symbol"
                        aria-label="Filter screener symbols"
                        className="bg-transparent text-xs font-medium text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none w-28"
                      />
                      <span className="text-[10px] font-mono text-[var(--text-muted)] leading-tight">
                        {filtered.length}
                      </span>
                    </div>
                  </div>
                </th>

                {activeTab === 'overview' && (
                  <>
                    <th onClick={() => handleSort('price')} className="text-right font-medium px-3 py-2 cursor-pointer hover:text-[var(--text-primary)]">
                      Price <SortIndicator col="price" />
                    </th>
                    <th onClick={() => handleSort('changePercent')} className="text-right font-medium px-3 py-2 cursor-pointer hover:text-[var(--text-primary)]">
                      Chg % <SortIndicator col="changePercent" />
                    </th>
                    <th onClick={() => handleSort('volume24h')} className="text-right font-medium px-3 py-2 cursor-pointer hover:text-[var(--text-primary)]">
                      Vol <SortIndicator col="volume24h" />
                    </th>
                    <th className="text-right font-medium px-3 py-2">Spread</th>
                    <th className="text-right font-medium px-3 py-2">24h Low</th>
                    <th className="text-right font-medium px-3 py-2">24h High</th>
                    <th onClick={() => handleSort('rsi14')} className="text-right font-medium px-3 py-2 cursor-pointer hover:text-[var(--text-primary)]">
                      RSI (14) <SortIndicator col="rsi14" />
                    </th>
                    <th className="text-left font-medium px-3 py-2">Sector</th>
                    <th className="text-left font-medium px-4 py-2">Analyst rating</th>
                  </>
                )}

                {activeTab === 'performance' && (
                  <>
                    <th onClick={() => handleSort('price')} className="text-right font-medium px-3 py-2 cursor-pointer hover:text-[var(--text-primary)]">
                      Price <SortIndicator col="price" />
                    </th>
                    <th onClick={() => handleSort('changePercent')} className="text-right font-medium px-3 py-2 cursor-pointer hover:text-[var(--text-primary)]">
                      Chg % <SortIndicator col="changePercent" />
                    </th>
                    <th className="text-right font-medium px-3 py-2">Chg</th>
                    <th className="text-right font-medium px-3 py-2">Prev Close</th>
                    <th className="text-right font-medium px-3 py-2">24h Range %</th>
                    <th className="text-right font-medium px-3 py-2">52W High</th>
                    <th className="text-right font-medium px-3 py-2">52W Low</th>
                    <th className="text-right font-medium px-4 py-2">From 52W High</th>
                  </>
                )}

                {activeTab === 'technicals' && (
                  <>
                    <th className="text-left font-medium px-3 py-2">Tech rating</th>
                    <th className="text-left font-medium px-3 py-2">MA rating</th>
                    <th className="text-left font-medium px-3 py-2">Os rating</th>
                    <th onClick={() => handleSort('rsi14')} className="text-right font-medium px-3 py-2 cursor-pointer hover:text-[var(--text-primary)]">
                      RSI, 14 <SortIndicator col="rsi14" />
                    </th>
                    <th onClick={() => handleSort('price')} className="text-right font-medium px-3 py-2 cursor-pointer hover:text-[var(--text-primary)]">
                      Price <SortIndicator col="price" />
                    </th>
                    <th className="text-right font-medium px-3 py-2">Bid</th>
                    <th className="text-right font-medium px-3 py-2">Ask</th>
                    <th className="text-right font-medium px-4 py-2">Spread</th>
                  </>
                )}

                {activeTab === 'extended' && (
                  <>
                    <th className="text-left font-medium px-3 py-2">Session</th>
                    <th className="text-left font-medium px-3 py-2">Provider</th>
                    <th onClick={() => handleSort('price')} className="text-right font-medium px-3 py-2 cursor-pointer hover:text-[var(--text-primary)]">
                      Price <SortIndicator col="price" />
                    </th>
                    <th onClick={() => handleSort('changePercent')} className="text-right font-medium px-3 py-2 cursor-pointer hover:text-[var(--text-primary)]">
                      Chg % <SortIndicator col="changePercent" />
                    </th>
                    <th className="text-right font-medium px-3 py-2">Bid</th>
                    <th className="text-right font-medium px-3 py-2">Ask</th>
                    <th onClick={() => handleSort('volume24h')} className="text-right font-medium px-3 py-2 cursor-pointer hover:text-[var(--text-primary)]">
                      Vol <SortIndicator col="volume24h" />
                    </th>
                    <th className="text-right font-medium px-4 py-2">Last Update</th>
                  </>
                )}

                {activeTab === 'valuation' && (
                  <>
                    <th className="text-left font-medium px-3 py-2">Category</th>
                    <th className="text-left font-medium px-3 py-2">Exchange</th>
                    <th className="text-left font-medium px-3 py-2">Sector</th>
                    <th onClick={() => handleSort('price')} className="text-right font-medium px-3 py-2 cursor-pointer hover:text-[var(--text-primary)]">
                      Price <SortIndicator col="price" />
                    </th>
                    <th onClick={() => handleSort('marketCap')} className="text-right font-medium px-3 py-2 cursor-pointer hover:text-[var(--text-primary)]">
                      Mkt cap <SortIndicator col="marketCap" />
                    </th>
                    <th onClick={() => handleSort('volume24h')} className="text-right font-medium px-3 py-2 cursor-pointer hover:text-[var(--text-primary)]">
                      24h Vol <SortIndicator col="volume24h" />
                    </th>
                    <th className="text-right font-medium px-3 py-2">Precision</th>
                    <th className="text-left font-medium px-4 py-2">Data Feed</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]/50">
              {filtered.map((inst) => {
                const hasPct = typeof inst.changePercent === 'number' && Number.isFinite(inst.changePercent);
                const up = hasPct && inst.changePercent >= 0;
                const unit = convertCurrency ? displayCurrency : getQuoteUnit(inst);
                const rangePct =
                  typeof inst.low24h === 'number' &&
                  typeof inst.high24h === 'number' &&
                  inst.low24h > 0
                    ? ((inst.high24h - inst.low24h) / inst.low24h) * 100
                    : null;
                const dist52wHigh =
                  typeof inst.price === 'number' &&
                  typeof inst.high52w === 'number' &&
                  inst.high52w > 0
                    ? ((inst.price - inst.high52w) / inst.high52w) * 100
                    : null;
                const oscRating = deriveOscillatorSignal(inst.rsi14);

                return (
                  <tr
                    key={inst.symbol}
                    onClick={() => openChart(inst.symbol)}
                    className="hover:bg-[var(--bg-surface)] transition-colors cursor-pointer group"
                  >
                    {/* Sticky Symbol Column */}
                    <td className={`px-4 ${rowPadClass} sticky left-0 bg-[var(--bg-canvas)] group-hover:bg-[var(--bg-surface)] transition-colors`}>
                      <div className="flex items-center gap-2.5 min-w-0">
                        {showLogos && (
                          <InstrumentLogo symbol={inst.symbol} category={inst.category} size={22} />
                        )}
                        <span className="px-2 py-0.5 rounded bg-[var(--bg-panel)] text-[11px] font-mono font-bold text-[var(--text-primary)] shrink-0">
                          {inst.symbol}
                        </span>
                        <span className="text-[11px] text-[var(--text-muted)] truncate hidden xl:inline">
                          {inst.name}
                        </span>
                      </div>
                    </td>

                    {activeTab === 'overview' && (
                      <>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-primary)] whitespace-nowrap`}>
                          <span>{formatPrice(inst.price, inst.decimals)}</span>
                          <span className="ml-1 text-[10px] text-[var(--text-muted)]">{unit}</span>
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums font-medium whitespace-nowrap ${!hasPct ? 'text-[var(--text-muted)]' : up ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                          {hasPct ? `${up ? '+' : ''}${inst.changePercent.toFixed(2)}%` : '—'}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-secondary)] whitespace-nowrap`}>
                          {inst.volumeLabel}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-secondary)] whitespace-nowrap`}>
                          {inst.spread}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-secondary)] whitespace-nowrap`}>
                          {formatPrice(inst.low24h, inst.decimals)}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-secondary)] whitespace-nowrap`}>
                          {formatPrice(inst.high24h, inst.decimals)}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-primary)] whitespace-nowrap`}>
                          {formatOptionalFixed(inst.rsi14, 2)}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-left text-[var(--text-secondary)] whitespace-nowrap`}>
                          {inst.sectorOrBase || inst.category}
                        </td>
                        <td className={`px-4 ${rowPadClass} text-left`}>
                          <RatingCell signal={inst.maSignal} />
                        </td>
                      </>
                    )}

                    {activeTab === 'performance' && (
                      <>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-primary)] whitespace-nowrap`}>
                          {formatPrice(inst.price, inst.decimals)}
                          <span className="ml-1 text-[10px] text-[var(--text-muted)]">{unit}</span>
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums font-medium ${!hasPct ? 'text-[var(--text-muted)]' : up ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                          {hasPct ? `${up ? '+' : ''}${inst.changePercent.toFixed(2)}%` : '—'}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums ${typeof inst.change !== 'number' ? 'text-[var(--text-muted)]' : up ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                          {typeof inst.change === 'number' && Number.isFinite(inst.change)
                            ? `${inst.change >= 0 ? '+' : ''}${formatPrice(inst.change, inst.decimals)}`
                            : '—'}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-secondary)]`}>
                          {formatPrice(inst.prevClose, inst.decimals)}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-primary)]`}>
                          {formatOptionalFixed(rangePct, 2, '%')}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-secondary)]`}>
                          {formatPrice(inst.high52w, inst.decimals)}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-secondary)]`}>
                          {formatPrice(inst.low52w, inst.decimals)}
                        </td>
                        <td className={`px-4 ${rowPadClass} text-right font-mono tabular-nums ${dist52wHigh === null ? 'text-[var(--text-muted)]' : dist52wHigh >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                          {dist52wHigh === null ? '—' : `${dist52wHigh >= 0 ? '+' : ''}${dist52wHigh.toFixed(2)}%`}
                        </td>
                      </>
                    )}

                    {activeTab === 'technicals' && (
                      <>
                        <td className={`px-3 ${rowPadClass} text-left`}>
                          <RatingCell signal={inst.maSignal} />
                        </td>
                        <td className={`px-3 ${rowPadClass} text-left`}>
                          <RatingCell signal={inst.maSignal} />
                        </td>
                        <td className={`px-3 ${rowPadClass} text-left`}>
                          <RatingCell signal={oscRating} />
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-primary)]`}>
                          {formatOptionalFixed(inst.rsi14, 2)}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-primary)]`}>
                          {formatPrice(inst.price, inst.decimals)}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-secondary)]`}>
                          {formatPrice(inst.bid, inst.decimals)}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-secondary)]`}>
                          {formatPrice(inst.ask, inst.decimals)}
                        </td>
                        <td className={`px-4 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-secondary)]`}>
                          {inst.spread}
                        </td>
                      </>
                    )}

                    {activeTab === 'extended' && (
                      <>
                        <td className={`px-3 ${rowPadClass} text-left whitespace-nowrap`}>
                          <span
                            className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
                              inst.status === 'Closed' ? 'text-[var(--text-muted)]' : 'text-[#089981]'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                inst.status === 'Closed' ? 'bg-[var(--text-muted)]' : 'bg-[#089981]'
                              }`}
                            />
                            {inst.status}
                          </span>
                        </td>
                        <td className={`px-3 ${rowPadClass} text-left text-[var(--text-secondary)] uppercase font-mono text-[11px]`}>
                          {inst.providerName || inst.dataSource || getInstrumentServerName(inst)}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-primary)]`}>
                          {formatPrice(inst.price, inst.decimals)}
                          <span className="ml-1 text-[10px] text-[var(--text-muted)]">{unit}</span>
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums font-medium ${!hasPct ? 'text-[var(--text-muted)]' : up ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                          {hasPct ? `${up ? '+' : ''}${inst.changePercent.toFixed(2)}%` : '—'}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-secondary)]`}>
                          {formatPrice(inst.bid, inst.decimals)}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-secondary)]`}>
                          {formatPrice(inst.ask, inst.decimals)}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-secondary)]`}>
                          {inst.volumeLabel}
                        </td>
                        <td className={`px-4 ${rowPadClass} text-right font-mono tabular-nums text-[11px] text-[var(--text-muted)]`}>
                          {inst.lastUpdatedAt
                            ? new Date(inst.lastUpdatedAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })
                            : '—'}
                        </td>
                      </>
                    )}

                    {activeTab === 'valuation' && (
                      <>
                        <td className={`px-3 ${rowPadClass} text-left text-[var(--text-secondary)]`}>
                          {inst.category}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-left text-[var(--text-secondary)]`}>
                          {getInstrumentServerName(inst)}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-left text-[var(--text-secondary)]`}>
                          {inst.sectorOrBase || '—'}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-primary)]`}>
                          {formatPrice(inst.price, inst.decimals)}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-secondary)]`}>
                          {inst.marketCapLabel || '—'}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-secondary)]`}>
                          {inst.volumeLabel}
                        </td>
                        <td className={`px-3 ${rowPadClass} text-right font-mono tabular-nums text-[var(--text-muted)]`}>
                          {inst.decimals} dp
                        </td>
                        <td className={`px-4 ${rowPadClass} text-left font-mono text-[11px] uppercase text-[var(--text-secondary)]`}>
                          {inst.dataSource || 'live'}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* SAVE PRESET MODAL */}
      <Modal
        open={saveModalOpen}
        onClose={() => setSaveModalOpen(false)}
        title="Save Screener Configuration"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!presetName.trim()) return;
            saveScreenerPreset({
              name: presetName.trim(),
              category,
              minChangePct,
              maxChangePct,
              minRsi,
              maxRsi,
              maFilter,
              minPrice,
              maxPrice,
            });
            setPresetName('');
            setSaveModalOpen(false);
          }}
          className="space-y-4"
        >
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Preset Name</label>
            <Input
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="e.g. Oversold FX Pullbacks"
              required
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setSaveModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Save Preset
            </Button>
          </div>
        </form>
      </Modal>

      {/* TRADINGVIEW-STYLE SCREENER SETTINGS MODAL */}
      {settingsModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => setSettingsModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[540px] rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="px-6 py-4 flex items-center justify-between border-b border-[var(--border-subtle)]">
              <h2 className="text-base font-bold text-[var(--text-primary)]">Screener settings</h2>
              <button
                type="button"
                onClick={() => setSettingsModalOpen(false)}
                aria-label="Close settings"
                className="p-1 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex min-h-[260px]">
              {/* Left Settings Tabs */}
              <div className="w-40 shrink-0 p-3 border-r border-[var(--border-subtle)] space-y-1">
                {(
                  [
                    { id: 'general', label: 'General', icon: SlidersHorizontal },
                    { id: 'table', label: 'Table', icon: Table2 },
                    { id: 'charts', label: 'Charts', icon: LineChart },
                    { id: 'heatmap', label: 'Heatmap', icon: Grid2x2 },
                  ] as const
                ).map((s) => {
                  const Icon = s.icon;
                  const active = settingsSection === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSettingsSection(s.id)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                        active
                          ? 'bg-[var(--bg-panel)] text-[var(--text-primary)] font-semibold'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]/50'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{s.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Right Settings Body */}
              <div className="flex-1 p-5 space-y-4 text-xs">
                {settingsSection === 'general' && (
                  <>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Data
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-[var(--text-primary)]">Refresh rate</span>
                      <Select
                        value={draftRefreshRate}
                        onChange={(e) => setDraftRefreshRate(e.target.value as RefreshIntervalOption)}
                        className="w-44 h-8 text-xs"
                      >
                        <option value="manual">Manual</option>
                        <option value="5">Every 5 seconds</option>
                        <option value="10">Every 10 seconds</option>
                        <option value="30">Every 30 seconds</option>
                      </Select>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <label className="inline-flex items-center gap-2 text-[var(--text-primary)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={convertCurrency}
                          onChange={(e) => setConvertCurrency(e.target.checked)}
                          className="rounded border-[var(--border-subtle)]"
                        />
                        <span>Convert unit label</span>
                      </label>
                      <Select
                        value={displayCurrency}
                        disabled={!convertCurrency}
                        onChange={(e) => setDisplayCurrency(e.target.value as 'USD' | 'EUR' | 'GBP' | 'JPY')}
                        className="w-44 h-8 text-xs"
                      >
                        <option value="USD">USD</option>
                        <option value="EUR">EUR</option>
                        <option value="GBP">GBP</option>
                        <option value="JPY">JPY</option>
                      </Select>
                    </div>
                  </>
                )}

                {settingsSection === 'table' && (
                  <>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Table Appearance
                    </div>
                    <label className="flex items-center justify-between gap-3 cursor-pointer">
                      <span className="text-[var(--text-primary)]">Show instrument logos</span>
                      <input
                        type="checkbox"
                        checked={showLogos}
                        onChange={(e) => setShowLogos(e.target.checked)}
                        className="rounded border-[var(--border-subtle)]"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-3 cursor-pointer">
                      <span className="text-[var(--text-primary)]">Compact row height</span>
                      <input
                        type="checkbox"
                        checked={compactRows}
                        onChange={(e) => setCompactRows(e.target.checked)}
                        className="rounded border-[var(--border-subtle)]"
                      />
                    </label>
                  </>
                )}

                {settingsSection === 'charts' && (
                  <>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Mini-Charts View
                    </div>
                    <p className="text-[var(--text-secondary)] leading-relaxed">
                      Switch the view selector to <strong>Charts</strong> to scan live sparklines, RSI values, and technical ratings across all filtered instruments. Click any card to open its full interactive chart.
                    </p>
                  </>
                )}

                {settingsSection === 'heatmap' && (
                  <>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Heatmap Tiles
                    </div>
                    <label className="flex items-center justify-between gap-3 cursor-pointer">
                      <span className="text-[var(--text-primary)]">Show % change on tiles</span>
                      <input
                        type="checkbox"
                        checked={heatmapShowPercent}
                        onChange={(e) => setHeatmapShowPercent(e.target.checked)}
                        className="rounded border-[var(--border-subtle)]"
                      />
                    </label>
                  </>
                )}
              </div>
            </div>

            <div className="px-6 py-3.5 border-t border-[var(--border-subtle)] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSettingsModalOpen(false)}
                className="px-4 py-1.5 rounded-lg border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setRefreshRate(draftRefreshRate);
                  setSettingsModalOpen(false);
                }}
                className="px-5 py-1.5 rounded-lg bg-[var(--text-primary)] text-[var(--bg-canvas)] text-xs font-semibold hover:opacity-90 cursor-pointer"
              >
                Ok
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
