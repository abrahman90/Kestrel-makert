import type { Instrument } from '../types/market';
import { extractSymbolMatchKeys } from './newsSymbolMatcher';

export type WatchlistGroupBy =
  | 'none'
  | 'custom'
  | 'currency'
  | 'symbol_type'
  | 'sector'
  | 'exchange';

export interface WatchlistColumnsConfig {
  last: boolean;
  change: boolean;
  changePercent: boolean;
  volume: boolean;
  extendedHours: boolean;
}

export interface CustomWatchlistSection {
  id: string;
  title: string;
  symbols: string[];
}

export interface WatchlistViewPrefs {
  tableView: boolean;
  groupBy: WatchlistGroupBy;
  columns: WatchlistColumnsConfig;
  showLogo: boolean;
  symbolDisplay: 'symbol' | 'name';
  customSections: CustomWatchlistSection[];
  collapsedGroups: Record<string, boolean>;
}

export interface WatchlistInstrumentGroup {
  id: string;
  title: string;
  items: Instrument[];
  isCustomSection?: boolean;
}

export interface DistributionSlice {
  key: string;
  label: string;
  count: number;
  percentage: number;
  color: string;
  symbols: string[];
}

export interface SymbolDistributionResult {
  total: number;
  symbolTypes: {
    uniqueCount: number;
    slices: DistributionSlice[];
  };
  exchanges: {
    uniqueCount: number;
    slices: DistributionSlice[];
  };
}

export const WATCHLIST_PREFS_STORAGE_KEY = 'kestrel_watchlist_prefs_v1';

export const DEFAULT_WATCHLIST_PREFS: WatchlistViewPrefs = {
  tableView: true,
  groupBy: 'none',
  columns: {
    last: true,
    change: true,
    changePercent: true,
    volume: false,
    extendedHours: false,
  },
  showLogo: true,
  symbolDisplay: 'symbol',
  customSections: [],
  collapsedGroups: {},
};

const DONUT_PALETTE = [
  '#2962FF',
  '#4DD0E1',
  '#F59E0B',
  '#AB47BC',
  '#089981',
  '#F23645',
  '#38BDF8',
  '#EC4899',
];

function safeCloneDefaultPrefs(): WatchlistViewPrefs {
  return {
    ...DEFAULT_WATCHLIST_PREFS,
    columns: { ...DEFAULT_WATCHLIST_PREFS.columns },
    customSections: [],
    collapsedGroups: {},
  };
}

export function loadWatchlistPrefs(watchlistId: string): WatchlistViewPrefs {
  if (!watchlistId || typeof window === 'undefined' || !window.localStorage) {
    return safeCloneDefaultPrefs();
  }
  try {
    const raw = window.localStorage.getItem(WATCHLIST_PREFS_STORAGE_KEY);
    if (!raw) return safeCloneDefaultPrefs();
    const map = JSON.parse(raw) as Record<string, Partial<WatchlistViewPrefs>>;
    const saved = map?.[watchlistId];
    if (!saved) return safeCloneDefaultPrefs();
    return {
      tableView: Boolean(saved.tableView),
      groupBy: saved.groupBy ?? 'none',
      columns: {
        last: saved.columns?.last ?? true,
        change: saved.columns?.change ?? false,
        changePercent: saved.columns?.changePercent ?? true,
        volume: saved.columns?.volume ?? false,
        extendedHours: saved.columns?.extendedHours ?? false,
      },
      showLogo: saved.showLogo ?? true,
      symbolDisplay: saved.symbolDisplay === 'name' ? 'name' : 'symbol',
      customSections: Array.isArray(saved.customSections) ? saved.customSections : [],
      collapsedGroups:
        saved.collapsedGroups && typeof saved.collapsedGroups === 'object'
          ? saved.collapsedGroups
          : {},
    };
  } catch {
    return safeCloneDefaultPrefs();
  }
}

export function saveWatchlistPrefs(watchlistId: string, prefs: WatchlistViewPrefs): void {
  if (!watchlistId || typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = window.localStorage.getItem(WATCHLIST_PREFS_STORAGE_KEY);
    const map: Record<string, WatchlistViewPrefs> = raw ? JSON.parse(raw) : {};
    map[watchlistId] = prefs;
    window.localStorage.setItem(WATCHLIST_PREFS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Resolve crisp display venue/exchange label (matches InstrumentLogo's feed naming).
 */
export function resolveExchangeLabel(inst: Pick<Instrument, 'exchange' | 'category'>): string {
  const ex = (inst.exchange || '').trim();
  if (ex) {
    const upper = ex.toUpperCase();
    if (upper === 'FX' || upper === 'FOREX' || upper === 'INTERBANK' || upper === 'OTC') {
      return 'FX Spot';
    }
    return ex;
  }
  if (inst.category === 'Forex') return 'FX Spot';
  if (inst.category === 'Crypto') return 'BINANCE';
  if (inst.category === 'Commodities') return 'COMEX';
  return 'NASDAQ';
}

/**
 * Build smart default custom sections when a user enables "Custom sections" for the first time.
 */
export function buildDefaultCustomSections(instruments: readonly Instrument[]): CustomWatchlistSection[] {
  const fx = instruments.filter((i) => i.category === 'Forex').map((i) => i.symbol);
  const metals = instruments.filter((i) => i.category === 'Commodities').map((i) => i.symbol);
  const other = instruments
    .filter((i) => i.category !== 'Forex' && i.category !== 'Commodities')
    .map((i) => i.symbol);

  const sections: CustomWatchlistSection[] = [];
  if (fx.length > 0) {
    sections.push({ id: 'sec-fx', title: 'FOREX MAJORS', symbols: fx });
  }
  if (metals.length > 0) {
    sections.push({ id: 'sec-metals', title: 'METALS & COMMODITIES', symbols: metals });
  }
  if (other.length > 0 || sections.length === 0) {
    sections.push({ id: 'sec-1', title: 'SECTION 1', symbols: other });
  }
  return sections;
}

/**
 * Resolve primary currency label for Currency grouping.
 */
function resolvePrimaryCurrency(inst: Instrument): string {
  const keys = extractSymbolMatchKeys(inst.symbol, inst);
  const primary = keys.find((k) => k !== 'US' && k !== 'USA' && k !== 'CRYPTO') ?? 'USD';
  return primary;
}

/**
 * Group watchlist instruments according to the active Group By setting.
 */
export function groupWatchlistInstruments(
  instruments: readonly Instrument[],
  prefs: Pick<WatchlistViewPrefs, 'groupBy' | 'customSections'>
): WatchlistInstrumentGroup[] {
  if (instruments.length === 0) return [];

  if (prefs.groupBy === 'none') {
    return [{ id: 'all', title: '', items: [...instruments] }];
  }

  if (prefs.groupBy === 'custom') {
    const bySym = new Map(instruments.map((i) => [i.symbol, i]));
    const assigned = new Set<string>();
    const sections =
      prefs.customSections.length > 0
        ? prefs.customSections
        : buildDefaultCustomSections(instruments);

    const groups: WatchlistInstrumentGroup[] = sections.map((sec) => {
      const items: Instrument[] = [];
      for (const sym of sec.symbols) {
        const found = bySym.get(sym);
        if (found && !assigned.has(sym)) {
          assigned.add(sym);
          items.push(found);
        }
      }
      return {
        id: sec.id,
        title: sec.title,
        items,
        isCustomSection: true,
      };
    });

    const unassigned = instruments.filter((i) => !assigned.has(i.symbol));
    if (unassigned.length > 0) {
      groups.push({
        id: 'sec-unassigned',
        title: 'UNASSIGNED',
        items: unassigned,
        isCustomSection: false,
      });
    }
    return groups;
  }

  const bucketMap = new Map<string, Instrument[]>();
  for (const inst of instruments) {
    let key = 'Other';
    if (prefs.groupBy === 'symbol_type') {
      key = inst.category;
    } else if (prefs.groupBy === 'currency') {
      key = resolvePrimaryCurrency(inst);
    } else if (prefs.groupBy === 'sector') {
      key = inst.sectorOrBase?.trim() || inst.category;
    } else if (prefs.groupBy === 'exchange') {
      key = resolveExchangeLabel(inst);
    }
    const list = bucketMap.get(key) ?? [];
    list.push(inst);
    bucketMap.set(key, list);
  }

  return Array.from(bucketMap.entries())
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([label, items]) => ({
      id: `${prefs.groupBy}-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      title: label.toUpperCase(),
      items,
    }));
}

/**
 * Compute Symbol Type & Exchange/Feed percentage breakdowns for SVG Donut Charts.
 */
export function computeSymbolDistribution(
  instruments: readonly Instrument[]
): SymbolDistributionResult {
  const total = instruments.length;

  const buildSlices = (
    keyFn: (inst: Instrument) => { key: string; label: string }
  ): DistributionSlice[] => {
    if (total === 0) return [];
    const buckets = new Map<string, { label: string; symbols: string[] }>();
    for (const inst of instruments) {
      const { key, label } = keyFn(inst);
      const entry = buckets.get(key) ?? { label, symbols: [] };
      entry.symbols.push(inst.symbol);
      buckets.set(key, entry);
    }

    const sorted = Array.from(buckets.entries()).sort(
      (a, b) => b[1].symbols.length - a[1].symbols.length || a[1].label.localeCompare(b[1].label)
    );

    // Compute rounded percentages that sum cleanly to 100%
    const raw = sorted.map(([key, val], idx) => {
      const exact = (val.symbols.length / total) * 100;
      return {
        key,
        label: val.label,
        count: val.symbols.length,
        exact,
        floor: Math.floor(exact),
        rem: exact - Math.floor(exact),
        color: DONUT_PALETTE[idx % DONUT_PALETTE.length],
        symbols: val.symbols,
      };
    });

    let remainder = 100 - raw.reduce((s, r) => s + r.floor, 0);
    const byRem = [...raw].sort((a, b) => b.rem - a.rem);
    for (let i = 0; i < byRem.length && remainder > 0; i++) {
      byRem[i].floor += 1;
      remainder -= 1;
    }

    return raw.map((r) => ({
      key: r.key,
      label: r.label,
      count: r.count,
      percentage: r.floor,
      color: r.color,
      symbols: r.symbols,
    }));
  };

  const formatCategoryLabel = (cat: Instrument['category']) =>
    cat === 'Indices' ? 'Index' : cat;

  const typeSlices = buildSlices((inst) => ({
    key: inst.category,
    label: formatCategoryLabel(inst.category),
  }));

  const exchangeSlices = buildSlices((inst) => {
    const label = resolveExchangeLabel(inst);
    return { key: label.toUpperCase(), label };
  });

  return {
    total,
    symbolTypes: {
      uniqueCount: typeSlices.length,
      slices: typeSlices,
    },
    exchanges: {
      uniqueCount: exchangeSlices.length,
      slices: exchangeSlices,
    },
  };
}
