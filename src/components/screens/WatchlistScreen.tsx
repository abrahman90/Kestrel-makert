import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BellPlus,
  CandlestickChart,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  MoreHorizontal,
  Plus,
  Trash2,
} from 'lucide-react';
import { usePlatform } from '../../context/PlatformContext';
import { formatPrice } from '../../utils/indicators';
import {
  buildDefaultCustomSections,
  groupWatchlistInstruments,
  loadWatchlistPrefs,
  saveWatchlistPrefs,
  WatchlistColumnsConfig,
  WatchlistGroupBy,
  WatchlistViewPrefs,
} from '../../utils/watchlistPreferences';
import {
  Button,
  EmptyState,
  Input,
  Modal,
  Panel,
  PriceChangeText,
  Select,
  Sparkline,
} from '../ui/DesignSystem';
import { getInstrumentServerName, InstrumentLogo } from '../ui/InstrumentLogo';
import { SymbolDistributionDonuts } from '../charts/SymbolDistributionDonuts';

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

export function WatchlistScreen() {
  const {
    watchlists,
    activeWatchlistId,
    setActiveWatchlistId,
    createWatchlist,
    deleteWatchlist,
    addSymbolToWatchlist,
    removeSymbolFromWatchlist,
    instruments,
    openChart,
    openCreateAlertModal,
  } = usePlatform();

  const [newListModalOpen, setNewListModalOpen] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [symbolToAdd, setSymbolToAdd] = useState(instruments[0]?.symbol ?? '');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const optionsRef = useRef<HTMLDivElement>(null);

  const activeWatchlist =
    watchlists.find((w) => w.id === activeWatchlistId) ?? watchlists[0] ?? null;

  const wlId = activeWatchlist?.id ?? 'default';
  const [prefs, setPrefs] = useState<WatchlistViewPrefs>(() => loadWatchlistPrefs(wlId));

  useEffect(() => {
    setPrefs(loadWatchlistPrefs(wlId));
  }, [wlId]);

  const updatePrefs = (updater: (prev: WatchlistViewPrefs) => WatchlistViewPrefs) => {
    setPrefs((prev) => {
      const next = updater(prev);
      saveWatchlistPrefs(wlId, next);
      return next;
    });
  };

  useEffect(() => {
    if (!optionsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (optionsRef.current && !optionsRef.current.contains(e.target as Node)) {
        setOptionsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOptionsOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [optionsOpen]);

  const watchlistInstruments = useMemo(() => {
    if (!activeWatchlist) return [];
    return activeWatchlist.symbols
      .map((sym) => instruments.find((i) => i.symbol === sym))
      .filter((i): i is NonNullable<typeof i> => Boolean(i));
  }, [activeWatchlist, instruments]);

  const groupedRows = useMemo(
    () => groupWatchlistInstruments(watchlistInstruments, prefs),
    [watchlistInstruments, prefs]
  );

  const availableToAdd = useMemo(
    () =>
      activeWatchlist
        ? instruments.filter((i) => !activeWatchlist.symbols.includes(i.symbol))
        : [],
    [instruments, activeWatchlist]
  );

  const visibleColCount =
    4 +
    (prefs.columns.last ? 1 : 0) +
    (prefs.columns.change || prefs.columns.changePercent ? 1 : 0) +
    (prefs.columns.volume ? 1 : 0) +
    (prefs.columns.extendedHours ? 1 : 0);

  return (
    <div className="p-4 lg:p-6 space-y-4 max-w-[1600px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[var(--text-primary)] tracking-tight">
            Personalized Watchlists
          </h1>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Organize multi-market instruments across custom thematic desks
          </p>
        </div>

        <Button variant="primary" onClick={() => setNewListModalOpen(true)}>
          <FolderPlus className="w-3.5 h-3.5" />
          New Watchlist
        </Button>
      </div>

      {/* Watchlist Tabs + Add Symbol + ••• Options Control */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {watchlists.map((wl) => {
            const active = wl.id === activeWatchlist?.id;
            return (
              <div
                key={wl.id}
                className={`inline-flex items-center rounded border transition-colors ${
                  active
                    ? 'bg-[#2962FF]/12 border-[#2962FF]/40 text-[#2962FF]'
                    : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveWatchlistId(wl.id)}
                  className="px-3 py-1.5 text-xs font-medium cursor-pointer"
                >
                  {wl.name}
                  <span className="ml-1.5 font-mono text-[11px] opacity-75">
                    ({wl.symbols.length})
                  </span>
                </button>
                {watchlists.length > 1 && (
                  <button
                    type="button"
                    onClick={() => deleteWatchlist(wl.id)}
                    title="Delete watchlist"
                    className="pr-2 py-1.5 opacity-60 hover:opacity-100 hover:text-[#F23645] cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {activeWatchlist && availableToAdd.length > 0 && (
            <>
              <Select
                value={
                  availableToAdd.some((i) => i.symbol === symbolToAdd)
                    ? symbolToAdd
                    : availableToAdd[0].symbol
                }
                onChange={(e) => setSymbolToAdd(e.target.value)}
              >
                {availableToAdd.map((i) => (
                  <option key={i.symbol} value={i.symbol}>
                    {i.symbol} — {i.name}
                  </option>
                ))}
              </Select>
              <Button
                variant="secondary"
                onClick={() => {
                  const target = availableToAdd.some((i) => i.symbol === symbolToAdd)
                    ? symbolToAdd
                    : availableToAdd[0].symbol;
                  addSymbolToWatchlist(activeWatchlist.id, target);
                }}
              >
                <Plus className="w-3.5 h-3.5" />
                Add Symbol
              </Button>
            </>
          )}

          {/* ••• Watchlist Options Popover */}
          {activeWatchlist && (
            <div className="relative" ref={optionsRef}>
              <button
                type="button"
                title="Customize watchlist view"
                aria-label="Watchlist options"
                onClick={() => setOptionsOpen((v) => !v)}
                className={`h-8 px-2.5 rounded border flex items-center gap-1 text-xs font-medium transition-colors cursor-pointer ${
                  optionsOpen
                    ? 'bg-[#2962FF]/15 border-[#2962FF]/45 text-[#2962FF]'
                    : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {optionsOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-[calc(100%+6px)] w-60 py-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl z-40 text-xs"
                >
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
                        name={`wlscreen-groupby-${wlId}`}
                        checked={prefs.groupBy === opt.id}
                        onChange={() =>
                          updatePrefs((prev) => ({
                            ...prev,
                            groupBy: opt.id,
                            customSections:
                              opt.id === 'custom' && prev.customSections.length === 0
                                ? buildDefaultCustomSections(watchlistInstruments)
                                : prev.customSections,
                          }))
                        }
                        className="w-3.5 h-3.5 accent-[#2962FF] cursor-pointer"
                      />
                    </label>
                  ))}

                  <div className="my-1.5 border-t border-[var(--border-subtle)]" />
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
                    {(['symbol', 'name'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => updatePrefs((prev) => ({ ...prev, symbolDisplay: mode }))}
                        className={`py-1 rounded text-[11px] font-medium capitalize border cursor-pointer ${
                          prefs.symbolDisplay === mode
                            ? 'bg-[#2962FF]/15 border-[#2962FF]/45 text-[#2962FF]'
                            : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Watchlist Table */}
      {!activeWatchlist ? (
        <EmptyState
          title="No watchlists yet"
          description="Create your first watchlist to track Forex pairs, equities, indices, commodities, and digital assets."
          action={
            <Button variant="primary" onClick={() => setNewListModalOpen(true)}>
              <FolderPlus className="w-3.5 h-3.5" />
              Create Watchlist
            </Button>
          }
        />
      ) : watchlistInstruments.length === 0 ? (
        <EmptyState
          title={`"${activeWatchlist.name}" is empty`}
          description="Add Forex pairs, equities, indices, commodities, or digital assets using the symbol selector above."
        />
      ) : (
        <Panel className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[11px] text-[var(--text-secondary)]">
                  <th className="text-left font-medium px-4 py-2.5">Instrument</th>
                  {prefs.columns.last && (
                    <th className="text-right font-medium px-3 py-2.5">Last</th>
                  )}
                  {(prefs.columns.change || prefs.columns.changePercent) && (
                    <th className="text-right font-medium px-3 py-2.5">Change</th>
                  )}
                  <th className="text-right font-medium px-3 py-2.5">Daily High / Low</th>
                  {prefs.columns.volume && (
                    <th className="text-right font-medium px-3 py-2.5">Volume</th>
                  )}
                  <th className="text-center font-medium px-3 py-2.5">7D Mini Chart</th>
                  {prefs.columns.extendedHours && (
                    <th className="text-center font-medium px-3 py-2.5">Status</th>
                  )}
                  <th className="text-right font-medium px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {groupedRows.map((group) => {
                  const collapsed = Boolean(prefs.collapsedGroups[group.id]);
                  return (
                    <React.Fragment key={group.id}>
                      {group.title && (
                        <tr className="bg-[var(--bg-canvas)]/70">
                          <td colSpan={visibleColCount} className="px-4 py-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                updatePrefs((prev) => ({
                                  ...prev,
                                  collapsedGroups: {
                                    ...prev.collapsedGroups,
                                    [group.id]: !prev.collapsedGroups[group.id],
                                  },
                                }))
                              }
                              className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              {collapsed ? (
                                <ChevronRight className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                              <span>{group.title}</span>
                              <span className="font-mono font-normal">({group.items.length})</span>
                            </button>
                          </td>
                        </tr>
                      )}
                      {!collapsed &&
                        group.items.map((inst) => (
                          <tr
                            key={inst.symbol}
                            onClick={() => openChart(inst.symbol)}
                            className="hover:bg-[var(--bg-panel)]/70 transition-colors cursor-pointer"
                          >
                            <td className="px-4 py-2.5">
                              <div className="flex items-center gap-2.5">
                                {prefs.showLogo && (
                                  <InstrumentLogo
                                    symbol={inst.symbol}
                                    category={inst.category}
                                    size={22}
                                  />
                                )}
                                <div>
                                  <div className="font-mono font-semibold text-[var(--text-primary)]">
                                    {prefs.symbolDisplay === 'name' ? inst.name : inst.symbol}
                                  </div>
                                  <div className="text-[11px] text-[var(--text-secondary)]">
                                    {prefs.symbolDisplay === 'name' ? inst.symbol : inst.name} ·{' '}
                                    {getInstrumentServerName(inst)}
                                  </div>
                                </div>
                              </div>
                            </td>
                            {prefs.columns.last && (
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-[var(--text-primary)]">
                                {formatPrice(inst.price, inst.decimals)}
                              </td>
                            )}
                            {(prefs.columns.change || prefs.columns.changePercent) && (
                              <td className="px-3 py-2.5 text-right">
                                <PriceChangeText
                                  value={inst.change}
                                  percent={inst.changePercent}
                                  decimals={inst.decimals}
                                  showPriceDelta={prefs.columns.change}
                                />
                              </td>
                            )}
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                              {formatPrice(inst.high24h, inst.decimals)} /{' '}
                              {formatPrice(inst.low24h, inst.decimals)}
                            </td>
                            {prefs.columns.volume && (
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-primary)]">
                                {inst.volumeLabel}
                              </td>
                            )}
                            <td className="px-3 py-2.5">
                              <div className="flex justify-center">
                                <Sparkline
                                  data={inst.sparkline}
                                  positive={inst.changePercent >= 0}
                                  width={84}
                                  height={24}
                                />
                              </div>
                            </td>
                            {prefs.columns.extendedHours && (
                              <td className="px-3 py-2.5 text-center">
                                <span
                                  className={`text-[11px] font-medium ${
                                    inst.status === 'Open' || inst.status === '24/7'
                                      ? 'text-[#089981]'
                                      : inst.status === 'Extended'
                                      ? 'text-[#F0B90B]'
                                      : 'text-[var(--text-muted)]'
                                  }`}
                                >
                                  {inst.status}
                                </span>
                              </td>
                            )}
                            <td
                              className="px-4 py-2.5 text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  title="Open Chart"
                                  onClick={() => openChart(inst.symbol)}
                                  className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[#2962FF] hover:bg-[#2962FF]/10 cursor-pointer"
                                >
                                  <CandlestickChart className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Create Alert"
                                  onClick={() => openCreateAlertModal(inst.symbol)}
                                  className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[#2962FF] hover:bg-[#2962FF]/10 cursor-pointer"
                                >
                                  <BellPlus className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Remove from watchlist"
                                  onClick={() =>
                                    removeSymbolFromWatchlist(activeWatchlist.id, inst.symbol)
                                  }
                                  className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[#F23645] hover:bg-[#F23645]/10 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {/* TradingView-Style Symbol Distribution Donut Analytics (Symbol Types & Exchanges) */}
      {activeWatchlist && watchlistInstruments.length > 0 && (
        <SymbolDistributionDonuts
          instruments={watchlistInstruments}
          onSelectSymbol={openChart}
        />
      )}

      {/* Create Watchlist Modal */}
      <Modal
        open={newListModalOpen}
        onClose={() => setNewListModalOpen(false)}
        title="Create New Watchlist"
        subtitle="Organize instruments into a dedicated workspace list"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newListName.trim()) return;
            createWatchlist(newListName);
            setNewListName('');
            setNewListModalOpen(false);
          }}
          className="space-y-4"
        >
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Watchlist Name
            </label>
            <Input
              autoFocus
              required
              placeholder="e.g. G10 FX & Rates"
              value={newListName}
              onChange={(e) => setNewListName(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setNewListModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Create List
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
