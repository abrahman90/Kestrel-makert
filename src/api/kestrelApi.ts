import {
  AlertCondition,
  BackendChartDrawingDto,
  Candle,
  ChartDrawing,
  ChartLayoutData,
  ChartLayoutDto,
  ChartLayoutSummaryDto,
  CreatedLayoutShareDto,
  DrawingTemplate,
  EconomicEvent,
  Instrument,
  LayoutShareDto,
  NewsArticle,
  NewsProviderStatus,
  PortfolioHolding,
  PortfolioTransaction,
  PriceAlert,
  ScreenerPreset,
  SharedLayoutSnapshotDto,
  Timeframe,
  UserSettingsState,
  WatchlistGroup,
} from '../types/market';
import {
  chartTelemetry,
  normalizeBackfillStatus,
  normalizeCacheHeader,
} from '../utils/chartTelemetry';

const API_BASE = ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE_URL ||
  'http://localhost:8080/api/v1'
).trim().replace(/\/+$/, '');

const WS_BASE = ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_WS_BASE_URL ||
  'ws://localhost:8080/ws/market'
).trim().replace(/\/+$/, '');

const REFRESH_TOKEN_STORAGE_KEY = 'kestrel_refresh_token';

export interface AuthUserDto {
  id: string;
  email: string;
  fullName: string;
  roleTitle?: string;
  role: string;
  createdAt: string;
  avatarUrl?: string | null;
  avatarVersion?: number;
  accountStatus?: string;
  emailVerified?: boolean;
  planTier?: 'FREE' | 'PRO' | string;
  maxHistoryBars?: number;
}

export interface RegistrationPendingResponse {
  status: string;
  email: string;
  message: string;
  expiresInSeconds: number;
  resendCooldownSeconds: number;
  accessToken?: string;
  refreshToken?: string;
  tokenType?: string;
  expiresIn?: number;
  user?: AuthUserDto;
}

export interface SendOtpResponse {
  sent: boolean;
  email: string;
  expiresInSeconds: number;
  resendCooldownSeconds: number;
  message: string;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  user: AuthUserDto;
}

export interface ApiErrorPayload {
  timestamp?: string;
  status?: number;
  code?: string;
  message?: string;
  details?: string[];
  correlationId?: string;
  currentVersion?: number;
}

export class KestrelApiError extends Error {
  status: number;
  code: string;
  details?: string[];
  currentVersion?: number;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: string[],
    currentVersion?: number
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.currentVersion = currentVersion;
  }
}

export interface PortfolioSummaryDto {
  accountType: 'Simulated' | 'Real' | null;
  cashUsd: number;
  marketValueUsd: number;
  totalEquityUsd: number;
  unrealizedPnlUsd: number;
  realizedPnlUsd: number;
  totalFeesUsd: number;
}

export interface ScreenerRunPayload {
  category?: string;
  minChangePct?: string;
  maxChangePct?: string;
  minRsi?: string;
  maxRsi?: string;
  maFilter?: string;
  minPrice?: string;
  maxPrice?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  size?: number;
}

export interface PageResponse<T> {
  items: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

export interface AdminUserDto {
  id: string;
  email: string;
  fullName: string;
  roleTitle?: string;
  role: 'USER' | 'ADMIN' | string;
  enabled: boolean;
  createdAt: string;
  avatarUrl?: string | null;
  avatarVersion: number;
}

export interface AdminSymbolDto {
  id: number;
  symbol: string;
  name: string;
  exchange: string;
  assetClass: 'Indices' | 'Forex' | 'Crypto' | 'Stocks' | 'Commodities';
  sector: string;
  priceScale: number;
  active: boolean;
}

export interface AdminSystemTemplateDto {
  id: string;
  name: string;
  tool: string;
  category: string;
  isSystemDefault: boolean;
  isDefaultForTool: boolean;
  createdAt: string;
  updatedAt: string;
  config: DrawingTemplate['config'];
}

export interface AdminStatsDto {
  totalUsers: number;
  enabledUsers: number;
  enabledAdmins: number;
  totalSymbols: number;
  activeSymbols: number;
  activeAlerts: number;
  notificationsByStatus: Record<string, number>;
  emailNotificationsByStatus?: Record<string, number>;
  approxCandlesByTimeframe: Record<string, number>;
  activeWebSocketConnections: number;
  lastTickTimeByProvider: Record<string, string>;
  kafkaConsumerLag: number | null;
  kafkaLagByGroup?: Array<{
    groupId: string;
    state: string;
    totalLag: number;
    maxPartitionLag: number;
    hotTopic: string | null;
    hotPartition: number | null;
    hotPartitionSharePct: number;
    partitions: Array<{
      topic: string;
      partition: number;
      currentOffset: number;
      endOffset: number;
      lag: number;
    }>;
  }>;
  newsProviderState: string;
  lastNewsSyncAt: string | null;
  news: {
    provider: string;
    state: string;
    lastSyncAt: string | null;
    itemCount: number;
    articlesByCategory: Record<string, number>;
    budgetMinuteRemaining: number;
    budgetDayRemaining: number;
  } | null;
}

export interface AdminCandleHistorySeriesDto {
  symbol: string;
  timeframe: string;
  storedBars: number;
  targetBars: number;
  providerDepthBars: number;
  provider: string;
  status: string;
  oldestOpenTime: string | null;
  newestOpenTime: string | null;
  lastError: string | null;
  updatedAt: string | null;
}

export interface AdminCandleHistoryDto {
  totalSeries: number;
  totalStoredBars: number;
  series: AdminCandleHistorySeriesDto[];
}

export interface CandlesResponseWithMeta {
  candles: Candle[];
  cacheHeader: 'HIT' | 'MISS' | 'NONE';
  backfillStatus: 'NONE' | 'PENDING' | 'REFRESHING';
  rawBackfillStatus?: 'NONE' | 'PENDING' | 'PARTIAL' | 'REFRESHING' | 'UNAVAILABLE';
  historyLimitReached?: boolean;
  historyLimitBars?: number;
  stale: boolean;
  dataSource?: string;
  quoteAgeSeconds?: number;
}

export interface CandleFetchOptions {
  from?: number;
  to?: number;
  before?: number;
  limit?: number;
  format?: 'full' | 'compact';
  signal?: AbortSignal;
}

export interface NotificationItemDto {
  id: string;
  alertId: string | null;
  channel: 'IN_APP' | 'EMAIL' | 'WEBHOOK' | 'PUSH' | string;
  message: string;
  deliveryStatus: 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED' | string;
  failureReason: string | null;
  sentAt: string;
  readAt: string | null;
  read: boolean;
}

export interface TestEmailResponseDto {
  status: 'SENT' | 'SKIPPED' | 'FAILED' | 'PENDING' | string;
  message: string;
  recipient: string;
}

export interface AdminAuditLogDto {
  id: string;
  adminUserId: string;
  action: string;
  targetType: string;
  targetId: string;
  details: Record<string, unknown> | null;
  requestIp: string | null;
  createdAt: string;
}

export interface AdminChartAnalyticsKpiSummary {
  sampleCount: number;
  avgSampleRate: number | null;
  apiRequestCount: number;
  firstPaintP50Ms: number | null;
  firstPaintP95Ms: number | null;
  firstPaintP99Ms: number | null;
  firstCandlesP50Ms: number | null;
  firstCandlesP95Ms: number | null;
  firstCandlesP99Ms: number | null;
  apiDurationP50Ms: number | null;
  apiDurationP95Ms: number | null;
  apiDurationP99Ms: number | null;
  coldStartRefreshP50Ms: number | null;
  coldStartRefreshP95Ms: number | null;
  cacheHitCount: number;
  cacheMissCount: number;
  cacheHitRatio: number | null;
  coldStartCount: number;
  coldStartRate: number | null;
  compactFormatShare: number | null;
  avgTransferBytes: number | null;
  avgDecodedBytes: number | null;
  reactCommitsPerSecP50: number | null;
  reactCommitsPerSecP95: number | null;
  platformCommitsPerSecP50: number | null;
  wsMsgsPerSecAvg: number | null;
  wsMsgsPerSecP95: number | null;
  avgWsSubscriptions: number | null;
  jsHeapMedianMb: number | null;
  jsHeapMaxMb: number | null;
  apiErrorCount: number;
  apiAbortedCount: number;
  wsReconnectCount: number;
  errorRate: number | null;
}

export interface AdminChartAnalyticsSeriesPoint {
  bucket: string;
  sampleCount: number;
  firstPaintP95Ms: number | null;
  firstCandlesP50Ms: number | null;
  firstCandlesP95Ms: number | null;
  apiDurationP95Ms: number | null;
  cacheHitRatio: number | null;
  errorRate: number | null;
}

export interface AdminChartAnalyticsPairBreakdown {
  symbol: string;
  timeframe: string;
  sampleCount: number;
  apiRequestCount: number;
  firstPaintP95Ms: number | null;
  firstCandlesP50Ms: number | null;
  firstCandlesP95Ms: number | null;
  apiDurationP95Ms: number | null;
  cacheHitRatio: number | null;
  coldStartRate: number | null;
  errorRate: number | null;
}

export interface AdminChartAnalyticsModeComparison {
  perfMode: 'baseline' | 'optimized' | string;
  summary: AdminChartAnalyticsKpiSummary;
}

export interface AdminChartAnalyticsBuildComparison {
  buildVersion: string;
  perfMode: 'baseline' | 'optimized' | string;
  summary: AdminChartAnalyticsKpiSummary;
}

export interface AdminChartAnalyticsDto {
  from: string;
  to: string;
  symbol: string | null;
  timeframe: string | null;
  perfMode: string | null;
  percentilesApproximate: boolean;
  summary: AdminChartAnalyticsKpiSummary;
  timeSeries: AdminChartAnalyticsSeriesPoint[];
  slowestPairs: AdminChartAnalyticsPairBreakdown[];
  byPerfMode: AdminChartAnalyticsModeComparison[];
  byBuildVersion: AdminChartAnalyticsBuildComparison[];
}

let accessTokenMemory: string | null = null;
let refreshInFlight: Promise<AuthResponse | null> | null = null;
let proactiveRefreshTimer: number | null = null;
let onSessionExpiredCallback: (() => void) | null = null;
const avatarBlobCache = new Map<string, string>();
const avatarPendingFetches = new Map<string, Promise<string | null>>();

function cancelProactiveRefresh() {
  if (proactiveRefreshTimer !== null) {
    window.clearTimeout(proactiveRefreshTimer);
    proactiveRefreshTimer = null;
  }
}

function scheduleProactiveRefresh(expiresInSeconds?: number) {
  cancelProactiveRefresh();
  if (typeof window === 'undefined' || typeof expiresInSeconds !== 'number' || expiresInSeconds <= 0) {
    return;
  }
  // Refresh silently 60s before expiry (or at 75% of TTL for short-lived tokens) so active sessions
  // never hit expired-JWT 401 errors.
  const leadSeconds = expiresInSeconds > 120 ? 60 : Math.max(5, Math.floor(expiresInSeconds * 0.25));
  const delayMs = Math.max(5_000, (expiresInSeconds - leadSeconds) * 1000);
  proactiveRefreshTimer = window.setTimeout(() => {
    proactiveRefreshTimer = null;
    if (getStoredRefreshToken()) {
      void refreshSession();
    }
  }, delayMs);
}

export function clearAvatarBlobCache() {
  for (const url of avatarBlobCache.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore revoke errors
    }
  }
  avatarBlobCache.clear();
  avatarPendingFetches.clear();
}

export function setOnSessionExpired(cb: (() => void) | null) {
  onSessionExpiredCallback = cb;
}

export function getAccessToken(): string | null {
  return accessTokenMemory;
}

chartTelemetry.setTokenGetter(getAccessToken);

export function getStoredRefreshToken(): string | null {
  try {
    return window.localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function storeAuthTokens(accessToken: string, refreshToken: string, expiresInSeconds?: number) {
  accessTokenMemory = accessToken ? accessToken.trim() : null;
  try {
    window.localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, refreshToken);
  } catch {
    // ignore storage errors
  }
  scheduleProactiveRefresh(expiresInSeconds);
}

export function clearAuthTokens() {
  cancelProactiveRefresh();
  accessTokenMemory = null;
  clearAvatarBlobCache();
  try {
    window.localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

async function parseError(res: Response): Promise<KestrelApiError> {
  try {
    const body = (await res.json()) as ApiErrorPayload;
    return new KestrelApiError(
      res.status,
      body.code || `HTTP_${res.status}`,
      body.message || res.statusText || 'Request failed',
      body.details,
      typeof body.currentVersion === 'number' ? body.currentVersion : undefined
    );
  } catch {
    return new KestrelApiError(res.status, `HTTP_${res.status}`, res.statusText || 'Request failed');
  }
}

export async function refreshSession(): Promise<AuthResponse | null> {
  const refreshToken = getStoredRefreshToken();
  if (!refreshToken) return null;

  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) {
        clearAuthTokens();
        return null;
      }
      const data = (await res.json()) as AuthResponse;
      storeAuthTokens(data.accessToken, data.refreshToken, data.expiresIn);
      return data;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

async function apiRequest<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean; retryOn401?: boolean } = {}
): Promise<T> {
  const { skipAuth = false, retryOn401 = true, headers, ...rest } = options;
  const reqHeaders = new Headers(headers);
  if (!reqHeaders.has('Content-Type') && rest.body !== undefined) {
    reqHeaders.set('Content-Type', 'application/json');
  }
  if (!skipAuth && accessTokenMemory) {
    reqHeaders.set('Authorization', `Bearer ${accessTokenMemory}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: reqHeaders,
  });

  if (res.status === 401 && !skipAuth && retryOn401) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return apiRequest<T>(path, { ...options, retryOn401: false });
    }
    clearAuthTokens();
    onSessionExpiredCallback?.();
  }

  if (!res.ok) {
    throw await parseError(res);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

async function apiRequestWithMeta<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean; retryOn401?: boolean } = {}
): Promise<{
  data: T;
  status: number;
  headers: Headers;
  durationMs: number;
  decodedSizeBytes: number;
  transferSizeBytes?: number;
}> {
  const { skipAuth = false, retryOn401 = true, headers, ...rest } = options;
  const reqHeaders = new Headers(headers);
  if (!reqHeaders.has('Content-Type') && rest.body !== undefined) {
    reqHeaders.set('Content-Type', 'application/json');
  }
  if (!skipAuth && accessTokenMemory) {
    reqHeaders.set('Authorization', `Bearer ${accessTokenMemory}`);
  }

  const fullUrl = `${API_BASE}${path}`;
  const startMs = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  const res = await fetch(fullUrl, {
    ...rest,
    headers: reqHeaders,
  });

  if (res.status === 401 && !skipAuth && retryOn401) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return apiRequestWithMeta<T>(path, { ...options, retryOn401: false });
    }
    clearAuthTokens();
    onSessionExpiredCallback?.();
  }

  if (!res.ok) {
    throw await parseError(res);
  }

  const text = res.status === 204 ? '' : await res.text();
  const endMs = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  const decodedSizeBytes =
    typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text).byteLength : text.length;

  let transferSizeBytes: number | undefined;
  try {
    if (typeof performance !== 'undefined' && typeof performance.getEntriesByName === 'function') {
      const entries = performance.getEntriesByName(fullUrl);
      const latest = entries.length > 0 ? (entries[entries.length - 1] as PerformanceResourceTiming) : null;
      if (latest && typeof latest.transferSize === 'number' && latest.transferSize > 0) {
        transferSizeBytes = latest.transferSize;
      }
    }
  } catch {
    // ignore Resource Timing lookup errors
  }

  return {
    data: (text ? JSON.parse(text) : undefined) as T,
    status: res.status,
    headers: res.headers,
    durationMs: Math.max(0, endMs - startMs),
    decodedSizeBytes,
    transferSizeBytes,
  };
}

export const kestrelApi = {
  // --- Auth ---
  async login(email: string, password: string): Promise<AuthResponse> {
    const data = await apiRequest<AuthResponse>('/auth/login', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify({ email, password }),
    });
    storeAuthTokens(data.accessToken, data.refreshToken, data.expiresIn);
    return data;
  },

  async register(payload: {
    email: string;
    password: string;
    confirmPassword: string;
    fullName: string;
    roleTitle?: string;
  }): Promise<RegistrationPendingResponse> {
    const data = await apiRequest<RegistrationPendingResponse>('/auth/register', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify(payload),
    });
    if (data.accessToken && data.refreshToken) {
      storeAuthTokens(data.accessToken, data.refreshToken, data.expiresIn);
    }
    return data;
  },

  async verifyRegistrationEmail(payload: {
    email: string;
    code: string;
  }): Promise<AuthResponse> {
    const data = await apiRequest<AuthResponse>('/auth/registration/verify', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify(payload),
    });
    storeAuthTokens(data.accessToken, data.refreshToken, data.expiresIn);
    return data;
  },

  resendRegistrationCode(email: string): Promise<SendOtpResponse> {
    return apiRequest<SendOtpResponse>('/auth/registration/resend', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify({ email }),
    });
  },

  changePendingRegistrationEmail(payload: {
    currentEmail: string;
    newEmail: string;
    password: string;
  }): Promise<RegistrationPendingResponse> {
    return apiRequest<RegistrationPendingResponse>('/auth/registration/change-email', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify(payload),
    });
  },

  sendEmailLoginCode(email: string): Promise<SendOtpResponse> {
    return apiRequest<SendOtpResponse>('/auth/email-code/send', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify({ email }),
    });
  },

  async verifyEmailLoginCode(payload: {
    email: string;
    code: string;
  }): Promise<AuthResponse> {
    const data = await apiRequest<AuthResponse>('/auth/email-code/verify', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify(payload),
    });
    storeAuthTokens(data.accessToken, data.refreshToken, data.expiresIn);
    return data;
  },

  forgotPassword(email: string): Promise<SendOtpResponse> {
    return apiRequest<SendOtpResponse>('/auth/forgot-password', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify({ email }),
    });
  },

  resetPassword(payload: {
    email: string;
    code: string;
    newPassword: string;
    confirmPassword: string;
  }): Promise<{ reset: boolean; message: string }> {
    return apiRequest<{ reset: boolean; message: string }>('/auth/reset-password', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify(payload),
    });
  },

  async loginWithGoogle(idToken: string): Promise<AuthResponse> {
    const data = await apiRequest<AuthResponse>('/auth/google', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify({ idToken }),
    });
    storeAuthTokens(data.accessToken, data.refreshToken, data.expiresIn);
    return data;
  },

  async logout(): Promise<void> {
    const refreshToken = getStoredRefreshToken();
    clearAuthTokens();
    if (refreshToken) {
      try {
        await apiRequest<void>('/auth/logout', {
          method: 'POST',
          skipAuth: true,
          body: JSON.stringify({ refreshToken }),
        });
      } catch {
        // ignore logout transport errors
      }
    }
  },

  // --- Users & Settings ---
  getMe(): Promise<AuthUserDto> {
    return apiRequest<AuthUserDto>('/users/me');
  },

  uploadMyAvatar(
    file: Blob,
    onProgress?: (percent: number) => void
  ): Promise<AuthUserDto> {
    const attemptUpload = (retryOn401: boolean): Promise<AuthUserDto> =>
      new Promise((resolve, reject) => {
        const formData = new FormData();
        formData.append('file', file, 'avatar.png');

        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${API_BASE}/users/me/avatar`);
        if (accessTokenMemory) {
          xhr.setRequestHeader('Authorization', `Bearer ${accessTokenMemory}`);
        }

        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && onProgress) {
            const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
            onProgress(pct);
          }
        };

        xhr.onload = async () => {
          if (xhr.status === 401 && retryOn401) {
            const refreshed = await refreshSession();
            if (refreshed) {
              attemptUpload(false).then(resolve, reject);
              return;
            }
            clearAuthTokens();
            onSessionExpiredCallback?.();
          }

          if (xhr.status >= 200 && xhr.status < 300) {
            onProgress?.(100);
            try {
              const parsed = JSON.parse(xhr.responseText) as AuthUserDto;
              resolve(parsed);
            } catch {
              reject(new KestrelApiError(xhr.status, 'INVALID_RESPONSE', 'Invalid server response'));
            }
            return;
          }

          try {
            const body = JSON.parse(xhr.responseText) as ApiErrorPayload;
            reject(
              new KestrelApiError(
                xhr.status,
                body.code || `HTTP_${xhr.status}`,
                body.message || xhr.statusText || 'Avatar upload failed',
                body.details
              )
            );
          } catch {
            reject(
              new KestrelApiError(
                xhr.status,
                `HTTP_${xhr.status}`,
                xhr.statusText || 'Avatar upload failed'
              )
            );
          }
        };

        xhr.onerror = () => {
          reject(new KestrelApiError(0, 'NETWORK_ERROR', 'Network error while uploading avatar'));
        };

        xhr.send(formData);
      });

    return attemptUpload(true);
  },

  deleteMyAvatar(): Promise<void> {
    return apiRequest<void>('/users/me/avatar', { method: 'DELETE' });
  },

  fetchUserAvatarBlobUrl(userId: string, avatarVersion?: number): Promise<string | null> {
    const cacheKey = `${userId}:${avatarVersion ?? 0}`;
    const existing = avatarBlobCache.get(cacheKey);
    if (existing) {
      return Promise.resolve(existing);
    }
    const inflight = avatarPendingFetches.get(cacheKey);
    if (inflight) {
      return inflight;
    }

    const runFetch = async (retryOn401: boolean): Promise<string | null> => {
      const headers = new Headers();
      if (accessTokenMemory) {
        headers.set('Authorization', `Bearer ${accessTokenMemory}`);
      }
      const v = avatarVersion ?? 0;
      const res = await fetch(
        `${API_BASE}/users/${encodeURIComponent(userId)}/avatar?v=${encodeURIComponent(String(v))}`,
        { headers }
      );
      if (res.status === 401 && retryOn401) {
        const refreshed = await refreshSession();
        if (refreshed) {
          return runFetch(false);
        }
        return null;
      }
      if (res.status === 404 || !res.ok) {
        return null;
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      // Evict older cached versions for this userId
      for (const [k, oldUrl] of avatarBlobCache.entries()) {
        if (k.startsWith(`${userId}:`) && k !== cacheKey) {
          try {
            URL.revokeObjectURL(oldUrl);
          } catch {
            // ignore
          }
          avatarBlobCache.delete(k);
        }
      }
      avatarBlobCache.set(cacheKey, objUrl);
      return objUrl;
    };

    const promise = runFetch(true)
      .catch(() => null)
      .finally(() => {
        avatarPendingFetches.delete(cacheKey);
      });

    avatarPendingFetches.set(cacheKey, promise);
    return promise;
  },

  getSettings(): Promise<UserSettingsState> {
    return apiRequest<UserSettingsState>('/users/me/settings');
  },

  updateSettings(payload: Partial<UserSettingsState>): Promise<UserSettingsState> {
    return apiRequest<UserSettingsState>('/users/me/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  // --- Market Data & Charts ---
  listSymbols(category?: string, q?: string): Promise<Instrument[]> {
    const params = new URLSearchParams();
    if (category && category !== 'All') params.set('category', category);
    if (q) params.set('q', q);
    const qs = params.toString();
    return apiRequest<Instrument[]>(`/symbols${qs ? `?${qs}` : ''}`);
  },

  getQuotes(symbols: string[]): Promise<Instrument[]> {
    return apiRequest<Instrument[]>(`/quotes?symbols=${encodeURIComponent(symbols.join(','))}`);
  },

  async getCandlesWithMeta(
    symbol: string,
    timeframe: Timeframe,
    limitOrOpts: number | CandleFetchOptions = 500
  ): Promise<CandlesResponseWithMeta> {
    const opts: CandleFetchOptions =
      typeof limitOrOpts === 'number' ? { limit: limitOrOpts } : limitOrOpts;
    const format = opts.format ?? 'compact';
    const params = new URLSearchParams({
      symbol,
      timeframe,
      limit: String(opts.limit ?? 500),
    });
    if (opts.from !== undefined) params.set('from', String(Math.floor(opts.from)));
    if (opts.to !== undefined) params.set('to', String(Math.floor(opts.to)));
    if (opts.before !== undefined) params.set('before', String(Math.floor(opts.before)));
    if (format === 'compact') params.set('format', 'compact');

    try {
      const meta = await apiRequestWithMeta<Array<Candle | [number, number, number, number, number, number]>>(
        `/candles?${params.toString()}`,
        opts.signal ? { signal: opts.signal } : {}
      );
      const raw = meta.data;
      const cacheHeader = normalizeCacheHeader(meta.headers.get('X-Kestrel-Cache'));
      const rawBackfillHeader = (meta.headers.get('X-Kestrel-Backfill-Status') || 'NONE')
        .trim()
        .toUpperCase();
      const rawBackfillStatus: CandlesResponseWithMeta['rawBackfillStatus'] =
        rawBackfillHeader === 'PENDING' ||
        rawBackfillHeader === 'PARTIAL' ||
        rawBackfillHeader === 'REFRESHING' ||
        rawBackfillHeader === 'UNAVAILABLE'
          ? rawBackfillHeader
          : 'NONE';
      const backfillStatus = normalizeBackfillStatus(
        rawBackfillStatus === 'PARTIAL' ? 'REFRESHING' : rawBackfillHeader
      );
      const historyLimitReached =
        meta.headers.get('X-Kestrel-History-Limit')?.trim().toLowerCase() === 'reached';
      const rawLimitBars = meta.headers.get('X-Kestrel-History-Limit-Bars');
      const historyLimitBars =
        rawLimitBars !== null && Number.isFinite(Number(rawLimitBars)) && Number(rawLimitBars) > 0
          ? Number(rawLimitBars)
          : undefined;
      const dataSourceHeader = meta.headers.get('X-Kestrel-Data-Source') || undefined;
      const staleHeader =
        meta.headers.get('X-Kestrel-Data-Stale')?.toLowerCase() === 'true' ||
        meta.headers.get('X-Kestrel-Stale')?.toLowerCase() === 'true';
      const rawAge = meta.headers.get('X-Kestrel-Quote-Age-Seconds');
      const quoteAgeSeconds =
        rawAge !== null && Number.isFinite(Number(rawAge)) ? Number(rawAge) : undefined;

      let candles: Candle[];
      if (!Array.isArray(raw) || raw.length === 0) {
        candles = [];
      } else if (Array.isArray(raw[0])) {
        candles = (raw as [number, number, number, number, number, number][]).map((row) => ({
          time: row[0],
          open: row[1],
          high: row[2],
          low: row[3],
          close: row[4],
          volume: row[5],
          ...(dataSourceHeader ? { dataSource: dataSourceHeader } : {}),
          ...(quoteAgeSeconds !== undefined ? { quoteAgeSeconds } : {}),
        }));
      } else {
        candles = raw as Candle[];
      }

      const lastCandle = candles.length > 0 ? candles[candles.length - 1] : null;
      const stale =
        staleHeader ||
        Boolean(dataSourceHeader?.toLowerCase().includes('stale')) ||
        Boolean(lastCandle?.dataSource?.toLowerCase().includes('stale'));

      // Only record latest-window (first-load) calls into Candles API / Cache Hit Ratio telemetry;
      // background `before`-cursor pagination pages intentionally bypass the latest-500 Redis cache.
      if (opts.before === undefined) {
        chartTelemetry.recordCandlesApi({
          symbol,
          timeframe,
          format,
          durationMs: meta.durationMs,
          httpStatus: meta.status,
          cacheHeader,
          backfillStatus,
          candleCount: candles.length,
          transferSizeBytes: meta.transferSizeBytes,
          decodedSizeBytes: meta.decodedSizeBytes,
        });
      }

      return {
        candles,
        cacheHeader,
        backfillStatus,
        rawBackfillStatus,
        historyLimitReached,
        historyLimitBars,
        stale,
        dataSource: dataSourceHeader ?? lastCandle?.dataSource,
        quoteAgeSeconds: quoteAgeSeconds ?? (lastCandle?.quoteAgeSeconds ?? undefined),
      };
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        chartTelemetry.recordError('candle_request_aborted', { symbol, timeframe });
      } else {
        const status = err instanceof KestrelApiError ? err.status : undefined;
        chartTelemetry.recordError('candle_request_failed', { symbol, timeframe, httpStatus: status });
      }
      throw err;
    }
  },

  async getCandles(
    symbol: string,
    timeframe: Timeframe,
    limitOrOpts: number | CandleFetchOptions = 500
  ): Promise<Candle[]> {
    const res = await this.getCandlesWithMeta(symbol, timeframe, limitOrOpts);
    return res.candles;
  },

  // --- WebSocket Ticket ---
  async issueWsTicket(): Promise<{ ticket: string; wsUrl: string; expiresInSeconds: number }> {
    const data = await apiRequest<{ ticket: string; expiresInSeconds: number; wsPath: string }>('/ws/ticket', {
      method: 'POST',
    });
    return {
      ticket: data.ticket,
      expiresInSeconds: data.expiresInSeconds,
      wsUrl: `${WS_BASE}?ticket=${encodeURIComponent(data.ticket)}`,
    };
  },

  // --- Watchlists ---
  listWatchlists(): Promise<WatchlistGroup[]> {
    return apiRequest<WatchlistGroup[]>('/watchlists');
  },

  createWatchlist(name: string, symbols: string[] = []): Promise<WatchlistGroup> {
    return apiRequest<WatchlistGroup>('/watchlists', {
      method: 'POST',
      body: JSON.stringify({ name, symbols }),
    });
  },

  deleteWatchlist(id: string): Promise<void> {
    return apiRequest<void>(`/watchlists/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  replaceWatchlistItems(id: string, symbols: string[]): Promise<WatchlistGroup> {
    return apiRequest<WatchlistGroup>(`/watchlists/${encodeURIComponent(id)}/items`, {
      method: 'PUT',
      body: JSON.stringify({ symbols }),
    });
  },

  // --- Drawings & Templates ---
  listDrawings(symbol: string, layoutId?: string): Promise<BackendChartDrawingDto[]> {
    const params = new URLSearchParams({ symbol });
    if (layoutId) params.set('layoutId', layoutId);
    return apiRequest(`/drawings?${params.toString()}`);
  },

  createDrawing(payload: Record<string, unknown>): Promise<BackendChartDrawingDto> {
    return apiRequest('/drawings', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateDrawing(
    id: string,
    payload: Record<string, unknown>,
    version?: number
  ): Promise<BackendChartDrawingDto> {
    const headers: Record<string, string> = {};
    if (version !== undefined) {
      headers['If-Match'] = `"${version}"`;
    }
    return apiRequest(`/drawings/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ ...payload, version }),
    });
  },

  deleteDrawing(id: string): Promise<void> {
    return apiRequest<void>(`/drawings/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  bulkDrawings(payload: {
    creates?: Record<string, unknown>[];
    updates?: Record<string, unknown>[];
    deletes?: string[];
    layoutId?: string;
  }): Promise<{ created: ChartDrawing[]; updated: ChartDrawing[]; deletedIds: string[] }> {
    return apiRequest('/drawings/bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // --- Chart Layouts & Share Links ---
  listLayouts(): Promise<ChartLayoutSummaryDto[]> {
    return apiRequest<ChartLayoutSummaryDto[]>('/layouts');
  },

  getLayout(id: string): Promise<ChartLayoutDto> {
    return apiRequest<ChartLayoutDto>(`/layouts/${encodeURIComponent(id)}`);
  },

  createLayout(payload: {
    name: string;
    data: ChartLayoutData;
    autoSave?: boolean;
  }): Promise<ChartLayoutDto> {
    return apiRequest<ChartLayoutDto>('/layouts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateLayout(
    id: string,
    payload: {
      name?: string;
      data?: ChartLayoutData;
      autoSave?: boolean;
    },
    version: number
  ): Promise<ChartLayoutDto> {
    return apiRequest<ChartLayoutDto>(`/layouts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: {
        'If-Match': `"${version}"`,
      },
      body: JSON.stringify({ ...payload, version }),
    });
  },

  copyLayout(id: string, name?: string): Promise<ChartLayoutDto> {
    return apiRequest<ChartLayoutDto>(`/layouts/${encodeURIComponent(id)}/copy`, {
      method: 'POST',
      body: JSON.stringify(name ? { name } : {}),
    });
  },

  deleteLayout(id: string): Promise<void> {
    return apiRequest<void>(`/layouts/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  getLastOpenedLayout(): Promise<{ layoutId: string }> {
    return apiRequest<{ layoutId: string }>('/layouts/last-opened');
  },

  setLastOpenedLayout(layoutId: string): Promise<{ layoutId: string }> {
    return apiRequest<{ layoutId: string }>('/layouts/last-opened', {
      method: 'PUT',
      body: JSON.stringify({ layoutId }),
    });
  },

  createLayoutShare(
    id: string,
    payload: { expiresAt?: string | null; snapshot?: boolean } = {}
  ): Promise<CreatedLayoutShareDto> {
    return apiRequest<CreatedLayoutShareDto>(`/layouts/${encodeURIComponent(id)}/shares`, {
      method: 'POST',
      body: JSON.stringify({
        expiresAt: payload.expiresAt ?? null,
        snapshot: Boolean(payload.snapshot),
      }),
    });
  },

  listLayoutShares(id: string): Promise<LayoutShareDto[]> {
    return apiRequest<LayoutShareDto[]>(`/layouts/${encodeURIComponent(id)}/shares`);
  },

  revokeLayoutShare(id: string, shareId: string): Promise<void> {
    return apiRequest<void>(
      `/layouts/${encodeURIComponent(id)}/shares/${encodeURIComponent(shareId)}`,
      { method: 'DELETE' }
    );
  },

  getSharedLayout(token: string): Promise<SharedLayoutSnapshotDto> {
    return apiRequest<SharedLayoutSnapshotDto>(`/shared/layouts/${encodeURIComponent(token)}`, {
      skipAuth: true,
    });
  },

  getSharedLayoutQuotes(token: string): Promise<Instrument[]> {
    return apiRequest<Instrument[]>(`/shared/layouts/${encodeURIComponent(token)}/quotes`, {
      skipAuth: true,
    });
  },

  getSharedLayoutCandles(
    token: string,
    symbol: string,
    timeframe: Timeframe,
    limitOrOpts: number | { from?: number; to?: number; limit?: number } = 300
  ): Promise<Candle[]> {
    const opts = typeof limitOrOpts === 'number' ? { limit: limitOrOpts } : limitOrOpts;
    const params = new URLSearchParams({
      symbol,
      timeframe,
      limit: String(opts.limit ?? 300),
    });
    if (opts.from !== undefined) params.set('from', String(Math.floor(opts.from)));
    if (opts.to !== undefined) params.set('to', String(Math.floor(opts.to)));
    return apiRequest<Candle[]>(
      `/shared/layouts/${encodeURIComponent(token)}/candles?${params.toString()}`,
      { skipAuth: true }
    );
  },

  saveCopyFromShare(token: string, name?: string): Promise<ChartLayoutDto> {
    return apiRequest<ChartLayoutDto>(`/shared/layouts/${encodeURIComponent(token)}/save-copy`, {
      method: 'POST',
      body: JSON.stringify(name ? { name } : {}),
    });
  },

  listDrawingTemplates(tool?: string): Promise<DrawingTemplate[]> {
    const qs = tool ? `?tool=${encodeURIComponent(tool)}` : '';
    return apiRequest<DrawingTemplate[]>(`/drawing-templates${qs}`);
  },

  createDrawingTemplate(payload: {
    name: string;
    tool: string;
    config: DrawingTemplate['config'];
  }): Promise<DrawingTemplate> {
    return apiRequest<DrawingTemplate>('/drawing-templates', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateDrawingTemplate(
    id: string,
    payload: { name?: string; config?: DrawingTemplate['config'] }
  ): Promise<DrawingTemplate> {
    return apiRequest<DrawingTemplate>(`/drawing-templates/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteDrawingTemplate(id: string): Promise<void> {
    return apiRequest<void>(`/drawing-templates/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  setDefaultDrawingTemplate(id: string): Promise<DrawingTemplate> {
    return apiRequest<DrawingTemplate>(`/drawing-templates/${encodeURIComponent(id)}/set-default`, {
      method: 'POST',
    });
  },

  // --- Alerts & Notifications ---
  listAlerts(status?: string, options?: { evaluate?: boolean }): Promise<PriceAlert[]> {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (options?.evaluate) params.set('evaluate', '1');
    const qs = params.toString();
    return apiRequest<PriceAlert[]>(`/alerts${qs ? `?${qs}` : ''}`);
  },

  createAlert(payload: {
    symbol: string;
    condition: AlertCondition;
    targetPrice: number;
    notificationMethod: ('In-App' | 'Email' | 'Webhook')[];
    expiresAt: string;
    note?: string;
  }): Promise<PriceAlert> {
    return apiRequest<PriceAlert>('/alerts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateAlert(
    id: string,
    payload: {
      condition?: AlertCondition;
      targetPrice?: number;
      notificationMethod?: ('In-App' | 'Email' | 'Webhook')[];
      expiresAt?: string;
      note?: string;
    },
    version?: number
  ): Promise<PriceAlert> {
    const headers: Record<string, string> = {};
    if (version !== undefined) {
      headers['If-Match'] = `"${version}"`;
    }
    return apiRequest<PriceAlert>(`/alerts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ ...payload, version }),
    });
  },

  cancelAlert(id: string): Promise<PriceAlert> {
    return apiRequest<PriceAlert>(`/alerts/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
    });
  },

  deleteAlert(id: string): Promise<void> {
    return apiRequest<void>(`/alerts/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  reactivateAlert(id: string, expiresAt?: string): Promise<PriceAlert> {
    const nextExpiry = expiresAt || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    return apiRequest<PriceAlert>(`/alerts/${encodeURIComponent(id)}/reactivate`, {
      method: 'POST',
      body: JSON.stringify({ expiresAt: nextExpiry }),
    });
  },

  getUnreadNotificationCount(): Promise<{ unreadCount: number }> {
    return apiRequest<{ unreadCount: number }>('/notifications/unread-count');
  },

  listNotifications(params: { unread?: boolean; page?: number; size?: number } = {}): Promise<PageResponse<NotificationItemDto>> {
    const qs = new URLSearchParams();
    if (params.unread !== undefined) qs.set('unread', String(params.unread));
    qs.set('page', String(params.page ?? 0));
    qs.set('size', String(params.size ?? 30));
    return apiRequest<PageResponse<NotificationItemDto>>(`/notifications?${qs.toString()}`);
  },

  sendTestAlertEmail(): Promise<TestEmailResponseDto> {
    return apiRequest<TestEmailResponseDto>('/notifications/test-email', { method: 'POST' });
  },

  markAllNotificationsRead(): Promise<{ updatedCount: number }> {
    return apiRequest<{ updatedCount: number }>('/notifications/read-all', { method: 'POST' });
  },

  // --- News & Calendar ---
  async listNews(size = 50, category?: string, symbol?: string): Promise<NewsArticle[]> {
    const params = new URLSearchParams({ page: '0', size: String(size) });
    if (category && category !== 'All') params.set('category', category);
    if (symbol) params.set('symbol', symbol);
    const res = await apiRequest<PageResponse<NewsArticle>>(`/news?${params.toString()}`);
    return res.items;
  },

  getNewsStatus(): Promise<NewsProviderStatus> {
    return apiRequest<NewsProviderStatus>('/news/status');
  },

  async listCalendar(size = 50, from?: string, to?: string): Promise<EconomicEvent[]> {
    const params = new URLSearchParams({ page: '0', size: String(size) });
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const res = await apiRequest<PageResponse<EconomicEvent>>(`/calendar?${params.toString()}`);
    return res.items;
  },

  // --- Portfolio ---
  async listHoldings(size = 100): Promise<PortfolioHolding[]> {
    const res = await apiRequest<PageResponse<PortfolioHolding>>(`/portfolio/holdings?page=0&size=${size}`);
    return res.items;
  },

  async listTransactions(size = 100): Promise<PortfolioTransaction[]> {
    const res = await apiRequest<PageResponse<PortfolioTransaction>>(`/portfolio/transactions?page=0&size=${size}`);
    return res.items;
  },

  getPortfolioSummary(accountType?: 'Simulated' | 'Real'): Promise<PortfolioSummaryDto> {
    const qs = accountType ? `?accountType=${encodeURIComponent(accountType)}` : '';
    return apiRequest<PortfolioSummaryDto>(`/portfolio/summary${qs}`);
  },

  placeOrder(payload: {
    symbol: string;
    side: 'Buy' | 'Sell';
    quantity: number;
    accountType?: 'Simulated' | 'Real';
  }): Promise<PortfolioTransaction> {
    return apiRequest<PortfolioTransaction>('/portfolio/orders', {
      method: 'POST',
      headers: {
        'Idempotency-Key': `ord-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      },
      body: JSON.stringify({
        symbol: payload.symbol,
        side: payload.side,
        quantity: payload.quantity,
        accountType: payload.accountType || 'Simulated',
      }),
    });
  },

  depositCash(amount: number): Promise<PortfolioTransaction> {
    return apiRequest<PortfolioTransaction>('/portfolio/deposits', {
      method: 'POST',
      headers: {
        'Idempotency-Key': `dep-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      },
      body: JSON.stringify({ type: 'DEPOSIT', amount }),
    });
  },

  // --- Screener ---
  async runScreener(payload: ScreenerRunPayload): Promise<Instrument[]> {
    const res = await apiRequest<PageResponse<Instrument>>('/screener/run', {
      method: 'POST',
      body: JSON.stringify({
        category: payload.category || 'All',
        minChangePct: payload.minChangePct || '',
        maxChangePct: payload.maxChangePct || '',
        minRsi: payload.minRsi || '',
        maxRsi: payload.maxRsi || '',
        maFilter: payload.maFilter || 'All',
        minPrice: payload.minPrice || '',
        maxPrice: payload.maxPrice || '',
        sortBy: payload.sortBy || 'volume24h',
        sortDir: payload.sortDir || 'desc',
        page: payload.page ?? 0,
        size: payload.size ?? 100,
      }),
    });
    return res.items;
  },

  async listScreenerPresets(size = 50): Promise<ScreenerPreset[]> {
    const res = await apiRequest<PageResponse<ScreenerPreset>>(`/screener-presets?page=0&size=${size}`);
    return res.items;
  },

  createScreenerPreset(preset: Omit<ScreenerPreset, 'id'>): Promise<ScreenerPreset> {
    return apiRequest<ScreenerPreset>('/screener-presets', {
      method: 'POST',
      body: JSON.stringify(preset),
    });
  },

  deleteScreenerPreset(id: string): Promise<void> {
    return apiRequest<void>(`/screener-presets/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  // --- Admin Operations (ROLE_ADMIN) ---
  getAdminStats(): Promise<AdminStatsDto> {
    return apiRequest<AdminStatsDto>('/admin/stats');
  },

  getAdminCandleHistory(params: { symbol?: string; timeframe?: string } = {}): Promise<AdminCandleHistoryDto> {
    const qs = new URLSearchParams();
    if (params.symbol) qs.set('symbol', params.symbol);
    if (params.timeframe) qs.set('timeframe', params.timeframe);
    const query = qs.toString();
    return apiRequest<AdminCandleHistoryDto>(`/admin/candle-history${query ? `?${query}` : ''}`);
  },

  getAdminChartAnalytics(params: {
    from?: string;
    to?: string;
    symbol?: string;
    timeframe?: string;
    perfMode?: string;
  } = {}): Promise<AdminChartAnalyticsDto> {
    const qs = new URLSearchParams();
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    if (params.symbol) qs.set('symbol', params.symbol);
    if (params.timeframe) qs.set('timeframe', params.timeframe);
    if (params.perfMode) qs.set('perfMode', params.perfMode);
    const query = qs.toString();
    return apiRequest<AdminChartAnalyticsDto>(`/admin/chart-analytics${query ? `?${query}` : ''}`);
  },

  triggerAdminNewsSync(): Promise<{
    synced: boolean;
    fetched: number;
    inserted: number;
    providerState: string;
  }> {
    return apiRequest('/admin/news/sync', { method: 'POST' });
  },

  listAdminUsers(params: {
    q?: string;
    role?: string;
    enabled?: boolean;
    page?: number;
    size?: number;
  } = {}): Promise<PageResponse<AdminUserDto>> {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.role && params.role !== 'ALL') qs.set('role', params.role);
    if (params.enabled !== undefined) qs.set('enabled', String(params.enabled));
    qs.set('page', String(params.page ?? 0));
    qs.set('size', String(params.size ?? 20));
    return apiRequest<PageResponse<AdminUserDto>>(`/admin/users?${qs.toString()}`);
  },

  updateAdminUser(
    id: string,
    payload: { enabled?: boolean; role?: 'USER' | 'ADMIN' }
  ): Promise<AdminUserDto> {
    return apiRequest<AdminUserDto>(`/admin/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  listAdminSymbols(page = 0, size = 100): Promise<PageResponse<AdminSymbolDto>> {
    const qs = new URLSearchParams({ page: String(page), size: String(size) });
    return apiRequest<PageResponse<AdminSymbolDto>>(`/admin/symbols?${qs.toString()}`);
  },

  createAdminSymbol(payload: {
    symbol: string;
    name: string;
    exchange: string;
    assetClass: AdminSymbolDto['assetClass'];
    sector?: string;
    priceScale?: number;
  }): Promise<AdminSymbolDto> {
    return apiRequest<AdminSymbolDto>('/admin/symbols', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateAdminSymbol(
    id: number,
    payload: {
      name?: string;
      exchange?: string;
      assetClass?: AdminSymbolDto['assetClass'];
      sector?: string;
      priceScale?: number;
      active?: boolean;
    }
  ): Promise<AdminSymbolDto> {
    return apiRequest<AdminSymbolDto>(`/admin/symbols/${encodeURIComponent(String(id))}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  listAdminSystemTemplates(): Promise<AdminSystemTemplateDto[]> {
    return apiRequest<AdminSystemTemplateDto[]>('/admin/drawing-templates');
  },

  createAdminSystemTemplate(payload: {
    name: string;
    tool: string;
    config: DrawingTemplate['config'];
    isDefaultForTool?: boolean;
  }): Promise<AdminSystemTemplateDto> {
    return apiRequest<AdminSystemTemplateDto>('/admin/drawing-templates', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateAdminSystemTemplate(
    id: string,
    payload: {
      name?: string;
      config?: DrawingTemplate['config'];
      isDefaultForTool?: boolean;
    }
  ): Promise<AdminSystemTemplateDto> {
    return apiRequest<AdminSystemTemplateDto>(`/admin/drawing-templates/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteAdminSystemTemplate(id: string): Promise<void> {
    return apiRequest<void>(`/admin/drawing-templates/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  listAdminAuditLog(page = 0, size = 20): Promise<PageResponse<AdminAuditLogDto>> {
    const qs = new URLSearchParams({ page: String(page), size: String(size) });
    return apiRequest<PageResponse<AdminAuditLogDto>>(`/admin/audit-log?${qs.toString()}`);
  },
};
