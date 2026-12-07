import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronDown,
  Cloud,
  CloudOff,
  Copy,
  Edit3,
  FolderOpen,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Share2,
} from 'lucide-react';
import { LayoutSaveStatus } from '../../utils/layoutHelpers';

interface LayoutMenuProps {
  layoutName: string;
  autoSave: boolean;
  saveStatus: LayoutSaveStatus;
  saveError?: string | null;
  onSaveNow: () => void;
  onToggleAutoSave: () => void;
  onOpenRename: () => void;
  onMakeCopy: () => void;
  onOpenShare: () => void;
  onDownloadImage: () => void;
  onOpenCreateNew: () => void;
  onOpenBrowseLayouts: () => void;
}

export function LayoutMenu({
  layoutName,
  autoSave,
  saveStatus,
  saveError,
  onSaveNow,
  onToggleAutoSave,
  onOpenRename,
  onMakeCopy,
  onOpenShare,
  onDownloadImage,
  onOpenCreateNew,
  onOpenBrowseLayouts,
}: LayoutMenuProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; right: number }>({ top: 48, right: 16 });

  useEffect(() => {
    if (!open) return;
    const updatePos = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      setMenuPos({
        top: Math.round(rect.bottom + 6),
        right: Math.max(8, Math.round(window.innerWidth - rect.right)),
      });
    };
    updatePos();

    const onDown = (e: MouseEvent) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target as Node) &&
        triggerRef.current &&
        !triggerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePos);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePos);
    };
  }, [open]);

  const runAndClose = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <div className="flex items-center gap-0.5">
      {/* Direct Save + Layout Name Button */}
      <button
        type="button"
        onClick={onSaveNow}
        title={
          saveStatus === 'error'
            ? `Save failed: ${saveError || 'Offline or server error'} — click to retry`
            : `Save "${layoutName}" (Ctrl+S)`
        }
        className="h-8 px-2 flex items-center gap-1.5 rounded-l text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-panel)] border border-transparent hover:border-[var(--border-subtle)] transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF]"
      >
        {saveStatus === 'saving' ? (
          <Loader2 className="w-3.5 h-3.5 text-[#2962FF] animate-spin shrink-0" />
        ) : saveStatus === 'error' ? (
          <CloudOff className="w-3.5 h-3.5 text-[#F23645] shrink-0" />
        ) : saveStatus === 'unsaved' ? (
          <Save className="w-3.5 h-3.5 text-[#F0B90B] shrink-0" />
        ) : (
          <Cloud className="w-3.5 h-3.5 text-[#089981] shrink-0" />
        )}
        <span className="max-w-[128px] truncate hidden md:inline">{layoutName}</span>
        <span
          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
            saveStatus === 'saving'
              ? 'bg-[#2962FF]/15 text-[#2962FF]'
              : saveStatus === 'unsaved'
              ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
              : saveStatus === 'error'
              ? 'bg-[#F23645]/15 text-[#F23645]'
              : 'bg-[var(--bg-panel)] text-[var(--text-secondary)]'
          }`}
        >
          {saveStatus === 'saving'
            ? 'Saving…'
            : saveStatus === 'unsaved'
            ? 'Save'
            : saveStatus === 'error'
            ? 'Retry'
            : 'Saved'}
        </span>
      </button>

      {/* Dropdown Trigger */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Layout actions menu"
        title="Layout options"
        className={`h-8 w-6 flex items-center justify-center rounded-r border border-transparent transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
          open
            ? 'bg-[var(--bg-panel)] text-[var(--text-primary)] border-[var(--border-subtle)]'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
        }`}
      >
        <ChevronDown className="w-3.5 h-3.5" />
      </button>

      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Chart layout menu"
          style={{ position: 'fixed', top: menuPos.top, right: menuPos.right }}
          className="z-50 w-64 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl py-1.5 text-xs text-[var(--text-primary)]"
        >
          {/* Status header */}
          <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-semibold text-[var(--text-primary)] truncate">{layoutName}</div>
              <div className="text-[10px] text-[var(--text-muted)] flex items-center gap-1 mt-0.5">
                {saveStatus === 'saving' && <span>Saving changes…</span>}
                {saveStatus === 'saved' && <span className="text-[#089981]">All changes saved</span>}
                {saveStatus === 'unsaved' && (
                  <span className="text-[#F0B90B]">Unsaved changes</span>
                )}
                {saveStatus === 'error' && (
                  <span className="text-[#F23645] flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    <span className="truncate">{saveError || 'Offline or save error'}</span>
                  </span>
                )}
              </div>
            </div>
            {saveStatus === 'error' && (
              <button
                type="button"
                onClick={() => runAndClose(onSaveNow)}
                className="px-1.5 py-0.5 rounded bg-[#F23645]/15 text-[#F23645] hover:bg-[#F23645]/25 text-[10px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
              >
                <RefreshCw className="w-2.5 h-2.5" />
                Retry
              </button>
            )}
          </div>

          <div className="py-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => runAndClose(onSaveNow)}
              className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-[var(--bg-panel)] cursor-pointer text-left focus-visible:outline-none focus-visible:bg-[var(--bg-panel)]"
            >
              <span className="flex items-center gap-2">
                <Save className="w-3.5 h-3.5 text-[#2962FF]" />
                <span>Save layout</span>
              </span>
              <span className="text-[10px] font-mono text-[var(--text-muted)]">Ctrl+S</span>
            </button>

            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={autoSave}
              onClick={onToggleAutoSave}
              className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-[var(--bg-panel)] cursor-pointer text-left focus-visible:outline-none focus-visible:bg-[var(--bg-panel)]"
            >
              <span className="flex items-center gap-2">
                <Check className={`w-3.5 h-3.5 ${autoSave ? 'text-[#089981]' : 'opacity-0'}`} />
                <span>Auto-save</span>
              </span>
              <span
                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                  autoSave
                    ? 'bg-[#089981]/15 text-[#089981]'
                    : 'bg-[var(--bg-panel)] text-[var(--text-muted)]'
                }`}
              >
                {autoSave ? 'ON' : 'OFF'}
              </span>
            </button>
          </div>

          <div className="border-t border-[var(--border-subtle)] py-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => runAndClose(onOpenRename)}
              className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--bg-panel)] cursor-pointer text-left focus-visible:outline-none focus-visible:bg-[var(--bg-panel)]"
            >
              <Edit3 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              <span>Rename…</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => runAndClose(onMakeCopy)}
              className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--bg-panel)] cursor-pointer text-left focus-visible:outline-none focus-visible:bg-[var(--bg-panel)]"
            >
              <Copy className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              <span>Make a copy</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => runAndClose(onOpenShare)}
              className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--bg-panel)] cursor-pointer text-left focus-visible:outline-none focus-visible:bg-[var(--bg-panel)]"
            >
              <Share2 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              <span>Share layout…</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => runAndClose(onDownloadImage)}
              className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--bg-panel)] cursor-pointer text-left focus-visible:outline-none focus-visible:bg-[var(--bg-panel)]"
            >
              <Camera className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              <span>Download chart image</span>
            </button>
          </div>

          <div className="border-t border-[var(--border-subtle)] py-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => runAndClose(onOpenCreateNew)}
              className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--bg-panel)] cursor-pointer text-left focus-visible:outline-none focus-visible:bg-[var(--bg-panel)]"
            >
              <Plus className="w-3.5 h-3.5 text-[#2962FF]" />
              <span>Create new layout…</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => runAndClose(onOpenBrowseLayouts)}
              className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--bg-panel)] cursor-pointer text-left focus-visible:outline-none focus-visible:bg-[var(--bg-panel)]"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              <span>Open layout…</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
