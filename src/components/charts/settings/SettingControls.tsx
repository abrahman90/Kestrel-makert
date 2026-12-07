import React from 'react';
import { HelpCircle } from 'lucide-react';
import { Select } from '../../ui/DesignSystem';

export function SettingSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2.5 pb-4 mb-4 border-b border-[var(--border-subtle)] last:border-b-0 last:pb-0 last:mb-0">
      <h4 className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
        {title}
      </h4>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

export function SettingCheckbox({
  label,
  checked,
  onChange,
  tooltip,
  rightContent,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  tooltip?: string;
  rightContent?: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 min-h-[28px]">
      <label
        className={`flex items-center gap-2 text-xs select-none ${
          disabled
            ? 'opacity-50 cursor-not-allowed text-[var(--text-muted)]'
            : 'cursor-pointer text-[var(--text-primary)]'
        }`}
      >
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="w-3.5 h-3.5 accent-[#2962FF] rounded cursor-pointer disabled:cursor-not-allowed shrink-0"
        />
        <span>{label}</span>
        {tooltip && (
          <span
            title={tooltip}
            aria-label={tooltip}
            className="inline-flex items-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </span>
        )}
      </label>
      {rightContent && <div className="flex items-center gap-2 shrink-0">{rightContent}</div>}
    </div>
  );
}

export function SettingSelect<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  className = 'w-44',
}: {
  label?: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
}) {
  const selectEl = (
    <Select
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as T)}
      aria-label={label}
      className={`h-7 text-xs ${className}`}
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </Select>
  );

  if (!label) return selectEl;

  return (
    <div className="flex items-center justify-between gap-3 min-h-[28px]">
      <span className="text-xs text-[var(--text-primary)]">{label}</span>
      {selectEl}
    </div>
  );
}

export function SettingColor({
  value,
  fallback,
  onChange,
  ariaLabel,
  allowClear = false,
  disabled = false,
}: {
  value?: string;
  fallback: string;
  onChange: (hex: string) => void;
  ariaLabel: string;
  allowClear?: boolean;
  disabled?: boolean;
}) {
  const effectiveHex =
    value && /^#[0-9a-fA-F]{6}$/.test(value)
      ? value
      : /^#[0-9a-fA-F]{6}$/.test(fallback)
      ? fallback
      : '#2962FF';

  return (
    <div className="inline-flex items-center gap-1">
      <label
        title={`${ariaLabel} (${value || fallback})`}
        className={`relative inline-flex items-center justify-center w-7 h-6 rounded border border-[var(--border-strong)] overflow-hidden transition-colors ${
          disabled
            ? 'opacity-45 pointer-events-none'
            : 'cursor-pointer hover:border-[#2962FF]'
        }`}
        style={{ backgroundColor: value || fallback }}
      >
        <input
          type="color"
          value={effectiveHex}
          disabled={disabled}
          aria-label={ariaLabel}
          onChange={(e) => onChange(e.target.value)}
          className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
        />
      </label>
      {allowClear && value && (
        <button
          type="button"
          onClick={() => onChange('')}
          title="Use theme default"
          className="text-[10px] px-1 py-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
        >
          Auto
        </button>
      )}
    </div>
  );
}
