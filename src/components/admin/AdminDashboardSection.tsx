import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Database,
  Newspaper,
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
import { ChartPerformanceSection } from './ChartPerformanceSection';

function formatInstant(iso?: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

export function AdminDashboardSection() {
  const { pushToast } = usePlatform();
  const [stats, setStats] = useState<AdminStatsDto | null>(null);
  const [candleHistory, setCandleHistory] = useState<AdminCandleHistoryDto | null>(null);
  const [historyFilter, setHistoryFilter] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncingNews, setSyncingNews] = useState(false);

  const loadStats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, history] = await Promise.all([
        kestrelApi.getAdminStats(),
        kestrelApi.getAdminCandleHistory().catch(() => null),
      ]);
      setStats(data);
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

  if (!stats) return null;

  const totalNotifications = Object.values(stats.notificationsByStatus || {}).reduce(
    (acc, n) => acc + Number(n || 0),
    0
  );
  const tickEntries = Object.entries(stats.lastTickTimeByProvider || {});
  const candleEntries = Object.entries(stats.approxCandlesByTimeframe || {});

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
        <Panel className="p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>Users</span>
            <Users className="w-4 h-4 text-[#2962FF]" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
            {stats.totalUsers.toLocaleString()}
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            {stats.enabledUsers} enabled · {stats.enabledAdmins} admin{stats.enabledAdmins === 1 ? '' : 's'}
          </div>
        </Panel>

        <Panel className="p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>Active Alerts</span>
            <Bell className="w-4 h-4 text-[#F0B90B]" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
            {stats.activeAlerts.toLocaleString()}
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            {stats.activeSymbols} / {stats.totalSymbols} symbols active
          </div>
        </Panel>

        <Panel className="p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>Notifications</span>
            <Activity className="w-4 h-4 text-[#089981]" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
            {totalNotifications.toLocaleString()}
          </div>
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

        <Panel className="p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>WebSocket Connections</span>
            <Wifi className="w-4 h-4 text-[#06B6D4]" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
            {stats.activeWebSocketConnections.toLocaleString()}
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            Kafka lag (total):{' '}
            <span className="font-mono">
              {stats.kafkaConsumerLag !== null && stats.kafkaConsumerLag !== undefined
                ? Math.round(stats.kafkaConsumerLag).toLocaleString()
                : 'N/A'}
            </span>
          </div>
        </Panel>
      </div>

      {/* Kafka Consumer Group & Partition Lag */}
      {stats.kafkaLagByGroup && stats.kafkaLagByGroup.length > 0 && (
        <Panel className="p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
            <h2 className="text-xs font-semibold text-[var(--text-primary)]">
              Kafka Consumer Lag by Group &amp; Partition
            </h2>
            <span className="text-[11px] font-mono text-[var(--text-muted)]">
              Sum of partition lags across groups
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {stats.kafkaLagByGroup.map((group) => {
              const hotSkew = group.totalLag > 100 && group.hotPartitionSharePct > 50;
              return (
                <div
                  key={group.groupId}
                  className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold text-[var(--text-primary)]">
                        {group.groupId}
                      </span>
                      <span className="ml-2 px-1.5 py-0.5 rounded bg-[var(--bg-panel)] font-mono text-[10px] text-[var(--text-secondary)]">
                        {group.state}
                      </span>
                    </div>
                    <span className="font-mono font-bold tabular-nums text-[var(--text-primary)]">
                      {group.totalLag.toLocaleString()}
                    </span>
                  </div>
                  {hotSkew && group.hotPartition !== null && (
                    <div className="text-[10px] font-mono text-amber-400">
                      Hot-key skew: {group.hotTopic}[{group.hotPartition}] holds{' '}
                      {group.hotPartitionSharePct.toFixed(1)}% of lag
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    {group.partitions.map((p) => (
                      <span
                        key={`${p.topic}-${p.partition}`}
                        className="px-1.5 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border-subtle)] font-mono text-[10px] text-[var(--text-secondary)]"
                        title={`current=${p.currentOffset} end=${p.endOffset}`}
                      >
                        {p.topic}[{p.partition}]: {p.lag.toLocaleString()}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      {/* Chart Performance Analytics (co-located with Kafka lag on Operations Dashboard) */}
      <ChartPerformanceSection />

      {/* Data Provider Status & Last Tick Times */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
            <h2 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <Radio className="w-3.5 h-3.5 text-[#089981]" />
              Market Data Providers & Last Tick Time
            </h2>
          </div>
          {tickEntries.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">No provider ticks recorded yet.</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] text-xs">
              {tickEntries.map(([provider, ts]) => (
                <div key={provider} className="py-2 flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-[var(--text-primary)]">{provider}</span>
                  <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                    {formatInstant(ts)}
                  </span>
                </div>
              ))}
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

        <Panel className="p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
            <h2 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <Database className="w-3.5 h-3.5 text-[#2962FF]" />
              Stored Candles by Timeframe (approx.)
            </h2>
          </div>
          {candleEntries.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">No candle partitions reported.</p>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {candleEntries.map(([tf, count]) => (
                <div
                  key={tf}
                  className="p-2.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                >
                  <div className="text-[10px] font-mono text-[var(--text-muted)]">{tf}</div>
                  <div className="text-sm font-mono font-semibold text-[var(--text-primary)] mt-0.5">
                    {Number(count || 0).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      {/* Stored Candle Depth & Deep Backfill Status per Symbol / Timeframe */}
      <Panel className="p-4 space-y-3">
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
        {!candleHistory || candleHistory.series.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">No per-series candle history reported yet.</p>
        ) : (
          <div className="overflow-x-auto max-h-72 overflow-y-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="text-[10px] uppercase text-[var(--text-muted)] border-b border-[var(--border-subtle)] sticky top-0 bg-[var(--bg-surface)]">
                <tr>
                  <th className="py-1.5 pr-3">Symbol</th>
                  <th className="py-1.5 pr-3">TF</th>
                  <th className="py-1.5 pr-3 text-right">Stored</th>
                  <th className="py-1.5 pr-3 text-right">Target</th>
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
