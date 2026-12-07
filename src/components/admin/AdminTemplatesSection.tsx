import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Bookmark, Edit3, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { AdminSystemTemplateDto, kestrelApi, KestrelApiError } from '../../api/kestrelApi';
import { usePlatform } from '../../context/PlatformContext';
import { ALL_DRAWING_TOOLS } from '../../data/drawingToolsCatalog';
import { LineStyle } from '../../types/market';
import { Button, Input, Modal, Panel, Select } from '../ui/DesignSystem';
import { KestrelLoader } from '../ui/KestrelLoader';

const TOOL_OPTIONS = ALL_DRAWING_TOOLS.map((t) => ({ id: t.id, name: t.name }));

export function AdminTemplatesSection() {
  const { pushToast } = usePlatform();
  const [templates, setTemplates] = useState<AdminSystemTemplateDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AdminSystemTemplateDto | null>(null);
  const [name, setName] = useState('');
  const [tool, setTool] = useState('trendline');
  const [color, setColor] = useState('#2962FF');
  const [lineWidth, setLineWidth] = useState('2');
  const [lineStyle, setLineStyle] = useState<LineStyle>('solid');
  const [opacity, setOpacity] = useState('1');
  const [isDefaultForTool, setIsDefaultForTool] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<AdminSystemTemplateDto | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await kestrelApi.listAdminSystemTemplates();
      setTemplates(list);
    } catch (err) {
      setError(err instanceof KestrelApiError ? err.message : 'Failed to load system templates');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setTool('trendline');
    setColor('#2962FF');
    setLineWidth('2');
    setLineStyle('solid');
    setOpacity('1');
    setIsDefaultForTool(false);
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (tpl: AdminSystemTemplateDto) => {
    setEditing(tpl);
    setName(tpl.name);
    setTool(tpl.tool);
    setColor(tpl.config?.color || '#2962FF');
    setLineWidth(String(tpl.config?.lineWidth ?? 2));
    setLineStyle((tpl.config?.lineStyle as LineStyle) || 'solid');
    setOpacity(String(tpl.config?.opacity ?? 1));
    setIsDefaultForTool(Boolean(tpl.isDefaultForTool));
    setFormError(null);
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const lw = Number(lineWidth);
    const op = Number(opacity);
    if (!trimmedName) {
      setFormError('Template name is required.');
      return;
    }
    if (!Number.isFinite(lw) || lw < 0.5 || lw > 10) {
      setFormError('Line width must be between 0.5 and 10.');
      return;
    }
    if (!Number.isFinite(op) || op < 0.1 || op > 1) {
      setFormError('Opacity must be between 0.1 and 1.0.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const config = {
        ...(editing?.config || {}),
        color,
        lineWidth: lw,
        lineStyle,
        opacity: op,
      };
      if (editing) {
        const updated = await kestrelApi.updateAdminSystemTemplate(editing.id, {
          name: trimmedName,
          config,
          isDefaultForTool,
        });
        pushToast({
          title: 'System template updated',
          description: updated.name,
          variant: 'success',
        });
      } else {
        const created = await kestrelApi.createAdminSystemTemplate({
          name: trimmedName,
          tool,
          config,
          isDefaultForTool,
        });
        pushToast({
          title: 'System template created',
          description: created.name,
          variant: 'success',
        });
      }
      setFormOpen(false);
      await loadTemplates();
    } catch (err) {
      setFormError(err instanceof KestrelApiError ? err.message : 'Failed to save template');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await kestrelApi.deleteAdminSystemTemplate(deleteTarget.id);
      pushToast({
        title: 'System template deleted',
        description: deleteTarget.name,
        variant: 'info',
      });
      setDeleteTarget(null);
      await loadTemplates();
    } catch (err) {
      pushToast({
        title: 'Delete failed',
        description: err instanceof KestrelApiError ? err.message : 'Could not delete template',
        variant: 'error',
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[var(--text-primary)] tracking-tight">
            System Drawing Templates
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Shared default templates available to all Kestrel workspace users
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadTemplates()}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button type="button" size="sm" onClick={openCreate}>
            <Plus className="w-3.5 h-3.5" />
            New System Template
          </Button>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 text-xs text-[#F23645] bg-[#F23645]/10 border border-[#F23645]/30 rounded px-3 py-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <Panel className="overflow-hidden relative min-h-[220px]">
        {loading && templates.length === 0 && (
          <KestrelLoader variant="overlay" size="sm" label="Loading system templates..." />
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] text-[var(--text-muted)] uppercase tracking-wider">
                <th className="py-2.5 px-3 font-semibold">Name</th>
                <th className="py-2.5 px-3 font-semibold">Tool</th>
                <th className="py-2.5 px-3 font-semibold">Style</th>
                <th className="py-2.5 px-3 font-semibold">Default</th>
                <th className="py-2.5 px-3 font-semibold">Updated</th>
                <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {templates.map((tpl) => (
                <tr key={tpl.id} className="hover:bg-[var(--bg-panel)]/50 transition-colors">
                  <td className="py-2.5 px-3 font-semibold text-[var(--text-primary)] flex items-center gap-2">
                    <Bookmark className="w-3.5 h-3.5 text-[#2962FF] shrink-0" />
                    <span>{tpl.name}</span>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[var(--text-secondary)]">{tpl.tool}</td>
                  <td className="py-2.5 px-3">
                    <span className="inline-flex items-center gap-2 font-mono text-[11px] text-[var(--text-secondary)]">
                      <span
                        className="w-3.5 h-3.5 rounded border border-white/20 inline-block"
                        style={{ backgroundColor: tpl.config?.color || '#2962FF' }}
                      />
                      {tpl.config?.lineWidth ?? 2}px · {tpl.config?.lineStyle || 'solid'}
                    </span>
                  </td>
                  <td className="py-2.5 px-3">
                    {tpl.isDefaultForTool ? (
                      <span className="px-2 py-0.5 rounded bg-[#089981]/15 text-[#089981] text-[10px] font-semibold">
                        Default
                      </span>
                    ) : (
                      <span className="text-[var(--text-muted)]">—</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--text-muted)]">
                    {new Date(tpl.updatedAt).toLocaleDateString()}
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <Button type="button" variant="ghost" size="sm" onClick={() => openEdit(tpl)}>
                        <Edit3 className="w-3 h-3" />
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        onClick={() => setDeleteTarget(tpl)}
                      >
                        <Trash2 className="w-3 h-3" />
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && templates.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                    No system templates configured yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* Create / Edit Template Modal */}
      <Modal
        open={formOpen}
        onClose={() => !saving && setFormOpen(false)}
        title={editing ? `Edit "${editing.name}"` : 'Create System Drawing Template'}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSave} className="space-y-3.5">
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Template Name
            </label>
            <Input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Drawing Tool
            </label>
            <Select
              value={tool}
              onChange={(e) => setTool(e.target.value)}
              disabled={Boolean(editing)}
              className="w-full"
            >
              {TOOL_OPTIONS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.id})
                </option>
              ))}
            </Select>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Stroke Color
              </label>
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="w-full h-8 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] cursor-pointer"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Line Width
              </label>
              <Input
                type="number"
                step="0.5"
                min={0.5}
                max={10}
                value={lineWidth}
                onChange={(e) => setLineWidth(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Line Style
              </label>
              <Select
                value={lineStyle}
                onChange={(e) => setLineStyle(e.target.value as LineStyle)}
                className="w-full"
              >
                <option value="solid">Solid</option>
                <option value="dashed">Dashed</option>
                <option value="dotted">Dotted</option>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Opacity (0.1–1.0)
              </label>
              <Input
                type="number"
                step="0.1"
                min={0.1}
                max={1}
                value={opacity}
                onChange={(e) => setOpacity(e.target.value)}
                required
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] h-8 cursor-pointer">
              <input
                type="checkbox"
                checked={isDefaultForTool}
                onChange={(e) => setIsDefaultForTool(e.target.checked)}
                className="accent-[#2962FF]"
              />
              <span>Default for tool</span>
            </label>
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
              {saving ? 'Saving…' : editing ? 'Save Changes' : 'Create Template'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        title="Delete System Template?"
        maxWidth="max-w-sm"
      >
        {deleteTarget && (
          <div className="space-y-4">
            <p className="text-xs text-[var(--text-secondary)]">
              Delete system template <strong className="text-[var(--text-primary)]">{deleteTarget.name}</strong>? Any user defaults pointing to it will be cleared.
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" disabled={deleting} onClick={() => setDeleteTarget(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
              >
                {deleting ? 'Deleting…' : 'Delete'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
