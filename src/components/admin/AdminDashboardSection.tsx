import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Database,
  Newspaper,
  PieChart,
  Radio,
  RefreshCw,
  Users,
  Wifi,
} from 'lucide-react';
import {
  AdminCandleHistoryDto,
  AdminStatsDto,
  kestrelApi,
  KestrelApiError,
} from '../../api/kestrelApi';
import { usePlatform } from '../../context/PlatformContext';
import { Button, Panel } from '../ui/DesignSystem';
import { KestrelLoader } from '../ui/KestrelLoader';
import {
  DonutChart,
  DonutSegment,
  formatCompactNumber,
  HistogramBar,
  HorizontalBarItem,
  HorizontalHistogramBars,
  MiniProgressBar,
  StackedDistributionBar,
  VerticalHistogram,
} from './AdminAnalyticsCharts';
import { ChartPerformanceSection } from './ChartPerformanceSection';

const CANONICAL_TIMEFRAMES = [
  '1m',
  '2m',
  '3m',
  '5m',
  '10m',
  '15m',
  '30m',
  '45m',
  '1h',
  '2h',
  '3h',
  '4h',
  '1D',
  '1W',
  '1M',
  '3M',
  '6M',
  '12M',
] as const;

const CATEGORY_PALETTE = [
  '#2962FF',
  '#089981',
  '#F0B90B',
  '#06B6D4',
  '#AB47BC',
  '#F97316',
  '#EC4899',
  '#64748B',
];

function formatInstant(iso?: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function getTickRecency(iso?: string | null, referenceMs?: number | null): {
  label: string;
  dotColor: string;
  textClass: string;
} {
  if (!iso) {
    return { label: 'No ticks', dotColor: '#64748B', textClass: 'text-[var(--text-muted)]' };
  }
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) {
    return { label: 'Recorded', dotColor: '#64748B', textClass: 'text-[var(--text-muted)]' };
  }
  const nowMs = referenceMs ?? Date.now();
  const ageSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (ageSec < 5) {
    return { label: 'just now', dotColor: '#089981', textClass: 'text-[#089981]' };
  }
  if (ageSec < 60) {
    return { label: `${ageSec}s ago`, dotColor: '#089981', textClass: 'text-[#089981]' };
  }
  if (ageSec < 300) {
    return { label: `${Math.floor(ageSec / 60)}m ago`, dotColor: '#089981', textClass: 'text-[#089981]' };
  }
  if (ageSec < 3600) {
    return { label: `${Math.floor(ageSec / 60)}m ago`, dotColor: '#F0B90B', textClass: 'text-[#F0B90B]' };
  }
  const hours = Math.floor(ageSec / 3600);
  if (hours < 48) {
    return { label: `${hours}h ago`, dotColor: '#64748B', textClass: 'text-[var(--text-muted)]' };
  }
  return {
    label: `${Math.floor(hours / 24)}d ago`,
    dotColor: '#64748B',
    textClass: 'text-[var(--text-muted)]',
  };
}

function notificationStatusColor(status: string, idx: number): string {
  switch (status.toUpperCase()) {
    case 'SENT':
    case 'DELIVERED':
      return '#089981';
    case 'FAILED':
    case 'ERROR':
      return '#F23645';
    case 'PENDING':
    case 'QUEUED':
      return '#F0B90B';
    case 'SKIPPED':
      return '#64748B';
    default:
      return CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length];
  }
}

function backfillStatusColor(status: string): string {
  switch (status.toUpperCase()) {
    case 'COMPLETE':
      return '#089981';
    case 'RUNNING':
    case 'PARTIAL':
    case 'QUEUED':
      return '#2962FF';
    case 'EXHAUSTED':
      return '#F0B90B';
    case 'FAILED':
      return '#F23645';
    case 'OPT_IN_OFF':
      return '#AB47BC';
    default:
      return '#64748B';
  }
}

function providerColor(provider: string, idx: number): string {
  switch (provider.toLowerCase()) {
    case 'binance':
      return '#F0B90B';
    case 'twelvedata':
      return '#06B6D4';
    case 'biquote':
      return '#2962FF';
    case 'unknown':
      return '#64748B';
    default:
      return CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length];
  }
}

function timeframeBarColor(tf: string): string {
  if (tf.endsWith('m')) return '#2962FF';
  if (tf.endsWith('h')) return '#06B6D4';
  return '#089981';
}

export function AdminDashboardSection() {
  const { pushToast } = usePlatform();
  const [stats, setStats] = useState<AdminStatsDto | null>(null);
  const [candleHistory, setCandleHistory] = useState<AdminCandleHistoryDto | null>(null);
  const [historyFilter, setHistoryFilter] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncingNews, setSyncingNews] = useState(false);
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null);

  const loadStats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, history] = await Promise.all([
        kestrelApi.getAdminStats(),
        kestrelApi.getAdminCandleHistory().catch(() => null),
      ]);
      setStats(data);
      setLastFetchedAt(Date.now());
      if (history) {
        setCandleHistory(history);
      }
    } catch (err) {
      setError(err instanceof KestrelApiError ? err.message : 'Failed to load admin statistics');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const handleNewsSync = async () => {
    setSyncingNews(true);
    try {
      const res = await kestrelApi.triggerAdminNewsSync();
      pushToast({
        title: 'News sync completed',
        description: `Fetched ${res.fetched}, inserted ${res.inserted} (${res.providerState})`,
        variant: 'success',
      });
      await loadStats();
    } catch (err) {
      pushToast({
        title: 'News sync failed',
        description: err instanceof KestrelApiError ? err.message : 'Unable to trigger sync',
        variant: 'error',
      });
    } finally {
      setSyncingNews(false);
    }
  };

  // Analytical derivations (purely presentational over existing fetched data)
  const analytics = useMemo(() => {
    if (!stats) return null;

    const totalNotifications = Object.values(stats.notificationsByStatus || {}).reduce(
      (acc, n) => acc + Number(n || 0),
      0
    );

    const standardEnabledUsers = Math.max(0, stats.enabledUsers - stats.enabledAdmins);
    const disabledUsers = Math.max(0, stats.totalUsers - stats.enabledUsers);
    const userSegments: DonutSegment[] = [
      { key: 'regular', label: 'Enabled Users', value: standardEnabledUsers, color: '#2962FF' },
      { key: 'admins', label: 'Enabled Admins', value: stats.enabledAdmins, color: '#AB47BC' },
      { key: 'disabled', label: 'Disabled', value: disabledUsers, color: '#64748B' },
    ];

    const inactiveSymbols = Math.max(0, stats.totalSymbols - stats.activeSymbols);
    const symbolSegments: DonutSegment[] = [
      { key: 'active', label: 'Active', value: stats.activeSymbols, color: '#089981' },
      { key: 'inactive', label: 'Inactive', value: inactiveSymbols, color: '#475569' },
    ];

    const notificationSegments: DonutSegment[] = Object.entries(
      stats.notificationsByStatus || {}
    )
      .sort((a, b) => Number(b[1] || 0) - Number(a[1] || 0))
      .map(([status, count], idx) => ({
        key: status,
        label: status,
        value: Number(count || 0),
        color: notificationStatusColor(status, idx),
      }));

    const emailMap = stats.emailNotificationsByStatus || {};
    const emailSegments: DonutSegment[] = [
      { key: 'SENT', label: 'SENT', value: Number(emailMap.SENT ?? 0), color: '#089981' },
      { key: 'FAILED', label: 'FAILED', value: Number(emailMap.FAILED ?? 0), color: '#F23645' },
      { key: 'PENDING', label: 'PENDING', value: Number(emailMap.PENDING ?? 0), color: '#F0B90B' },
      { key: 'SKIPPED', label: 'SKIPPED', value: Number(emailMap.SKIPPED ?? 0), color: '#64748B' },
    ];
    const totalEmails = emailSegments.reduce((acc, s) => acc + s.value, 0);

    const newsCategories: DonutSegment[] = Object.entries(stats.news?.articlesByCategory || {})
      .sort((a, b) => Number(b[1] || 0) - Number(a[1] || 0))
      .map(([category, count], idx) => ({
        key: category,
        label: category.charAt(0).toUpperCase() + category.slice(1),
        value: Number(count || 0),
        color: CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length],
      }));
    const newsCategoryTotal = newsCategories.reduce((acc, s) => acc + s.value, 0);
    const newsTotalItems = stats.news?.itemCount ?? newsCategoryTotal;

    // Canonical timeframe ordering for Stored Candles Histogram
    const rawCandleMap = stats.approxCandlesByTimeframe || {};
    const orderedKeys: string[] = [];
    for (const tf of CANONICAL_TIMEFRAMES) {
      if (tf in rawCandleMap) orderedKeys.push(tf);
    }
    for (const key of Object.keys(rawCandleMap)) {
      if (!orderedKeys.includes(key)) orderedKeys.push(key);
    }
    const candleHistogramBars: HistogramBar[] = orderedKeys.map((tf) => ({
      key: tf,
      label: tf,
      value: Number(rawCandleMap[tf] || 0),
      color: timeframeBarColor(tf),
    }));
    const totalApproxCandles = candleHistogramBars.reduce((acc, b) => acc + b.value, 0);

    const kafkaGroups = stats.kafkaLagByGroup || [];
    const kafkaGroupHistogram: HorizontalBarItem[] = kafkaGroups.map((g) => {
      const hotSkew = g.totalLag > 100 && g.hotPartitionSharePct > 50;
      return {
        key: g.groupId,
        label: g.groupId,
        sublabel: g.state,
        value: g.totalLag,
        color: g.totalLag === 0 ? '#089981' : hotSkew ? '#F23645' : '#2962FF',
        rightLabel: `${g.totalLag.toLocaleString()} lag`,
      };
    });

    return {
      totalNotifications,
      userSegments,
      symbolSegments,
      notificationSegments,
      emailSegments,
      totalEmails,
      newsCategories,
      newsTotalItems,
      candleHistogramBars,
      totalApproxCandles,
      kafkaGroupHistogram,
    };
  }, [stats]);

  const backfillAnalytics = useMemo(() => {
    if (!candleHistory || candleHistory.series.length === 0) return null;

    const statusCounts = new Map<string, number>();
    const providerBars = new Map<string, { bars: number; series: number }>();
    let totalTargetBars = 0;

    for (const row of candleHistory.series) {
      statusCounts.set(row.status, (statusCounts.get(row.status) ?? 0) + 1);
      const provKey = row.provider || 'unknown';
      const existing = providerBars.get(provKey) ?? { bars: 0, series: 0 };
      existing.bars += row.storedBars;
      existing.series += 1;
      providerBars.set(provKey, existing);
      totalTargetBars += Math.max(0, row.targetBars);
    }

    const statusSegments: DonutSegment[] = Array.from(statusCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([status, count]) => ({
        key: status,
        label: status,
        value: count,
        color: backfillStatusColor(status),
      }));

    const providerHistogram: HorizontalBarItem[] = Array.from(providerBars.entries())
      .sort((a, b) => b[1].bars - a[1].bars)
      .map(([provider, info], idx) => ({
        key: provider,
        label: provider,
        sublabel: `${info.series} series`,
        value: info.bars,
        color: providerColor(provider, idx),
        rightLabel: `${info.bars.toLocaleString()} bars`,
      }));

    const coveragePct =
      totalTargetBars > 0
        ? Math.min(100, (candleHistory.totalStoredBars / totalTargetBars) * 100)
        : 0;

    return {
      statusSegments,
      providerHistogram,
      totalTargetBars,
      coveragePct,
    };
  }, [candleHistory]);

  if (loading && !stats) {
    return (
      <div className="relative min-h-[360px]">
        <KestrelLoader variant="overlay" size="md" label="Loading operational stats..." />
      </div>
    );
  }

  if (error && !stats) {
    return (
      <Panel className="p-6 text-center space-y-3">
        <AlertTriangle className="w-6 h-6 text-[#F23645] mx-auto" />
        <div className="text-sm font-semibold text-[var(--text-primary)]">
          Could not load admin dashboard
        </div>
        <p className="text-xs text-[var(--text-secondary)]">{error}</p>
        <Button type="button" onClick={() => void loadStats()}>
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </Button>
      </Panel>
    );
  }

  if (!stats || !analytics) return null;

  const tickEntries = Object.entries(stats.lastTickTimeByProvider || {});
  const enabledUsersPct =
    stats.totalUsers > 0 ? Math.round((stats.enabledUsers / stats.totalUsers) * 100) : 0;
  const activeSymbolsPct =
    stats.totalSymbols > 0 ? Math.round((stats.activeSymbols / stats.totalSymbols) * 100) : 0;
  const kafkaLagVal =
    stats.kafkaConsumerLag !== null && stats.kafkaConsumerLag !== undefined
      ? Math.round(stats.kafkaConsumerLag)
      : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[var(--text-primary)] tracking-tight">
            Operations Dashboard
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Live platform metrics from <span className="font-mono">/api/v1/admin/stats</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          {lastFetchedAt && (
            <span className="text-[11px] font-mono text-[var(--text-muted)] hidden sm:inline">
              Snapshot: {new Date(lastFetchedAt).toLocaleTimeString()}
            </span>
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={syncingNews}
            onClick={() => void handleNewsSync()}
          >
            <Newspaper className="w-3.5 h-3.5" />
            {syncingNews ? 'Syncing News…' : 'Sync News'}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={loading}
            onClick={() => void loadStats()}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div role="alert" className="text-xs text-[#F23645] bg-[#F23645]/10 border border-[#F23645]/30 rounded px-3 py-2">
          {error}
        </div>
      )}

      {/* Primary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <Panel className="p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>Users</span>
            <Users className="w-4 h-4 text-[#2962FF]" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <div className="text-2xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
              {stats.totalUsers.toLocaleString()}
            </div>
            <span className="text-[11px] font-mono text-[#089981] tabular-nums">
              {enabledUsersPct}% active
            </span>
          </div>
          <MiniProgressBar value={stats.enabledUsers} max={Math.max(stats.totalUsers, 1)} color="#2962FF" />
          <div className="text-[11px] text-[var(--text-muted)]">
            {stats.enabledUsers} enabled · {stats.enabledAdmins} admin{stats.enabledAdmins === 1 ? '' : 's'}
          </div>
        </Panel>

        <Panel className="p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>Active Alerts</span>
            <Bell className="w-4 h-4 text-[#F0B90B]" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <div className="text-2xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
              {stats.activeAlerts.toLocaleString()}
            </div>
            <span className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums">
              {activeSymbolsPct}% symbols live
            </span>
          </div>
          <MiniProgressBar value={stats.activeSymbols} max={Math.max(stats.totalSymbols, 1)} color="#F0B90B" />
          <div className="text-[11px] text-[var(--text-muted)]">
            {stats.activeSymbols} / {stats.totalSymbols} symbols active
          </div>
        </Panel>

        <Panel className="p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>Notifications</span>
            <Activity className="w-4 h-4 text-[#089981]" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
            {analytics.totalNotifications.toLocaleString()}
          </div>
          <StackedDistributionBar segments={analytics.notificationSegments} height={6} />
          <div className="text-[11px] text-[var(--text-muted)] flex flex-wrap gap-x-2">
            {Object.entries(stats.notificationsByStatus || {}).map(([k, v]) => (
              <span key={k}>
                {k}: <strong className="font-mono">{v}</strong>
              </span>
            ))}
            {Object.keys(stats.notificationsByStatus || {}).length === 0 && <span>None recorded</span>}
          </div>
          {stats.emailNotificationsByStatus &&
            Object.keys(stats.emailNotificationsByStatus).length > 0 && (
              <div className="text-[10px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-subtle)] flex flex-wrap gap-x-2">
                <span className="font-semibold text-[var(--text-secondary)]">Email:</span>
                <span>
                  SENT:{' '}
                  <strong className="font-mono text-[#089981]">
                    {stats.emailNotificationsByStatus.SENT ?? 0}
                  </strong>
                </span>
                <span>
                  FAILED:{' '}
                  <strong className="font-mono text-[#F23645]">
                    {stats.emailNotificationsByStatus.FAILED ?? 0}
                  </strong>
                </span>
                <span>
                  PENDING:{' '}
                  <strong className="font-mono">
                    {stats.emailNotificationsByStatus.PENDING ?? 0}
                  </strong>
                </span>
                <span>
                  SKIPPED:{' '}
                  <strong className="font-mono">
                    {stats.emailNotificationsByStatus.SKIPPED ?? 0}
                  </strong>
                </span>
              </div>
            )}
        </Panel>

        <Panel className="p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>WebSocket Connections</span>
            <Wifi className="w-4 h-4 text-[#06B6D4]" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <div className="text-2xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
              {stats.activeWebSocketConnections.toLocaleString()}
            </div>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                kafkaLagVal === null
                  ? 'bg-[var(--bg-panel)] text-[var(--text-muted)]'
                  : kafkaLagVal === 0
                    ? 'bg-[#089981]/15 text-[#089981]'
                    : kafkaLagVal < 500
                      ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                      : 'bg-[#F23645]/15 text-[#F23645]'
              }`}
            >
              {kafkaLagVal === null ? 'Lag N/A' : kafkaLagVal === 0 ? 'Lag 0' : `Lag ${formatCompactNumber(kafkaLagVal)}`}
            </span>
          </div>
          <MiniProgressBar
            value={stats.activeWebSocketConnections > 0 ? 100 : 0}
            max={100}
            color="#06B6D4"
          />
          <div className="text-[11px] text-[var(--text-muted)]">
            Kafka lag (total):{' '}
            <span className="font-mono">
              {kafkaLagVal !== null ? kafkaLagVal.toLocaleString() : 'N/A'}
            </span>
          </div>
        </Panel>
      </div>

      {/* Platform Distribution Analytics (Pie / Donut Charts) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Users & Symbols Breakdown */}
        <Panel className="p-4 space-y-3 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <h2 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2">
                <PieChart className="w-3.5 h-3.5 text-[#2962FF]" />
                User Composition
              </h2>
              <span className="text-[10px] font-mono text-[var(--text-muted)]">
                {stats.totalUsers.toLocaleString()} accounts
              </span>
            </div>
            <DonutChart
              segments={analytics.userSegments}
              centerValue={formatCompactNumber(stats.totalUsers)}
              centerLabel="users"
              emptyMessage="No users registered yet."
            />
          </div>

          <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--text-secondary)]">Symbol Coverage</span>
              <span className="font-mono tabular-nums text-[var(--text-primary)]">
                {stats.activeSymbols} / {stats.totalSymbols} ({activeSymbolsPct}%)
              </span>
            </div>
            <StackedDistributionBar segments={analytics.symbolSegments} height={7} />
          </div>
        </Panel>

        {/* Notifications & Email Delivery Donut */}
        <Panel className="p-4 space-y-3 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <h2 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2">
                <PieChart className="w-3.5 h-3.5 text-[#089981]" />
                Notification Delivery Mix
              </h2>
              <span className="text-[10px] font-mono text-[var(--text-muted)]">
                {analytics.totalNotifications.toLocaleString()} total
              </span>
            </div>
            <DonutChart
              segments={analytics.notificationSegments}
              centerValue={formatCompactNumber(analytics.totalNotifications)}
              centerLabel="events"
              emptyMessage="No notifications recorded yet."
            />
          </div>

          <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--text-secondary)]">Email Channel Split</span>
              <span className="font-mono tabular-nums text-[var(--text-muted)]">
                {analytics.totalEmails.toLocaleString()} emails
              </span>
            </div>
            <StackedDistributionBar segments={analytics.emailSegments} height={7} />
          </div>
        </Panel>

        {/* News Categories & Quota Donut */}
        <Panel className="p-4 space-y-3 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <h2 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2">
                <Newspaper className="w-3.5 h-3.5 text-[#F0B90B]" />
                News by Category
              </h2>
              <span className="px-1.5 py-0.5 rounded bg-[var(--bg-panel)] font-mono text-[10px] text-[var(--text-secondary)]">
                {stats.news?.provider || 'News'} · {stats.newsProviderState || stats.news?.state || 'UNKNOWN'}
              </span>
            </div>
            <DonutChart
              segments={analytics.newsCategories}
              centerValue={formatCompactNumber(analytics.newsTotalItems)}
              centerLabel="articles"
              emptyMessage="No news articles synced yet."
            />
          </div>

          {stats.news && (
            <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-2">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] font-mono text-[var(--text-muted)]">
                    <span>Min quota</span>
                    <span className="text-[var(--text-primary)]">{stats.news.budgetMinuteRemaining}/min</span>
                  </div>
                  <MiniProgressBar
                    value={stats.news.budgetMinuteRemaining}
                    max={Math.max(60, stats.news.budgetMinuteRemaining)}
                    color="#06B6D4"
                    height={5}
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] font-mono text-[var(--text-muted)]">
                    <span>Day quota</span>
                    <span className="text-[var(--text-primary)]">{stats.news.budgetDayRemaining}/day</span>
                  </div>
                  <MiniProgressBar
                    value={stats.news.budgetDayRemaining}
                    max={Math.max(5000, stats.news.budgetDayRemaining)}
                    color="#089981"
                    height={5}
                  />
                </div>
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* Kafka Consumer Group & Partition Lag */}
      {stats.kafkaLagByGroup && stats.kafkaLagByGroup.length > 0 && (
        <Panel className="p-4 space-y-3.5">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
            <h2 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <BarChart3 className="w-3.5 h-3.5 text-[#06B6D4]" />
              Kafka Consumer Lag by Group &amp; Partition
            </h2>
            <span className="text-[11px] font-mono text-[var(--text-muted)]">
              Sum of partition lags across groups
            </span>
          </div>

          {analytics.kafkaGroupHistogram.length > 1 && (
            <div className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                Group Lag Distribution
              </div>
              <HorizontalHistogramBars items={analytics.kafkaGroupHistogram} />
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {stats.kafkaLagByGroup.map((group) => {
              const hotSkew = group.totalLag > 100 && group.hotPartitionSharePct > 50;
              const maxPartLag = Math.max(
                group.maxPartitionLag || 0,
                ...group.partitions.map((p) => p.lag),
                1
              );
              const partitionBars: HorizontalBarItem[] = group.partitions.map((p) => {
                const isHot =
                  hotSkew &&
                  group.hotTopic === p.topic &&
                  group.hotPartition === p.partition;
                return {
                  key: `${p.topic}-${p.partition}`,
                  label: `${p.topic}[${p.partition}]`,
                  value: p.lag,
                  max: maxPartLag,
                  color: isHot ? '#F23645' : p.lag === 0 ? '#089981' : '#2962FF',
                  rightLabel: p.lag.toLocaleString(),
                  title: `current=${p.currentOffset} end=${p.endOffset}`,
                };
              });

              return (
                <div
                  key={group.groupId}
                  className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-[var(--text-primary)] break-all">
                        {group.groupId}
                      </span>
                      <span className="ml-2 px-1.5 py-0.5 rounded bg-[var(--bg-panel)] font-mono text-[10px] text-[var(--text-secondary)]">
                        {group.state}
                      </span>
                    </div>
                    <span className="font-mono font-bold tabular-nums text-[var(--text-primary)] shrink-0">
                      {group.totalLag.toLocaleString()}
                    </span>
                  </div>
                  {hotSkew && group.hotPartition !== null && (
                    <div className="text-[10px] font-mono text-amber-400">
                      Hot-key skew: {group.hotTopic}[{group.hotPartition}] holds{' '}
                      {group.hotPartitionSharePct.toFixed(1)}% of lag
                    </div>
                  )}
                  <HorizontalHistogramBars
                    items={partitionBars}
                    emptyMessage="No partitions assigned."
                  />
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      {/* Chart Performance Analytics (co-located with Kafka lag on Operations Dashboard) */}
      <ChartPerformanceSection />

      {/* Data Provider Status & Stored Candles Histogram */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Panel className="p-4 space-y-3 lg:col-span-5">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
            <h2 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <Radio className="w-3.5 h-3.5 text-[#089981]" />
              Market Data Providers &amp; Last Tick Time
            </h2>
            <span className="text-[10px] font-mono text-[var(--text-muted)]">
              {tickEntries.length} feed{tickEntries.length === 1 ? '' : 's'}
            </span>
          </div>
          {tickEntries.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">No provider ticks recorded yet.</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] text-xs">
              {tickEntries.map(([provider, ts]) => {
                const recency = getTickRecency(ts, lastFetchedAt);
                return (
                  <div key={provider} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: recency.dotColor }}
                      />
                      <span className="font-mono font-semibold text-[var(--text-primary)] truncate">
                        {provider}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] text-[10px] font-mono ${recency.textClass}`}
                        title={
                          lastFetchedAt
                            ? `Age at dashboard snapshot (${new Date(lastFetchedAt).toLocaleTimeString()})`
                            : undefined
                        }
                      >
                        {recency.label}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-[var(--text-secondary)] shrink-0">
                      {formatInstant(ts)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between text-xs">
            <span className="text-[var(--text-secondary)]">News Provider State</span>
            <span className="px-2 py-0.5 rounded bg-[var(--bg-panel)] font-mono text-[11px] text-[var(--text-primary)]">
              {stats.news?.provider || 'News'} · {stats.newsProviderState || stats.news?.state || 'UNKNOWN'}
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>Last News Sync: {formatInstant(stats.lastNewsSyncAt || stats.news?.lastSyncAt)}</span>
            {stats.news && (
              <span className="font-mono">
                Budget: {stats.news.budgetMinuteRemaining}/min · {stats.news.budgetDayRemaining}/day
              </span>
            )}
          </div>
        </Panel>

        <Panel className="p-4 space-y-3 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
            <h2 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <Database className="w-3.5 h-3.5 text-[#2962FF]" />
              Stored Candles by Timeframe (Histogram)
            </h2>
            <div className="flex items-center gap-3 text-[10px] font-mono text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs bg-[#2962FF]" /> Intraday
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs bg-[#06B6D4]" /> Hourly
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs bg-[#089981]" /> Daily+
              </span>
            </div>
          </div>
          {analytics.candleHistogramBars.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">No candle partitions reported.</p>
          ) : (
            <div className="space-y-3">
              <VerticalHistogram
                bars={analytics.candleHistogramBars}
                height={188}
                emptyMessage="No candle partitions reported."
              />
              <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-1.5 pt-2 border-t border-[var(--border-subtle)]">
                {analytics.candleHistogramBars.map((bar) => (
                  <div
                    key={bar.key}
                    className="px-2 py-1.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-center"
                  >
                    <div className="text-[10px] font-mono text-[var(--text-muted)]">{bar.label}</div>
                    <div className="text-[11px] font-mono font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
                      {bar.value.toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* Stored Candle Depth & Deep Backfill Status per Symbol / Timeframe */}
      <Panel className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
          <h2 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <Database className="w-3.5 h-3.5 text-[#089981]" />
            Candle History Depth &amp; Backfill Status
            {candleHistory && (
              <span className="text-[10px] font-mono font-normal text-[var(--text-muted)]">
                ({candleHistory.totalSeries} series · {candleHistory.totalStoredBars.toLocaleString()} bars)
              </span>
            )}
          </h2>
          <input
            type="text"
            value={historyFilter}
            onChange={(e) => setHistoryFilter(e.target.value)}
            placeholder="Filter symbol / tf…"
            className="h-7 px-2.5 text-xs rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[#2962FF]"
          />
        </div>

        {backfillAnalytics && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-[var(--text-primary)]">
                  Backfill Status Distribution
                </span>
                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                  {candleHistory?.totalSeries.toLocaleString()} total series
                </span>
              </div>
              <DonutChart
                segments={backfillAnalytics.statusSegments}
                centerValue={formatCompactNumber(candleHistory?.totalSeries ?? 0)}
                centerLabel="series"
                size={122}
                thickness={16}
                emptyMessage="No backfill series tracked."
              />
            </div>

            <div className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-3 flex flex-col justify-between">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-[var(--text-primary)]">
                    Stored Bars by Provider
                  </span>
                  <span className="font-mono text-[10px] text-[var(--text-muted)]">
                    {candleHistory?.totalStoredBars.toLocaleString()} bars
                  </span>
                </div>
                <HorizontalHistogramBars
                  items={backfillAnalytics.providerHistogram}
                  emptyMessage="No providers recorded."
                />
              </div>

              <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1">
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="text-[var(--text-secondary)]">Overall Target Depth Fill</span>
                  <span className="text-[var(--text-primary)] tabular-nums">
                    {backfillAnalytics.coveragePct.toFixed(1)}% ({formatCompactNumber(candleHistory?.totalStoredBars ?? 0)} / {formatCompactNumber(backfillAnalytics.totalTargetBars)})
                  </span>
                </div>
                <MiniProgressBar
                  value={candleHistory?.totalStoredBars ?? 0}
                  max={Math.max(backfillAnalytics.totalTargetBars, 1)}
                  color="#089981"
                  height={6}
                />
              </div>
            </div>
          </div>
        )}

        {!candleHistory || candleHistory.series.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">No per-series candle history reported yet.</p>
        ) : (
          <div className="overflow-x-auto max-h-72 overflow-y-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="text-[10px] uppercase text-[var(--text-muted)] border-b border-[var(--border-subtle)] sticky top-0 bg-[var(--bg-surface)] z-10">
                <tr>
                  <th className="py-1.5 pr-3">Symbol</th>
                  <th className="py-1.5 pr-3">TF</th>
                  <th className="py-1.5 pr-3 text-right">Stored</th>
                  <th className="py-1.5 pr-3 text-right">Target</th>
                  <th className="py-1.5 pr-3 w-28">Depth</th>
                  <th className="py-1.5 pr-3">Provider</th>
                  <th className="py-1.5 pr-3">Status</th>
                  <th className="py-1.5 text-right">Oldest Bar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {candleHistory.series
                  .filter((row) => {
                    const q = historyFilter.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      row.symbol.toLowerCase().includes(q) ||
                      row.timeframe.toLowerCase().includes(q) ||
                      row.status.toLowerCase().includes(q) ||
                      row.provider.toLowerCase().includes(q)
                    );
                  })
                  .slice(0, 120)
                  .map((row) => {
                    const badgeClass =
                      row.status === 'COMPLETE'
                        ? 'bg-[#089981]/15 text-[#089981]'
                        : row.status === 'RUNNING' || row.status === 'PARTIAL' || row.status === 'QUEUED'
                        ? 'bg-[#2962FF]/15 text-[#2962FF]'
                        : row.status === 'FAILED'
                        ? 'bg-[#F23645]/15 text-[#F23645]'
                        : 'bg-[var(--bg-panel)] text-[var(--text-secondary)]';
                    const depthPct =
                      row.targetBars > 0
                        ? Math.min(100, Math.round((row.storedBars / row.targetBars) * 100))
                        : 0;
                    const depthColor =
                      depthPct >= 90 ? '#089981' : depthPct >= 30 ? '#2962FF' : '#F0B90B';

                    return (
                      <tr key={`${row.symbol}-${row.timeframe}`} className="hover:bg-[var(--bg-canvas)]/60">
                        <td className="py-1.5 pr-3 font-semibold text-[var(--text-primary)]">{row.symbol}</td>
                        <td className="py-1.5 pr-3 text-[var(--text-secondary)]">{row.timeframe}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums text-[var(--text-primary)]">
                          {row.storedBars.toLocaleString()}
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums text-[var(--text-muted)]">
                          {row.targetBars.toLocaleString()}
                        </td>
                        <td className="py-1.5 pr-3">
                          <div className="flex items-center gap-1.5">
                            <div className="flex-1 min-w-[48px]">
                              <MiniProgressBar
                                value={row.storedBars}
                                max={Math.max(row.targetBars, 1)}
                                color={depthColor}
                                height={5}
                              />
                            </div>
                            <span className="text-[10px] tabular-nums text-[var(--text-muted)] w-8 text-right">
                              {depthPct}%
                            </span>
                          </div>
                        </td>
                        <td className="py-1.5 pr-3 text-[var(--text-secondary)]">{row.provider}</td>
                        <td className="py-1.5 pr-3">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${badgeClass}`}
                            title={row.lastError || undefined}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="py-1.5 text-right text-[11px] text-[var(--text-muted)]">
                          {formatInstant(row.oldestOpenTime)}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
