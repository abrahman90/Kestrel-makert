import React, { useEffect, useRef, useState } from 'react';
import {
  AlignLeft,
  Bell,
  Calendar,
  CandlestickChart,
  ChevronDown,
  LayoutGrid,
  Palette,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { Button, Input } from '../../ui/DesignSystem';
import { COMMON_TIMEZONES } from '../../../utils/chartTimezones';
import type { LineStyle } from '../../../types/market';
import type { ChartVisualSettings } from '../TradingChartCanvas';
import {
  SettingCheckbox,
  SettingColor,
  SettingSection,
  SettingSelect,
} from './SettingControls';
import {
  ChartSettingsTemplate,
  deleteChartSettingsTemplate,
  getDefaultVisualSettings,
  loadChartSettingsTemplates,
  saveChartSettingsTemplate,
} from './settingsTemplates';

export interface ChartSettingsModalProps {
  open: boolean;
  visualSettings: ChartVisualSettings;
  defaultTimezone: string;
  notifySound: boolean;
  onApply: (next: ChartVisualSettings) => void;
  onClose: () => void;
}

type SettingsTabId =
  | 'symbol'
  | 'status'
  | 'scales'
  | 'canvas'
  | 'trading'
  | 'alerts'
  | 'events';

const TABS: Array<{
  id: SettingsTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'symbol', label: 'Symbol', icon: CandlestickChart },
  { id: 'status', label: 'Status line', icon: AlignLeft },
  { id: 'scales', label: 'Scales and lines', icon: SlidersHorizontal },
  { id: 'canvas', label: 'Canvas', icon: Palette },
  { id: 'trading', label: 'Trading', icon: TrendingUp },
  { id: 'alerts', label: 'Alerts', icon: Bell },
  { id: 'events', label: 'Events', icon: Calendar },
];

const VISIBILITY_OPTIONS: Array<{ value: 'always' | 'hover' | 'hidden'; label: string }> = [
  { value: 'always', label: 'Always visible' },
  { value: 'hover', label: 'Visible on mouse over' },
  { value: 'hidden', label: 'Hidden' },
];

const LINE_STYLE_OPTIONS: Array<{ value: LineStyle; label: string }> = [
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
];

const PRECISION_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'default', label: 'Default' },
  { value: '0', label: '0 (1)' },
  { value: '1', label: '1 (0.1)' },
  { value: '2', label: '2 (0.01)' },
  { value: '3', label: '3 (0.001)' },
  { value: '4', label: '4 (0.0001)' },
  { value: '5', label: '5 (0.00001)' },
  { value: '6', label: '6 (0.000001)' },
  { value: '7', label: '7 (0.0000001)' },
  { value: '8', label: '8 (0.00000001)' },
];

export function ChartSettingsModal({
  open,
  visualSettings,
  defaultTimezone,
  notifySound,
  onApply,
  onClose,
}: ChartSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('symbol');
  const [draft, setDraft] = useState<ChartVisualSettings>(() => ({
    ...getDefaultVisualSettings(defaultTimezone),
    ...visualSettings,
    alertVolumeEnabled: visualSettings.alertVolumeEnabled ?? notifySound,
  }));

  const [templates, setTemplates] = useState<ChartSettingsTemplate[]>([]);
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const templateMenuRef = useRef<HTMLDivElement>(null);

  // Sync a fresh DRAFT copy each time the modal opens
  useEffect(() => {
    if (!open) return;
    setDraft({
      ...getDefaultVisualSettings(defaultTimezone),
      ...visualSettings,
      alertVolumeEnabled: visualSettings.alertVolumeEnabled ?? notifySound,
    });
    setTemplates(loadChartSettingsTemplates());
    setTemplateMenuOpen(false);
    setSavingTemplate(false);
    setTemplateName('');
  }, [open, visualSettings, defaultTimezone, notifySound]);

  // Discard draft on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (templateMenuOpen) {
          setTemplateMenuOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, templateMenuOpen, onClose]);

  useEffect(() => {
    if (!templateMenuOpen) return;
    const onClickOutside = (e: MouseEvent) => {
      if (templateMenuRef.current && !templateMenuRef.current.contains(e.target as Node)) {
        setTemplateMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [templateMenuOpen]);

  if (!open) return null;

  const patchDraft = (patch: Partial<ChartVisualSettings>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleSaveTemplate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!templateName.trim()) return;
    const next = saveChartSettingsTemplate(templateName, draft);
    setTemplates(next);
    setTemplateName('');
    setSavingTemplate(false);
  };

  const handleApplyTemplate = (tpl: ChartSettingsTemplate) => {
    setDraft((prev) => ({
      ...prev,
      ...tpl.settings,
    }));
    setTemplateMenuOpen(false);
  };

  const handleDeleteTemplate = (id: string) => {
    setTemplates(deleteChartSettingsTemplate(id));
  };

  const handleResetDefaults = () => {
    setDraft(getDefaultVisualSettings(defaultTimezone));
    setTemplateMenuOpen(false);
  };

  const handleConfirm = () => {
    onApply(draft);
    onClose();
  };

  const isLightTheme = draft.chartTheme !== 'dark';
  const defaultBg = isLightTheme ? '#FFFFFF' : '#131722';
  const defaultGrid = isLightTheme ? '#E0E4EE' : '#2A2E39';
  const defaultAxisText = isLightTheme ? '#3A4050' : '#787B86';
  const defaultAxisLines = isLightTheme ? '#DCE1EC' : '#2A2E39';
  const defaultCrosshair = isLightTheme ? '#131722' : '#D1D4DC';

  const timezoneOptions: Array<{ value: string; label: string }> = [
    { value: 'exchange', label: 'Exchange' },
    ...COMMON_TIMEZONES.map((z) => ({ value: z.iana, label: `${z.label} (${z.iana})` })),
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[1px] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Chart settings"
        className="w-full max-w-3xl bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[86vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-subtle)] shrink-0">
          <h3 className="text-[15px] font-semibold text-[var(--text-primary)] tracking-tight">
            Settings
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Left Vertical Tab Rail + Right Content */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          <nav
            aria-label="Chart settings sections"
            className="w-48 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 py-2 px-2 space-y-0.5 overflow-y-auto"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded text-xs font-medium transition-colors cursor-pointer text-left ${
                    active
                      ? 'bg-[#2962FF]/16 text-[#2962FF] font-semibold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex-1 min-w-0 overflow-y-auto px-5 py-4">
            {/* 1. SYMBOL TAB */}
            {activeTab === 'symbol' && (
              <div>
                <SettingSection title="Candles">
                  <SettingCheckbox
                    label="Color bars based on previous close"
                    checked={Boolean(draft.colorByPrevClose)}
                    onChange={(checked) => patchDraft({ colorByPrevClose: checked })}
                  />
                  <SettingCheckbox
                    label="Body"
                    checked={draft.bodyVisible ?? true}
                    onChange={(checked) => patchDraft({ bodyVisible: checked })}
                    rightContent={
                      <>
                        <SettingColor
                          value={draft.bodyUp}
                          fallback="#089981"
                          ariaLabel="Body up color"
                          onChange={(hex) => patchDraft({ bodyUp: hex })}
                        />
                        <SettingColor
                          value={draft.bodyDown}
                          fallback="#F23645"
                          ariaLabel="Body down color"
                          onChange={(hex) => patchDraft({ bodyDown: hex })}
                        />
                      </>
                    }
                  />
                  <SettingCheckbox
                    label="Borders"
                    checked={draft.borderVisible ?? true}
                    onChange={(checked) => patchDraft({ borderVisible: checked })}
                    rightContent={
                      <>
                        <SettingColor
                          value={draft.borderUp}
                          fallback="#089981"
                          ariaLabel="Border up color"
                          onChange={(hex) => patchDraft({ borderUp: hex })}
                        />
                        <SettingColor
                          value={draft.borderDown}
                          fallback="#F23645"
                          ariaLabel="Border down color"
                          onChange={(hex) => patchDraft({ borderDown: hex })}
                        />
                      </>
                    }
                  />
                  <SettingCheckbox
                    label="Wick"
                    checked={draft.wickVisible ?? true}
                    onChange={(checked) => patchDraft({ wickVisible: checked })}
                    rightContent={
                      <>
                        <SettingColor
                          value={draft.wickUp}
                          fallback="#089981"
                          ariaLabel="Wick up color"
                          onChange={(hex) => patchDraft({ wickUp: hex })}
                        />
                        <SettingColor
                          value={draft.wickDown}
                          fallback="#F23645"
                          ariaLabel="Wick down color"
                          onChange={(hex) => patchDraft({ wickDown: hex })}
                        />
                      </>
                    }
                  />
                  <SettingCheckbox
                    label="Show volume histogram"
                    checked={draft.showVolume}
                    onChange={(checked) => patchDraft({ showVolume: checked })}
                  />
                </SettingSection>

                <SettingSection title="Data Modification">
                  <SettingSelect
                    label="Precision"
                    value={String(draft.pricePrecision ?? 'default')}
                    options={PRECISION_OPTIONS}
                    onChange={(val) =>
                      patchDraft({
                        pricePrecision:
                          val === 'default'
                            ? 'default'
                            : (Number(val) as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8),
                      })
                    }
                  />
                  <SettingSelect
                    label="Timezone"
                    value={draft.timezone || 'UTC'}
                    options={timezoneOptions}
                    onChange={(val) => patchDraft({ timezone: val })}
                    className="w-56"
                  />
                </SettingSection>
              </div>
            )}

            {/* 2. STATUS LINE TAB */}
            {activeTab === 'status' && (
              <div>
                <SettingSection title="Instrument">
                  <SettingCheckbox
                    label="Logo"
                    checked={draft.statusLogo ?? true}
                    onChange={(checked) => patchDraft({ statusLogo: checked })}
                  />
                  <SettingSelect
                    label="Title"
                    value={draft.statusTitleMode ?? 'name'}
                    options={[
                      { value: 'name', label: 'Name' },
                      { value: 'description', label: 'Description' },
                      { value: 'ticker', label: 'Ticker' },
                    ]}
                    onChange={(val) => patchDraft({ statusTitleMode: val })}
                  />
                  <SettingCheckbox
                    label="Open market status"
                    checked={draft.statusMarketOpen ?? true}
                    onChange={(checked) => patchDraft({ statusMarketOpen: checked })}
                  />
                  <SettingCheckbox
                    label="Chart values (OHLC)"
                    checked={draft.statusOhlc ?? true}
                    onChange={(checked) => patchDraft({ statusOhlc: checked })}
                  />
                  <SettingCheckbox
                    label="Bar change values"
                    checked={draft.statusBarChange ?? true}
                    onChange={(checked) => patchDraft({ statusBarChange: checked })}
                  />
                  <SettingCheckbox
                    label="Volume"
                    checked={draft.statusVolume ?? true}
                    onChange={(checked) => patchDraft({ statusVolume: checked })}
                  />
                  <SettingCheckbox
                    label="Last day change values"
                    checked={draft.statusLastDayChange ?? true}
                    onChange={(checked) => patchDraft({ statusLastDayChange: checked })}
                  />
                  <SettingCheckbox
                    label="Buy/sell buttons"
                    checked={(draft.statusBuySell ?? true) && (draft.tradingBuySellButtons ?? true)}
                    onChange={(checked) =>
                      patchDraft({ statusBuySell: checked, tradingBuySellButtons: checked })
                    }
                  />
                </SettingSection>

                <SettingSection title="Indicators">
                  <SettingCheckbox
                    label="Titles"
                    checked={draft.statusIndicatorTitles ?? true}
                    onChange={(checked) => patchDraft({ statusIndicatorTitles: checked })}
                  />
                  <SettingCheckbox
                    label="Inputs"
                    checked={draft.statusIndicatorInputs ?? true}
                    onChange={(checked) => patchDraft({ statusIndicatorInputs: checked })}
                  />
                  <SettingCheckbox
                    label="Values"
                    checked={draft.statusIndicatorValues ?? true}
                    onChange={(checked) => patchDraft({ statusIndicatorValues: checked })}
                  />
                </SettingSection>

                <SettingSection title="Legend Background">
                  <div className="flex items-center justify-between gap-4 py-1.5">
                    <span className="text-[12.5px] text-[#131722] dark:text-[#D1D4DC]">
                      Background opacity
                    </span>
                    <div className="flex items-center gap-2.5 w-48">
                      <input
                        type="range"
                        aria-label="Legend background opacity"
                        min={0}
                        max={85}
                        step={5}
                        value={Math.round((draft.legendOpacity ?? 0) * 100)}
                        onChange={(e) =>
                          patchDraft({ legendOpacity: Math.max(0, Math.min(0.85, Number(e.target.value) / 100)) })
                        }
                        className="flex-1 accent-[#2962FF] cursor-pointer"
                      />
                      <span className="w-10 text-right text-[11px] font-mono tabular-nums text-[var(--text-secondary)]">
                        {Math.round((draft.legendOpacity ?? 0) * 100)}%
                      </span>
                    </div>
                  </div>
                </SettingSection>
              </div>
            )}

            {/* 3. SCALES AND LINES TAB */}
            {activeTab === 'scales' && (
              <div>
                <SettingSection title="Price Scale">
                  <SettingSelect
                    label="Currency and unit"
                    value={draft.scaleCurrencyAndUnit ?? 'hover'}
                    options={VISIBILITY_OPTIONS}
                    onChange={(val) => patchDraft({ scaleCurrencyAndUnit: val })}
                  />
                  <SettingSelect
                    label="Scale modes (A and L)"
                    value={draft.scaleModesVisibility ?? 'always'}
                    options={VISIBILITY_OPTIONS}
                    onChange={(val) => patchDraft({ scaleModesVisibility: val })}
                  />
                  <SettingCheckbox
                    label="Logarithmic price scale"
                    checked={draft.logScale}
                    onChange={(checked) =>
                      patchDraft({
                        logScale: checked,
                        percentScale: checked ? false : draft.percentScale,
                      })
                    }
                  />
                  <SettingCheckbox
                    label="Percentage price scale (%)"
                    checked={draft.percentScale}
                    onChange={(checked) =>
                      patchDraft({
                        percentScale: checked,
                        logScale: checked ? false : draft.logScale,
                      })
                    }
                  />
                  <SettingCheckbox
                    label="Lock price to bar ratio"
                    checked={Boolean(draft.lockPriceToBarRatio)}
                    onChange={(checked) => patchDraft({ lockPriceToBarRatio: checked })}
                    rightContent={
                      <Input
                        type="number"
                        step="0.01"
                        min="0.0001"
                        value={String(draft.priceToBarRatio ?? 1)}
                        disabled={!draft.lockPriceToBarRatio}
                        aria-label="Price to bar ratio"
                        onChange={(e) => {
                          const num = Number(e.target.value);
                          if (Number.isFinite(num) && num > 0) {
                            patchDraft({ priceToBarRatio: num });
                          }
                        }}
                        className="w-24 h-7 font-mono"
                      />
                    }
                  />
                  <SettingSelect
                    label="Scales placement"
                    value={draft.scalesPlacement ?? 'right'}
                    options={[
                      { value: 'auto', label: 'Auto' },
                      { value: 'left', label: 'Left' },
                      { value: 'right', label: 'Right' },
                    ]}
                    onChange={(val) => patchDraft({ scalesPlacement: val })}
                  />
                </SettingSection>

                <SettingSection title="Price Labels & Lines">
                  <SettingCheckbox
                    label="No overlapping labels"
                    checked={draft.noOverlappingLabels ?? true}
                    onChange={(checked) => patchDraft({ noOverlappingLabels: checked })}
                  />
                  <SettingCheckbox
                    label="Plus button"
                    checked={draft.showPlusButton ?? true}
                    onChange={(checked) => patchDraft({ showPlusButton: checked })}
                  />
                  <SettingCheckbox
                    label="Countdown to bar close"
                    checked={draft.showCountdown ?? true}
                    onChange={(checked) => patchDraft({ showCountdown: checked })}
                  />
                  <div className="flex items-center justify-between gap-3 min-h-[28px]">
                    <span className="text-xs text-[var(--text-primary)]">Symbol</span>
                    <div className="flex items-center gap-2">
                      <SettingSelect
                        value={
                          !draft.showPriceLine
                            ? 'hidden'
                            : draft.symbolPriceLabelMode ?? 'name_value_line'
                        }
                        options={[
                          { value: 'name_value_line', label: 'Name, value, line' },
                          { value: 'value_line', label: 'Value, line' },
                          { value: 'hidden', label: 'Hidden' },
                        ]}
                        onChange={(val) =>
                          patchDraft({
                            symbolPriceLabelMode: val,
                            showPriceLine: val !== 'hidden',
                          })
                        }
                      />
                      <SettingColor
                        value={draft.symbolPriceLineColor}
                        fallback={draft.bodyUp || '#089981'}
                        allowClear
                        ariaLabel="Symbol price line color"
                        onChange={(hex) => patchDraft({ symbolPriceLineColor: hex })}
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3 min-h-[28px]">
                    <span className="text-xs text-[var(--text-primary)]">Previous day close</span>
                    <div className="flex items-center gap-2">
                      <SettingSelect
                        value={draft.prevDayCloseMode ?? 'hidden'}
                        options={[
                          { value: 'hidden', label: 'Hidden' },
                          { value: 'line', label: 'Line' },
                          { value: 'label', label: 'Line & label' },
                        ]}
                        onChange={(val) => patchDraft({ prevDayCloseMode: val })}
                      />
                      <SettingColor
                        value={draft.prevDayCloseColor}
                        fallback="#787B86"
                        ariaLabel="Previous day close color"
                        onChange={(hex) => patchDraft({ prevDayCloseColor: hex })}
                      />
                    </div>
                  </div>
                </SettingSection>
              </div>
            )}

            {/* 4. CANVAS TAB */}
            {activeTab === 'canvas' && (
              <div>
                <SettingSection title="Chart Basic Styles">
                  {/* Keep existing Light / Dark Chart Theme selector at the top */}
                  <div className="grid grid-cols-2 gap-2 pb-1">
                    {(
                      [
                        { id: 'light', label: 'Light (Default)', desc: 'White chart canvas' },
                        { id: 'dark', label: 'Dark', desc: 'Dark terminal canvas' },
                      ] as const
                    ).map((opt) => {
                      const active = draft.chartTheme === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            patchDraft({
                              chartTheme: opt.id,
                              backgroundColor: '',
                              backgroundGradientEnd: '',
                            })
                          }
                          className={`p-2 rounded border text-left transition-colors cursor-pointer ${
                            active
                              ? 'border-[#2962FF] bg-[#2962FF]/12'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-panel)]'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className={`w-3 h-3 rounded-full border ${
                                opt.id === 'light'
                                  ? 'bg-white border-[#CBD5E1]'
                                  : 'bg-[#131722] border-[#4A5060]'
                              }`}
                            />
                            <span className="text-xs font-semibold text-[var(--text-primary)]">
                              {opt.label}
                            </span>
                          </div>
                          <p className="text-[10.5px] text-[var(--text-secondary)] mt-0.5">
                            {opt.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between gap-3 min-h-[28px]">
                    <span className="text-xs text-[var(--text-primary)]">Background</span>
                    <div className="flex items-center gap-2">
                      <SettingSelect
                        value={draft.backgroundType ?? 'solid'}
                        options={[
                          { value: 'solid', label: 'Solid' },
                          { value: 'gradient', label: 'Gradient' },
                        ]}
                        onChange={(val) => patchDraft({ backgroundType: val })}
                        className="w-28"
                      />
                      <SettingColor
                        value={draft.backgroundColor}
                        fallback={defaultBg}
                        allowClear
                        ariaLabel="Background primary color"
                        onChange={(hex) => patchDraft({ backgroundColor: hex })}
                      />
                      {(draft.backgroundType ?? 'solid') === 'gradient' && (
                        <SettingColor
                          value={draft.backgroundGradientEnd}
                          fallback={isLightTheme ? '#EEF2F9' : '#0B0E14'}
                          allowClear
                          ariaLabel="Background gradient second color"
                          onChange={(hex) => patchDraft({ backgroundGradientEnd: hex })}
                        />
                      )}
                    </div>
                  </div>

                  <SettingCheckbox
                    label="Vertical grid lines"
                    checked={draft.showGrid && (draft.vertGridVisible ?? true)}
                    onChange={(checked) => {
                      const horz = draft.showGrid && (draft.horzGridVisible ?? true);
                      patchDraft({
                        vertGridVisible: checked,
                        horzGridVisible: horz,
                        showGrid: checked || horz,
                      });
                    }}
                    rightContent={
                      <SettingColor
                        value={draft.vertGridColor}
                        fallback={defaultGrid}
                        allowClear
                        ariaLabel="Vertical grid color"
                        onChange={(hex) => patchDraft({ vertGridColor: hex })}
                      />
                    }
                  />

                  <SettingCheckbox
                    label="Horizontal grid lines"
                    checked={draft.showGrid && (draft.horzGridVisible ?? true)}
                    onChange={(checked) => {
                      const vert = draft.showGrid && (draft.vertGridVisible ?? true);
                      patchDraft({
                        horzGridVisible: checked,
                        vertGridVisible: vert,
                        showGrid: checked || vert,
                      });
                    }}
                    rightContent={
                      <SettingColor
                        value={draft.horzGridColor}
                        fallback={defaultGrid}
                        allowClear
                        ariaLabel="Horizontal grid color"
                        onChange={(hex) => patchDraft({ horzGridColor: hex })}
                      />
                    }
                  />

                  <div className="flex items-center justify-between gap-3 min-h-[28px]">
                    <span className="text-xs text-[var(--text-primary)]">Crosshair</span>
                    <div className="flex items-center gap-2">
                      <SettingColor
                        value={draft.crosshairColor}
                        fallback={defaultCrosshair}
                        allowClear
                        ariaLabel="Crosshair color"
                        onChange={(hex) => patchDraft({ crosshairColor: hex })}
                      />
                      <SettingSelect
                        value={draft.crosshairStyle ?? 'dashed'}
                        options={LINE_STYLE_OPTIONS}
                        onChange={(val) => patchDraft({ crosshairStyle: val })}
                        className="w-28"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 min-h-[28px]">
                    <span className="text-xs text-[var(--text-primary)]">Watermark</span>
                    <div className="flex items-center gap-2">
                      <SettingSelect
                        value={draft.watermarkMode ?? 'hidden'}
                        options={[
                          { value: 'hidden', label: 'Hidden' },
                          { value: 'symbol', label: 'Symbol' },
                          { value: 'replay', label: 'Replay mode' },
                        ]}
                        onChange={(val) => patchDraft({ watermarkMode: val })}
                        className="w-36"
                      />
                      <SettingColor
                        value={draft.watermarkColor}
                        fallback="#787B86"
                        ariaLabel="Watermark color"
                        onChange={(hex) => patchDraft({ watermarkColor: hex })}
                      />
                    </div>
                  </div>
                </SettingSection>

                <SettingSection title="Scales">
                  <div className="flex items-center justify-between gap-3 min-h-[28px]">
                    <span className="text-xs text-[var(--text-primary)]">Text</span>
                    <div className="flex items-center gap-2">
                      <SettingColor
                        value={draft.scaleTextColor}
                        fallback={defaultAxisText}
                        allowClear
                        ariaLabel="Scale text color"
                        onChange={(hex) => patchDraft({ scaleTextColor: hex })}
                      />
                      <SettingSelect
                        value={String(draft.scaleFontSize ?? 11)}
                        options={[
                          { value: '10', label: '10 px' },
                          { value: '11', label: '11 px' },
                          { value: '12', label: '12 px' },
                          { value: '13', label: '13 px' },
                          { value: '14', label: '14 px' },
                        ]}
                        onChange={(val) => patchDraft({ scaleFontSize: Number(val) })}
                        className="w-24"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3 min-h-[28px]">
                    <span className="text-xs text-[var(--text-primary)]">Lines</span>
                    <SettingColor
                      value={draft.scaleLinesColor}
                      fallback={defaultAxisLines}
                      allowClear
                      ariaLabel="Scale lines color"
                      onChange={(hex) => patchDraft({ scaleLinesColor: hex })}
                    />
                  </div>
                </SettingSection>

                <SettingSection title="Buttons & Margins">
                  <SettingSelect
                    label="Navigation"
                    value={draft.navigationButtonsVisibility ?? 'always'}
                    options={VISIBILITY_OPTIONS}
                    onChange={(val) => patchDraft({ navigationButtonsVisibility: val })}
                  />
                  <SettingSelect
                    label="Pane"
                    value={draft.paneButtonsVisibility ?? 'hover'}
                    options={VISIBILITY_OPTIONS}
                    onChange={(val) => patchDraft({ paneButtonsVisibility: val })}
                  />

                  <div className="pt-1 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[var(--text-primary)]">Right whitespace margin</span>
                      <span className="font-mono tabular-nums text-[#2962FF] font-semibold">
                        {draft.rightOffsetBars} bars
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={40}
                      step={1}
                      aria-label="Right whitespace margin in bars"
                      value={draft.rightOffsetBars}
                      onChange={(e) => patchDraft({ rightOffsetBars: Number(e.target.value) })}
                      className="w-full accent-[#2962FF] cursor-pointer"
                    />
                    <div className="flex justify-between text-[10px] font-mono text-[var(--text-muted)]">
                      <span>0 bars</span>
                      <span>12 bars (default)</span>
                      <span>40 bars</span>
                    </div>
                  </div>
                </SettingSection>
              </div>
            )}

            {/* 5. TRADING TAB */}
            {activeTab === 'trading' && (
              <div>
                <SettingSection title="General">
                  <SettingCheckbox
                    label="Buy/sell buttons"
                    checked={(draft.tradingBuySellButtons ?? true) && (draft.statusBuySell ?? true)}
                    onChange={(checked) =>
                      patchDraft({ tradingBuySellButtons: checked, statusBuySell: checked })
                    }
                  />
                  <SettingCheckbox
                    label="Show positions"
                    checked={draft.tradingShowPositions ?? true}
                    onChange={(checked) => patchDraft({ tradingShowPositions: checked })}
                  />
                  <SettingCheckbox
                    label="Show orders"
                    checked={draft.tradingShowOrders ?? true}
                    onChange={(checked) => patchDraft({ tradingShowOrders: checked })}
                  />
                  <SettingCheckbox
                    label="Execution markers"
                    checked={draft.tradingExecutionMarkers ?? true}
                    onChange={(checked) => patchDraft({ tradingExecutionMarkers: checked })}
                  />
                </SettingSection>
              </div>
            )}

            {/* 6. ALERTS TAB */}
            {activeTab === 'alerts' && (
              <div>
                <SettingSection title="Chart Line Visibility">
                  <SettingCheckbox
                    label="Alert lines"
                    checked={draft.alertLinesVisible ?? true}
                    onChange={(checked) => patchDraft({ alertLinesVisible: checked })}
                    rightContent={
                      <SettingColor
                        value={draft.alertLineColor}
                        fallback="#F59E0B"
                        ariaLabel="Alert line color"
                        onChange={(hex) => patchDraft({ alertLineColor: hex })}
                      />
                    }
                  />
                  <SettingCheckbox
                    label="Only active alerts"
                    checked={Boolean(draft.alertOnlyActive)}
                    onChange={(checked) => patchDraft({ alertOnlyActive: checked })}
                    tooltip="Hide triggered alert lines and badges on the chart canvas"
                  />
                </SettingSection>

                <SettingSection title="Notifications">
                  <SettingCheckbox
                    label="Alert volume"
                    checked={draft.alertVolumeEnabled ?? notifySound}
                    onChange={(checked) => patchDraft({ alertVolumeEnabled: checked })}
                    rightContent={
                      <div className="flex items-center gap-2 w-40">
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          disabled={!(draft.alertVolumeEnabled ?? notifySound)}
                          aria-label="Alert sound volume"
                          value={draft.alertVolumeLevel ?? 70}
                          onChange={(e) => patchDraft({ alertVolumeLevel: Number(e.target.value) })}
                          className="w-full accent-[#2962FF] cursor-pointer disabled:opacity-45"
                        />
                        <span className="text-[11px] font-mono tabular-nums text-[var(--text-secondary)] w-8 text-right">
                          {draft.alertVolumeLevel ?? 70}%
                        </span>
                      </div>
                    }
                  />
                  <SettingCheckbox
                    label="Automatically hide toasts"
                    checked={draft.alertAutoHideToasts ?? true}
                    onChange={(checked) => patchDraft({ alertAutoHideToasts: checked })}
                    tooltip="Automatically dismiss in-app alert notification toasts after a few seconds."
                  />
                </SettingSection>
              </div>
            )}

            {/* 7. EVENTS TAB */}
            {activeTab === 'events' && (
              <div>
                <SettingSection title="Ideas & Sessions">
                  <SettingSelect
                    label="Ideas"
                    value={draft.eventsIdeasMode ?? 'all'}
                    options={[
                      { value: 'all', label: 'All ideas' },
                      { value: 'following', label: 'Following' },
                      { value: 'hidden', label: 'Hidden' },
                    ]}
                    onChange={(val) => patchDraft({ eventsIdeasMode: val })}
                  />
                  <SettingCheckbox
                    label="Session breaks"
                    checked={Boolean(draft.sessionBreaksVisible)}
                    onChange={(checked) => patchDraft({ sessionBreaksVisible: checked })}
                    rightContent={
                      <>
                        <SettingColor
                          value={draft.sessionBreaksColor}
                          fallback="#2962FF"
                          ariaLabel="Session breaks color"
                          onChange={(hex) => patchDraft({ sessionBreaksColor: hex })}
                        />
                        <SettingSelect
                          value={draft.sessionBreaksStyle ?? 'dashed'}
                          options={LINE_STYLE_OPTIONS}
                          onChange={(val) => patchDraft({ sessionBreaksStyle: val })}
                          className="w-24"
                        />
                      </>
                    }
                  />
                </SettingSection>

                <SettingSection title="Economic Events & News">
                  <SettingCheckbox
                    label="Economic events"
                    checked={Boolean(draft.eventsEconomicVisible)}
                    onChange={(checked) => patchDraft({ eventsEconomicVisible: checked })}
                  />
                  <SettingCheckbox
                    label="Only future events"
                    checked={draft.eventsEconomicOnlyFuture ?? true}
                    disabled={!draft.eventsEconomicVisible}
                    onChange={(checked) => patchDraft({ eventsEconomicOnlyFuture: checked })}
                  />
                  <div className="flex items-center justify-between gap-3 min-h-[28px]">
                    <span className="text-xs text-[var(--text-primary)]">Events breaks</span>
                    <SettingColor
                      value={draft.eventsEconomicBreaksColor}
                      fallback="#F59E0B"
                      ariaLabel="Economic events breaks color"
                      onChange={(hex) => patchDraft({ eventsEconomicBreaksColor: hex })}
                    />
                  </div>
                  <SettingCheckbox
                    label="Latest news"
                    checked={Boolean(draft.eventsLatestNews)}
                    onChange={(checked) => patchDraft({ eventsLatestNews: checked })}
                  />
                  <SettingCheckbox
                    label="News notification"
                    checked={Boolean(draft.eventsNewsNotification)}
                    onChange={(checked) => patchDraft({ eventsNewsNotification: checked })}
                  />
                </SettingSection>
              </div>
            )}
          </div>
        </div>

        {/* Footer: Template dropdown on left, Cancel & Ok on right */}
        <div className="flex items-center justify-between px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/50 shrink-0">
          <div className="relative" ref={templateMenuRef}>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setTemplateMenuOpen((v) => !v)}
              aria-expanded={templateMenuOpen}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Template</span>
              <ChevronDown className="w-3.5 h-3.5 opacity-75" />
            </Button>

            {templateMenuOpen && (
              <div className="absolute bottom-full left-0 mb-2 w-64 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl z-50 overflow-hidden">
                <div className="p-1.5 space-y-1 border-b border-[var(--border-subtle)]">
                  {!savingTemplate ? (
                    <button
                      type="button"
                      onClick={() => setSavingTemplate(true)}
                      className="w-full px-2.5 py-1.5 rounded text-xs text-left text-[var(--text-primary)] hover:bg-[var(--bg-panel)] flex items-center gap-2 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5 text-[#2962FF]" />
                      <span>Save As...</span>
                    </button>
                  ) : (
                    <form onSubmit={handleSaveTemplate} className="p-1.5 space-y-1.5">
                      <Input
                        autoFocus
                        value={templateName}
                        onChange={(e) => setTemplateName(e.target.value)}
                        placeholder="Template name..."
                        maxLength={60}
                        className="h-7"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => {
                            setSavingTemplate(false);
                            setTemplateName('');
                          }}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="submit"
                          variant="primary"
                          size="xs"
                          disabled={!templateName.trim()}
                        >
                          Save
                        </Button>
                      </div>
                    </form>
                  )}

                  <button
                    type="button"
                    onClick={handleResetDefaults}
                    className="w-full px-2.5 py-1.5 rounded text-xs text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] flex items-center gap-2 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Apply defaults</span>
                  </button>
                </div>

                <div className="max-h-44 overflow-y-auto p-1.5">
                  {templates.length === 0 ? (
                    <div className="px-2.5 py-2 text-[11px] text-[var(--text-muted)] text-center">
                      No saved templates yet
                    </div>
                  ) : (
                    templates.map((tpl) => (
                      <div
                        key={tpl.id}
                        className="flex items-center justify-between gap-1 rounded hover:bg-[var(--bg-panel)] px-2 py-1 group"
                      >
                        <button
                          type="button"
                          onClick={() => handleApplyTemplate(tpl)}
                          className="flex-1 text-left text-xs text-[var(--text-primary)] truncate cursor-pointer"
                        >
                          {tpl.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteTemplate(tpl.id)}
                          aria-label={`Delete template ${tpl.name}`}
                          title="Delete template"
                          className="p-1 rounded text-[var(--text-muted)] hover:text-[#F23645] cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={handleConfirm}>
              Ok
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
