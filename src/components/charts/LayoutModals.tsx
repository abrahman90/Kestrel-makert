import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Link2,
  Loader2,
  Search,
  Trash2,
} from 'lucide-react';
import { kestrelApi, KestrelApiError } from '../../api/kestrelApi';
import {
  ChartLayoutSummaryDto,
  CreatedLayoutShareDto,
  LayoutShareDto,
} from '../../types/market';
import { formatLayoutTimestamp, LayoutConflictInfo } from '../../utils/layoutHelpers';
import { Button, Modal } from '../ui/DesignSystem';

/* -------------------------------------------------------------------------- */
/* Create New Layout Modal                                                    */
/* -------------------------------------------------------------------------- */

interface CreateLayoutModalProps {
  open: boolean;
  currentSymbol?: string;
  onClose: () => void;
  onCreate: (name: string, startMode: 'current_pair' | 'empty') => Promise<void>;
}

export function CreateLayoutModal({
  open,
  currentSymbol,
  onClose,
  onCreate,
}: CreateLayoutModalProps) {
  const [name, setName] = useState('');
  const [startMode, setStartMode] = useState<'current_pair' | 'empty'>('current_pair');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName('');
      setStartMode('current_pair');
      setError(null);
      setSubmitting(false);
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Please enter a layout name.');
      return;
    }
    if (trimmed.length > 80) {
      setError('Layout name must be 80 characters or fewer.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onCreate(trimmed, startMode);
      onClose();
    } catch (err) {
      setError(err instanceof KestrelApiError ? err.message : 'Failed to create layout');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Create New Layout" maxWidth="max-w-md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="new-layout-name"
            className="block text-xs font-medium text-[var(--text-secondary)] mb-1"
          >
            Layout Name
          </label>
          <input
            id="new-layout-name"
            autoFocus
            type="text"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. London Session FX, Swing Crypto"
            className="w-full h-9 px-3 text-xs rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[#2962FF]"
          />
        </div>

        <fieldset className="space-y-2">
          <legend className="text-xs font-medium text-[var(--text-secondary)] mb-1">
            Starting Workspace
          </legend>
          <label className="flex items-start gap-2.5 p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] cursor-pointer hover:border-[#2962FF]/60">
            <input
              type="radio"
              name="layout-start-mode"
              checked={startMode === 'current_pair'}
              onChange={() => setStartMode('current_pair')}
              className="mt-0.5 accent-[#2962FF]"
            />
            <div>
              <div className="text-xs font-medium text-[var(--text-primary)]">
                Start with current pair{currentSymbol ? ` (${currentSymbol})` : ''}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                Includes the active chart symbol with clean drawings.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-2.5 p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] cursor-pointer hover:border-[#2962FF]/60">
            <input
              type="radio"
              name="layout-start-mode"
              checked={startMode === 'empty'}
              onChange={() => setStartMode('empty')}
              className="mt-0.5 accent-[#2962FF]"
            />
            <div>
              <div className="text-xs font-medium text-[var(--text-primary)]">
                Empty layout
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                Starts with no saved pairs and default chart settings.
              </div>
            </div>
          </label>
        </fieldset>

        {error && (
          <div role="alert" className="text-xs text-[#F23645] bg-[#F23645]/10 border border-[#F23645]/30 rounded px-3 py-2">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? 'Creating…' : 'Create & Switch'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* Rename Layout Modal                                                        */
/* -------------------------------------------------------------------------- */

interface RenameLayoutModalProps {
  open: boolean;
  initialName: string;
  onClose: () => void;
  onRename: (nextName: string) => Promise<void>;
}

export function RenameLayoutModal({
  open,
  initialName,
  onClose,
  onRename,
}: RenameLayoutModalProps) {
  const [name, setName] = useState(initialName);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName(initialName);
      setError(null);
      setSubmitting(false);
    }
  }, [open, initialName]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Layout name is required.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onRename(trimmed);
      onClose();
    } catch (err) {
      setError(err instanceof KestrelApiError ? err.message : 'Rename failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Rename Layout" maxWidth="max-w-sm">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="rename-layout-input"
            className="block text-xs font-medium text-[var(--text-secondary)] mb-1"
          >
            New Name
          </label>
          <input
            id="rename-layout-input"
            autoFocus
            type="text"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full h-9 px-3 text-xs rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[#2962FF]"
          />
        </div>
        {error && (
          <div role="alert" className="text-xs text-[#F23645] bg-[#F23645]/10 border border-[#F23645]/30 rounded px-3 py-2">
            {error}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? 'Saving…' : 'Rename'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* Open Layout Modal (Searchable list, Rename, Delete w/ confirmation)        */
/* -------------------------------------------------------------------------- */

interface OpenLayoutModalProps {
  open: boolean;
  layouts: ChartLayoutSummaryDto[];
  activeLayoutId: string | null;
  loading: boolean;
  onClose: () => void;
  onSelectLayout: (id: string) => Promise<void>;
  onRenameLayout: (layout: ChartLayoutSummaryDto, newName: string) => Promise<void>;
  onDeleteLayout: (id: string) => Promise<void>;
  onCreateNew: () => void;
}

export function OpenLayoutModal({
  open,
  layouts,
  activeLayoutId,
  loading,
  onClose,
  onSelectLayout,
  onRenameLayout,
  onDeleteLayout,
  onCreateNew,
}: OpenLayoutModalProps) {
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setEditingId(null);
      setConfirmDeleteId(null);
      setError(null);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return layouts;
    return layouts.filter((l) => l.name.toLowerCase().includes(q));
  }, [layouts, query]);

  const handleRenameSubmit = async (layout: ChartLayoutSummaryDto) => {
    const trimmed = editValue.trim();
    if (!trimmed) return;
    setBusyId(layout.id);
    setError(null);
    try {
      await onRenameLayout(layout, trimmed);
      setEditingId(null);
    } catch (err) {
      setError(err instanceof KestrelApiError ? err.message : 'Rename failed');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteConfirm = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      await onDeleteLayout(id);
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err instanceof KestrelApiError ? err.message : 'Delete failed');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Open Chart Layout" maxWidth="max-w-lg">
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              autoFocus
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search saved layouts…"
              aria-label="Search saved layouts"
              className="w-full h-8 pl-8 pr-3 text-xs rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[#2962FF]"
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              onClose();
              onCreateNew();
            }}
          >
            New Layout
          </Button>
        </div>

        {error && (
          <div role="alert" className="text-xs text-[#F23645] bg-[#F23645]/10 border border-[#F23645]/30 rounded px-3 py-2">
            {error}
          </div>
        )}

        <div className="max-h-80 overflow-y-auto divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-md bg-[var(--bg-canvas)]">
          {loading ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
              <Loader2 className="w-4 h-4 animate-spin text-[#2962FF]" />
              <span>Loading layouts…</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              {query ? 'No layouts match your search.' : 'No saved layouts yet.'}
            </div>
          ) : (
            filtered.map((layout) => {
              const isCurrent = layout.id === activeLayoutId;
              const isEditing = editingId === layout.id;
              const isDeleting = confirmDeleteId === layout.id;
              const isBusy = busyId === layout.id;

              return (
                <div
                  key={layout.id}
                  className={`px-3 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                    isCurrent ? 'bg-[#2962FF]/10' : 'hover:bg-[var(--bg-panel)]/60'
                  }`}
                >
                  {isEditing ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleRenameSubmit(layout);
                      }}
                      className="flex-1 flex items-center gap-1.5"
                    >
                      <input
                        autoFocus
                        type="text"
                        maxLength={80}
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        className="flex-1 h-7 px-2 text-xs rounded bg-[var(--bg-surface)] border border-[#2962FF] text-[var(--text-primary)] focus:outline-none"
                      />
                      <Button type="submit" size="sm" disabled={isBusy}>
                        Save
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditingId(null)}
                      >
                        Cancel
                      </Button>
                    </form>
                  ) : isDeleting ? (
                    <div className="flex-1 flex items-center justify-between gap-2">
                      <span className="text-xs text-[#F23645]">
                        Delete <strong>{layout.name}</strong> and its drawings?
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleDeleteConfirm(layout.id)}
                        >
                          {isBusy ? 'Deleting…' : 'Delete'}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          setBusyId(layout.id);
                          try {
                            await onSelectLayout(layout.id);
                            onClose();
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="flex-1 min-w-0 text-left cursor-pointer focus-visible:outline-none"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                            {layout.name}
                          </span>
                          {isCurrent && (
                            <span className="px-1.5 py-0.5 rounded bg-[#2962FF]/20 text-[#2962FF] text-[10px] font-semibold inline-flex items-center gap-0.5 shrink-0">
                              <Check className="w-2.5 h-2.5" />
                              Current
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 text-[11px] text-[var(--text-muted)]">
                          <span>
                            {layout.pairCount} {layout.pairCount === 1 ? 'pair' : 'pairs'}
                          </span>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            Modified {formatLayoutTimestamp(layout.updatedAt)}
                          </span>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          title="Rename layout"
                          aria-label={`Rename ${layout.name}`}
                          onClick={() => {
                            setEditingId(layout.id);
                            setEditValue(layout.name);
                            setConfirmDeleteId(null);
                          }}
                          className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Delete layout"
                          aria-label={`Delete ${layout.name}`}
                          disabled={layouts.length <= 1}
                          onClick={() => {
                            setConfirmDeleteId(layout.id);
                            setEditingId(null);
                          }}
                          className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[#F23645] hover:bg-[#F23645]/10 disabled:opacity-30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* Share Layout Modal                                                         */
/* -------------------------------------------------------------------------- */

interface ShareLayoutModalProps {
  open: boolean;
  layoutId: string | null;
  layoutName: string;
  onClose: () => void;
}

type ExpiryOption = 'never' | '24h' | '7d' | '30d';

export function ShareLayoutModal({
  open,
  layoutId,
  layoutName,
  onClose,
}: ShareLayoutModalProps) {
  const [shares, setShares] = useState<LayoutShareDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [expiry, setExpiry] = useState<ExpiryOption>('never');
  const [snapshotMode, setSnapshotMode] = useState(false);
  const [newlyCreated, setNewlyCreated] = useState<CreatedLayoutShareDto | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadShares = async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const list = await kestrelApi.listLayoutShares(id);
      setShares(list);
    } catch (err) {
      setError(err instanceof KestrelApiError ? err.message : 'Failed to load share links');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && layoutId) {
      setNewlyCreated(null);
      setCopied(false);
      setError(null);
      setExpiry('never');
      setSnapshotMode(false);
      void loadShares(layoutId);
    }
  }, [open, layoutId]);

  const computeExpiresAtIso = (opt: ExpiryOption): string | null => {
    if (opt === 'never') return null;
    const hours = opt === '24h' ? 24 : opt === '7d' ? 24 * 7 : 24 * 30;
    return new Date(Date.now() + hours * 3600 * 1000).toISOString();
  };

  const handleCreateShare = async () => {
    if (!layoutId) return;
    setCreating(true);
    setError(null);
    setCopied(false);
    try {
      const created = await kestrelApi.createLayoutShare(layoutId, {
        expiresAt: computeExpiresAtIso(expiry),
        snapshot: snapshotMode,
      });
      setNewlyCreated(created);
      await loadShares(layoutId);
    } catch (err) {
      setError(err instanceof KestrelApiError ? err.message : 'Failed to create share link');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (shareId: string) => {
    if (!layoutId) return;
    setRevokingId(shareId);
    setError(null);
    try {
      await kestrelApi.revokeLayoutShare(layoutId, shareId);
      if (newlyCreated?.id === shareId) {
        setNewlyCreated(null);
      }
      await loadShares(layoutId);
    } catch (err) {
      setError(err instanceof KestrelApiError ? err.message : 'Failed to revoke share link');
    } finally {
      setRevokingId(null);
    }
  };

  const fullShareUrl = newlyCreated ? `${window.location.origin}${newlyCreated.sharePath}` : '';

  const handleCopy = async () => {
    if (!fullShareUrl) return;
    try {
      await navigator.clipboard.writeText(fullShareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={`Share "${layoutName}"`} maxWidth="max-w-lg">
      <div className="space-y-4">
        <p className="text-xs text-[var(--text-secondary)]">
          Create a read-only link anyone can view without signing in. Shared views never expose your
          email, name, or account details.
        </p>

        {/* Create new share form */}
        <div className="p-3 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="share-expiry-select"
                className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
              >
                Link Expiry
              </label>
              <select
                id="share-expiry-select"
                value={expiry}
                onChange={(e) => setExpiry(e.target.value as ExpiryOption)}
                className="w-full h-8 px-2 text-xs rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[#2962FF]"
              >
                <option value="never">No expiration</option>
                <option value="24h">24 hours</option>
                <option value="7d">7 days</option>
                <option value="30d">30 days</option>
              </select>
            </div>

            <div className="flex items-end">
              <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer select-none h-8">
                <input
                  type="checkbox"
                  checked={snapshotMode}
                  onChange={(e) => setSnapshotMode(e.target.checked)}
                  className="accent-[#2962FF]"
                />
                <span>Freeze as snapshot</span>
              </label>
            </div>
          </div>

          <div className="text-[11px] text-[var(--text-muted)]">
            {snapshotMode
              ? 'Frozen snapshot: later edits to your layout will not change what this link shows.'
              : 'Live link: updates or deletions to this layout are reflected automatically.'}
          </div>

          <Button
            type="button"
            onClick={handleCreateShare}
            disabled={creating || !layoutId}
            className="w-full"
          >
            {creating ? 'Creating link…' : 'Create Read-Only Share Link'}
          </Button>
        </div>

        {/* One-time token banner */}
        {newlyCreated && (
          <div className="p-3 rounded-md bg-[#089981]/10 border border-[#089981]/40 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-[#089981]">
              <span className="flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5" />
                Share link ready — copy it now
              </span>
              <span className="text-[10px] font-normal">Shown once only</span>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                readOnly
                value={fullShareUrl}
                onFocus={(e) => e.currentTarget.select()}
                aria-label="Generated share URL"
                className="flex-1 h-8 px-2 text-xs font-mono rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
              />
              <Button type="button" size="sm" onClick={handleCopy}>
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy
                  </>
                )}
              </Button>
              <a
                href={newlyCreated.sharePath}
                target="_blank"
                rel="noopener noreferrer"
                title="Open shared view in new tab"
                className="h-8 w-8 flex items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="text-xs text-[#F23645] bg-[#F23645]/10 border border-[#F23645]/30 rounded px-3 py-2">
            {error}
          </div>
        )}

        {/* Existing links list */}
        <div className="space-y-1.5">
          <div className="text-xs font-semibold text-[var(--text-secondary)]">
            Existing Share Links ({shares.filter((s) => s.active).length} active)
          </div>
          <div className="max-h-48 overflow-y-auto divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-md bg-[var(--bg-canvas)]">
            {loading ? (
              <div className="py-5 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Loading links…
              </div>
            ) : shares.length === 0 ? (
              <div className="py-5 text-center text-xs text-[var(--text-muted)]">
                No share links created for this layout yet.
              </div>
            ) : (
              shares.map((s) => (
                <div
                  key={s.id}
                  className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          s.active
                            ? 'bg-[#089981]/15 text-[#089981]'
                            : 'bg-[var(--bg-panel)] text-[var(--text-muted)]'
                        }`}
                      >
                        {s.active ? 'Active' : s.revokedAt ? 'Revoked' : 'Expired'}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-[var(--bg-panel)] text-[var(--text-secondary)] text-[10px]">
                        {s.snapshotMode ? 'Frozen Snapshot' : 'Live'}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      Created {formatLayoutTimestamp(s.createdAt)}
                      {s.expiresAt
                        ? ` · Expires ${new Date(s.expiresAt).toLocaleDateString()}`
                        : ' · Never expires'}
                    </div>
                  </div>
                  {s.active && (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={revokingId === s.id}
                      onClick={() => void handleRevoke(s.id)}
                    >
                      {revokingId === s.id ? 'Revoking…' : 'Revoke'}
                    </Button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* 409 Optimistic Lock Conflict Modal                                         */
/* -------------------------------------------------------------------------- */

interface LayoutConflictModalProps {
  conflict: LayoutConflictInfo | null;
  busy: boolean;
  onReloadServer: () => void;
  onSaveAsNew: () => void;
  onDismiss: () => void;
}

export function LayoutConflictModal({
  conflict,
  busy,
  onReloadServer,
  onSaveAsNew,
  onDismiss,
}: LayoutConflictModalProps) {
  return (
    <Modal
      open={Boolean(conflict)}
      onClose={onDismiss}
      title="Layout Conflict Detected"
      maxWidth="max-w-md"
    >
      {conflict && (
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 p-3 rounded-md bg-[#F0B90B]/10 border border-[#F0B90B]/35 text-xs text-[var(--text-primary)]">
            <AlertTriangle className="w-4 h-4 text-[#F0B90B] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold">
                &ldquo;{conflict.layoutName}&rdquo; was updated in another tab or session.
              </div>
              <div className="text-[var(--text-secondary)]">
                Your workspace is on version <span className="font-mono">v{conflict.localVersion}</span>,
                while the server is on{' '}
                <span className="font-mono">
                  {conflict.serverVersion >= 0 ? `v${conflict.serverVersion}` : 'a newer version'}
                </span>
                . Choose how to resolve this conflict:
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={onReloadServer}
            >
              Reload server version
            </Button>
            <Button type="button" disabled={busy} onClick={onSaveAsNew}>
              Save my version as a new layout
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
