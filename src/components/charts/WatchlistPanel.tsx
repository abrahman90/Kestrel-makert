import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FolderInput,
  FolderPlus,
  MoreHorizontal,
  Plus,
  Table2,
  Trash2,
} from 'lucide-react';
import { Instrument, WatchlistGroup } from '../../types/market';
import { formatPrice } from '../../utils/indicators';
import {
  buildDefaultCustomSections,
  CustomWatchlistSection,
  groupWatchlistInstruments,
  loadWatchlistPrefs,
  saveWatchlistPrefs,
  WatchlistColumnsConfig,
  WatchlistGroupBy,
  WatchlistViewPrefs,
} from '../../utils/watchlistPreferences';
import { PriceChangeText } from '../ui/DesignSystem';
import { getInstrumentServerName, InstrumentLogo } from '../ui/InstrumentLogo';
import { KestrelLoader } from '../ui/KestrelLoader';

interface WatchlistPanelProps {
  watchlists: WatchlistGroup[];
  activeWatchlist: WatchlistGroup | null;
  instruments: Instrument[];
  selectedSymbol: string;
  heightPct?: number;
  loading?: boolean;
  onSelectWatchlist: (id: string) => void;
  onSelectSymbol: (symbol: string) => void;
  onAddSymbol: (watchlistId: string, symbol: string) => void;
  onRemoveSymbol: (watchlistId: string, symbol: string) => void;
}

const GROUP_BY_OPTIONS: { id: WatchlistGroupBy; label: string }[] = [
  { id: 'none', label: 'No group' },
  { id: 'custom', label: 'Custom sections' },
  { id: 'currency', label: 'Currency' },
  { id: 'symbol_type', label: 'Symbol type' },
  { id: 'sector', label: 'Sector' },
  { id: 'exchange', label: 'Exchange' },
];

const COLUMN_OPTIONS: { key: keyof WatchlistColumnsConfig; label: string }[] = [
  { key: 'last', label: 'Last' },
  { key: 'change', label: 'Change' },
  { key: 'changePercent', label: 'Change %' },
  { key: 'volume', label: 'Volume' },
  { key: 'extendedHours', label: 'Extended Hours' },
];

function renderTradingViewPrice(price: number | null | undefined, decimals: number, category: string) {
  if (typeof price !== 'number' || !Number.isFinite(price)) {
    return <span className="text-[11px] font-sans text-[var(--text-muted)]">No data</span>;
  }
  const formatted = formatPrice(price, decimals);
  // Forex fractional pipet superscript (e.g. 206.48⁸ or 1.0694⁸) matching TradingView
  if (category === 'Forex' && (decimals === 3 || decimals === 5) && formatted.length > 2) {
    return (
      <>
        <span>{formatted.slice(0, -1)}</span>
        <span className="text-[10px] align-baseline opacity-85 font-normal">{formatted.slice(-1)}</span>
      </>
    );
  }
  return formatted;
}

export function WatchlistPanel({
  watchlists,
  activeWatchlist,
  instruments,
  selectedSymbol,
  heightPct,
  loading = false,
  onSelectWatchlist,
  onSelectSymbol,
  onAddSymbol,
  onRemoveSymbol,
}: WatchlistPanelProps) {
  const watchlistId = activeWatchlist?.id ?? 'default';
  const [prefs, setPrefs] = useState<WatchlistViewPrefs>(() => loadWatchlistPrefs(watchlistId));
  const [menuOpen, setMenuOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [addingSection, setAddingSection] = useState(false);
  const [newSectionTitle, setNewSectionTitle] = useState('');
  const [moveMenuSymbol, setMoveMenuSymbol] = useState<string | null>(null);
  const [draggingSymbol, setDraggingSymbol] = useState<string | null>(null);
  const [dropTargetSectionId, setDropTargetSectionId] = useState<string | null>(null);

  const menuRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLDivElement>(null);

  // Reload per-watchlist persisted preferences when active watchlist changes
  useEffect(() => {
    setPrefs(loadWatchlistPrefs(watchlistId));
  }, [watchlistId]);

  const updatePrefs = (updater: (prev: WatchlistViewPrefs) => WatchlistViewPrefs) => {
    setPrefs((prev) => {
      const next = updater(prev);
      saveWatchlistPrefs(watchlistId, next);
      return next;
    });
  };

  useEffect(() => {
    if (!menuOpen && !addMenuOpen && !moveMenuSymbol) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuOpen && menuRef.current && !menuRef.current.contains(target)) {
        setMenuOpen(false);
      }
      if (addMenuOpen && addRef.current && !addRef.current.contains(target)) {
        setAddMenuOpen(false);
      }
      if (moveMenuSymbol) {
        setMoveMenuSymbol(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setAddMenuOpen(false);
        setMoveMenuSymbol(null);
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuOpen, addMenuOpen, moveMenuSymbol]);

  const watchlistInstruments = useMemo(() => {
    if (!activeWatchlist) return [];
    return activeWatchlist.symbols
      .map((sym) => instruments.find((i) => i.symbol === sym))
      .filter((i): i is Instrument => Boolean(i));
  }, [activeWatchlist, instruments]);

  const availableToAdd = useMemo(() => {
    if (!activeWatchlist) return [];
    const existing = new Set(activeWatchlist.symbols);
    return instruments.filter((i) => !existing.has(i.symbol));
  }, [activeWatchlist, instruments]);

  const groups = useMemo(
    () => groupWatchlistInstruments(watchlistInstruments, prefs),
    [watchlistInstruments, prefs]
  );

  const ensureCustomSections = (prev: WatchlistViewPrefs): CustomWatchlistSection[] => {
    return prev.customSections.length > 0
      ? prev.customSections
      : buildDefaultCustomSections(watchlistInstruments);
  };

  const handleSetGroupBy = (groupBy: WatchlistGroupBy) => {
    updatePrefs((prev) => ({
      ...prev,
      groupBy,
      customSections:
        groupBy === 'custom' && prev.customSections.length === 0
          ? buildDefaultCustomSections(watchlistInstruments)
          : prev.customSections,
    }));
  };

  const handleAddCustomSection = () => {
    const clean = newSectionTitle.trim().toUpperCase();
    if (!clean) return;
    updatePrefs((prev) => {
      const base = ensureCustomSections(prev);
      return {
        ...prev,
        groupBy: 'custom',
        customSections: [
          ...base,
          { id: `sec-${Date.now()}`, title: clean, symbols: [] },
        ],
      };
    });
    setNewSectionTitle('');
    setAddingSection(false);
  };

  const handleDeleteCustomSection = (sectionId: string) => {
    updatePrefs((prev) => ({
      ...prev,
      customSections: ensureCustomSections(prev).filter((s) => s.id !== sectionId),
    }));
  };

  const handleMoveSymbolToSection = (symbol: string, targetSectionId: string) => {
    updatePrefs((prev) => {
      const base = ensureCustomSections(prev);
      const nextSections = base.map((sec) => {
        const filtered = sec.symbols.filter((s) => s !== symbol);
        if (sec.id === targetSectionId) {
          return { ...sec, symbols: [...filtered, symbol] };
        }
        return { ...sec, symbols: filtered };
      });
      return {
        ...prev,
        customSections: nextSections,
      };
    });
    setMoveMenuSymbol(null);
  };

  const toggleGroupCollapsed = (groupId: string) => {
    updatePrefs((prev) => ({
      ...prev,
      collapsedGroups: {
        ...prev.collapsedGroups,
        [groupId]: !prev.collapsedGroups[groupId],
      },
    }));
  };

  const customSectionsForMenu =
    prefs.customSections.length > 0
      ? prefs.customSections
      : buildDefaultCustomSections(watchlistInstruments);

  const activeMetricCols = [
    prefs.columns.last && 'last',
    prefs.columns.change && 'change',
    prefs.columns.changePercent && 'changePercent',
    prefs.columns.volume && 'volume',
    prefs.columns.extendedHours && 'extendedHours',
  ].filter(Boolean) as (keyof WatchlistColumnsConfig)[];

  const renderSymbolRow = (item: Instrument) => {
    const selected = item.symbol === selectedSymbol;
    const primaryLabel = prefs.symbolDisplay === 'name' ? item.name : item.symbol;
    const secondaryLabel =
      prefs.symbolDisplay === 'name'
        ? `${item.symbol} · ${getInstrumentServerName(item)}`
        : getInstrumentServerName(item);
    const hasPrice = typeof item.price === 'number' && Number.isFinite(item.price) && item.dataStatus !== 'NO_DATA';
    const up = (item.changePercent ?? 0) >= 0;
    const feedBadge =
      item.dataStatus === 'NO_DATA' || !hasPrice
        ? 'NO DATA'
        : item.dataStatus === 'CLOSED' || item.status === 'Closed'
          ? 'CLOSED'
          : item.dataStatus === 'STALE'
            ? 'STALE'
            : null;

    return (
      <div
        key={item.symbol}
        draggable={prefs.groupBy === 'custom'}
        onDragStart={() => setDraggingSymbol(item.symbol)}
        onDragEnd={() => {
          setDraggingSymbol(null);
          setDropTargetSectionId(null);
        }}
        onClick={() => onSelectSymbol(item.symbol)}
        className={`group/wlrow relative mx-1 px-2.5 py-2 rounded-md flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
          selected
            ? 'bg-[#2962FF]/12 dark:bg-white/[0.06] ring-1 ring-inset ring-[#2962FF]/50 dark:ring-white/30'
            : 'hover:bg-[var(--bg-panel)]/80'
        }`}
      >
        {/* Symbol + optional Logo */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {prefs.showLogo && (
            <InstrumentLogo symbol={item.symbol} category={item.category} size={20} />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[13px] font-sans font-semibold text-[var(--text-primary)] truncate leading-tight">
                {primaryLabel}
              </span>
              {feedBadge && (
                <span className="shrink-0 text-[9px] font-mono font-semibold px-1 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-muted)]">
                  {feedBadge}
                </span>
              )}
            </div>
            {!prefs.tableView && (
              <div className="text-[11px] font-sans text-[var(--text-muted)] truncate leading-tight mt-0.5">
                {secondaryLabel}
              </div>
            )}
          </div>
        </div>

        {/* Metrics (Table columns or compact right stack) */}
        {prefs.tableView ? (
          <div className="flex items-center gap-2 shrink-0 font-sans tabular-nums text-[12.5px]">
            {prefs.columns.last && (
              <span className="w-[62px] text-right text-[var(--text-primary)] font-mono font-medium">
                {renderTradingViewPrice(item.price, item.decimals, item.category)}
              </span>
            )}
            {prefs.columns.change && (
              <span
                className={`w-[50px] text-right ${
                  !hasPrice ? 'text-[var(--text-muted)]' : up ? 'text-[#089981]' : 'text-[#F23645]'
                }`}
              >
                {!hasPrice
                  ? '—'
                  : `${(item.change ?? 0) >= 0 ? '+' : ''}${formatPrice(item.change, item.decimals)}`}
              </span>
            )}
            {prefs.columns.changePercent && (
              <span
                className={`w-[50px] text-right font-medium ${
                  !hasPrice ? 'text-[var(--text-muted)]' : up ? 'text-[#089981]' : 'text-[#F23645]'
                }`}
              >
                {!hasPrice ? '—' : `${up ? '+' : ''}${(item.changePercent ?? 0).toFixed(2)}%`}
              </span>
            )}
            {prefs.columns.volume && (
              <span className="w-[46px] text-right text-[var(--text-secondary)]">
                {item.volumeLabel}
              </span>
            )}
            {prefs.columns.extendedHours && (
              <span className="w-[40px] text-right text-[11px] text-[var(--text-muted)]">
                {item.status === 'Extended' ? 'Ext' : item.status === '24/7' ? '24/7' : item.status}
              </span>
            )}
          </div>
        ) : (
          <div className="text-right shrink-0 space-y-0.5">
            {prefs.columns.last && (
              <div className="text-[13px] font-mono tabular-nums font-medium text-[var(--text-primary)]">
                {renderTradingViewPrice(item.price, item.decimals, item.category)}
              </div>
            )}
            <div className="flex items-center justify-end gap-1.5 text-[11.5px] font-sans tabular-nums">
              {prefs.columns.change && !prefs.columns.changePercent && (
                <span className={!hasPrice ? 'text-[var(--text-muted)]' : up ? 'text-[#089981]' : 'text-[#F23645]'}>
                  {!hasPrice
                    ? '—'
                    : `${(item.change ?? 0) >= 0 ? '+' : ''}${formatPrice(item.change, item.decimals)}`}
                </span>
              )}
              {prefs.columns.changePercent && (
                <PriceChangeText
                  value={item.change}
                  percent={item.changePercent}
                  decimals={item.decimals}
                  showPriceDelta={prefs.columns.change}
                />
              )}
              {prefs.columns.volume && (
                <span className="text-[11px] text-[var(--text-muted)]">{item.volumeLabel}</span>
              )}
              {prefs.columns.extendedHours && (
                <span className="text-[10px] px-1 rounded bg-[var(--bg-canvas)] text-[var(--text-muted)]">
                  {item.status}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Row Hover Actions: Move to custom section + Remove */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="hidden group-hover/wlrow:flex items-center gap-0.5 absolute right-1 top-1/2 -translate-y-1/2 bg-[var(--bg-surface)]/95 border border-[var(--border-subtle)] rounded px-0.5 py-0.5 shadow"
        >
          {prefs.groupBy === 'custom' && customSectionsForMenu.length > 0 && (
            <button
              type="button"
              title="Move to section"
              aria-label={`Move ${item.symbol} to section`}
              onClick={() =>
                setMoveMenuSymbol((cur) => (cur === item.symbol ? null : item.symbol))
              }
              className="p-0.5 rounded text-[var(--text-secondary)] hover:text-[#2962FF] cursor-pointer"
            >
              <FolderInput className="w-3 h-3" />
            </button>
          )}
          {activeWatchlist && (
            <button
              type="button"
              title="Remove from watchlist"
              aria-label={`Remove ${item.symbol}`}
              onClick={() => onRemoveSymbol(activeWatchlist.id, item.symbol)}
              className="p-0.5 rounded text-[var(--text-secondary)] hover:text-[#F23645] cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* Inline Move-to-Section Dropdown */}
        {moveMenuSymbol === item.symbol && (
          <div
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute right-2 top-[calc(100%-2px)] z-50 w-44 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl text-xs"
          >
            <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Move to section
            </div>
            {customSectionsForMenu.map((sec) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => handleMoveSymbolToSection(item.symbol, sec.id)}
                className="w-full px-2.5 py-1 text-left text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer truncate"
              >
                {sec.title}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      style={typeof heightPct === 'number' ? { height: `${heightPct}%` } : undefined}
      className={`${
        typeof heightPct === 'number' ? 'min-h-[150px]' : 'h-[46%] min-h-[210px] max-h-[55%]'
      } shrink-0 flex flex-col bg-[var(--bg-surface)] relative`}
    >
      {/* Watchlist Header with Switcher, Quick Add (+), and TradingView ••• Settings Popover */}
      <div className="px-3 py-2 shrink-0 flex items-center justify-between gap-1 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {watchlists.length > 1 ? (
            <select
              aria-label="Select active watchlist"
              value={activeWatchlist?.id ?? ''}
              onChange={(e) => onSelectWatchlist(e.target.value)}
              className="text-xs font-semibold text-[var(--text-primary)] bg-transparent focus:outline-none truncate max-w-[140px] cursor-pointer"
            >
              {watchlists.map((wl) => (
                <option key={wl.id} value={wl.id} className="bg-[var(--bg-surface)]">
                  {wl.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
              {activeWatchlist?.name ?? 'Watchlist'}
            </span>
          )}
          <span className="text-[10.5px] font-mono text-[var(--text-muted)] shrink-0">
            {watchlistInstruments.length}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {/* Quick Add Symbol Button */}
          {activeWatchlist && availableToAdd.length > 0 && (
            <div className="relative" ref={addRef}>
              <button
                type="button"
                title="Add symbol to watchlist"
                aria-label="Add symbol to watchlist"
                onClick={() => {
                  setMenuOpen(false);
                  setAddMenuOpen((v) => !v);
                }}
                className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              {addMenuOpen && (
                <div className="absolute right-0 top-[calc(100%+4px)] w-52 max-h-60 overflow-y-auto py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl z-50">
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Add symbol
                  </div>
                  {availableToAdd.map((inst) => (
                    <button
                      key={inst.symbol}
                      type="button"
                      onClick={() => {
                        onAddSymbol(activeWatchlist.id, inst.symbol);
                        setAddMenuOpen(false);
                      }}
                      className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
                    >
                      <span className="font-mono font-semibold">{inst.symbol}</span>
                      <span className="text-[10px] text-[var(--text-muted)] truncate">
                        {inst.name}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TradingView ••• Watchlist Settings Popover */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              title="Watchlist settings"
              aria-label="Watchlist settings"
              aria-expanded={menuOpen}
              onClick={() => {
                setAddMenuOpen(false);
                setMenuOpen((v) => !v);
              }}
              className={`p-1 rounded transition-colors cursor-pointer ${
                menuOpen
                  ? 'bg-[#2962FF]/15 text-[#2962FF]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
              }`}
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                aria-label="Watchlist display options"
                className="absolute right-0 top-[calc(100%+4px)] w-60 max-h-[75vh] overflow-y-auto py-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl z-50 text-xs"
              >
                {/* Table View Toggle */}
                <label className="px-3 py-1.5 flex items-center justify-between hover:bg-[var(--bg-panel)] cursor-pointer select-none">
                  <span className="flex items-center gap-2 text-[var(--text-primary)] font-medium">
                    <Table2 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                    <span>Table view</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={prefs.tableView}
                    onChange={(e) =>
                      updatePrefs((prev) => ({ ...prev, tableView: e.target.checked }))
                    }
                    className="w-3.5 h-3.5 accent-[#2962FF] cursor-pointer"
                  />
                </label>

                <div className="my-1.5 border-t border-[var(--border-subtle)]" />

                {/* GROUP BY (Radio selection) */}
                <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                  Group by
                </div>
                {GROUP_BY_OPTIONS.map((opt) => (
                  <label
                    key={opt.id}
                    className="px-3 py-1.5 flex items-center justify-between hover:bg-[var(--bg-panel)] cursor-pointer select-none"
                  >
                    <span className="text-[var(--text-primary)]">{opt.label}</span>
                    <input
                      type="radio"
                      name={`wl-groupby-${watchlistId}`}
                      checked={prefs.groupBy === opt.id}
                      onChange={() => handleSetGroupBy(opt.id)}
                      className="w-3.5 h-3.5 accent-[#2962FF] cursor-pointer"
                    />
                  </label>
                ))}

                <div className="my-1.5 border-t border-[var(--border-subtle)]" />

                {/* CUSTOMIZE COLUMNS (Checkboxes) */}
                <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                  Customize columns
                </div>
                {COLUMN_OPTIONS.map((col) => (
                  <label
                    key={col.key}
                    className="px-3 py-1.5 flex items-center justify-between hover:bg-[var(--bg-panel)] cursor-pointer select-none"
                  >
                    <span className="text-[var(--text-primary)]">{col.label}</span>
                    <input
                      type="checkbox"
                      checked={prefs.columns[col.key]}
                      onChange={(e) =>
                        updatePrefs((prev) => ({
                          ...prev,
                          columns: { ...prev.columns, [col.key]: e.target.checked },
                        }))
                      }
                      className="w-3.5 h-3.5 accent-[#2962FF] cursor-pointer"
                    />
                  </label>
                ))}

                <div className="my-1.5 border-t border-[var(--border-subtle)]" />

                {/* SYMBOL DISPLAY */}
                <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                  Symbol display
                </div>
                <label className="px-3 py-1.5 flex items-center justify-between hover:bg-[var(--bg-panel)] cursor-pointer select-none">
                  <span className="text-[var(--text-primary)]">Logo</span>
                  <input
                    type="checkbox"
                    checked={prefs.showLogo}
                    onChange={(e) =>
                      updatePrefs((prev) => ({ ...prev, showLogo: e.target.checked }))
                    }
                    className="w-3.5 h-3.5 accent-[#2962FF] cursor-pointer"
                  />
                </label>
                <div className="px-3 pt-1 pb-1.5 grid grid-cols-2 gap-1">
                  {(
                    [
                      { id: 'symbol', label: 'Symbol' },
                      { id: 'name', label: 'Name' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        updatePrefs((prev) => ({ ...prev, symbolDisplay: opt.id }))
                      }
                      className={`py-1 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                        prefs.symbolDisplay === opt.id
                          ? 'bg-[#2962FF]/15 border-[#2962FF]/45 text-[#2962FF]'
                          : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Add Section Toolbar when Custom Sections grouping is active */}
      {prefs.groupBy === 'custom' && (
        <div className="px-2.5 py-1.5 bg-[var(--bg-canvas)] border-b border-[var(--border-subtle)] flex items-center justify-between gap-1.5">
          {addingSection ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleAddCustomSection();
              }}
              className="flex items-center gap-1 w-full"
            >
              <input
                autoFocus
                type="text"
                value={newSectionTitle}
                onChange={(e) => setNewSectionTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setAddingSection(false);
                    setNewSectionTitle('');
                  }
                }}
                placeholder="Section name..."
                className="flex-1 h-6 px-2 text-[11px] bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[#2962FF] rounded focus:outline-none"
              />
              <button
                type="submit"
                className="px-2 h-6 rounded bg-[#2962FF] text-white text-[10.5px] font-medium cursor-pointer"
              >
                Add
              </button>
            </form>
          ) : (
            <>
              <span className="text-[10px] text-[var(--text-muted)]">
                Drag rows onto a section to move
              </span>
              <button
                type="button"
                onClick={() => setAddingSection(true)}
                className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#2962FF] hover:underline cursor-pointer shrink-0"
              >
                <FolderPlus className="w-3 h-3" />
                Add Section
              </button>
            </>
          )}
        </div>
      )}

      {/* Independently Scrollable Watchlist Body with Sticky Table Header */}
      <div className="relative flex-1 min-h-0 overflow-y-auto tv-scroll">
        {loading && (
          <KestrelLoader variant="overlay" size="sm" label="Loading watchlist..." />
        )}
        {prefs.tableView && activeMetricCols.length > 0 && (
          <div className="sticky top-0 z-10 px-3 py-1.5 bg-[var(--bg-surface)]/95 backdrop-blur-xs border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--text-secondary)]">
            <span className="flex-1 truncate">
              {prefs.symbolDisplay === 'name' ? 'Name' : 'Symbol'}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              {prefs.columns.last && <span className="w-[62px] text-right">Last</span>}
              {prefs.columns.change && <span className="w-[50px] text-right">Chg</span>}
              {prefs.columns.changePercent && <span className="w-[50px] text-right">Chg%</span>}
              {prefs.columns.volume && <span className="w-[46px] text-right">Vol</span>}
              {prefs.columns.extendedHours && <span className="w-[40px] text-right">Ext</span>}
            </div>
          </div>
        )}

        <div className="divide-y divide-[var(--border-subtle)]/40">
          {groups.length === 0 ? (
            <div className="px-3 py-6 text-center text-[12px] text-[var(--text-muted)]">
              No symbols in this watchlist.
            </div>
          ) : (
            groups.map((grp) => {
              const collapsed = Boolean(prefs.collapsedGroups[grp.id]);
              const isDropTarget = dropTargetSectionId === grp.id;

              return (
                <div
                  key={grp.id}
                  onDragOver={(e) => {
                    if (prefs.groupBy === 'custom' && grp.isCustomSection && draggingSymbol) {
                      e.preventDefault();
                      setDropTargetSectionId(grp.id);
                    }
                  }}
                  onDragLeave={() => {
                    if (dropTargetSectionId === grp.id) setDropTargetSectionId(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (prefs.groupBy === 'custom' && grp.isCustomSection && draggingSymbol) {
                      handleMoveSymbolToSection(draggingSymbol, grp.id);
                    }
                    setDraggingSymbol(null);
                    setDropTargetSectionId(null);
                  }}
                  className={isDropTarget ? 'ring-1 ring-inset ring-[#2962FF] bg-[#2962FF]/8' : ''}
                >
                  {grp.title && (
                    <div className="px-3 py-1.5 bg-[var(--bg-canvas)]/70 border-b border-[var(--border-subtle)]/60 flex items-center justify-between gap-1 text-[11px] font-semibold tracking-wider text-[var(--text-secondary)] uppercase">
                      <button
                        type="button"
                        onClick={() => toggleGroupCollapsed(grp.id)}
                        className="flex items-center gap-1 text-left hover:text-[var(--text-primary)] cursor-pointer min-w-0 flex-1"
                      >
                        {collapsed ? (
                          <ChevronRight className="w-3 h-3 shrink-0" />
                        ) : (
                          <ChevronDown className="w-3 h-3 shrink-0" />
                        )}
                        <span className="truncate">{grp.title}</span>
                        <span className="tabular-nums font-normal opacity-75">
                          ({grp.items.length})
                        </span>
                      </button>
                      {grp.isCustomSection && customSectionsForMenu.length > 1 && (
                        <button
                          type="button"
                          title="Delete section"
                          aria-label={`Delete section ${grp.title}`}
                          onClick={() => handleDeleteCustomSection(grp.id)}
                          className="p-0.5 rounded text-[var(--text-muted)] hover:text-[#F23645] cursor-pointer"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </div>
                  )}

                  {!collapsed && (
                    <div className="divide-y divide-[var(--border-subtle)]/35">
                      {grp.items.length === 0 ? (
                        <div className="px-3 py-2 text-[11px] italic text-[var(--text-muted)]">
                          Empty section — drag a symbol here
                        </div>
                      ) : (
                        grp.items.map(renderSymbolRow)
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
