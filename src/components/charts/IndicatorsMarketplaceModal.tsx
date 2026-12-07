import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bookmark,
  Check,
  Code2,
  Flame,
  Plus,
  Search,
  ShoppingBag,
  Star,
  Trash2,
  TrendingUp,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { IndicatorConfig } from '../../types/market';
import { Button, Input } from '../ui/DesignSystem';

export type IndicatorNavTab =
  | 'favorites'
  | 'my_scripts'
  | 'purchased'
  | 'technicals'
  | 'fundamentals'
  | 'editors_picks'
  | 'top'
  | 'trending'
  | 'marketplace';

export type ScriptKind = 'Indicator' | 'Strategy';

export interface CustomUserScript {
  id: string;
  name: string;
  kind: ScriptKind;
  code: string;
  color: string;
  enabled: boolean;
  updatedAt: string;
}

export interface CatalogIndicatorItem {
  id: string;
  name: string;
  kind: ScriptKind;
  author: string;
  boosts: string;
  boostCount: number;
  section: ('technicals' | 'fundamentals' | 'editors_picks' | 'top' | 'trending' | 'marketplace')[];
  builtinId?: IndicatorConfig['id'];
  badge?: string;
  priceLabel?: string;
  description: string;
}

const CATALOG_ITEMS: CatalogIndicatorItem[] = [
  // Built-in Technicals (directly toggle live chart indicators)
  {
    id: 'builtin-ema20',
    name: 'EMA (20) — Exponential Moving Average',
    kind: 'Indicator',
    author: 'Kestrel Built-in',
    boosts: '98.4 K',
    boostCount: 98400,
    section: ['technicals', 'top'],
    builtinId: 'ema20',
    description: '20-period exponential moving average overlay on price action.',
  },
  {
    id: 'builtin-ema50',
    name: 'EMA (50) — Medium-Term Trend',
    kind: 'Indicator',
    author: 'Kestrel Built-in',
    boosts: '82.1 K',
    boostCount: 82100,
    section: ['technicals', 'top'],
    builtinId: 'ema50',
    description: '50-period exponential moving average for swing trend structure.',
  },
  {
    id: 'builtin-sma200',
    name: 'SMA (200) — Institutional Baseline',
    kind: 'Indicator',
    author: 'Kestrel Built-in',
    boosts: '76.5 K',
    boostCount: 76500,
    section: ['technicals', 'top'],
    builtinId: 'sma200',
    description: '200-period simple moving average baseline.',
  },
  {
    id: 'builtin-bb',
    name: 'Bollinger Bands (20, 2)',
    kind: 'Indicator',
    author: 'Kestrel Built-in',
    boosts: '69.3 K',
    boostCount: 69300,
    section: ['technicals', 'top'],
    builtinId: 'bb',
    description: '2-sigma volatility envelope around 20-period moving average.',
  },
  {
    id: 'builtin-volume',
    name: 'Volume — Bar Volume Histogram',
    kind: 'Indicator',
    author: 'Kestrel Built-in',
    boosts: '91.2 K',
    boostCount: 91200,
    section: ['technicals', 'top', 'trending'],
    builtinId: 'volume',
    description: 'Plots candle-by-candle trading volume histogram along the base of the chart.',
  },
  {
    id: 'builtin-rsi',
    name: 'RSI (14) — Relative Strength Index',
    kind: 'Indicator',
    author: 'Kestrel Built-in',
    boosts: '112 K',
    boostCount: 112000,
    section: ['technicals', 'top'],
    builtinId: 'rsi',
    description: '14-period momentum oscillator in lower pane (30/70 zones).',
  },
  {
    id: 'builtin-macd',
    name: 'MACD (12, 26, 9)',
    kind: 'Indicator',
    author: 'Kestrel Built-in',
    boosts: '104 K',
    boostCount: 104000,
    section: ['technicals', 'top'],
    builtinId: 'macd',
    description: 'Moving average convergence divergence histogram & signal lines.',
  },

  // Built-in Fundamentals
  {
    id: 'fund-market-cap',
    name: 'Market Capitalization & Valuation Band',
    kind: 'Indicator',
    author: 'Kestrel Fundamentals',
    boosts: '14.2 K',
    boostCount: 14200,
    section: ['fundamentals'],
    description: 'Displays real-time market cap and institutional liquidity tier.',
  },
  {
    id: 'fund-52w-range',
    name: '52-Week High / Low Structure Levels',
    kind: 'Indicator',
    author: 'Kestrel Fundamentals',
    boosts: '18.6 K',
    boostCount: 18600,
    section: ['fundamentals'],
    description: 'Plots 52-week high and low extremes against current spot.',
  },
  {
    id: 'fund-earnings-yield',
    name: 'Relative Volume & Session Turnover',
    kind: 'Indicator',
    author: 'Kestrel Fundamentals',
    boosts: '11.4 K',
    boostCount: 11400,
    section: ['fundamentals'],
    description: 'Tracks 24h turnover relative to rolling 30-bar average volume.',
  },

  // Community / Editors' Picks / Top / Trending / Marketplace (matching TradingView catalog)
  {
    id: 'comm-absorption-bubbles',
    name: 'Absorption Bubbles',
    kind: 'Indicator',
    author: 'profitprotrader',
    boosts: '9.1 K',
    boostCount: 9100,
    section: ['trending', 'marketplace'],
    priceLabel: 'Free',
    description: 'Highlights high-volume absorption clusters at swing highs and lows.',
  },
  {
    id: 'comm-bar-up-down',
    name: 'Bar Up/Down Momentum Strategy',
    kind: 'Strategy',
    author: 'Kestrel Quant',
    boosts: '6.8 K',
    boostCount: 6800,
    section: ['technicals', 'trending'],
    description: 'Momentum continuation strategy based on consecutive directional closes.',
  },
  {
    id: 'comm-fvg-ob',
    name: 'FVG Order Blocks [BigBeluga]',
    kind: 'Indicator',
    author: 'BigBeluga',
    boosts: '26.5 K',
    boostCount: 26500,
    section: ['editors_picks', 'top', 'trending', 'marketplace'],
    badge: 'EP',
    priceLabel: 'Free',
    description: 'Detects Fair Value Gaps paired with institutional Order Block zones.',
  },
  {
    id: 'comm-weis-wave',
    name: 'Indicator: Weis Wave Volume [LazyBear]',
    kind: 'Indicator',
    author: 'LazyBear',
    boosts: '19.1 K',
    boostCount: 19100,
    section: ['top', 'editors_picks'],
    description: 'Cumulative wave volume analysis separating buying and selling pressure.',
  },
  {
    id: 'comm-liq-sweeps',
    name: 'Liquidity Sweeps [LuxAlgo]',
    kind: 'Indicator',
    author: 'LuxAlgo',
    boosts: '24.7 K',
    boostCount: 24700,
    section: ['editors_picks', 'top', 'trending', 'marketplace'],
    badge: 'EP',
    priceLabel: 'Pro',
    description: 'Identifies stop-hunts and external liquidity grabs above/below key swings.',
  },
  {
    id: 'comm-ob-detector',
    name: 'Order Block Detector [LuxAlgo]',
    kind: 'Indicator',
    author: 'LuxAlgo',
    boosts: '42 K',
    boostCount: 42000,
    section: ['editors_picks', 'top', 'trending', 'marketplace'],
    badge: 'EP',
    priceLabel: 'Pro',
    description: 'Automatic bullish and bearish institutional order block detection.',
  },
  {
    id: 'comm-smc-strategy',
    name: 'SMC Multi-TF Strategy (BOS / CHoCH)',
    kind: 'Strategy',
    author: 'Lenny_Kiruthu',
    boosts: '13.4 K',
    boostCount: 13400,
    section: ['editors_picks', 'trending', 'marketplace'],
    priceLabel: 'Free',
    description: 'Multi-timeframe Break of Structure & Change of Character confirmation strategy.',
  },
  {
    id: 'comm-sessions',
    name: 'Sessions: New York / London / Tokyo / Sydney',
    kind: 'Indicator',
    author: 'LuxAlgo',
    boosts: '31.2 K',
    boostCount: 31200,
    section: ['editors_picks', 'top', 'marketplace'],
    badge: 'EP',
    priceLabel: 'Free',
    description: 'Marks major FX and global trading session windows on intraday charts.',
  },
  {
    id: 'comm-live-calendar',
    name: 'Live Economic Calendar Overlay',
    kind: 'Indicator',
    author: 'toodegrees',
    boosts: '9.5 K',
    boostCount: 9500,
    section: ['editors_picks', 'fundamentals', 'marketplace'],
    badge: 'EP',
    priceLabel: 'Free',
    description: 'Displays upcoming high-impact macro releases directly along the chart timeline.',
  },
];

const FAVORITES_KEY = 'kestrel_indicator_favorites_v1';
const PURCHASED_KEY = 'kestrel_indicator_purchased_v1';
const MY_SCRIPTS_KEY = 'kestrel_user_custom_scripts_v1';

const DEFAULT_SCRIPT_TEMPLATE = `//@version=5
indicator("My Custom EMA Cross", overlay=true)
fastLen = input.int(9, "Fast Length")
slowLen = input.int(21, "Slow Length")
fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)
plot(fast, color=#2962FF, title="Fast EMA")
plot(slow, color=#F0B90B, title="Slow EMA")`;

function readJsonArray<T>(key: string, fallback: T[]): T[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

interface IndicatorsMarketplaceModalProps {
  open: boolean;
  onClose: () => void;
  symbol: string;
  indicators: IndicatorConfig[];
  onToggleIndicator: (id: IndicatorConfig['id']) => void;
  activeCommunityIds: string[];
  onToggleCommunityIndicator: (id: string, name: string) => void;
  customScripts: CustomUserScript[];
  onSaveCustomScripts: (scripts: CustomUserScript[]) => void;
}

export function loadSavedCustomScripts(): CustomUserScript[] {
  return readJsonArray<CustomUserScript>(MY_SCRIPTS_KEY, []);
}

export function IndicatorsMarketplaceModal({
  open,
  onClose,
  symbol,
  indicators,
  onToggleIndicator,
  activeCommunityIds,
  onToggleCommunityIndicator,
  customScripts,
  onSaveCustomScripts,
}: IndicatorsMarketplaceModalProps) {
  const [activeTab, setActiveTab] = useState<IndicatorNavTab>('technicals');
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'All' | ScriptKind>('All');

  const [favoriteIds, setFavoriteIds] = useState<string[]>(() =>
    readJsonArray<string>(FAVORITES_KEY, ['builtin-ema20', 'builtin-rsi', 'comm-fvg-ob', 'comm-ob-detector'])
  );
  const [purchasedIds, setPurchasedIds] = useState<string[]>(() =>
    readJsonArray<string>(PURCHASED_KEY, ['comm-fvg-ob', 'comm-sessions'])
  );

  // Script Editor state (for "My scripts")
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingScriptId, setEditingScriptId] = useState<string | null>(null);
  const [scriptName, setScriptName] = useState('My Custom EMA Cross');
  const [scriptKind, setScriptKind] = useState<ScriptKind>('Indicator');
  const [scriptColor, setScriptColor] = useState('#2962FF');
  const [scriptCode, setScriptCode] = useState(DEFAULT_SCRIPT_TEMPLATE);

  useEffect(() => {
    try {
      window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(favoriteIds));
    } catch {}
  }, [favoriteIds]);

  useEffect(() => {
    try {
      window.localStorage.setItem(PURCHASED_KEY, JSON.stringify(purchasedIds));
    } catch {}
  }, [purchasedIds]);

  useEffect(() => {
    try {
      window.localStorage.setItem(MY_SCRIPTS_KEY, JSON.stringify(customScripts));
    } catch {}
  }, [customScripts]);

  const toggleFavorite = (id: string) => {
    setFavoriteIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const acquireItem = (id: string) => {
    setPurchasedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const isItemActive = (item: CatalogIndicatorItem): boolean => {
    if (item.builtinId) {
      return indicators.some((i) => i.id === item.builtinId && i.enabled);
    }
    return activeCommunityIds.includes(item.id);
  };

  const handleActivateItem = (item: CatalogIndicatorItem) => {
    if (item.builtinId) {
      onToggleIndicator(item.builtinId);
      return;
    }
    if (item.section.includes('marketplace') && !purchasedIds.includes(item.id)) {
      acquireItem(item.id);
    }
    onToggleCommunityIndicator(item.id, item.name);
  };

  const handleSaveScript = (e: React.FormEvent) => {
    e.preventDefault();
    if (!scriptName.trim() || !scriptCode.trim()) return;
    const now = new Date().toISOString();
    if (editingScriptId) {
      const updated = customScripts.map((s) =>
        s.id === editingScriptId
          ? { ...s, name: scriptName.trim(), kind: scriptKind, color: scriptColor, code: scriptCode, updatedAt: now }
          : s
      );
      onSaveCustomScripts(updated);
    } else {
      const created: CustomUserScript = {
        id: `script-${Date.now()}`,
        name: scriptName.trim(),
        kind: scriptKind,
        color: scriptColor,
        code: scriptCode,
        enabled: true,
        updatedAt: now,
      };
      onSaveCustomScripts([created, ...customScripts]);
    }
    setEditorOpen(false);
    setEditingScriptId(null);
  };

  const visibleCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return CATALOG_ITEMS.filter((item) => {
      if (kindFilter !== 'All' && item.kind !== kindFilter) return false;
      if (q) {
        return (
          item.name.toLowerCase().includes(q) ||
          item.author.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q)
        );
      }
      if (activeTab === 'favorites') return favoriteIds.includes(item.id);
      if (activeTab === 'purchased') return purchasedIds.includes(item.id);
      if (activeTab === 'my_scripts') return false;
      return item.section.includes(activeTab);
    }).sort((a, b) => (activeTab === 'top' ? b.boostCount - a.boostCount : 0));
  }, [activeTab, search, kindFilter, favoriteIds, purchasedIds]);

  const filteredCustomScripts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customScripts.filter((s) => {
      if (kindFilter !== 'All' && s.kind !== kindFilter) return false;
      if (!q) return true;
      return s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q);
    });
  }, [customScripts, search, kindFilter]);

  if (!open) return null;

  const navGroups: {
    heading: string;
    items: { id: IndicatorNavTab; label: string; icon: React.ComponentType<{ className?: string }> }[];
  }[] = [
    {
      heading: 'PERSONAL',
      items: [
        { id: 'favorites', label: 'Favorites', icon: Star },
        { id: 'my_scripts', label: 'My scripts', icon: User },
        { id: 'purchased', label: 'Purchased', icon: Wallet },
      ],
    },
    {
      heading: 'BUILT-IN',
      items: [
        { id: 'technicals', label: 'Technicals', icon: Activity },
        { id: 'fundamentals', label: 'Fundamentals', icon: BarChart3 },
      ],
    },
    {
      heading: 'COMMUNITY',
      items: [
        { id: 'editors_picks', label: "Editors' picks", icon: Bookmark },
        { id: 'top', label: 'Top', icon: TrendingUp },
        { id: 'trending', label: 'Trending', icon: Flame },
        { id: 'marketplace', label: 'Marketplace', icon: ShoppingBag },
      ],
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl h-[620px] max-h-[88vh] flex flex-col bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-lg shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)] tracking-tight">
              Indicators, metrics, and strategies
            </h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              Chart symbol: <span className="font-mono text-[var(--text-secondary)]">{symbol}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close indicators modal"
            className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Full-Width Search Input */}
        <div className="px-5 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-2.5" />
            <input
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search indicators, strategies, authors, or scripts..."
              className="w-full h-9 pl-9 pr-3 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
          </div>
        </div>

        {/* Split Body: Left Sidebar + Right Content */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Left Navigation Rail */}
          <aside className="w-48 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-canvas)]/40 p-2.5 overflow-y-auto space-y-4">
            {navGroups.map((group) => (
              <div key={group.heading} className="space-y-0.5">
                <div className="px-2.5 pb-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)]">
                  {group.heading}
                </div>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        setEditorOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--bg-panel)] text-[var(--text-primary)] border border-[var(--border-subtle)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]/50 border border-transparent'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </aside>

          {/* Right Pane */}
          <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
            {/* Filter Pills + Action Header */}
            <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1.5">
                {(['All', 'Indicator', 'Strategy'] as const).map((k) => {
                  const active = kindFilter === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setKindFilter(k)}
                      className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--text-primary)] text-[var(--bg-canvas)]'
                          : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {k === 'All' ? 'All' : k === 'Indicator' ? 'Indicators' : 'Strategies'}
                    </button>
                  );
                })}
              </div>

              {activeTab === 'my_scripts' && (
                <Button
                  variant="primary"
                  size="xs"
                  onClick={() => {
                    setEditingScriptId(null);
                    setScriptName('My Custom Indicator');
                    setScriptKind('Indicator');
                    setScriptColor('#2962FF');
                    setScriptCode(DEFAULT_SCRIPT_TEMPLATE);
                    setEditorOpen(true);
                  }}
                >
                  <Plus className="w-3.5 h-3.5" />
                  Write Own Script
                </Button>
              )}
            </div>

            {/* Content Area */}
            <div className="flex-1 overflow-y-auto">
              {activeTab === 'my_scripts' && editorOpen ? (
                <form onSubmit={handleSaveScript} className="p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                      <Code2 className="w-4 h-4 text-[#2962FF]" />
                      <span>{editingScriptId ? 'Edit Custom Script' : 'New Pine / Custom Indicator Script'}</span>
                    </div>
                    <Button type="button" variant="ghost" size="xs" onClick={() => setEditorOpen(false)}>
                      Back to My Scripts
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] text-[var(--text-secondary)] mb-1">Script Name</label>
                      <Input value={scriptName} onChange={(e) => setScriptName(e.target.value)} required />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--text-secondary)] mb-1">Type</label>
                      <select
                        value={scriptKind}
                        onChange={(e) => setScriptKind(e.target.value as ScriptKind)}
                        className="h-8 w-full px-2.5 text-xs bg-[var(--bg-canvas)] text-[var(--text-primary)] border border-[var(--border-subtle)] rounded"
                      >
                        <option value="Indicator">Indicator</option>
                        <option value="Strategy">Strategy</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--text-secondary)] mb-1">Plot Color</label>
                      <div className="flex items-center gap-2 h-8">
                        {['#2962FF', '#089981', '#F23645', '#F0B90B', '#AB47BC', '#26A69A'].map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setScriptColor(c)}
                            className={`w-5 h-5 rounded-full cursor-pointer border-2 ${
                              scriptColor === c ? 'border-white scale-110' : 'border-transparent'
                            }`}
                            style={{ backgroundColor: c }}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                      Script Source Code
                    </label>
                    <textarea
                      rows={11}
                      value={scriptCode}
                      onChange={(e) => setScriptCode(e.target.value)}
                      spellCheck={false}
                      className="w-full p-3 font-mono text-xs bg-[var(--bg-canvas)] text-[var(--text-primary)] border border-[var(--border-subtle)] rounded focus:outline-none focus:border-[#2962FF]"
                    />
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="ghost" onClick={() => setEditorOpen(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" variant="primary">
                      Save & Add to Chart
                    </Button>
                  </div>
                </form>
              ) : activeTab === 'my_scripts' ? (
                <div className="p-4 space-y-2.5">
                  {filteredCustomScripts.length === 0 ? (
                    <div className="py-12 text-center space-y-3">
                      <Code2 className="w-8 h-8 text-[var(--text-muted)] mx-auto" />
                      <div>
                        <p className="text-xs font-semibold text-[var(--text-primary)]">No custom scripts yet</p>
                        <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                          Write your own Pine-style indicator or strategy script and apply it to your charts.
                        </p>
                      </div>
                      <Button variant="primary" size="xs" onClick={() => setEditorOpen(true)}>
                        <Plus className="w-3.5 h-3.5" />
                        Write Your First Script
                      </Button>
                    </div>
                  ) : (
                    filteredCustomScripts.map((script) => (
                      <div
                        key={script.id}
                        className="px-3.5 py-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: script.color }}
                            />
                            <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                              {script.name}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-panel)] text-[var(--text-muted)]">
                              {script.kind}
                            </span>
                          </div>
                          <p className="text-[11px] font-mono text-[var(--text-muted)] truncate mt-0.5">
                            {script.code.split('\n')[0]}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            size="xs"
                            variant={script.enabled ? 'positive' : 'secondary'}
                            onClick={() =>
                              onSaveCustomScripts(
                                customScripts.map((s) =>
                                  s.id === script.id ? { ...s, enabled: !s.enabled } : s
                                )
                              )
                            }
                          >
                            {script.enabled ? 'Active' : 'Apply'}
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => {
                              setEditingScriptId(script.id);
                              setScriptName(script.name);
                              setScriptKind(script.kind);
                              setScriptColor(script.color);
                              setScriptCode(script.code);
                              setEditorOpen(true);
                            }}
                          >
                            Edit
                          </Button>
                          <button
                            type="button"
                            onClick={() =>
                              onSaveCustomScripts(customScripts.filter((s) => s.id !== script.id))
                            }
                            className="p-1.5 rounded text-[var(--text-muted)] hover:text-[#F23645] cursor-pointer"
                            title="Delete script"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] text-[10px] text-[var(--text-muted)] uppercase tracking-wider">
                    <tr>
                      <th className="text-left font-medium px-4 py-2">Name</th>
                      <th className="text-left font-medium px-3 py-2">Author</th>
                      <th className="text-right font-medium px-4 py-2">Boosts</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]/50">
                    {visibleCatalog.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-12 text-center text-xs text-[var(--text-muted)]">
                          No matching indicators found.
                        </td>
                      </tr>
                    ) : (
                      visibleCatalog.map((item) => {
                        const starred = favoriteIds.includes(item.id);
                        const active = isItemActive(item);
                        const owned = purchasedIds.includes(item.id);
                        return (
                          <tr
                            key={item.id}
                            onClick={() => handleActivateItem(item)}
                            className={`cursor-pointer transition-colors ${
                              active ? 'bg-[#2962FF]/10' : 'hover:bg-[var(--bg-panel)]/70'
                            }`}
                          >
                            <td className="px-4 py-2.5">
                              <div className="flex items-center gap-2.5">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleFavorite(item.id);
                                  }}
                                  aria-label={starred ? 'Remove from favorites' : 'Add to favorites'}
                                  className={`p-0.5 cursor-pointer ${
                                    starred ? 'text-[#F0B90B]' : 'text-[var(--text-muted)] hover:text-[#F0B90B]'
                                  }`}
                                >
                                  <Star className="w-3.5 h-3.5" fill={starred ? 'currentColor' : 'none'} />
                                </button>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="font-medium text-[var(--text-primary)]">{item.name}</span>
                                    {item.badge && (
                                      <span className="px-1 py-0.2 rounded bg-[#2962FF]/20 text-[#2962FF] text-[9px] font-bold">
                                        {item.badge}
                                      </span>
                                    )}
                                    {active && (
                                      <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[#089981]">
                                        <Check className="w-3 h-3" /> Active
                                      </span>
                                    )}
                                    {activeTab === 'marketplace' && !owned && item.priceLabel && (
                                      <span className="px-1.5 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border-subtle)] text-[10px] text-[var(--text-secondary)]">
                                        {item.priceLabel}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-[var(--text-muted)] truncate max-w-md">
                                    {item.description}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-[#2962FF] whitespace-nowrap">{item.author}</td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                              {item.boosts}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
