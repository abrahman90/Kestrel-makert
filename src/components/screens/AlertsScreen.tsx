import React, { useMemo, useState } from 'react';
import { BellPlus, CandlestickChart, Mail, RotateCcw, Trash2 } from 'lucide-react';
import { kestrelApi } from '../../api/kestrelApi';
import { usePlatform } from '../../context/PlatformContext';
import { AlertStatus } from '../../types/market';
import { formatPrice } from '../../utils/indicators';
import { Button, EmptyState, Panel, SegmentedTabs } from '../ui/DesignSystem';

type AlertTab = 'All' | AlertStatus | 'Deliveries';

export function AlertsScreen() {
  const {
    alerts,
    notifications,
    refreshNotifications,
    instruments,
    openCreateAlertModal,
    deleteAlert,
    reactivateAlert,
    openChart,
    pushToast,
  } = usePlatform();

  const [tab, setTab] = useState<AlertTab>('All');
  const [sendingTestEmail, setSendingTestEmail] = useState(false);

  const handleSendTestEmail = async () => {
    setSendingTestEmail(true);
    try {
      const res = await kestrelApi.sendTestAlertEmail();
      await refreshNotifications();
      if (res.status === 'SENT') {
        pushToast({
          title: 'Test email sent',
          description: `Delivered to ${res.recipient}`,
          variant: 'success',
        });
      } else {
        pushToast({
          title: `Email ${res.status.toLowerCase()}`,
          description: res.message,
          variant: 'warning',
        });
      }
    } catch (err) {
      pushToast({
        title: 'Test email failed',
        description: err instanceof Error ? err.message : 'Unable to send test email',
        variant: 'error',
      });
    } finally {
      setSendingTestEmail(false);
    }
  };

  const counts = useMemo(
    () => ({
      All: alerts.length,
      Active: alerts.filter((a) => a.status === 'Active').length,
      Triggered: alerts.filter((a) => a.status === 'Triggered').length,
      Expired: alerts.filter((a) => a.status === 'Expired').length,
    }),
    [alerts]
  );

  const noLiveDataActiveAlerts = useMemo(
    () =>
      alerts.filter(
        (a) => a.status === 'Active' && (a.feedStatus === 'NO_LIVE_DATA' || a.liveDataAvailable === false)
      ),
    [alerts]
  );

  const filtered = useMemo(
    () => (tab === 'All' || tab === 'Deliveries' ? alerts : alerts.filter((a) => a.status === tab)),
    [alerts, tab]
  );

  return (
    <div className="p-4 lg:p-6 space-y-4 max-w-[1600px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[var(--text-primary)] tracking-tight">
            Price Alerts & Triggers
          </h1>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Monitor threshold breakouts, re-arm expired alerts, and inspect execution history
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            disabled={sendingTestEmail}
            onClick={() => void handleSendTestEmail()}
          >
            <Mail className="w-3.5 h-3.5" />
            {sendingTestEmail ? 'Sending…' : 'Send test email'}
          </Button>
          <Button variant="primary" onClick={() => openCreateAlertModal()}>
            <BellPlus className="w-3.5 h-3.5" />
            Create Alert
          </Button>
        </div>
      </div>

      {/* Notice when user has active alerts on symbols without a live data source */}
      {noLiveDataActiveAlerts.length > 0 && (
        <div className="rounded-md border border-[#F0B90B]/35 bg-[#F0B90B]/10 px-3.5 py-2.5 text-xs text-[var(--text-primary)] flex items-start justify-between gap-3">
          <div>
            <span className="font-semibold text-[#F0B90B]">
              No live data for {noLiveDataActiveAlerts.length} active alert
              {noLiveDataActiveAlerts.length === 1 ? '' : 's'}:
            </span>{' '}
            Your saved alerts on{' '}
            <span className="font-mono font-semibold">
              {Array.from(new Set(noLiveDataActiveAlerts.map((a) => a.symbol))).join(', ')}
            </span>{' '}
            are preserved, but will not trigger until a licensed live market data source is available.
          </div>
        </div>
      )}

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Panel className="p-3.5">
          <div className="text-[11px] text-[var(--text-secondary)]">Active Monitors</div>
          <div className="text-lg font-mono tabular-nums font-bold text-[#2962FF] mt-1">
            {counts.Active}
          </div>
        </Panel>
        <Panel className="p-3.5">
          <div className="text-[11px] text-[var(--text-secondary)]">Triggered Today</div>
          <div className="text-lg font-mono tabular-nums font-bold text-[#089981] mt-1">
            {counts.Triggered}
          </div>
        </Panel>
        <Panel className="p-3.5">
          <div className="text-[11px] text-[var(--text-secondary)]">Expired Alerts</div>
          <div className="text-lg font-mono tabular-nums font-bold text-[var(--text-secondary)] mt-1">
            {counts.Expired}
          </div>
        </Panel>
        <Panel className="p-3.5">
          <div className="text-[11px] text-[var(--text-secondary)]">Total Alert History</div>
          <div className="text-lg font-mono tabular-nums font-bold text-[var(--text-primary)] mt-1">
            {counts.All}
          </div>
        </Panel>
      </div>

      <div className="flex items-center justify-between">
        <SegmentedTabs
          value={tab}
          onChange={(next) => {
            setTab(next);
            if (next === 'Deliveries') {
              void refreshNotifications();
            }
          }}
          options={[
            { value: 'All', label: 'All History', count: counts.All },
            { value: 'Active', label: 'Active', count: counts.Active },
            { value: 'Triggered', label: 'Triggered', count: counts.Triggered },
            { value: 'Expired', label: 'Expired', count: counts.Expired },
            { value: 'Deliveries', label: 'Notification Log', count: notifications.length },
          ]}
        />
      </div>

      {tab === 'Deliveries' ? (
        notifications.length === 0 ? (
          <EmptyState
            title="No notification deliveries yet"
            description="Triggered alerts will record in-app, email, and webhook delivery statuses here."
          />
        ) : (
          <Panel className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[11px] text-[var(--text-secondary)]">
                    <th className="text-left font-medium px-4 py-2.5">Channel</th>
                    <th className="text-left font-medium px-3 py-2.5">Status</th>
                    <th className="text-left font-medium px-3 py-2.5">Message</th>
                    <th className="text-left font-medium px-3 py-2.5">Detail</th>
                    <th className="text-right font-medium px-4 py-2.5">Sent At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {notifications.map((n) => {
                    const statusCls =
                      n.deliveryStatus === 'SENT'
                        ? 'text-[#089981]'
                        : n.deliveryStatus === 'FAILED'
                        ? 'text-[#F23645]'
                        : n.deliveryStatus === 'PENDING'
                        ? 'text-[#60A5FA]'
                        : 'text-[var(--text-muted)]';
                    return (
                      <tr key={n.id} className="hover:bg-[var(--bg-panel)]/50">
                        <td className="px-4 py-2.5 font-mono font-semibold text-[var(--text-primary)]">
                          {n.channel}
                        </td>
                        <td className={`px-3 py-2.5 font-mono font-semibold ${statusCls}`}>
                          {n.deliveryStatus}
                        </td>
                        <td className="px-3 py-2.5 text-[var(--text-primary)]">{n.message}</td>
                        <td className="px-3 py-2.5 text-[11px] text-[var(--text-secondary)] max-w-xs truncate" title={n.failureReason ?? undefined}>
                          {n.failureReason || '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-[11px] text-[var(--text-secondary)]">
                          {new Date(n.sentAt).toLocaleString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        )
      ) : filtered.length === 0 ? (
        <EmptyState
          title={`No ${tab.toLowerCase()} alerts`}
          description="Create a new price alert to receive real-time in-app, email, or webhook notifications when levels trigger."
          action={
            <Button variant="primary" onClick={() => openCreateAlertModal()}>
              <BellPlus className="w-3.5 h-3.5" />
              Create First Alert
            </Button>
          }
        />
      ) : (
        <Panel className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[11px] text-[var(--text-secondary)]">
                  <th className="text-left font-medium px-4 py-2.5">Instrument</th>
                  <th className="text-left font-medium px-3 py-2.5">Condition</th>
                  <th className="text-right font-medium px-3 py-2.5">Target Price</th>
                  <th className="text-right font-medium px-3 py-2.5">Current Spot</th>
                  <th className="text-right font-medium px-3 py-2.5">Distance</th>
                  <th className="text-left font-medium px-3 py-2.5">Delivery</th>
                  <th className="text-left font-medium px-3 py-2.5">Status</th>
                  <th className="text-left font-medium px-3 py-2.5">Timestamp / Expiry</th>
                  <th className="text-right font-medium px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filtered.map((al) => {
                  const inst = instruments.find((i) => i.symbol === al.symbol);
                  const noLiveData =
                    al.feedStatus === 'NO_LIVE_DATA' || al.liveDataAvailable === false;
                  const hasLivePrice =
                    !noLiveData &&
                    inst &&
                    typeof inst.price === 'number' &&
                    Number.isFinite(inst.price) &&
                    inst.dataStatus !== 'NO_DATA';
                  const curPrice = hasLivePrice ? inst.price : null;
                  const decimals = inst?.decimals ?? 2;
                  const distPct =
                    curPrice !== null && curPrice > 0
                      ? ((al.targetPrice - curPrice) / curPrice) * 100
                      : null;

                  return (
                    <tr key={al.id} className="hover:bg-[var(--bg-panel)]/60 transition-colors">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openChart(al.symbol)}
                            className="font-mono font-semibold text-[var(--text-primary)] hover:text-[#2962FF] cursor-pointer"
                          >
                            {al.symbol}
                          </button>
                          {noLiveData && (
                            <span
                              title={al.dataWarning || 'No live data source available for this symbol'}
                              className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#F0B90B]/15 text-[#F0B90B] border border-[#F0B90B]/35"
                            >
                              No live data
                            </span>
                          )}
                        </div>
                        {al.note && (
                          <div className="text-[11px] text-[var(--text-secondary)] truncate max-w-[180px]">
                            {al.note}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-[var(--text-primary)]">{al.condition}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-[var(--text-primary)]">
                        {formatPrice(al.targetPrice, decimals)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                        {noLiveData ? (
                          <span className="text-[11px] text-[#F0B90B]">No live data</span>
                        ) : curPrice === null ? (
                          <span className="text-[11px] text-[var(--text-muted)]">No data</span>
                        ) : (
                          formatPrice(curPrice, decimals)
                        )}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                          distPct === null
                            ? 'text-[var(--text-muted)]'
                            : distPct >= 0
                              ? 'text-[#089981]'
                              : 'text-[#F23645]'
                        }`}
                      >
                        {distPct === null ? '—' : `${distPct >= 0 ? '+' : ''}${distPct.toFixed(2)}%`}
                      </td>
                      <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                        {al.notificationMethod.join(', ')}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-col gap-0.5">
                          <span
                            className={`text-[11px] font-semibold ${
                              noLiveData && al.status === 'Active'
                                ? 'text-[#F0B90B]'
                                : al.status === 'Active'
                                  ? 'text-[#2962FF]'
                                  : al.status === 'Triggered'
                                    ? 'text-[#089981]'
                                    : 'text-[var(--text-muted)]'
                            }`}
                          >
                            {noLiveData && al.status === 'Active' ? 'No live data' : al.status}
                          </span>
                          {noLiveData && al.status === 'Active' && (
                            <span className="text-[10px] text-[var(--text-muted)]">Paused (saved)</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-[var(--text-secondary)]">
                        <div>
                          {al.status === 'Triggered' && al.triggeredAt
                            ? `Hit: ${al.triggeredAt}`
                            : `Set: ${al.createdAt}`}
                        </div>
                        <div className="text-[var(--text-muted)]">Exp: {al.expiresAt}</div>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            title="Open Chart"
                            onClick={() => openChart(al.symbol)}
                            className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[#2962FF] hover:bg-[#2962FF]/10 cursor-pointer"
                          >
                            <CandlestickChart className="w-3.5 h-3.5" />
                          </button>
                          {al.status !== 'Active' && (
                            <button
                              type="button"
                              title="Re-arm Alert"
                              onClick={() => reactivateAlert(al.id)}
                              className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[#089981] hover:bg-[#089981]/10 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            title="Delete Alert"
                            onClick={() => deleteAlert(al.id)}
                            className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[#F23645] hover:bg-[#F23645]/10 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
