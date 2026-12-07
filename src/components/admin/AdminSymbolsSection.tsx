import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Layers,
  Plus,
  Power,
  RefreshCw,
  Search,
} from 'lucide-react';
import { AdminSymbolDto, kestrelApi, KestrelApiError, PageResponse } from '../../api/kestrelApi';
import { usePlatform } from '../../context/PlatformContext';
import { Button, Input, Modal, Panel, Select } from '../ui/DesignSystem';
import { KestrelLoader } from '../ui/KestrelLoader';

const ASSET_CLASSES: AdminSymbolDto['assetClass'][] = [
  'Stocks',
  'Crypto',
  'Forex',
  'Indices',
  'Commodities',
];

export function AdminSymbolsSection() {
  const { pushToast } = usePlatform();
  const [page, setPage] = useState(0);
  const [data, setData] = useState<PageResponse<AdminSymbolDto> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [assetFilter, setAssetFilter] = useState<'ALL' | AdminSymbolDto['assetClass']>('ALL');
  const [activeFilter, setActiveFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AdminSymbolDto | null>(null);
  const [symbolCode, setSymbolCode] = useState('');
  const [name, setName] = useState('');
  const [exchange, setExchange] = useState('');
  const [assetClass, setAssetClass] = useState<AdminSymbolDto['assetClass']>('Stocks');
  const [sector, setSector] = useState('');
  const [priceScale, setPriceScale] = useState('2');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [toggleTarget, setToggleTarget] = useState<AdminSymbolDto | null>(null);
  const [toggling, setToggling] = useState(false);

  const loadSymbols = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await kestrelApi.listAdminSymbols(page, 100);
      setData(res);
    } catch (err) {
      setError(err instanceof KestrelApiError ? err.message : 'Failed to load symbols');
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    void loadSymbols();
  }, [loadSymbols]);

  const filteredItems = useMemo(() => {
    const items = data?.items || [];
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (assetFilter !== 'ALL' && item.assetClass !== assetFilter) return false;
      if (activeFilter === 'ACTIVE' && !item.active) return false;
      if (activeFilter === 'INACTIVE' && item.active) return false;
      if (!q) return true;
      return (
        item.symbol.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.exchange.toLowerCase().includes(q) ||
        (item.sector || '').toLowerCase().includes(q)
      );
    });
  }, [data, query, assetFilter, activeFilter]);

  const openCreateModal = () => {
    setEditing(null);
    setSymbolCode('');
    setName('');
    setExchange('');
    setAssetClass('Stocks');
    setSector('');
    setPriceScale('2');
    setFormError(null);
    setFormOpen(true);
  };

  const openEditModal = (sym: AdminSymbolDto) => {
    setEditing(sym);
    setSymbolCode(sym.symbol);
    setName(sym.name);
    setExchange(sym.exchange);
    setAssetClass(sym.assetClass);
    setSector(sym.sector || '');
    setPriceScale(String(sym.priceScale));
    setFormError(null);
    setFormOpen(true);
  };

  const handleSaveSymbol = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedSym = symbolCode.trim().toUpperCase();
    const trimmedName = name.trim();
    const trimmedEx = exchange.trim().toUpperCase();
    const parsedScale = Number(priceScale);

    if (!editing && !/^[A-Z0-9._/-]{1,24}$/.test(trimmedSym)) {
      setFormError('Symbol code must be 1–24 uppercase letters, numbers, or . _ / -');
      return;
    }
    if (!trimmedName || !trimmedEx) {
      setFormError('Name and exchange are required.');
      return;
    }
    if (!Number.isInteger(parsedScale) || parsedScale < 0 || parsedScale > 8) {
      setFormError('Price decimals must be an integer between 0 and 8.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        const updated = await kestrelApi.updateAdminSymbol(editing.id, {
          name: trimmedName,
          exchange: trimmedEx,
          assetClass,
          sector: sector.trim(),
          priceScale: parsedScale,
        });
        pushToast({
          title: 'Symbol updated',
          description: `${updated.symbol} (${updated.name})`,
          variant: 'success',
        });
      } else {
        const created = await kestrelApi.createAdminSymbol({
          symbol: trimmedSym,
          name: trimmedName,
          exchange: trimmedEx,
          assetClass,
          sector: sector.trim(),
          priceScale: parsedScale,
        });
        pushToast({
          title: 'Symbol created',
          description: `${created.symbol} added and backfill scheduled`,
          variant: 'success',
        });
      }
      setFormOpen(false);
      await loadSymbols();
    } catch (err) {
      setFormError(err instanceof KestrelApiError ? err.message : 'Failed to save symbol');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmToggleActive = async () => {
    if (!toggleTarget) return;
    setToggling(true);
    try {
      const updated = await kestrelApi.updateAdminSymbol(toggleTarget.id, {
        active: !toggleTarget.active,
      });
      pushToast({
        title: updated.active ? 'Symbol activated' : 'Symbol deactivated',
        description: updated.active
          ? `${updated.symbol} is now active`
          : `${updated.symbol} deactivated (ticks stopped & active alerts expired)`,
        variant: 'info',
      });
      setToggleTarget(null);
      await loadSymbols();
    } catch (err) {
      pushToast({
        title: 'Status update failed',
        description: err instanceof KestrelApiError ? err.message : 'Could not update symbol',
        variant: 'error',
      });
    } finally {
      setToggling(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[var(--text-primary)] tracking-tight">Symbols</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Manage tradable instruments, decimal precision, and active status
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadSymbols()}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button type="button" size="sm" onClick={openCreateModal}>
            <Plus className="w-3.5 h-3.5" />
            Add Symbol
          </Button>
        </div>
      </div>

      {/* Reserved slot for future automatic symbol catalog sync */}
      <div className="px-3.5 py-2.5 rounded-md border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-[var(--text-secondary)]">
          <Layers className="w-4 h-4 text-[#2962FF] shrink-0" />
          <span>
            <strong className="text-[var(--text-primary)]">Automatic Symbol Catalog</strong> —
            provider-driven instrument discovery & catalog sync will be plugged in here.
          </span>
        </div>
        <span className="px-2 py-0.5 rounded bg-[var(--bg-panel)] text-[10px] font-mono text-[var(--text-muted)]">
          Planned
        </span>
      </div>

      {/* Filters */}
      <Panel className="p-3 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by symbol, name, exchange, or sector…"
            aria-label="Filter symbols"
            className="w-full h-8 pl-8 pr-3 text-xs rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[#2962FF]"
          />
        </div>

        <Select
          aria-label="Filter by asset class"
          value={assetFilter}
          onChange={(e) => setAssetFilter(e.target.value as 'ALL' | AdminSymbolDto['assetClass'])}
        >
          <option value="ALL">All Asset Classes</option>
          {ASSET_CLASSES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Filter by active status"
          value={activeFilter}
          onChange={(e) => setActiveFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}
        >
          <option value="ALL">All Statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="INACTIVE">Inactive</option>
        </Select>
      </Panel>

      {error && (
        <div role="alert" className="flex items-center gap-2 text-xs text-[#F23645] bg-[#F23645]/10 border border-[#F23645]/30 rounded px-3 py-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Symbols Table */}
      <Panel className="overflow-hidden relative min-h-[220px]">
        {loading && !data && <KestrelLoader variant="overlay" size="sm" label="Loading symbols..." />}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] text-[var(--text-muted)] uppercase tracking-wider">
                <th className="py-2.5 px-3 font-semibold">Symbol</th>
                <th className="py-2.5 px-3 font-semibold">Name</th>
                <th className="py-2.5 px-3 font-semibold">Exchange</th>
                <th className="py-2.5 px-3 font-semibold">Asset Class</th>
                <th className="py-2.5 px-3 font-semibold">Decimals</th>
                <th className="py-2.5 px-3 font-semibold">Status</th>
                <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filteredItems.map((sym) => (
                <tr key={sym.id} className="hover:bg-[var(--bg-panel)]/50 transition-colors">
                  <td className="py-2.5 px-3 font-mono font-semibold text-[var(--text-primary)]">
                    {sym.symbol}
                  </td>
                  <td className="py-2.5 px-3 text-[var(--text-primary)]">
                    <div>{sym.name}</div>
                    {sym.sector && (
                      <div className="text-[10px] text-[var(--text-muted)]">{sym.sector}</div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[var(--text-secondary)]">
                    {sym.exchange}
                  </td>
                  <td className="py-2.5 px-3">
                    <span className="px-2 py-0.5 rounded bg-[var(--bg-panel)] text-[10px] font-medium text-[var(--text-secondary)]">
                      {sym.assetClass}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[var(--text-secondary)]">
                    {sym.priceScale}
                  </td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`inline-flex px-2 py-0.5 rounded text-[10px] font-semibold ${
                        sym.active
                          ? 'bg-[#089981]/15 text-[#089981]'
                          : 'bg-[#F23645]/15 text-[#F23645]'
                      }`}
                    >
                      {sym.active ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => openEditModal(sym)}
                      >
                        <Edit3 className="w-3 h-3" />
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant={sym.active ? 'danger' : 'secondary'}
                        size="sm"
                        onClick={() => setToggleTarget(sym)}
                      >
                        <Power className="w-3 h-3" />
                        {sym.active ? 'Deactivate' : 'Activate'}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && filteredItems.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[var(--text-muted)]">
                    No symbols match your filter criteria.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {data && data.totalPages > 1 && (
          <div className="px-3 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>
              Page <strong className="font-mono">{data.page + 1}</strong> of{' '}
              <strong className="font-mono">{data.totalPages}</strong> ({data.totalElements} symbols)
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

      {/* Create / Edit Symbol Modal */}
      <Modal
        open={formOpen}
        onClose={() => !saving && setFormOpen(false)}
        title={editing ? `Edit ${editing.symbol}` : 'Add New Symbol'}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSaveSymbol} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Symbol Code
              </label>
              <Input
                value={symbolCode}
                onChange={(e) => setSymbolCode(e.target.value)}
                disabled={Boolean(editing)}
                placeholder="e.g. AAPL, EUR/USD"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Exchange
              </label>
              <Input
                value={exchange}
                onChange={(e) => setExchange(e.target.value)}
                placeholder="e.g. NASDAQ, BINANCE"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Display Name
            </label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Apple Inc."
              required
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Asset Class
              </label>
              <Select
                value={assetClass}
                onChange={(e) => setAssetClass(e.target.value as AdminSymbolDto['assetClass'])}
                className="w-full"
              >
                {ASSET_CLASSES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Decimals
              </label>
              <Input
                type="number"
                min={0}
                max={8}
                value={priceScale}
                onChange={(e) => setPriceScale(e.target.value)}
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Sector / Base (optional)
            </label>
            <Input
              value={sector}
              onChange={(e) => setSector(e.target.value)}
              placeholder="e.g. Technology, Major FX"
            />
          </div>

          {formError && (
            <div role="alert" className="text-xs text-[#F23645] bg-[#F23645]/10 border border-[#F23645]/30 rounded px-3 py-2">
              {formError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" disabled={saving} onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save Changes' : 'Create Symbol'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Soft Deactivate / Activate Confirmation */}
      <Modal
        open={Boolean(toggleTarget)}
        onClose={() => !toggling && setToggleTarget(null)}
        title={toggleTarget?.active ? 'Deactivate Symbol?' : 'Activate Symbol?'}
        maxWidth="max-w-sm"
      >
        {toggleTarget && (
          <div className="space-y-4">
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {toggleTarget.active
                ? `Soft-deactivating ${toggleTarget.symbol} hides it from active trading lists, stops live ticks, and expires active alerts for this symbol.`
                : `Re-activating ${toggleTarget.symbol} restores it to the active market catalog.`}
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={toggling}
                onClick={() => setToggleTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant={toggleTarget.active ? 'danger' : 'primary'}
                disabled={toggling}
                onClick={() => void handleConfirmToggleActive()}
              >
                {toggling ? 'Updating…' : toggleTarget.active ? 'Deactivate' : 'Activate'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
