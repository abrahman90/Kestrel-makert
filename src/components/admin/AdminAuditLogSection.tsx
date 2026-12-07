import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { AdminAuditLogDto, kestrelApi, KestrelApiError, PageResponse } from '../../api/kestrelApi';
import { Button, Panel } from '../ui/DesignSystem';
import { KestrelLoader } from '../ui/KestrelLoader';

export function AdminAuditLogSection() {
  const [page, setPage] = useState(0);
  const [data, setData] = useState<PageResponse<AdminAuditLogDto> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAudit = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await kestrelApi.listAdminAuditLog(page, 20);
      setData(res);
    } catch (err) {
      setError(err instanceof KestrelApiError ? err.message : 'Failed to load audit log');
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[var(--text-primary)] tracking-tight">Audit Log</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Read-only chronological trail of administrative operations (newest first)
          </p>
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={() => void loadAudit()}>
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 text-xs text-[#F23645] bg-[#F23645]/10 border border-[#F23645]/30 rounded px-3 py-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <Panel className="overflow-hidden relative min-h-[240px]">
        {loading && !data && <KestrelLoader variant="overlay" size="sm" label="Loading audit trail..." />}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] text-[var(--text-muted)] uppercase tracking-wider">
                <th className="py-2.5 px-3 font-semibold">Timestamp</th>
                <th className="py-2.5 px-3 font-semibold">Action</th>
                <th className="py-2.5 px-3 font-semibold">Target</th>
                <th className="py-2.5 px-3 font-semibold">Actor</th>
                <th className="py-2.5 px-3 font-semibold">IP</th>
                <th className="py-2.5 px-3 font-semibold">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {(data?.items || []).map((entry) => (
                <tr key={entry.id} className="hover:bg-[var(--bg-panel)]/40 align-top">
                  <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--text-secondary)] whitespace-nowrap">
                    {new Date(entry.createdAt).toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3">
                    <span className="px-2 py-0.5 rounded bg-[#2962FF]/15 text-[#60A5FA] font-mono text-[10px] font-semibold">
                      {entry.action}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--text-primary)] whitespace-nowrap">
                    {entry.targetType}:{entry.targetId}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                    {entry.adminUserId.slice(0, 8)}…
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                    {entry.requestIp || '—'}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[10px] text-[var(--text-secondary)] max-w-xs break-all">
                    {entry.details && Object.keys(entry.details).length > 0
                      ? JSON.stringify(entry.details)
                      : '—'}
                  </td>
                </tr>
              ))}
              {!loading && (data?.items.length ?? 0) === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                    No audit log entries recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {data && data.totalPages > 0 && (
          <div className="px-3 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>
              Page <strong className="font-mono">{data.page + 1}</strong> of{' '}
              <strong className="font-mono">{data.totalPages}</strong> ({data.totalElements} events)
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={data.page <= 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={data.page + 1 >= data.totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}
