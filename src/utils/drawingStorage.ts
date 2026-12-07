import type { ChartDrawing } from '../types/market';

export const DRAWINGS_STORAGE_KEY = 'kestrel_drawings_v1';
export const DELETED_DRAWINGS_STORAGE_KEY = 'kestrel_deleted_drawings_v1';

interface StoredDrawingEntry {
  drawing: ChartDrawing;
  updatedAt: number;
}

type StoredDrawingsMap = Record<string, StoredDrawingEntry[]>;

function getBucketKey(symbol: string, layoutId?: string | null): string {
  return `${symbol.toUpperCase()}::${layoutId || 'default'}`;
}

function readStorageMap(): StoredDrawingsMap {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(DRAWINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as StoredDrawingsMap) : {};
  } catch {
    return {};
  }
}

function writeStorageMap(map: StoredDrawingsMap): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(DRAWINGS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function getDeletedDrawingIds(): Set<string> {
  if (typeof window === 'undefined' || !window.localStorage) return new Set();
  try {
    const raw = window.localStorage.getItem(DELETED_DRAWINGS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export function markDrawingsDeleted(ids: string[]): void {
  if (ids.length === 0 || typeof window === 'undefined' || !window.localStorage) return;
  try {
    const existing = getDeletedDrawingIds();
    ids.forEach((id) => existing.add(id));
    // Keep the most recent 500 deleted IDs so storage stays tiny
    const arr = Array.from(existing).slice(-500);
    window.localStorage.setItem(DELETED_DRAWINGS_STORAGE_KEY, JSON.stringify(arr));
  } catch {
    // Ignore storage errors
  }
}

export function loadLocalDrawings(symbol: string, layoutId?: string | null): ChartDrawing[] {
  const map = readStorageMap();
  const primaryKey = getBucketKey(symbol, layoutId);
  const entries = map[primaryKey] ?? (layoutId ? map[getBucketKey(symbol, null)] : undefined) ?? [];
  const deleted = getDeletedDrawingIds();
  return entries
    .map((e) => e?.drawing)
    .filter((d): d is ChartDrawing => Boolean(d && d.id && !deleted.has(d.id)));
}

export function saveLocalDrawings(
  symbol: string,
  layoutId: string | null | undefined,
  drawings: ChartDrawing[]
): void {
  if (!symbol) return;
  const map = readStorageMap();
  const key = getBucketKey(symbol, layoutId);
  const now = Date.now();
  const filtered = drawings.filter((d) => d.symbol === symbol);
  map[key] = filtered.map((drawing) => ({ drawing, updatedAt: now }));
  // Also keep a default fallback bucket in sync when layoutId is set so initial boot
  // before activeLayoutId hydrates still sees the user's latest drawings immediately.
  if (layoutId) {
    map[getBucketKey(symbol, null)] = map[key];
  }
  writeStorageMap(map);
}

/**
 * Merges drawings returned by the backend with locally cached drawings so:
 * 1. Explicitly deleted drawings stay deleted.
 * 2. Local style/color/position edits or drawings that haven't finished syncing
 *    to the backend are preserved across page refreshes instead of disappearing
 *    or reverting.
 */
export function mergeRemoteAndLocalDrawings(
  remote: ChartDrawing[],
  local: ChartDrawing[],
  deletedIds: Set<string> = getDeletedDrawingIds()
): ChartDrawing[] {
  const byId = new Map<string, ChartDrawing>();
  const localById = new Map<string, ChartDrawing>();

  for (const item of local) {
    if (!deletedIds.has(item.id)) {
      localById.set(item.id, item);
    }
  }

  for (const r of remote) {
    if (deletedIds.has(r.id)) continue;
    const l = localById.get(r.id);
    if (l) {
      // Preserve canonical timestamps and any newer local style/color/position edits
      // when backend version is not strictly newer than local.
      const remoteVer = typeof r.version === 'number' ? r.version : -1;
      const localVer = typeof l.version === 'number' ? l.version : -1;
      if (remoteVer > localVer) {
        byId.set(r.id, {
          ...r,
          points: r.points.map((pt, i) => ({
            ...pt,
            time: pt.time ?? l.points[i]?.time,
          })),
          positionData: r.positionData
            ? {
                ...r.positionData,
                startTime: r.positionData.startTime ?? l.positionData?.startTime,
                endTime: r.positionData.endTime ?? l.positionData?.endTime,
              }
            : l.positionData,
        });
      } else {
        byId.set(r.id, {
          ...r,
          ...l,
          version: Math.max(remoteVer, localVer) >= 0 ? Math.max(remoteVer, localVer) : undefined,
        });
      }
      localById.delete(r.id);
    } else {
      byId.set(r.id, r);
    }
  }

  // Retain local drawings that haven't synced to remote yet (e.g. created right before refresh
  // or while offline), skipping duplicates that match an already-saved remote drawing by signature.
  const remoteSignatures = new Set(
    Array.from(byId.values()).map(
      (d) =>
        `${d.symbol}|${d.tool}|${d.points[0]?.time ?? ''}|${Number(d.points[0]?.price ?? 0).toFixed(5)}|${
          d.positionData?.startTime ?? ''
        }`
    )
  );

  for (const remaining of localById.values()) {
    const sig = `${remaining.symbol}|${remaining.tool}|${remaining.points[0]?.time ?? ''}|${Number(
      remaining.points[0]?.price ?? 0
    ).toFixed(5)}|${remaining.positionData?.startTime ?? ''}`;
    if (!remoteSignatures.has(sig)) {
      byId.set(remaining.id, remaining);
    }
  }

  return Array.from(byId.values());
}
