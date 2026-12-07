import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  CopyPlus,
  Eye,
  Lock,
} from 'lucide-react';
import { AuthResponse, kestrelApi, KestrelApiError } from '../../api/kestrelApi';
import { usePlatform } from '../../context/PlatformContext';
import {
  Candle,
  ChartDrawing,
  ChartStyle,
  IndicatorConfig,
  Instrument,
  SharedLayoutSnapshotDto,
  Timeframe,
} from '../../types/market';
import {
  applyLayoutIndicators,
  applyLayoutSettingsToVisual,
  formatChartExportFilename,
} from '../../utils/layoutHelpers';
import { DEFAULT_FAVORITE_TIMEFRAMES, isSupportedTimeframe } from '../../utils/timeframes';
import { AuthGate } from '../auth/AuthGate';
import { Button, Modal } from '../ui/DesignSystem';
import { InstrumentLogo } from '../ui/InstrumentLogo';
import { KestrelLoader } from '../ui/KestrelLoader';
import {
  ChartVisualSettings,
  NavCommand,
  TradingChartCanvas,
} from './TradingChartCanvas';

const DEFAULT_INDICATORS: IndicatorConfig[] = [
  { id: 'volume', label: 'Volume Histogram', shortName: 'Vol', category: 'Overlay', enabled: true, color: '#089981', params: {} },
  { id: 'ema20', label: 'Exponential Moving Average (20)', shortName: 'EMA 20', category: 'Overlay', enabled: true, color: '#F0B90B', params: { period: 20 } },
  { id: 'ema50', label: 'Exponential Moving Average (50)', shortName: 'EMA 50', category: 'Overlay', enabled: true, color: '#2962FF', params: { period: 50 } },
  { id: 'sma200', label: 'Long-Term Moving Average (100)', shortName: 'SMA 100', category: 'Overlay', enabled: false, color: '#AB47BC', params: { period: 100 } },
  { id: 'bb', label: 'Bollinger Bands (20, 2)', shortName: 'BB(20,2)', category: 'Overlay', enabled: false, color: '#2962FF', params: { period: 20, mult: 2 } },
  { id: 'rsi', label: 'Relative Strength Index (14)', shortName: 'RSI(14)', category: 'Oscillator', enabled: true, color: '#AB47BC', params: { period: 14 } },
  { id: 'macd', label: 'MACD (12, 26, 9)', shortName: 'MACD', category: 'Oscillator', enabled: false, color: '#2962FF', params: { fast: 12, slow: 26, signal: 9 } },
];

const DEFAULT_VISUAL_SETTINGS: ChartVisualSettings = {
  showGrid: true,
  showPriceLine: true,
  showVolume: true,
  logScale: false,
  percentScale: false,
  autoScale: true,
  chartTheme: 'light',
  timezone: 'UTC',
  rightOffsetBars: 12,
  favoriteTimeframes: [...DEFAULT_FAVORITE_TIMEFRAMES],
};

function mapTimeToIndex(time: number | undefined, candles: Candle[]): number {
  if (time === undefined || candles.length === 0) return 0;
  let bestIdx = 0;
  let bestDiff = Math.abs(candles[0].time - time);
  for (let i = 1; i < candles.length; i++) {
    const diff = Math.abs(candles[i].time - time);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}

interface SharedLayoutViewProps {
  token: string;
  onExitToWorkspace: () => void;
}

export function SharedLayoutView({ token, onExitToWorkspace }: SharedLayoutViewProps) {
  const { isAuthenticated, completeAuth, setActiveScreen, pushToast } = usePlatform();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<SharedLayoutSnapshotDto | null>(null);
  const [quotes, setQuotes] = useState<Instrument[]>([]);
  const [activeSymbol, setActiveSymbol] = useState<string>('');
  const [activeTimeframe, setActiveTimeframe] = useState<Timeframe>('1h');
  const [candles, setCandles] = useState<Candle[]>([]);
  const [candlesLoading, setCandlesLoading] = useState(false);
  const [navCommand, setNavCommand] = useState<NavCommand | null>(null);

  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [savingCopy, setSavingCopy] = useState(false);
  const [savedCopyId, setSavedCopyId] = useState<string | null>(null);

  const exportImageRef = useRef<(() => string | null) | null>(null);

  // Fetch public shared layout snapshot + quotes (no login required)
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([
      kestrelApi.getSharedLayout(token),
      kestrelApi.getSharedLayoutQuotes(token).catch(() => [] as Instrument[]),
    ])
      .then(([snap, quoteList]) => {
        if (cancelled) return;
        setSnapshot(snap);
        setQuotes(quoteList);

        const pairs = Array.isArray(snap.data?.pairs) ? snap.data.pairs : [];
        const initialSymbol =
          snap.data?.activePair ||
          pairs[0] ||
          quoteList[0]?.symbol ||
          snap.drawings?.[0]?.symbol ||
          '';
        setActiveSymbol(initialSymbol);

        const savedTf = initialSymbol ? snap.data?.pairStates?.[initialSymbol]?.timeframe : undefined;
        setActiveTimeframe(savedTf && isSupportedTimeframe(savedTf) ? savedTf : '1h');
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof KestrelApiError && err.status === 429) {
          setError('Too many requests. Please wait a moment and try again.');
        } else {
          setError('This shared layout link was not found, has expired, or was revoked.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  // Fetch public candles for the active pair inside the shared layout
  useEffect(() => {
    if (!activeSymbol || !snapshot) return;
    let cancelled = false;
    setCandlesLoading(true);

    kestrelApi
      .getSharedLayoutCandles(token, activeSymbol, activeTimeframe, 300)
      .then((series) => {
        if (cancelled) return;
        setCandles(series);
        const savedRange = snapshot.data?.pairStates?.[activeSymbol]?.visibleRange;
        if (savedRange && (savedRange.visibleCount || savedRange.rightOffset !== undefined)) {
          setNavCommand((prev) => ({
            seq: (prev?.seq ?? 0) + 1,
            type: 'restore_range',
            visibleCount: savedRange.visibleCount,
            rightOffset: savedRange.rightOffset,
            fromTime: savedRange.fromTime ?? null,
          }));
        }
      })
      .catch(() => {
        if (!cancelled) setCandles([]);
      })
      .finally(() => {
        if (!cancelled) setCandlesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token, activeSymbol, activeTimeframe, snapshot]);

  const pairs = useMemo(() => {
    if (!snapshot) return [] as string[];
    const list = new Set<string>();
    if (Array.isArray(snapshot.data?.pairs)) {
      snapshot.data.pairs.forEach((p) => {
        if (p) list.add(p);
      });
    }
    if (snapshot.data?.activePair) list.add(snapshot.data.activePair);
    if (list.size === 0) {
      quotes.forEach((q) => list.add(q.symbol));
    }
    return Array.from(list);
  }, [snapshot, quotes]);

  const activeInstrument: Instrument | null = useMemo(() => {
    if (!activeSymbol) return null;
    const found = quotes.find((q) => q.symbol.toUpperCase() === activeSymbol.toUpperCase());
    if (found) return found;
    const lastBar = candles[candles.length - 1];
    return {
      symbol: activeSymbol,
      name: activeSymbol,
      category: 'Stocks',
      exchange: 'KESTREL',
      price: lastBar?.close ?? 0,
      prevClose: lastBar?.open ?? 0,
      change: 0,
      changePercent: 0,
      bid: lastBar?.close ?? 0,
      ask: lastBar?.close ?? 0,
      spread: '0.00',
      high24h: lastBar?.high ?? 0,
      low24h: lastBar?.low ?? 0,
      high52w: lastBar?.high ?? 0,
      low52w: lastBar?.low ?? 0,
      volume24h: lastBar?.volume ?? 0,
      volumeLabel: '—',
      sectorOrBase: '',
      status: 'Open',
      decimals: 2,
      rsi14: 50,
      maSignal: 'Neutral',
      sparkline: [],
    };
  }, [activeSymbol, quotes, candles]);

  const visualSettings = useMemo(
    () => applyLayoutSettingsToVisual(snapshot?.data, DEFAULT_VISUAL_SETTINGS),
    [snapshot]
  );

  const indicators = useMemo(
    () => applyLayoutIndicators(snapshot?.data, DEFAULT_INDICATORS),
    [snapshot]
  );

  const chartStyle: ChartStyle = snapshot?.data?.chartType || 'candles';

  const mappedDrawings: ChartDrawing[] = useMemo(() => {
    if (!snapshot || !activeSymbol) return [];
    return (snapshot.drawings || [])
      .filter((d) => d.symbol?.toUpperCase() === activeSymbol.toUpperCase())
      .map((d) => ({
        ...d,
        locked: true,
        points: (d.points || []).map((p) => ({
          index: typeof p.index === 'number' && p.index < candles.length ? p.index : mapTimeToIndex(p.time, candles),
          price: Number(p.price),
        })),
      }));
  }, [snapshot, activeSymbol, candles]);

  const executeSaveCopy = useCallback(async () => {
    setSavingCopy(true);
    try {
      const copied = await kestrelApi.saveCopyFromShare(token);
      await kestrelApi.setLastOpenedLayout(copied.id).catch(() => {});
      setSavedCopyId(copied.id);
      pushToast({
        title: 'Layout copied to your account',
        description: `"${copied.name}" is ready in your trading workspace.`,
        variant: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Could not save copy',
        description: err instanceof KestrelApiError ? err.message : 'Please try again.',
        variant: 'error',
      });
    } finally {
      setSavingCopy(false);
    }
  }, [token, pushToast]);

  const handleSaveCopyClick = () => {
    if (!isAuthenticated) {
      setLoginModalOpen(true);
      return;
    }
    void executeSaveCopy();
  };

  const handleAuthenticatedForCopy = (auth: AuthResponse) => {
    completeAuth(auth);
    setLoginModalOpen(false);
    void executeSaveCopy();
  };

  const handleDownloadImage = () => {
    if (!activeInstrument) return;
    const dataUrl = exportImageRef.current?.();
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.download = formatChartExportFilename(activeInstrument.symbol, activeTimeframe);
    link.href = dataUrl;
    link.click();
  };

  const handleOpenInWorkspace = () => {
    setActiveScreen('charts');
    onExitToWorkspace();
  };

  if (loading) {
    return <KestrelLoader variant="fullscreen" label="Loading shared chart layout..." />;
  }

  if (error || !snapshot) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-primary)] p-6">
        <div className="max-w-md w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 space-y-4 text-center">
          <div className="w-10 h-10 rounded-full bg-[#F23645]/15 text-[#F23645] flex items-center justify-center mx-auto">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <h1 className="text-base font-semibold">Shared Layout Unavailable</h1>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            {error || 'This shared layout link could not be loaded.'}
          </p>
          <div className="pt-2">
            <Button type="button" onClick={onExitToWorkspace}>
              <ArrowLeft className="w-3.5 h-3.5" />
              Go to Kestrel
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-hidden">
      {/* Read-only top bar */}
      <header className="h-12 shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] px-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onExitToWorkspace}
            className="flex items-center gap-2 text-sm font-bold tracking-tight text-[var(--text-primary)] hover:opacity-85 cursor-pointer shrink-0"
          >
            <span className="w-6 h-6 rounded bg-[#2962FF] text-white flex items-center justify-center text-xs font-extrabold">
              K
            </span>
            <span className="hidden sm:inline">Kestrel</span>
          </button>

          <div className="h-4 w-px bg-[var(--border-subtle)]" />

          <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
            {snapshot.name}
          </span>

          <span className="px-2 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border-subtle)] text-[10px] font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1 shrink-0">
            <Eye className="w-3 h-3" />
            Read-only
          </span>

          <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-panel)] text-[10px] text-[var(--text-muted)] shrink-0">
            <Lock className="w-2.5 h-2.5" />
            {snapshot.snapshotMode ? 'Frozen Snapshot' : 'Live Link'}
          </span>
        </div>

        {/* Pairs in shared layout */}
        {pairs.length > 0 && (
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-md">
            {pairs.map((sym) => {
              const selected = sym.toUpperCase() === activeSymbol.toUpperCase();
              const q = quotes.find((item) => item.symbol.toUpperCase() === sym.toUpperCase());
              return (
                <button
                  key={sym}
                  type="button"
                  onClick={() => {
                    setActiveSymbol(sym);
                    const tf = snapshot.data?.pairStates?.[sym]?.timeframe;
                    if (tf && isSupportedTimeframe(tf)) {
                      setActiveTimeframe(tf);
                    }
                  }}
                  className={`h-7 px-2 rounded text-xs font-mono font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                    selected
                      ? 'bg-[#2962FF] text-white'
                      : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)]'
                  }`}
                >
                  {q && <InstrumentLogo symbol={q.symbol} category={q.category} size={14} />}
                  <span>{sym}</span>
                </button>
              );
            })}
            <span className="ml-1 px-1.5 py-0.5 rounded bg-[var(--bg-panel)] text-[10px] font-mono text-[var(--text-secondary)] shrink-0">
              {activeTimeframe}
            </span>
          </div>
        )}

        {/* Actions */}
        <div className="flex items-center gap-2 shrink-0">
          {activeInstrument && (
            <button
              type="button"
              onClick={handleDownloadImage}
              title="Download chart image (PNG)"
              aria-label="Download chart image"
              className="h-8 w-8 flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
            >
              <Camera className="w-4 h-4" />
            </button>
          )}

          {savedCopyId ? (
            <Button type="button" size="sm" onClick={handleOpenInWorkspace}>
              <Check className="w-3.5 h-3.5" />
              Open in Workspace
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={savingCopy}
              onClick={handleSaveCopyClick}
            >
              <CopyPlus className="w-3.5 h-3.5" />
              {savingCopy ? 'Saving copy…' : 'Save a copy'}
            </Button>
          )}
        </div>
      </header>

      {/* Main read-only chart area */}
      <main className="flex-1 min-h-0 relative">
        {!activeInstrument ? (
          <div className="h-full w-full flex items-center justify-center text-xs text-[var(--text-muted)]">
            This shared layout has no chart pairs configured yet.
          </div>
        ) : (
          <>
            <TradingChartCanvas
              instrument={activeInstrument}
              candles={candles}
              timeframe={activeTimeframe}
              chartStyle={chartStyle}
              indicators={indicators}
              compareInstrument={null}
              compareCandles={null}
              activeTool="cursor"
              drawings={mappedDrawings}
              templates={[]}
              selectedDrawingId={null}
              onSelectDrawing={() => {}}
              onAddDrawing={() => {}}
              onUpdateDrawing={() => {}}
              magnetMode={false}
              hideAllDrawings={Boolean(snapshot.data?.ui?.hideAllDrawings)}
              crosshairEnabled={snapshot.data?.ui?.crosshairEnabled !== false}
              visualSettings={visualSettings}
              theme="dark"
              dataState="DELAYED"
              exportImageRef={exportImageRef}
              alerts={[]}
              readOnly={true}
              onCopyPrice={(formatted) => {
                navigator.clipboard?.writeText(formatted).catch(() => {});
                pushToast({ title: 'Price copied', description: formatted, variant: 'info' });
              }}
              navCommand={navCommand}
              onCancelTool={() => {}}
            />
            {candlesLoading && (
              <KestrelLoader
                variant="overlay"
                size="sm"
                label={`Loading ${activeInstrument.symbol} ${activeTimeframe} candles...`}
              />
            )}
          </>
        )}
      </main>

      {/* Sign-in modal triggered when unauthenticated visitor clicks "Save a copy" */}
      <Modal
        open={loginModalOpen}
        onClose={() => setLoginModalOpen(false)}
        title="Sign in to save a copy"
        maxWidth="max-w-lg"
      >
        <div className="space-y-3">
          <p className="text-xs text-[var(--text-secondary)]">
            Log in or create a Kestrel account to save a personal editable copy of{' '}
            <strong className="text-[var(--text-primary)]">{snapshot.name}</strong> and all of its
            drawings.
          </p>
          <div className="max-h-[70vh] overflow-y-auto rounded-md border border-[var(--border-subtle)]">
            <AuthGate onAuthenticated={handleAuthenticatedForCopy} />
          </div>
        </div>
      </Modal>
    </div>
  );
}
