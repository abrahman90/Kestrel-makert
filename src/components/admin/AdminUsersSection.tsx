import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  Shield,
  UserCheck,
  UserX,
} from 'lucide-react';
import { AdminUserDto, kestrelApi, KestrelApiError, PageResponse } from '../../api/kestrelApi';
import { usePlatform } from '../../context/PlatformContext';
import { canModifyAdminUser } from '../../utils/adminGuard';
import { Button, Modal, Panel, Select } from '../ui/DesignSystem';
import { KestrelLoader } from '../ui/KestrelLoader';
import { UserAvatar } from '../ui/UserAvatar';

interface PendingUserAction {
  user: AdminUserDto;
  nextRole: 'USER' | 'ADMIN';
  nextEnabled: boolean;
  summary: string;
}

export function AdminUsersSection() {
  const { authUser, pushToast } = usePlatform();
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'USER' | 'ADMIN'>('ALL');
  const [enabledFilter, setEnabledFilter] = useState<'ALL' | 'true' | 'false'>('ALL');
  const [page, setPage] = useState(0);

  const [data, setData] = useState<PageResponse<AdminUserDto> | null>(null);
  const [enabledAdminCount, setEnabledAdminCount] = useState<number>(2);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingUserAction | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
      setPage(0);
    }, 280);
    return () => window.clearTimeout(t);
  }, [query]);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [usersPage, stats] = await Promise.all([
        kestrelApi.listAdminUsers({
          q: debouncedQuery || undefined,
          role: roleFilter === 'ALL' ? undefined : roleFilter,
          enabled: enabledFilter === 'ALL' ? undefined : enabledFilter === 'true',
          page,
          size: 20,
        }),
        kestrelApi.getAdminStats().catch(() => null),
      ]);
      setData(usersPage);
      if (stats) {
        setEnabledAdminCount(stats.enabledAdmins);
      }
    } catch (err) {
      setError(err instanceof KestrelApiError ? err.message : 'Failed to load users');
    } finally {
      setLoading(false);
    }
  }, [debouncedQuery, roleFilter, enabledFilter, page]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const requestChange = (
    user: AdminUserDto,
    nextRole: 'USER' | 'ADMIN',
    nextEnabled: boolean,
    summary: string
  ) => {
    const check = canModifyAdminUser(
      authUser?.id,
      user,
      { role: nextRole, enabled: nextEnabled },
      enabledAdminCount
    );
    if (!check.allowed) {
      pushToast({
        title: 'Action blocked',
        description: check.reason,
        variant: 'warning',
      });
      return;
    }
    setPendingAction({ user, nextRole, nextEnabled, summary });
  };

  const confirmAction = async () => {
    if (!pendingAction) return;
    setSubmitting(true);
    try {
      const updated = await kestrelApi.updateAdminUser(pendingAction.user.id, {
        enabled: pendingAction.nextEnabled,
        role: pendingAction.nextRole,
      });
      pushToast({
        title: 'User updated',
        description: `${updated.email} is now ${updated.role} (${updated.enabled ? 'Enabled' : 'Disabled'})`,
        variant: 'success',
      });
      setPendingAction(null);
      await loadUsers();
    } catch (err) {
      pushToast({
        title: 'Update rejected',
        description: err instanceof KestrelApiError ? err.message : 'Could not update user',
        variant: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[var(--text-primary)] tracking-tight">Users</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Search, filter, enable/disable accounts, and manage administrator roles
          </p>
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={() => void loadUsers()}>
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {/* Filters */}
      <Panel className="p-3 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by email or full name…"
            aria-label="Search users"
            className="w-full h-8 pl-8 pr-3 text-xs rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[#2962FF]"
          />
        </div>

        <Select
          aria-label="Filter by role"
          value={roleFilter}
          onChange={(e) => {
            setRoleFilter(e.target.value as 'ALL' | 'USER' | 'ADMIN');
            setPage(0);
          }}
        >
          <option value="ALL">All Roles</option>
          <option value="USER">Users</option>
          <option value="ADMIN">Admins</option>
        </Select>

        <Select
          aria-label="Filter by status"
          value={enabledFilter}
          onChange={(e) => {
            setEnabledFilter(e.target.value as 'ALL' | 'true' | 'false');
            setPage(0);
          }}
        >
          <option value="ALL">All Statuses</option>
          <option value="true">Enabled</option>
          <option value="false">Disabled</option>
        </Select>
      </Panel>

      {error && (
        <div role="alert" className="flex items-center gap-2 text-xs text-[#F23645] bg-[#F23645]/10 border border-[#F23645]/30 rounded px-3 py-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Paginated Users Table */}
      <Panel className="overflow-hidden relative min-h-[220px]">
        {loading && !data && <KestrelLoader variant="overlay" size="sm" label="Loading users..." />}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] text-[var(--text-muted)] uppercase tracking-wider">
                <th className="py-2.5 px-3 font-semibold">User</th>
                <th className="py-2.5 px-3 font-semibold">Email</th>
                <th className="py-2.5 px-3 font-semibold">Role</th>
                <th className="py-2.5 px-3 font-semibold">Status</th>
                <th className="py-2.5 px-3 font-semibold">Created</th>
                <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {(data?.items || []).map((user) => {
                const currentRole = (user.role?.toUpperCase() === 'ADMIN' ? 'ADMIN' : 'USER') as
                  | 'USER'
                  | 'ADMIN';
                const isSelf = authUser?.id === user.id;
                const toggleStatusCheck = canModifyAdminUser(
                  authUser?.id,
                  user,
                  { role: currentRole, enabled: !user.enabled },
                  enabledAdminCount
                );
                const nextRole: 'USER' | 'ADMIN' = currentRole === 'ADMIN' ? 'USER' : 'ADMIN';
                const toggleRoleCheck = canModifyAdminUser(
                  authUser?.id,
                  user,
                  { role: nextRole, enabled: user.enabled },
                  enabledAdminCount
                );

                return (
                  <tr key={user.id} className="hover:bg-[var(--bg-panel)]/50 transition-colors">
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2.5">
                        <UserAvatar
                          userId={user.id}
                          fullName={user.fullName}
                          email={user.email}
                          avatarUrl={user.avatarUrl}
                          avatarVersion={user.avatarVersion}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                            <span className="truncate max-w-[160px]">{user.fullName}</span>
                            {isSelf && (
                              <span className="px-1.5 py-0.5 rounded bg-[#2962FF]/15 text-[#2962FF] text-[9px] font-semibold">
                                You
                              </span>
                            )}
                          </div>
                          {user.roleTitle && (
                            <div className="text-[10px] text-[var(--text-muted)] truncate max-w-[160px]">
                              {user.roleTitle}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[var(--text-secondary)]">
                      {user.email}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold ${
                          currentRole === 'ADMIN'
                            ? 'bg-[#AB47BC]/20 text-[#D8B4FE]'
                            : 'bg-[var(--bg-panel)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {currentRole === 'ADMIN' && <Shield className="w-2.5 h-2.5" />}
                        {currentRole}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold ${
                          user.enabled
                            ? 'bg-[#089981]/15 text-[#089981]'
                            : 'bg-[#F23645]/15 text-[#F23645]'
                        }`}
                      >
                        {user.enabled ? 'Enabled' : 'Disabled'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                      {new Date(user.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={!toggleRoleCheck.allowed}
                          title={
                            toggleRoleCheck.allowed
                              ? `Change role to ${nextRole}`
                              : toggleRoleCheck.reason
                          }
                          onClick={() =>
                            requestChange(
                              user,
                              nextRole,
                              user.enabled,
                              `Change ${user.email}'s role from ${currentRole} to ${nextRole}?`
                            )
                          }
                        >
                          <Shield className="w-3 h-3" />
                          {currentRole === 'ADMIN' ? 'Demote' : 'Make Admin'}
                        </Button>

                        <Button
                          type="button"
                          variant={user.enabled ? 'danger' : 'secondary'}
                          size="sm"
                          disabled={!toggleStatusCheck.allowed}
                          title={
                            toggleStatusCheck.allowed
                              ? user.enabled
                                ? 'Disable user account'
                                : 'Enable user account'
                              : toggleStatusCheck.reason
                          }
                          onClick={() =>
                            requestChange(
                              user,
                              currentRole,
                              !user.enabled,
                              user.enabled
                                ? `Disable ${user.email}? All active sessions will be revoked.`
                                : `Re-enable ${user.email}?`
                            )
                          }
                        >
                          {user.enabled ? (
                            <>
                              <UserX className="w-3 h-3" />
                              Disable
                            </>
                          ) : (
                            <>
                              <UserCheck className="w-3 h-3" />
                              Enable
                            </>
                          )}
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!loading && (data?.items.length ?? 0) === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                    No users match the current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {data && data.totalPages > 0 && (
          <div className="px-3 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>
              Page <strong className="font-mono">{data.page + 1}</strong> of{' '}
              <strong className="font-mono">{data.totalPages}</strong> ({data.totalElements} total)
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

      {/* Confirmation Modal */}
      <Modal
        open={Boolean(pendingAction)}
        onClose={() => !submitting && setPendingAction(null)}
        title="Confirm User Change"
        maxWidth="max-w-md"
      >
        {pendingAction && (
          <div className="space-y-4">
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {pendingAction.summary}
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={submitting}
                onClick={() => setPendingAction(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant={pendingAction.nextEnabled ? 'primary' : 'danger'}
                disabled={submitting}
                onClick={() => void confirmAction()}
              >
                {submitting ? 'Applying…' : 'Confirm'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
