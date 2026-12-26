import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  AuthResponse,
  AuthUserDto,
  clearAuthTokens,
  kestrelApi,
  KestrelApiError,
  NotificationItemDto,
  PortfolioSummaryDto,
  refreshSession,
  setOnSessionExpired,
} from '../api/kestrelApi';
import {
  AlertCondition,
  Candle,
  EconomicEvent,
  Instrument,
  MarketCategory,
  NavSection,
  NewsArticle,
  NewsProviderStatus,
  PortfolioHolding,
  PortfolioTransaction,
  PriceAlert,
  ScreenerPreset,
  Timeframe,
  UserSettingsState,
  WatchlistGroup,
} from '../types/market';
import { isAdminUser } from '../utils/adminGuard';
import {
  AlertNotificationCoordinator,
  alertSoundEngine,
  AudioUnlockState,
  buildAlertTriggerId,
  detectNewlyTriggeredAlerts,
} from '../utils/alertSoundManager';
import { chartTelemetry } from '../utils/chartTelemetry';
import { ActivePineScript } from '../utils/pineScriptEngine';
import { showDesktopAlertNotification } from '../utils/desktopNotification';
import {
  computeFallbackPollDelayMs,
  computeWsReconnectDelayMs,
  isLikelyServerlessWsUrl,
} from '../utils/networkBackoff';
import {
  applyTickBatchToInstruments,
  computeActiveCandleSubscriptionDiff,
  PlatformTickBatcher,
} from '../utils/tickBatcher';

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant: 'info' | 'success' | 'warning' | 'error';
}

export interface AlertModalPrefill {
  targetPrice?: number;
  condition?: AlertCondition;
}

export interface LiveTickEvent {
  symbol: string;
  price: number;
  bid?: number;
  ask?: number;
  volume?: number;
  time: number;
  receivedTime?: number;
  provider?: string;
  tickType?: 'TRADE' | 'QUOTE' | 'POLL' | string;
}

export interface CandleStreamMeta {
  symbol: string;
  timeframe: Timeframe;
  closed: boolean;
}

const DEFAULT_SETTINGS: UserSettingsState = {
  fullName: '',
  email: '',
  roleTitle: '',
  timezone: 'UTC',
  baseCurrency: 'USD',
  defaultTimeframe: '1h',
  confirmOrderTicket: true,
  liveTickSimulation: true,
  twoFactorEnabled: false,
  sessionTimeoutMins: 60,
  notifyInApp: true,
  notifyEmail: false,
  notifySound: true,
  notifySoundVolume: 70,
  notifyEconomicHigh: true,
  language: 'English (US)',
  connectedAccounts: [],
};

interface PlatformContextValue {
  authReady: boolean;
  isAuthenticated: boolean;
  authUser: AuthUserDto | null;
  updateAuthUser: (patch: Partial<AuthUserDto>) => void;
  completeAuth: (auth: AuthResponse) => void;
  logout: () => Promise<void>;
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  setTheme: (theme: 'dark' | 'light') => void;
  activeScreen: NavSection;
  setActiveScreen: (screen: NavSection) => void;
  globalCategory: MarketCategory;
  setGlobalCategory: (cat: MarketCategory) => void;
  instruments: Instrument[];
  selectedSymbol: string;
  setSelectedSymbol: (symbol: string) => void;
  openChart: (symbol: string) => void;
  openTechnicalAnalysis: (symbol: string) => void;
  timeframe: Timeframe;
  setTimeframe: (tf: Timeframe) => void;
  wsConnected: boolean;
  subscribeCandleStream: (
    symbol: string,
    tf: Timeframe,
    listener: (candle: Candle, meta?: CandleStreamMeta) => void
  ) => () => void;
  subscribeCandleRefresh: (
    symbol: string,
    tf: Timeframe,
    listener: (meta: { count: number; dataSource?: string }) => void
  ) => () => void;
  subscribeTickStream: (
    symbol: string,
    listener: (tick: LiveTickEvent) => void
  ) => () => void;
  watchlists: WatchlistGroup[];
  activeWatchlistId: string;
  setActiveWatchlistId: (id: string) => void;
  createWatchlist: (name: string) => void;
  deleteWatchlist: (id: string) => void;
  addSymbolToWatchlist: (watchlistId: string, symbol: string) => void;
  removeSymbolFromWatchlist: (watchlistId: string, symbol: string) => void;
  alerts: PriceAlert[];
  createAlert: (payload: {
    symbol: string;
    condition: AlertCondition;
    targetPrice: number;
    notificationMethod: ('In-App' | 'Email' | 'Webhook')[];
    expiresAt: string;
    note?: string;
  }) => void;
  updateAlertPrice: (id: string, targetPrice: number, version?: number) => Promise<void>;
  cancelAlert: (id: string) => Promise<void>;
  deleteAlert: (id: string) => void;
  reactivateAlert: (id: string) => void;
  news: NewsArticle[];
  newsStatus: NewsProviderStatus | null;
  newsFilterSymbol: string | null;
  setNewsFilterSymbol: (symbol: string | null) => void;
  openNewsForSymbol: (symbol: string) => void;
  economicEvents: EconomicEvent[];
  refreshMarketData: () => Promise<void>;
  refreshCalendar: (from?: string, to?: string) => Promise<void>;
  holdings: PortfolioHolding[];
  transactions: PortfolioTransaction[];
  portfolioSummary: PortfolioSummaryDto | null;
  depositPortfolioCash: (amount: number) => Promise<void>;
  addPortfolioTransaction: (payload: {
    accountType: 'Simulated' | 'Real';
    symbol: string;
    side: 'Buy' | 'Sell';
    quantity: number;
    price: number;
  }) => void;
  screenerPresets: ScreenerPreset[];
  saveScreenerPreset: (preset: Omit<ScreenerPreset, 'id'>) => void;
  deleteScreenerPreset: (id: string) => void;
  settings: UserSettingsState;
  updateSettings: (partial: Partial<UserSettingsState>) => void;
  toggleConnectedAccount: (id: string) => void;
  isSearchModalOpen: boolean;
  setIsSearchModalOpen: (open: boolean) => void;
  alertModalSymbol: string | null;
  alertModalPrefill: AlertModalPrefill | null;
  openCreateAlertModal: (symbol?: string, prefill?: AlertModalPrefill) => void;
  closeCreateAlertModal: () => void;
  toasts: ToastMessage[];
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
  unreadNotifications: number;
  notifications: NotificationItemDto[];
  refreshNotifications: () => Promise<void>;
  markNotificationsRead: () => void;
  audioUnlockState: AudioUnlockState;
  unlockAlertAudio: () => Promise<boolean>;
  testAlertSound: (volumeOverride?: number) => Promise<boolean>;
  pineScripts: ActivePineScript[];
  upsertPineScript: (script: Omit<ActivePineScript, 'id' | 'updatedAt'> & { id?: string }) => ActivePineScript;
  togglePineScriptVisibility: (id: string) => void;
  updatePineScriptInputs: (id: string, inputOverrides: Record<string, string>) => void;
  duplicatePineScript: (id: string) => void;
  reorderPineScript: (id: string, direction: 'front' | 'back') => void;
  removePineScript: (id: string) => void;
  pineEditorRequest: { scriptId: string; seq: number } | null;
  openPineScriptInEditor: (id: string) => void;
}

const PlatformContext = createContext<PlatformContextValue | null>(null);

function normalizeExpiresAtIso(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  }
  // Handle "YYYY-MM-DD HH:mm" or "YYYY-MM-DD HH:mm:ss"
  const spaceMatch = /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (spaceMatch) {
    const [, datePart, hmPart, secPart] = spaceMatch;
    return `${datePart}T${hmPart}:${secPart ?? '00'}Z`;
  }
  // Handle "YYYY-MM-DD"
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T23:59:59Z`;
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }
  return trimmed;
}

export function PlatformProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUserDto | null>(null);

  const [theme, setThemeState] = useState<'dark' | 'light'>('dark');
  const [activeScreen, setActiveScreen] = useState<NavSection>('charts');
  const [globalCategory, setGlobalCategory] = useState<MarketCategory>('All');
  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState<string>('EUR/USD');
  const [timeframe, setTimeframe] = useState<Timeframe>('1h');
  const [watchlists, setWatchlists] = useState<WatchlistGroup[]>([]);
  const [activeWatchlistId, setActiveWatchlistId] = useState<string>('');
  const [alerts, setAlerts] = useState<PriceAlert[]>([]);
  const [news, setNews] = useState<NewsArticle[]>([]);
  const [newsStatus, setNewsStatus] = useState<NewsProviderStatus | null>(null);
  const [newsFilterSymbol, setNewsFilterSymbol] = useState<string | null>(null);
  const [economicEvents, setEconomicEvents] = useState<EconomicEvent[]>([]);
  const [holdings, setHoldings] = useState<PortfolioHolding[]>([]);
  const [transactions, setTransactions] = useState<PortfolioTransaction[]>([]);
  const [portfolioSummary, setPortfolioSummary] = useState<PortfolioSummaryDto | null>(null);
  const [screenerPresets, setScreenerPresets] = useState<ScreenerPreset[]>([]);
  const [settings, setSettings] = useState<UserSettingsState>(DEFAULT_SETTINGS);
  const [isSearchModalOpen, setIsSearchModalOpen] = useState(false);
  const [alertModalSymbol, setAlertModalSymbol] = useState<string | null>(null);
  const [alertModalPrefill, setAlertModalPrefill] = useState<AlertModalPrefill | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState<number>(0);
  const [notifications, setNotifications] = useState<NotificationItemDto[]>([]);
  const [audioUnlockState, setAudioUnlockState] = useState<AudioUnlockState>(() =>
    alertSoundEngine.getState()
  );
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [pineScripts, setPineScripts] = useState<ActivePineScript[]>(() => {
    try {
      const raw = window.localStorage.getItem('kestrel_active_pine_scripts_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem('kestrel_active_pine_scripts_v1', JSON.stringify(pineScripts));
    } catch {
      // ignore storage errors
    }
  }, [pineScripts]);

  const upsertPineScript = useCallback(
    (script: Omit<ActivePineScript, 'id' | 'updatedAt'> & { id?: string }): ActivePineScript => {
      const now = Date.now();
      const id =
        script.id ||
        `pine-${script.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)/g, '') || now}`;
      const record: ActivePineScript = {
        id,
        name: script.name,
        shortTitle: script.shortTitle || script.name,
        code: script.code,
        overlay: script.overlay,
        visible: script.visible,
        updatedAt: now,
      };
      setPineScripts((prev) => {
        const idx = prev.findIndex((p) => p.id === id || p.name === record.name);
        if (idx >= 0) {
          const next = prev.slice();
          next[idx] = { ...record, id: prev[idx].id };
          return next;
        }
        return [...prev, record];
      });
      return record;
    },
    []
  );

  const togglePineScriptVisibility = useCallback((id: string) => {
    setPineScripts((prev) =>
      prev.map((p) => (p.id === id ? { ...p, visible: !p.visible } : p))
    );
  }, []);

  const updatePineScriptInputs = useCallback(
    (id: string, inputOverrides: Record<string, string>) => {
      setPineScripts((prev) =>
        prev.map((p) => (p.id === id ? { ...p, inputOverrides, updatedAt: Date.now() } : p))
      );
    },
    []
  );

  const duplicatePineScript = useCallback((id: string) => {
    setPineScripts((prev) => {
      const src = prev.find((p) => p.id === id);
      if (!src) return prev;
      const now = Date.now();
      return [
        ...prev,
        {
          ...src,
          id: `${src.id}-copy-${now}`,
          name: `${src.name} (Copy)`,
          shortTitle: `${src.shortTitle} (Copy)`,
          updatedAt: now,
        },
      ];
    });
  }, []);

  const reorderPineScript = useCallback((id: string, direction: 'front' | 'back') => {
    setPineScripts((prev) => {
      const idx = prev.findIndex((p) => p.id === id);
      if (idx < 0) return prev;
      const item = prev[idx];
      const rest = prev.filter((_, i) => i !== idx);
      return direction === 'front' ? [...rest, item] : [item, ...rest];
    });
  }, []);

  const removePineScript = useCallback((id: string) => {
    setPineScripts((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const [pineEditorRequest, setPineEditorRequest] = useState<{
    scriptId: string;
    seq: number;
  } | null>(null);

  const openPineScriptInEditor = useCallback((scriptId: string) => {
    setPineEditorRequest((prev) => ({ scriptId, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const wsRef = useRef<WebSocket | null>(null);
  const candleListenersRef = useRef<Map<string, Set<(candle: Candle, meta?: CandleStreamMeta) => void>>>(new Map());
  const candleRefreshListenersRef = useRef<
    Map<string, Set<(meta: { count: number; dataSource?: string }) => void>>
  >(new Map());
  const tickListenersRef = useRef<Map<string, Set<(tick: LiveTickEvent) => void>>>(new Map());
  const activeServerCandleSubsRef = useRef<Set<string>>(new Set());
  const subscribedSymbolsRef = useRef<string[]>([]);
  const tickBatcherRef = useRef<PlatformTickBatcher | null>(null);
  const instrumentsRef = useRef<Instrument[]>(instruments);
  instrumentsRef.current = instruments;
  const selectedSymbolRef = useRef<string>(selectedSymbol);
  selectedSymbolRef.current = selectedSymbol;
  const liveTickSimulationRef = useRef<boolean>(settings.liveTickSimulation);
  liveTickSimulationRef.current = settings.liveTickSimulation;
  const settingsRef = useRef<UserSettingsState>(settings);
  settingsRef.current = settings;
  const alertsRef = useRef<PriceAlert[]>(alerts);
  alertsRef.current = alerts;
  const alertsBootstrappedRef = useRef<boolean>(false);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const lastPongAtRef = useRef<number>(0);

  // Bind passive first-interaction audio unlock so browser autoplay unlocks cleanly
  useEffect(() => {
    const unsubState = alertSoundEngine.subscribeState(setAudioUnlockState);
    const unbindGesture = alertSoundEngine.bindFirstGestureUnlock();
    return () => {
      unsubState();
      unbindGesture();
    };
  }, []);

  // Honor email deep links like /?screen=charts&symbol=BTC/USD on initial load
  useEffect(() => {
    try {
      const qs = new URLSearchParams(window.location.search);
      const deepScreen = qs.get('screen');
      const deepSymbol = qs.get('symbol');
      if (deepSymbol && deepSymbol.trim()) {
        setSelectedSymbol(deepSymbol.trim().toUpperCase());
      }
      if (deepScreen === 'charts') {
        setActiveScreen('charts');
      }
    } catch {
      // ignore invalid URL search params
    }
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const setTheme = useCallback((next: 'dark' | 'light') => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const pushToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    const timer = setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
    toastTimersRef.current.set(id, timer);
  }, []);

  const upsertToastById = useCallback((toast: ToastMessage) => {
    const existingTimer = toastTimersRef.current.get(toast.id);
    if (existingTimer) clearTimeout(existingTimer);
    setToasts((prev) => {
      const idx = prev.findIndex((t) => t.id === toast.id);
      if (idx >= 0) {
        const copy = prev.slice();
        copy[idx] = toast;
        return copy;
      }
      return [...prev.slice(-3), toast];
    });
    const timer = setTimeout(() => {
      toastTimersRef.current.delete(toast.id);
      setToasts((prev) => prev.filter((t) => t.id !== toast.id));
    }, 5000);
    toastTimersRef.current.set(toast.id, timer);
  }, []);

  const dismissToast = useCallback((id: string) => {
    const existingTimer = toastTimersRef.current.get(id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const unlockAlertAudio = useCallback(async () => {
    const ok = await alertSoundEngine.unlock();
    setAudioUnlockState(alertSoundEngine.getState());
    return ok;
  }, []);

  const testAlertSound = useCallback(async (volumeOverride?: number) => {
    const unlocked = await alertSoundEngine.unlock();
    setAudioUnlockState(alertSoundEngine.getState());
    if (!unlocked) return false;
    const vol = volumeOverride ?? settingsRef.current.notifySoundVolume ?? 70;
    return alertSoundEngine.playChime(vol > 0 ? vol : 70);
  }, []);

  const refreshNotifications = useCallback(async () => {
    try {
      const page = await kestrelApi.listNotifications({ page: 0, size: 40 });
      setNotifications(page.items);
    } catch {
      // ignore transient errors
    }
  }, []);

  const alertCoordinatorRef = useRef<AlertNotificationCoordinator | null>(null);
  if (!alertCoordinatorRef.current) {
    alertCoordinatorRef.current = new AlertNotificationCoordinator({
      soundEngine: alertSoundEngine,
      coalesceWindowMs: 1000,
      getPreferences: () => ({
        notifyInApp: settingsRef.current.notifyInApp,
        notifySound: settingsRef.current.notifySound,
        notifySoundVolume: settingsRef.current.notifySoundVolume ?? 70,
      }),
      onToast: (burst) => {
        upsertToastById({
          id: burst.id,
          title: burst.title,
          description: burst.description,
          variant: burst.variant,
        });
      },
      onDesktopNotification: (payload) => {
        showDesktopAlertNotification({
          title: payload.title,
          body: payload.body,
          symbol: payload.symbol,
          tag: payload.tag,
          onFocusChart: (sym) => {
            if (sym) setSelectedSymbol(sym);
            setActiveScreen('charts');
          },
        });
      },
    });
  }

  const showApiError = useCallback(
    (title: string, err: unknown) => {
      const message = err instanceof KestrelApiError ? err.message : 'Request failed';
      pushToast({ title, description: message, variant: 'error' });
    },
    [pushToast]
  );

  // Restore session from stored refresh token on initial load
  useEffect(() => {
    let active = true;
    setOnSessionExpired(() => {
      setAuthUser(null);
      if (wsRef.current) {
        wsRef.current.close(1000, 'session_expired');
        wsRef.current = null;
      }
    });

    (async () => {
      const refreshed = await refreshSession();
      if (active && refreshed) {
        setAuthUser(refreshed.user);
      }
      if (active) {
        setAuthReady(true);
      }
    })();

    return () => {
      active = false;
      setOnSessionExpired(null);
    };
  }, []);

  const completeAuth = useCallback((auth: AuthResponse) => {
    setAuthUser(auth.user);
    setAuthReady(true);
  }, []);

  const updateAuthUser = useCallback((patch: Partial<AuthUserDto>) => {
    setAuthUser((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const logout = useCallback(async () => {
    if (wsRef.current) {
      wsRef.current.close(1000, 'logout');
      wsRef.current = null;
    }
    await kestrelApi.logout();
    setAuthUser(null);
    setInstruments([]);
    setWatchlists([]);
    setAlerts([]);
    setNews([]);
    setEconomicEvents([]);
    setHoldings([]);
    setTransactions([]);
    setPortfolioSummary(null);
    setScreenerPresets([]);
    setNotifications([]);
    setUnreadNotifications(0);
    alertsBootstrappedRef.current = false;
    alertCoordinatorRef.current?.reset();
    setSettings(DEFAULT_SETTINGS);
  }, []);

  const authUserId = authUser?.id ?? null;

  useEffect(() => {
    chartTelemetry.configureUser({
      authenticated: Boolean(authUser),
      isAdmin: isAdminUser(authUser),
    });
  }, [authUser]);

  // Bootstrap all real backend data once authenticated
  useEffect(() => {
    if (!authUserId) return;
    let cancelled = false;

    (async () => {
      const results = await Promise.allSettled([
        kestrelApi.listSymbols(),
        kestrelApi.listWatchlists(),
        kestrelApi.listAlerts(),
        kestrelApi.listNews(50),
        kestrelApi.getNewsStatus(),
        kestrelApi.listCalendar(50),
        kestrelApi.listHoldings(100),
        kestrelApi.listTransactions(100),
        kestrelApi.getPortfolioSummary(),
        kestrelApi.listScreenerPresets(50),
        kestrelApi.getSettings(),
        kestrelApi.getUnreadNotificationCount(),
        kestrelApi.listNotifications({ page: 0, size: 40 }),
        kestrelApi.getMe(),
      ]);

      if (cancelled) return;

      const [
        symbolsRes,
        watchlistsRes,
        alertsRes,
        newsRes,
        newsStatusRes,
        calendarRes,
        holdingsRes,
        txRes,
        summaryRes,
        presetsRes,
        settingsRes,
        unreadRes,
        notificationsRes,
        meRes,
      ] = results;

      if (symbolsRes.status === 'fulfilled') {
        const list = symbolsRes.value;
        setInstruments(list);
        if (list.length > 0) {
          setSelectedSymbol((prev) => (list.some((s) => s.symbol === prev) ? prev : list[0].symbol));
        }
      } else {
        showApiError('Failed to load market symbols', symbolsRes.reason);
      }

      if (watchlistsRes.status === 'fulfilled') {
        const list = watchlistsRes.value;
        setWatchlists(list);
        if (list.length > 0) {
          setActiveWatchlistId((prev) => (list.some((w) => w.id === prev) ? prev : list[0].id));
        }
      }

      if (alertsRes.status === 'fulfilled') {
        const initialAlerts = alertsRes.value;
        for (const al of initialAlerts) {
          if (al.status === 'Triggered') {
            alertCoordinatorRef.current?.seedSeenTrigger(buildAlertTriggerId(al));
          }
        }
        alertsBootstrappedRef.current = true;
        setAlerts(initialAlerts);
      }
      if (newsRes.status === 'fulfilled') setNews(newsRes.value);
      if (newsStatusRes.status === 'fulfilled') setNewsStatus(newsStatusRes.value);
      if (calendarRes.status === 'fulfilled') setEconomicEvents(calendarRes.value);
      if (holdingsRes.status === 'fulfilled') setHoldings(holdingsRes.value);
      if (txRes.status === 'fulfilled') setTransactions(txRes.value);
      if (summaryRes.status === 'fulfilled') setPortfolioSummary(summaryRes.value);
      if (presetsRes.status === 'fulfilled') setScreenerPresets(presetsRes.value);

      if (settingsRes.status === 'fulfilled') {
        setSettings(settingsRes.value);
        setTimeframe(settingsRes.value.defaultTimeframe || '1h');
      }

      if (unreadRes.status === 'fulfilled') {
        setUnreadNotifications(unreadRes.value.unreadCount);
      }
      if (notificationsRes.status === 'fulfilled') {
        setNotifications(notificationsRes.value.items);
      }

      if (meRes.status === 'fulfilled') {
        setAuthUser(meRes.value);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authUserId, showApiError]);

  // Keyboard shortcuts: Cmd/Ctrl + K or '/' opens global search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchModalOpen((prev) => !prev);
      } else if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA' &&
        document.activeElement?.tagName !== 'SELECT'
      ) {
        e.preventDefault();
        setIsSearchModalOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const sendWsMessage = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(payload));
      } catch {
        // ignore transient socket send errors; reconnect will restore subscriptions
      }
    }
  }, []);

  const hasInstruments = instruments.length > 0;

  // Real WebSocket streaming via single-use ticket (/api/v1/ws/ticket -> /ws/market?ticket=...)
  useEffect(() => {
    if (!authUserId || !hasInstruments) return;

    let disposed = false;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let attempt = 0;
    let everOpened = false;
    let serverlessWsDisabled = false;

    const scheduleReconnect = () => {
      if (disposed || serverlessWsDisabled) return;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (typeof document !== 'undefined' && document.hidden) {
        return; // resume cleanly on visibilitychange when user returns
      }
      // If a host has never accepted a WS upgrade after 3 tries, stop hammering it
      if (!everOpened && attempt >= 3) {
        serverlessWsDisabled = true;
        return;
      }
      const delayMs = computeWsReconnectDelayMs(attempt, {
        baseDelayMs: 2_000,
        maxDelayMs: 60_000,
      });
      attempt += 1;
      chartTelemetry.recordError('ws_reconnect');
      reconnectTimer = window.setTimeout(connect, delayMs);
    };

    const buildTickSubscriptionList = (): string[] => {
      const allSymbols = instrumentsRef.current.map((i) => i.symbol);
      const prioritized: string[] = [];
      const seen = new Set<string>();
      const pushUnique = (sym: string) => {
        if (sym && !seen.has(sym) && allSymbols.includes(sym)) {
          seen.add(sym);
          prioritized.push(sym);
        }
      };
      pushUnique(selectedSymbolRef.current);
      candleListenersRef.current.forEach((_, key) => {
        const [sym] = key.split('|');
        if (sym) pushUnique(sym);
      });
      // Prioritize key Overview & Watchlist pairs before remaining directory symbols
      const overviewPriority = ['BTC/USD', 'ETH/USD', 'XAU/USD', 'EUR/USD', 'GBP/USD', 'GBP/JPY', 'SPX', 'NDX', 'DJI'];
      for (const sym of overviewPriority) {
        pushUnique(sym);
      }
      for (const sym of allSymbols) {
        if (prioritized.length >= 90) break;
        pushUnique(sym);
      }
      return prioritized;
    };

    const restoreActiveCandleSubscriptions = (ws: WebSocket) => {
      activeServerCandleSubsRef.current.clear();
      // B8: Subscribe ONLY to the currently active (symbol, timeframe) candle listener
      let activeKey: string | null = null;
      candleListenersRef.current.forEach((listeners, key) => {
        if (listeners.size > 0) {
          activeKey = key;
        }
      });
      if (!activeKey) {
        chartTelemetry.setWsSubscriptionCount(subscribedSymbolsRef.current.length);
        return;
      }
      const [sym, tf] = (activeKey as string).split('|') as [string, Timeframe];
      if (sym && tf && ws.readyState === WebSocket.OPEN) {
        activeServerCandleSubsRef.current.add(activeKey);
        ws.send(
          JSON.stringify({
            action: 'subscribe',
            symbols: [sym],
            timeframes: [tf],
          })
        );
      }
      chartTelemetry.setWsSubscriptionCount(
        subscribedSymbolsRef.current.length + activeServerCandleSubsRef.current.size
      );
    };

    // B7: Coalesce high-frequency ticks into a single 500ms React state batch for instruments
    const tickBatcher = new PlatformTickBatcher({
      intervalMs: 500,
      onFlush: (batch) => {
        if (disposed) return;
        setInstruments((prev) => applyTickBatchToInstruments(prev, batch));
      },
    });
    tickBatcherRef.current = tickBatcher;

    const connect = async () => {
      if (disposed || serverlessWsDisabled) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const { wsUrl } = await kestrelApi.issueWsTicket();
        if (disposed) return;

        // Vercel Serverless does not support persistent WebSocket upgrades; skip doomed
        // handshakes cleanly and let smart REST fallback polling handle updates without console spam.
        if (isLikelyServerlessWsUrl(wsUrl)) {
          serverlessWsDisabled = true;
          setWsConnected(false);
          return;
        }

        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          everOpened = true;
          attempt = 0;
          setWsConnected(true);
          const tickSymbols = buildTickSubscriptionList();
          subscribedSymbolsRef.current = tickSymbols;
          chartTelemetry.setWsSubscriptionCount(
            tickSymbols.length + activeServerCandleSubsRef.current.size
          );

          // Subscribe to tick quotes ONLY (no bulk 9-timeframe cartesian product that blows maxSubscriptionsPerSession)
          if (tickSymbols.length > 0) {
            ws.send(
              JSON.stringify({
                action: 'subscribe',
                symbols: tickSymbols,
                timeframes: [],
              })
            );
          }

          // Restore active chart (symbol, timeframe) candle subscriptions immediately on connect/reconnect
          restoreActiveCandleSubscriptions(ws);

          pingTimer = window.setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ action: 'ping' }));
            }
          }, 25_000);
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data));
            if (msg.type === 'pong') {
              lastPongAtRef.current = Date.now();
              return;
            }
            if (msg.type === 'error') {
              console.warn('[Kestrel WS Error]', msg.code, msg.message);
              // Recover automatically if server enforces a lower subscription cap: preserve active chart + top pairs
              if (msg.code === 'SUBSCRIPTION_LIMIT_EXCEEDED' && ws.readyState === WebSocket.OPEN) {
                const fallbackSyms = buildTickSubscriptionList().slice(0, 24);
                for (const sym of fallbackSyms) {
                  ws.send(JSON.stringify({ action: 'subscribe', symbols: [sym], timeframes: [] }));
                }
                restoreActiveCandleSubscriptions(ws);
              }
              return;
            }
            if (msg.type === 'tick' && msg.symbol && typeof msg.price === 'number') {
              chartTelemetry.onWsMessage('tick');
              const providerStr = typeof msg.provider === 'string' ? msg.provider.toLowerCase() : '';
              if (providerStr === 'simulated' && !liveTickSimulationRef.current) return;

              const tickTimeSec =
                typeof msg.time === 'number' && Number.isFinite(msg.time) && msg.time > 0
                  ? msg.time
                  : Math.floor(Date.now() / 1000);
              const receivedTimeSec =
                typeof msg.receivedTime === 'number' && Number.isFinite(msg.receivedTime)
                  ? msg.receivedTime
                  : Math.floor(Date.now() / 1000);

              const tickEvent: LiveTickEvent = {
                symbol: msg.symbol,
                price: msg.price,
                bid: typeof msg.bid === 'number' ? msg.bid : undefined,
                ask: typeof msg.ask === 'number' ? msg.ask : undefined,
                time: tickTimeSec,
                receivedTime: receivedTimeSec,
                provider: providerStr || undefined,
                tickType: typeof msg.tickType === 'string' ? msg.tickType : undefined,
              };

              const tickListeners = tickListenersRef.current.get(msg.symbol);
              if (tickListeners && tickListeners.size > 0) {
                tickListeners.forEach((cb) => cb(tickEvent));
              }

              // B7: Queue for 500ms batched PlatformContext update instead of calling setInstruments per tick
              tickBatcher.enqueue({
                symbol: msg.symbol,
                price: msg.price,
                bid: typeof msg.bid === 'number' ? msg.bid : undefined,
                ask: typeof msg.ask === 'number' ? msg.ask : undefined,
                time: tickTimeSec,
                provider: providerStr || undefined,
              });
            } else if (msg.type === 'candle' && msg.symbol && msg.timeframe && msg.candle) {
              chartTelemetry.onWsMessage('candle');
              const key = `${msg.symbol}|${msg.timeframe}`;
              const listeners = candleListenersRef.current.get(key);
              const meta: CandleStreamMeta = {
                symbol: msg.symbol,
                timeframe: msg.timeframe as Timeframe,
                closed: Boolean(msg.closed),
              };
              if (listeners && listeners.size > 0) {
                listeners.forEach((cb) => cb(msg.candle as Candle, meta));
              }
            } else if (msg.type === 'candles_refreshed' && msg.symbol && msg.timeframe) {
              const key = `${msg.symbol}|${msg.timeframe}`;
              const listeners = candleRefreshListenersRef.current.get(key);
              if (listeners && listeners.size > 0) {
                const meta = {
                  count: typeof msg.count === 'number' ? msg.count : 0,
                  dataSource: typeof msg.dataSource === 'string' ? msg.dataSource : undefined,
                };
                listeners.forEach((cb) => cb(meta));
              }
            } else if (msg.type === 'alert') {
              const triggerId =
                typeof msg.triggerEventId === 'string' && msg.triggerEventId.trim()
                  ? msg.triggerEventId.trim()
                  : `${msg.alertId ?? 'alert'}:${msg.triggeredAt ?? msg.message ?? ''}`;
              const outcome = alertCoordinatorRef.current!.handleIncomingAlert({
                triggerId,
                alertId: String(msg.alertId ?? ''),
                symbol: String(msg.symbol ?? ''),
                condition: typeof msg.condition === 'string' ? msg.condition : undefined,
                targetPrice: typeof msg.targetPrice === 'string' ? msg.targetPrice : undefined,
                triggeredPrice: typeof msg.triggeredPrice === 'string' ? msg.triggeredPrice : undefined,
                triggeredAt: typeof msg.triggeredAt === 'string' ? msg.triggeredAt : undefined,
                message: String(msg.message ?? 'Price condition reached'),
              });
              if (!outcome.deduped) {
                setUnreadNotifications((c) => c + 1);
                if (msg.alertId) {
                  setAlerts((prev) =>
                    prev.map((a) =>
                      a.id === msg.alertId
                        ? {
                            ...a,
                            status: 'Triggered',
                            triggeredAt: msg.triggeredAt || new Date().toISOString(),
                          }
                        : a
                    )
                  );
                }
                kestrelApi.listAlerts().then(setAlerts).catch(() => {});
                kestrelApi
                  .listNotifications({ page: 0, size: 40 })
                  .then((page) => setNotifications(page.items))
                  .catch(() => {});
              }
            }
          } catch {
            // ignore malformed WS frames
          }
        };

        ws.onclose = (ev) => {
          setWsConnected(false);
          activeServerCandleSubsRef.current.clear();
          if (pingTimer !== null) {
            clearInterval(pingTimer);
            pingTimer = null;
          }
          if (disposed) return;
          if (ev.code === 4403) {
            clearAuthTokens();
            setAuthUser(null);
            return;
          }
          scheduleReconnect();
        };
      } catch {
        scheduleReconnect();
      }
    };

    const handleVisibilityOrOnline = () => {
      if (disposed || serverlessWsDisabled) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      const cur = wsRef.current;
      if (!cur || (cur.readyState !== WebSocket.OPEN && cur.readyState !== WebSocket.CONNECTING)) {
        attempt = 0;
        void connect();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityOrOnline);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleVisibilityOrOnline);
    }

    connect();

    return () => {
      disposed = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleVisibilityOrOnline);
      }
      tickBatcher.dispose();
      tickBatcherRef.current = null;
      activeServerCandleSubsRef.current.clear();
      if (pingTimer !== null) clearInterval(pingTimer);
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close(1000, 'unmount');
        wsRef.current = null;
      }
    };
  }, [authUserId, hasInstruments, pushToast]);

  const subscribeCandleStream = useCallback(
    (
      symbol: string,
      tf: Timeframe,
      listener: (candle: Candle, meta?: CandleStreamMeta) => void
    ) => {
      const key = `${symbol}|${tf}`;
      let set = candleListenersRef.current.get(key);
      if (!set) {
        set = new Set();
        candleListenersRef.current.set(key, set);
      }
      set.add(listener);

      // B8: Enforce strictly active-only (symbol, timeframe) candle subscription on the WS
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        const diff = computeActiveCandleSubscriptionDiff(activeServerCandleSubsRef.current, {
          symbol,
          timeframe: tf,
        });
        for (const staleSub of diff.toUnsubscribe) {
          console.debug('[Kestrel WS] unsubscribe candle', {
            symbol: staleSub.symbol,
            timeframe: staleSub.timeframe,
          });
          sendWsMessage({
            action: 'unsubscribe',
            symbols: [staleSub.symbol],
            timeframes: [staleSub.timeframe],
          });
        }
        for (const nextSub of diff.toSubscribe) {
          console.debug('[Kestrel WS] subscribe candle', {
            symbol: nextSub.symbol,
            timeframe: nextSub.timeframe,
          });
          sendWsMessage({
            action: 'subscribe',
            symbols: [nextSub.symbol],
            timeframes: [nextSub.timeframe],
          });
        }
        activeServerCandleSubsRef.current = diff.nextKeys;
        chartTelemetry.setWsSubscriptionCount(
          subscribedSymbolsRef.current.length + activeServerCandleSubsRef.current.size
        );
      }

      return () => {
        const cur = candleListenersRef.current.get(key);
        if (cur) {
          cur.delete(listener);
          if (cur.size === 0) {
            candleListenersRef.current.delete(key);
            if (activeServerCandleSubsRef.current.delete(key)) {
              chartTelemetry.setWsSubscriptionCount(
                subscribedSymbolsRef.current.length + activeServerCandleSubsRef.current.size
              );
              console.debug('[Kestrel WS] unsubscribe candle', { symbol, timeframe: tf });
              // Unsubscribe only this (symbol, timeframe) candle stream; keep tick quotes intact
              sendWsMessage({
                action: 'unsubscribe',
                symbols: [symbol],
                timeframes: [tf],
              });
            }
          }
        }
      };
    },
    [sendWsMessage]
  );

  const subscribeCandleRefresh = useCallback(
    (
      symbol: string,
      tf: Timeframe,
      listener: (meta: { count: number; dataSource?: string }) => void
    ) => {
      const key = `${symbol}|${tf}`;
      let set = candleRefreshListenersRef.current.get(key);
      if (!set) {
        set = new Set();
        candleRefreshListenersRef.current.set(key, set);
      }
      set.add(listener);
      return () => {
        const cur = candleRefreshListenersRef.current.get(key);
        if (cur) {
          cur.delete(listener);
          if (cur.size === 0) {
            candleRefreshListenersRef.current.delete(key);
          }
        }
      };
    },
    []
  );

  const subscribeTickStream = useCallback(
    (symbol: string, listener: (tick: LiveTickEvent) => void) => {
      let set = tickListenersRef.current.get(symbol);
      const isFirst = !set || set.size === 0;
      if (!set) {
        set = new Set();
        tickListenersRef.current.set(symbol, set);
      }
      set.add(listener);

      console.debug('[Kestrel WS] subscribe tick', {
        symbol,
        listenersForSymbol: set.size,
      });

      if (isFirst && !subscribedSymbolsRef.current.includes(symbol)) {
        subscribedSymbolsRef.current = [...subscribedSymbolsRef.current, symbol];
        sendWsMessage({
          action: 'subscribe',
          symbols: [symbol],
          timeframes: [],
        });
      }

      return () => {
        const cur = tickListenersRef.current.get(symbol);
        if (cur) {
          cur.delete(listener);
          console.debug('[Kestrel WS] unsubscribe tick', {
            symbol,
            remainingListeners: cur.size,
          });
          if (cur.size === 0) {
            tickListenersRef.current.delete(symbol);
          }
        }
      };
    },
    [sendWsMessage]
  );

  const openChart = useCallback((symbol: string) => {
    setSelectedSymbol(symbol);
    setActiveScreen('charts');
  }, []);

  const openTechnicalAnalysis = useCallback((symbol: string) => {
    setSelectedSymbol(symbol);
    setActiveScreen('technical');
  }, []);

  const openNewsForSymbol = useCallback((symbol: string) => {
    setNewsFilterSymbol(symbol);
    setActiveScreen('news');
  }, []);

  const createWatchlist = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      kestrelApi
        .createWatchlist(trimmed, [])
        .then((created) => {
          setWatchlists((prev) => [...prev, created]);
          setActiveWatchlistId(created.id);
          pushToast({ title: 'Watchlist created', description: created.name, variant: 'success' });
        })
        .catch((err) => showApiError('Could not create watchlist', err));
    },
    [pushToast, showApiError]
  );

  const deleteWatchlist = useCallback(
    (id: string) => {
      if (watchlists.length <= 1) return;
      kestrelApi
        .deleteWatchlist(id)
        .then(() => {
          setWatchlists((prev) => {
            const filtered = prev.filter((w) => w.id !== id);
            if (activeWatchlistId === id && filtered[0]) {
              setActiveWatchlistId(filtered[0].id);
            }
            return filtered;
          });
        })
        .catch((err) => showApiError('Could not delete watchlist', err));
    },
    [watchlists.length, activeWatchlistId, showApiError]
  );

  const addSymbolToWatchlist = useCallback(
    (watchlistId: string, symbol: string) => {
      const target = watchlists.find((w) => w.id === watchlistId);
      if (!target || target.symbols.includes(symbol)) return;
      const nextSymbols = [...target.symbols, symbol];
      kestrelApi
        .replaceWatchlistItems(watchlistId, nextSymbols)
        .then((updated) => {
          setWatchlists((prev) => prev.map((w) => (w.id === watchlistId ? updated : w)));
          pushToast({ title: `${symbol} added to watchlist`, variant: 'success' });
        })
        .catch((err) => showApiError('Could not update watchlist', err));
    },
    [watchlists, pushToast, showApiError]
  );

  const removeSymbolFromWatchlist = useCallback(
    (watchlistId: string, symbol: string) => {
      const target = watchlists.find((w) => w.id === watchlistId);
      if (!target) return;
      const nextSymbols = target.symbols.filter((s) => s !== symbol);
      kestrelApi
        .replaceWatchlistItems(watchlistId, nextSymbols)
        .then((updated) => {
          setWatchlists((prev) => prev.map((w) => (w.id === watchlistId ? updated : w)));
        })
        .catch((err) => showApiError('Could not update watchlist', err));
    },
    [watchlists, showApiError]
  );

  const createAlert = useCallback(
    (payload: {
      symbol: string;
      condition: AlertCondition;
      targetPrice: number;
      notificationMethod: ('In-App' | 'Email' | 'Webhook')[];
      expiresAt: string;
      note?: string;
    }) => {
      const expiresIso = normalizeExpiresAtIso(payload.expiresAt);

      kestrelApi
        .createAlert({ ...payload, expiresAt: expiresIso })
        .then((created) => {
          setAlerts((prev) => [created, ...prev]);
          pushToast({
            title: `Alert set for ${created.symbol}`,
            description: `${created.condition} ${created.targetPrice}`,
            variant: 'success',
          });
        })
        .catch((err) => showApiError('Could not create alert', err));
    },
    [pushToast, showApiError]
  );

  const updateAlertPrice = useCallback(
    async (id: string, targetPrice: number, version?: number) => {
      setAlerts((prev) =>
        prev.map((a) => (a.id === id ? { ...a, targetPrice } : a))
      );
      try {
        const updated = await kestrelApi.updateAlert(id, { targetPrice }, version);
        setAlerts((prev) => prev.map((a) => (a.id === id ? updated : a)));
        pushToast({
          title: `Alert updated for ${updated.symbol}`,
          description: `Target moved to ${updated.targetPrice}`,
          variant: 'success',
        });
      } catch (err) {
        kestrelApi.listAlerts().then(setAlerts).catch(() => {});
        if (err instanceof KestrelApiError && err.status === 409) {
          pushToast({
            title: 'Alert conflict — reloaded',
            description: 'This alert was updated or triggered on the server. Showing the latest state.',
            variant: 'warning',
          });
        } else {
          showApiError('Could not update alert', err);
        }
      }
    },
    [pushToast, showApiError]
  );

  const cancelAlert = useCallback(
    async (id: string) => {
      try {
        const cancelled = await kestrelApi.cancelAlert(id);
        setAlerts((prev) => prev.map((a) => (a.id === id ? cancelled : a)));
        pushToast({
          title: `Alert cancelled for ${cancelled.symbol}`,
          variant: 'info',
        });
      } catch (err) {
        kestrelApi.listAlerts().then(setAlerts).catch(() => {});
        showApiError('Could not cancel alert', err);
      }
    },
    [pushToast, showApiError]
  );

  const deleteAlert = useCallback(
    (id: string) => {
      kestrelApi
        .deleteAlert(id)
        .then(() => {
          setAlerts((prev) => prev.filter((a) => a.id !== id));
        })
        .catch((err) => showApiError('Could not delete alert', err));
    },
    [showApiError]
  );

  const reactivateAlert = useCallback(
    (id: string) => {
      kestrelApi
        .reactivateAlert(id)
        .then((updated) => {
          setAlerts((prev) => prev.map((a) => (a.id === id ? updated : a)));
          pushToast({ title: 'Alert reactivated', variant: 'success' });
        })
        .catch((err) => showApiError('Could not reactivate alert', err));
    },
    [pushToast, showApiError]
  );

  // Keep all instruments synced across screens (12s cadence on Overview/Markets or offline WS, 60s on Chart)
  useEffect(() => {
    if (!authUser) return;
    let disposed = false;
    const syncSymbols = () => {
      kestrelApi
        .listSymbols()
        .then((list) => {
          if (disposed || list.length === 0) return;
          setInstruments((prev) => {
            if (prev.length === 0) return list;
            const prevMap = new Map(prev.map((i) => [i.symbol, i]));
            return list.map((srv) => {
              const cur = prevMap.get(srv.symbol);
              if (!cur || cur.price <= 0) return srv;
              const curTs = cur.lastUpdatedAt ? Date.parse(cur.lastUpdatedAt) : 0;
              const srvTs = srv.lastUpdatedAt ? Date.parse(srv.lastUpdatedAt) : 0;
              if (Number.isFinite(curTs) && curTs > (Number.isFinite(srvTs) ? srvTs : 0)) {
                return {
                  ...srv,
                  price: cur.price,
                  bid: cur.bid,
                  ask: cur.ask,
                  change: cur.change,
                  changePercent: cur.changePercent,
                  high24h: Math.max(srv.high24h, cur.price),
                  low24h: srv.low24h > 0 ? Math.min(srv.low24h, cur.price) : cur.price,
                  sparkline:
                    srv.sparkline && srv.sparkline.length > 0
                      ? [...srv.sparkline.slice(0, -1), cur.price]
                      : cur.sparkline,
                  dataSource: cur.dataSource,
                  dataStatus: cur.dataStatus,
                  providerName: cur.providerName,
                  lastUpdatedAt: cur.lastUpdatedAt,
                  quoteAgeSeconds: cur.quoteAgeSeconds,
                  delaySeconds: cur.delaySeconds,
                };
              }
              return srv;
            });
          });
        })
        .catch(() => {});
    };

    if (activeScreen === 'overview' || activeScreen === 'markets') {
      syncSymbols();
    }
    const intervalMs =
      activeScreen === 'overview' || activeScreen === 'markets' ? 12_000 : 60_000;
    const timer = window.setInterval(syncSymbols, intervalMs);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [authUser, activeScreen, wsConnected]);

  // Fallback polling & direct crypto WS when backend WebSocket is unavailable (e.g. Vercel Serverless):
  // - Direct Binance public WS uses bounded exponential backoff and stops after repeated blind failures.
  // - Active symbol REST poll: 5s visible cadence (was 450ms), paused in hidden tabs, exponential backoff on errors.
  // - Watchlist REST poll: 20s visible cadence (was 4s), paused in hidden tabs, exponential backoff on errors.
  useEffect(() => {
    if (!authUser || wsConnected) return;
    let disposed = false;
    let activePollInFlight = false;
    let allPollInFlight = false;
    let activeConsecutiveErrors = 0;
    let watchlistConsecutiveErrors = 0;
    let binanceWs: WebSocket | null = null;
    let binanceReconnectTimer: number | null = null;
    let binanceAttempt = 0;
    let binanceEverOpened = false;
    let binanceDisabled = false;
    const directBinanceLastMs = new Map<string, number>();
    const lastEmittedQuoteSecBySymbol = new Map<string, number>();

    const BINANCE_PAIR_MAP: Record<string, string> = {
      BTCUSDT: 'BTC/USD',
      ETHUSDT: 'ETH/USD',
      SOLUSDT: 'SOL/USD',
      XRPUSDT: 'XRP/USD',
      AVAXUSDT: 'AVAX/USD',
    };

    const emitLiveTick = (inst: Instrument, nowSec: number) => {
      if (typeof inst.price !== 'number' || !Number.isFinite(inst.price) || inst.price <= 0) return;
      if (inst.status === 'Closed' || inst.status === 'Unavailable') return;
      if (inst.dataStatus === 'NO_DATA' || inst.dataStatus === 'STALE' || inst.dataStatus === 'CLOSED') return;
      const tickSec = inst.lastUpdatedAt
        ? Math.floor(Date.parse(inst.lastUpdatedAt) / 1000) || nowSec
        : nowSec;
      // Reject out-of-order stale quotes (e.g. from a different cold serverless container)
      const prevEmittedSec = lastEmittedQuoteSecBySymbol.get(inst.symbol) ?? 0;
      if (tickSec < prevEmittedSec) return;
      lastEmittedQuoteSecBySymbol.set(inst.symbol, tickSec);

      const listeners = tickListenersRef.current.get(inst.symbol);
      if (listeners && listeners.size > 0) {
        const tickEvent: LiveTickEvent = {
          symbol: inst.symbol,
          price: inst.category === 'Forex' && inst.bid > 0 ? inst.bid : inst.price,
          bid: inst.bid,
          ask: inst.ask,
          time: tickSec,
          receivedTime: nowSec,
          provider: inst.providerName || inst.dataSource || 'live',
          // Must be TRADE so ChartLiveSeriesStore updates forming candle OHLC in real time
          tickType: 'TRADE',
        };
        listeners.forEach((cb) => cb(tickEvent));
      }
    };

    const connectDirectBinanceWs = () => {
      if (disposed || binanceDisabled || typeof WebSocket === 'undefined') return;
      if (typeof document !== 'undefined' && document.hidden) return;
      const streams = Object.keys(BINANCE_PAIR_MAP)
        .flatMap((s) => {
          const lower = s.toLowerCase();
          return [`${lower}@aggTrade`, `${lower}@miniTicker`];
        })
        .join('/');
      try {
        const ws = new WebSocket(`wss://stream.binance.com:9443/stream?streams=${streams}`);
        binanceWs = ws;
        ws.onopen = () => {
          binanceEverOpened = true;
          binanceAttempt = 0;
        };
        ws.onmessage = (evt) => {
          if (disposed) return;
          try {
            const parsed = JSON.parse(String(evt.data)) as {
              stream?: string;
              data?: {
                e?: string;
                s?: string;
                p?: string;
                q?: string;
                T?: number;
                c?: string;
                o?: string;
                h?: string;
                l?: string;
                v?: string;
                E?: number;
              };
            };
            const d = parsed.data;
            if (!d?.s) return;
            const kSym = BINANCE_PAIR_MAP[d.s.toUpperCase()];
            if (!kSym) return;
            const nowMs = Date.now();
            const nowSec = Math.floor(nowMs / 1000);

            if (d.e === 'aggTrade' && d.p) {
              const price = Number(d.p);
              if (!Number.isFinite(price) || price <= 0) return;
              const vol = Number(d.q) || 1;
              const tradeSec = d.T ? Math.floor(d.T / 1000) : nowSec;
              directBinanceLastMs.set(kSym, nowMs);

              const listeners = tickListenersRef.current.get(kSym);
              if (listeners && listeners.size > 0) {
                const tickEvent: LiveTickEvent = {
                  symbol: kSym,
                  price,
                  bid: price,
                  ask: price,
                  volume: vol,
                  time: tradeSec,
                  receivedTime: nowSec,
                  provider: 'binance',
                  tickType: 'TRADE',
                };
                listeners.forEach((cb) => cb(tickEvent));
              }
              tickBatcherRef.current?.enqueue({
                symbol: kSym,
                price,
                bid: price,
                ask: price,
                time: tradeSec,
                provider: 'binance',
              });
            } else if (d.e === '24hrMiniTicker' && d.c && d.o) {
              const close = Number(d.c);
              const open24h = Number(d.o);
              const high24h = Number(d.h);
              const low24h = Number(d.l);
              if (!Number.isFinite(close) || close <= 0 || !Number.isFinite(open24h) || open24h <= 0) return;
              directBinanceLastMs.set(kSym, nowMs);
              const change = close - open24h;
              const changePercent = Number(((change / open24h) * 100).toFixed(2));
              setInstruments((prev) =>
                prev.map((item) =>
                  item.symbol !== kSym
                    ? item
                    : {
                        ...item,
                        price: close,
                        prevClose: open24h,
                        change,
                        changePercent,
                        high24h: Number.isFinite(high24h) && high24h > 0 ? high24h : item.high24h,
                        low24h: Number.isFinite(low24h) && low24h > 0 ? low24h : item.low24h,
                        dataSource: 'binance',
                        dataStatus: 'LIVE',
                        providerName: 'binance',
                        lastUpdatedAt: new Date(nowMs).toISOString(),
                        quoteAgeSeconds: 0,
                      }
                )
              );
            }
          } catch {
            // ignore malformed stream frame
          }
        };
        ws.onclose = () => {
          if (disposed || binanceDisabled) return;
          if (!binanceEverOpened && binanceAttempt >= 2) {
            // Network/ISP is blocking stream.binance.com:9443; stop retrying silently and rely on REST
            binanceDisabled = true;
            return;
          }
          const delayMs = computeWsReconnectDelayMs(binanceAttempt, {
            baseDelayMs: 4_000,
            maxDelayMs: 60_000,
          });
          binanceAttempt += 1;
          binanceReconnectTimer = window.setTimeout(connectDirectBinanceWs, delayMs);
        };
        ws.onerror = () => {
          try {
            ws.close();
          } catch {
            // ignore
          }
        };
      } catch {
        binanceDisabled = true;
      }
    };

    connectDirectBinanceWs();

    let activeLoopTimer: number | null = null;
    let watchlistLoopTimer: number | null = null;

    const scheduleNextActivePoll = () => {
      if (disposed) return;
      if (activeLoopTimer !== null) {
        window.clearTimeout(activeLoopTimer);
        activeLoopTimer = null;
      }
      const hidden = typeof document !== 'undefined' && document.hidden;
      const delayMs = computeFallbackPollDelayMs('activeQuote', activeConsecutiveErrors, hidden);
      if (delayMs === null) return; // paused while tab is hidden
      activeLoopTimer = window.setTimeout(pollActiveQuote, delayMs);
    };

    const scheduleNextWatchlistPoll = () => {
      if (disposed) return;
      if (watchlistLoopTimer !== null) {
        window.clearTimeout(watchlistLoopTimer);
        watchlistLoopTimer = null;
      }
      const hidden = typeof document !== 'undefined' && document.hidden;
      const delayMs = computeFallbackPollDelayMs('watchlist', watchlistConsecutiveErrors, hidden);
      if (delayMs === null) return; // paused while tab is hidden
      watchlistLoopTimer = window.setTimeout(pollAllWatchlist, delayMs);
    };

    const pollActiveQuote = () => {
      if (disposed || activePollInFlight) return;
      if (typeof document !== 'undefined' && document.hidden) {
        return; // completely paused while hidden
      }
      const activeSym = selectedSymbolRef.current;
      if (!activeSym) {
        scheduleNextActivePoll();
        return;
      }
      // Skip redundant REST poll for crypto when direct Binance WS is actively streaming (<5s old)
      const lastDirect = directBinanceLastMs.get(activeSym) ?? 0;
      if (Date.now() - lastDirect < 5_000) {
        scheduleNextActivePoll();
        return;
      }

      activePollInFlight = true;
      kestrelApi
        .getQuotes([activeSym])
        .then((quotes) => {
          activeConsecutiveErrors = 0;
          if (disposed || quotes.length === 0) return;
          const nowSec = Math.floor(Date.now() / 1000);
          // Preserve real backend lastUpdatedAt, quoteAgeSeconds, and STALE/CLOSED/NO_DATA state
          const fresh = quotes[0];
          emitLiveTick(fresh, nowSec);
          setInstruments((prev) => {
            if (prev.length === 0) return prev;
            const idx = prev.findIndex((i) => i.symbol === fresh.symbol);
            if (idx < 0) return prev;
            const cur = prev[idx];
            const next = prev.slice();
            next[idx] = { ...cur, ...fresh };
            return next;
          });
        })
        .catch(() => {
          activeConsecutiveErrors = Math.min(activeConsecutiveErrors + 1, 10);
        })
        .finally(() => {
          activePollInFlight = false;
          scheduleNextActivePoll();
        });
    };

    const pollAllWatchlist = () => {
      if (disposed || allPollInFlight) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      allPollInFlight = true;
      kestrelApi
        .listSymbols()
        .then((list) => {
          watchlistConsecutiveErrors = 0;
          if (disposed || list.length === 0) return;
          const nowMs = Date.now();
          const nowSec = Math.floor(nowMs / 1000);
          const activeSym = selectedSymbolRef.current;
          for (const inst of list) {
            // Never let bulk /symbols overwrite or tick-update the active chart symbol
            // (dedicated /quotes or direct Binance WS owns the active symbol exclusively)
            if (inst.symbol === activeSym) continue;
            const lastDirect = directBinanceLastMs.get(inst.symbol) ?? 0;
            if (nowMs - lastDirect >= 5_000) {
              emitLiveTick(inst, nowSec);
            }
          }
          setInstruments((prev) => {
            if (prev.length === 0) return list;
            const prevMap = new Map(prev.map((i) => [i.symbol, i]));
            return list.map((srv) => {
              if (srv.symbol === activeSym) {
                const cur = prevMap.get(srv.symbol);
                if (cur && typeof cur.price === 'number' && Number.isFinite(cur.price) && cur.price > 0) {
                  return cur;
                }
              }
              const lastDirect = directBinanceLastMs.get(srv.symbol) ?? 0;
              if (nowMs - lastDirect < 5_000) {
                const cur = prevMap.get(srv.symbol);
                if (cur) return cur;
              }
              return srv;
            });
          });
        })
        .catch(() => {
          watchlistConsecutiveErrors = Math.min(watchlistConsecutiveErrors + 1, 10);
        })
        .finally(() => {
          allPollInFlight = false;
          scheduleNextWatchlistPoll();
        });
    };

    const handleVisibilityChange = () => {
      if (disposed) return;
      if (typeof document !== 'undefined' && document.hidden) {
        if (activeLoopTimer !== null) {
          window.clearTimeout(activeLoopTimer);
          activeLoopTimer = null;
        }
        if (watchlistLoopTimer !== null) {
          window.clearTimeout(watchlistLoopTimer);
          watchlistLoopTimer = null;
        }
        return;
      }
      // Tab became visible again -> immediate refresh + resume gentle polling cadence
      pollActiveQuote();
      scheduleNextWatchlistPoll();
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    // Immediate first active quote fetch + 5s active loop + 20s watchlist cadence (both pause when hidden)
    pollActiveQuote();
    scheduleNextWatchlistPoll();

    return () => {
      disposed = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (activeLoopTimer !== null) {
        window.clearTimeout(activeLoopTimer);
      }
      if (watchlistLoopTimer !== null) {
        window.clearTimeout(watchlistLoopTimer);
      }
      if (binanceReconnectTimer !== null) {
        window.clearTimeout(binanceReconnectTimer);
      }
      if (binanceWs) {
        try {
          binanceWs.close();
        } catch {
          // ignore
        }
      }
    };
  }, [authUser, wsConnected]);

  // Server-synced alert trigger watcher (essential on Vercel Serverless where WS is offline,
  // and acts as a deduped safety net when WS is connected). Pauses in hidden tabs & backs off on errors.
  useEffect(() => {
    if (!authUserId) return;
    let disposed = false;
    let timerId: number | null = null;
    let inFlight = false;
    let consecutiveErrors = 0;

    const scheduleNext = () => {
      if (disposed) return;
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      const hidden = typeof document !== 'undefined' && document.hidden;
      const delayMs = computeFallbackPollDelayMs('alerts', consecutiveErrors, hidden, wsConnected);
      if (delayMs === null) return;
      timerId = window.setTimeout(pollAlerts, delayMs);
    };

    const pollAlerts = () => {
      if (disposed || inFlight) {
        scheduleNext();
        return;
      }
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }
      if (!alertsBootstrappedRef.current) {
        scheduleNext();
        return;
      }
      const hasActive = alertsRef.current.some((a) => a.status === 'Active');
      if (!hasActive) {
        scheduleNext();
        return;
      }

      inFlight = true;
      kestrelApi
        .listAlerts(undefined, { evaluate: !wsConnected })
        .then((freshAlerts) => {
          consecutiveErrors = 0;
          if (disposed) return;
          const coord = alertCoordinatorRef.current;
          const newlyTriggered = coord
            ? detectNewlyTriggeredAlerts(freshAlerts, (id) => coord.hasSeenTrigger(id))
            : [];

          if (newlyTriggered.length > 0 && coord) {
            setAlerts(freshAlerts);
            let unDedupedCount = 0;
            for (const { alert, triggerId } of newlyTriggered) {
              const liveInst = instrumentsRef.current.find((i) => i.symbol === alert.symbol);
              const triggeredPriceStr =
                liveInst && Number.isFinite(liveInst.price)
                  ? String(liveInst.price)
                  : String(alert.targetPrice);
              const outcome = coord.handleIncomingAlert({
                triggerId,
                alertId: alert.id,
                symbol: alert.symbol,
                condition: alert.condition,
                targetPrice: String(alert.targetPrice),
                triggeredPrice: triggeredPriceStr,
                triggeredAt: alert.triggeredAt,
                message: `${alert.symbol} ${alert.condition} ${alert.targetPrice}`,
              });
              if (!outcome.deduped) {
                unDedupedCount += 1;
              }
            }
            if (unDedupedCount > 0) {
              setUnreadNotifications((c) => c + unDedupedCount);
              kestrelApi
                .listNotifications({ page: 0, size: 40 })
                .then((page) => {
                  if (!disposed) setNotifications(page.items);
                })
                .catch(() => {});
            }
          }
        })
        .catch(() => {
          consecutiveErrors = Math.min(consecutiveErrors + 1, 10);
        })
        .finally(() => {
          inFlight = false;
          scheduleNext();
        });
    };

    const handleVisibilityChange = () => {
      if (disposed) return;
      if (typeof document !== 'undefined' && document.hidden) {
        if (timerId !== null) {
          window.clearTimeout(timerId);
          timerId = null;
        }
        return;
      }
      pollAlerts();
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    scheduleNext();
    return () => {
      disposed = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [authUserId, wsConnected]);

  // Trigger an immediate live quote fetch whenever the user switches symbols while WS is offline
  useEffect(() => {
    if (!authUser || wsConnected || !selectedSymbol) return;
    let cancelled = false;
    kestrelApi
      .getQuotes([selectedSymbol])
      .then((quotes) => {
        if (cancelled || quotes.length === 0) return;
        // Preserve real backend lastUpdatedAt, quoteAgeSeconds, and STALE/CLOSED/NO_DATA state
        const fresh = quotes[0];
        setInstruments((prev) => {
          const idx = prev.findIndex((i) => i.symbol === fresh.symbol);
          if (idx < 0) return prev;
          const next = prev.slice();
          next[idx] = { ...prev[idx], ...fresh };
          return next;
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authUser, wsConnected, selectedSymbol]);

  const refreshMarketData = useCallback(async () => {
    const [symbolsRes, newsRes, calRes, summaryRes, holdingsRes, txRes] = await Promise.allSettled([
      kestrelApi.listSymbols(),
      kestrelApi.listNews(50),
      kestrelApi.listCalendar(100),
      kestrelApi.getPortfolioSummary(),
      kestrelApi.listHoldings(100),
      kestrelApi.listTransactions(100),
    ]);
    if (symbolsRes.status === 'fulfilled' && symbolsRes.value.length > 0) {
      setInstruments(symbolsRes.value);
    }
    if (newsRes.status === 'fulfilled') setNews(newsRes.value);
    if (calRes.status === 'fulfilled') setEconomicEvents(calRes.value);
    if (summaryRes.status === 'fulfilled') setPortfolioSummary(summaryRes.value);
    if (holdingsRes.status === 'fulfilled') setHoldings(holdingsRes.value);
    if (txRes.status === 'fulfilled') setTransactions(txRes.value);
  }, []);

  const refreshCalendar = useCallback(
    async (from?: string, to?: string) => {
      try {
        const events = await kestrelApi.listCalendar(100, from, to);
        setEconomicEvents(events);
      } catch (err) {
        showApiError('Failed to refresh economic calendar', err);
      }
    },
    [showApiError]
  );

  const depositPortfolioCash = useCallback(
    async (amount: number) => {
      try {
        const tx = await kestrelApi.depositCash(amount);
        setTransactions((prev) => [tx, ...prev]);
        const summary = await kestrelApi.getPortfolioSummary().catch(() => null);
        if (summary) setPortfolioSummary(summary);
        pushToast({
          title: 'Virtual cash deposited',
          description: `+$${amount.toLocaleString('en-US', { minimumFractionDigits: 2 })} added to Simulated Paper account`,
          variant: 'success',
        });
      } catch (err) {
        showApiError('Deposit failed', err);
      }
    },
    [pushToast, showApiError]
  );

  const addPortfolioTransaction = useCallback(
    (payload: {
      accountType: 'Simulated' | 'Real';
      symbol: string;
      side: 'Buy' | 'Sell';
      quantity: number;
      price: number;
    }) => {
      kestrelApi
        .placeOrder({
          symbol: payload.symbol,
          side: payload.side,
          quantity: payload.quantity,
          accountType: payload.accountType,
        })
        .then(async (tx) => {
          setTransactions((prev) => [tx, ...prev]);
          const [updatedHoldings, updatedSummary] = await Promise.all([
            kestrelApi.listHoldings(100),
            kestrelApi.getPortfolioSummary().catch(() => null),
          ]);
          setHoldings(updatedHoldings);
          if (updatedSummary) setPortfolioSummary(updatedSummary);
          pushToast({
            title: `${tx.accountType} ${tx.side} executed`,
            description: `${tx.quantity} ${tx.symbol} @ ${tx.price}`,
            variant: 'success',
          });
        })
        .catch((err) => showApiError('Order rejected', err));
    },
    [pushToast, showApiError]
  );

  const saveScreenerPreset = useCallback(
    (preset: Omit<ScreenerPreset, 'id'>) => {
      kestrelApi
        .createScreenerPreset(preset)
        .then((created) => {
          setScreenerPresets((prev) => [created, ...prev]);
          pushToast({ title: 'Screener preset saved', description: created.name, variant: 'success' });
        })
        .catch((err) => showApiError('Could not save screener preset', err));
    },
    [pushToast, showApiError]
  );

  const deleteScreenerPreset = useCallback(
    (id: string) => {
      kestrelApi
        .deleteScreenerPreset(id)
        .then(() => {
          setScreenerPresets((prev) => prev.filter((p) => p.id !== id));
        })
        .catch((err) => showApiError('Could not delete screener preset', err));
    },
    [showApiError]
  );

  const updateSettings = useCallback(
    (partial: Partial<UserSettingsState>) => {
      const merged = { ...settings, ...partial };
      const payload: Partial<UserSettingsState> = {
        fullName: merged.fullName,
        roleTitle: merged.roleTitle,
        timezone: merged.timezone || 'UTC',
        baseCurrency: merged.baseCurrency || 'USD',
        defaultTimeframe: merged.defaultTimeframe || '1h',
        confirmOrderTicket: merged.confirmOrderTicket,
        liveTickSimulation: merged.liveTickSimulation,
        sessionTimeoutMins: Math.max(5, Math.min(1440, merged.sessionTimeoutMins || 60)),
        notifyInApp: merged.notifyInApp,
        notifyEmail: merged.notifyEmail,
        notifySound: merged.notifySound,
        notifySoundVolume: merged.notifySoundVolume ?? 70,
        notifyEconomicHigh: merged.notifyEconomicHigh,
        language: merged.language || 'English (US)',
      };
      if (partial.email && partial.email !== settings.email) {
        payload.email = partial.email;
      }
      kestrelApi
        .updateSettings(payload)
        .then((updated) => {
          setSettings(updated);
          pushToast({ title: 'Preferences updated', variant: 'success' });
        })
        .catch((err) => showApiError('Could not update settings', err));
    },
    [settings, pushToast, showApiError]
  );

  const toggleConnectedAccount = useCallback(
    (_id: string) => {
      pushToast({
        title: 'Broker connections are read-only',
        description: 'Live broker linking is not enabled in this paper-trading release.',
        variant: 'info',
      });
    },
    [pushToast]
  );

  const openCreateAlertModal = useCallback(
    (symbol?: string, prefill?: AlertModalPrefill) => {
      setAlertModalSymbol(symbol ?? selectedSymbol);
      setAlertModalPrefill(prefill ?? null);
    },
    [selectedSymbol]
  );

  const closeCreateAlertModal = useCallback(() => {
    setAlertModalSymbol(null);
    setAlertModalPrefill(null);
  }, []);

  const markNotificationsRead = useCallback(() => {
    setUnreadNotifications(0);
    kestrelApi.markAllNotificationsRead().catch(() => {});
  }, []);

  // Record strictly PlatformProvider's own React commits (never double-counting child chart commits)
  useEffect(() => {
    chartTelemetry.onPlatformProfilerRender();
  });

  const value = useMemo<PlatformContextValue>(
    () => ({
      authReady,
      isAuthenticated: Boolean(authUser),
      authUser,
      updateAuthUser,
      completeAuth,
      logout,
      theme,
      toggleTheme,
      setTheme,
      activeScreen,
      setActiveScreen,
      globalCategory,
      setGlobalCategory,
      instruments,
      selectedSymbol,
      setSelectedSymbol,
      openChart,
      openTechnicalAnalysis,
      timeframe,
      setTimeframe,
      wsConnected,
      subscribeCandleStream,
      subscribeCandleRefresh,
      subscribeTickStream,
      watchlists,
      activeWatchlistId,
      setActiveWatchlistId,
      createWatchlist,
      deleteWatchlist,
      addSymbolToWatchlist,
      removeSymbolFromWatchlist,
      alerts,
      createAlert,
      updateAlertPrice,
      cancelAlert,
      deleteAlert,
      reactivateAlert,
      news,
      newsStatus,
      newsFilterSymbol,
      setNewsFilterSymbol,
      openNewsForSymbol,
      economicEvents,
      refreshMarketData,
      refreshCalendar,
      holdings,
      transactions,
      portfolioSummary,
      depositPortfolioCash,
      addPortfolioTransaction,
      screenerPresets,
      saveScreenerPreset,
      deleteScreenerPreset,
      settings,
      updateSettings,
      toggleConnectedAccount,
      isSearchModalOpen,
      setIsSearchModalOpen,
      alertModalSymbol,
      alertModalPrefill,
      openCreateAlertModal,
      closeCreateAlertModal,
      toasts,
      pushToast,
      dismissToast,
      unreadNotifications,
      notifications,
      refreshNotifications,
      markNotificationsRead,
      audioUnlockState,
      unlockAlertAudio,
      testAlertSound,
      pineScripts,
      upsertPineScript,
      togglePineScriptVisibility,
      updatePineScriptInputs,
      duplicatePineScript,
      reorderPineScript,
      removePineScript,
      pineEditorRequest,
      openPineScriptInEditor,
    }),
    [
      authReady,
      authUser,
      updateAuthUser,
      completeAuth,
      logout,
      theme,
      toggleTheme,
      setTheme,
      activeScreen,
      globalCategory,
      instruments,
      selectedSymbol,
      openChart,
      openTechnicalAnalysis,
      timeframe,
      wsConnected,
      subscribeCandleStream,
      subscribeCandleRefresh,
      subscribeTickStream,
      watchlists,
      activeWatchlistId,
      createWatchlist,
      deleteWatchlist,
      addSymbolToWatchlist,
      removeSymbolFromWatchlist,
      alerts,
      createAlert,
      updateAlertPrice,
      cancelAlert,
      deleteAlert,
      reactivateAlert,
      news,
      newsStatus,
      newsFilterSymbol,
      setNewsFilterSymbol,
      openNewsForSymbol,
      economicEvents,
      refreshMarketData,
      refreshCalendar,
      holdings,
      transactions,
      portfolioSummary,
      depositPortfolioCash,
      addPortfolioTransaction,
      screenerPresets,
      saveScreenerPreset,
      deleteScreenerPreset,
      settings,
      updateSettings,
      toggleConnectedAccount,
      isSearchModalOpen,
      alertModalSymbol,
      alertModalPrefill,
      openCreateAlertModal,
      closeCreateAlertModal,
      toasts,
      pushToast,
      dismissToast,
      unreadNotifications,
      notifications,
      refreshNotifications,
      markNotificationsRead,
      audioUnlockState,
      unlockAlertAudio,
      testAlertSound,
      pineScripts,
      upsertPineScript,
      togglePineScriptVisibility,
      updatePineScriptInputs,
      duplicatePineScript,
      reorderPineScript,
      removePineScript,
      pineEditorRequest,
      openPineScriptInEditor,
    ]
  );

  return <PlatformContext.Provider value={value}>{children}</PlatformContext.Provider>;
}

export function usePlatform() {
  const ctx = useContext(PlatformContext);
  if (!ctx) throw new Error('usePlatform must be used within PlatformProvider');
  return ctx;
}
