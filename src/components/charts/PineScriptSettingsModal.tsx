import React, { useMemo, useState } from 'react';
import { RotateCcw, Settings, X } from 'lucide-react';
import {
  ActivePineScript,
  extractPineInputs,
  PineInputDescriptor,
} from '../../utils/pineScriptEngine';

export interface PineScriptSettingsModalProps {
  script: ActivePineScript | null;
  onClose: () => void;
  onSaveOverrides: (scriptId: string, overrides: Record<string, string>) => void;
}

export function PineScriptSettingsModal({
  script,
  onClose,
  onSaveOverrides,
}: PineScriptSettingsModalProps) {
  const inputs = useMemo(() => (script ? extractPineInputs(script.code) : []), [script]);
  const [activeTab, setActiveTab] = useState<'inputs' | 'style'>('inputs');

  if (!script) return null;

  const currentOverrides = script.inputOverrides ?? {};

  const getEffectiveValue = (inp: PineInputDescriptor): string => {
    if (Object.prototype.hasOwnProperty.call(currentOverrides, inp.varName)) {
      return currentOverrides[inp.varName];
    }
    return inp.defaultValue;
  };

  const setInputValue = (varName: string, nextValue: string) => {
    onSaveOverrides(script.id, {
      ...currentOverrides,
      [varName]: nextValue,
    });
  };

  const handleResetDefaults = () => {
    onSaveOverrides(script.id, {});
  };

  const styleInputs = inputs.filter(
    (inp) => inp.kind === 'color' || inp.group.toLowerCase() === 'style'
  );
  const nonStyleInputs = inputs.filter(
    (inp) => inp.kind !== 'color' && inp.group.toLowerCase() !== 'style'
  );
  const visibleInputs = activeTab === 'style' ? styleInputs : nonStyleInputs;

  // Group inputs preserving exact declaration order from the Pine script
  const groups: Array<{ name: string; items: PineInputDescriptor[] }> = [];
  const groupMap = new Map<string, PineInputDescriptor[]>();
  for (const inp of visibleInputs) {
    const gName = inp.group || (activeTab === 'style' ? 'Style' : 'Inputs');
    if (!groupMap.has(gName)) {
      const arr: PineInputDescriptor[] = [];
      groupMap.set(gName, arr);
      groups.push({ name: gName, items: arr });
    }
    groupMap.get(gName)!.push(inp);
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 backdrop-blur-[1px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={`${script.shortTitle} settings`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[440px] max-h-[82vh] flex flex-col rounded-xl bg-[#181B22] text-[#F1F5F9] border border-[#2E3340] shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-4 py-3 border-b border-[#2A2E39] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Settings className="w-4 h-4 text-[#60A5FA] shrink-0" />
            <h2 className="text-sm font-semibold text-white truncate">{script.name}</h2>
          </div>
          <button
            type="button"
            aria-label="Close settings"
            onClick={onClose}
            className="p-1 rounded text-[#94A3B8] hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* TradingView-style Tabs: Inputs | Style */}
        <div className="px-4 flex items-center gap-5 border-b border-[#2A2E39] bg-[#14171F]">
          <button
            type="button"
            onClick={() => setActiveTab('inputs')}
            className={`py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
              activeTab === 'inputs'
                ? 'border-[#2962FF] text-white'
                : 'border-transparent text-[#94A3B8] hover:text-white'
            }`}
          >
            Inputs ({nonStyleInputs.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('style')}
            className={`py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
              activeTab === 'style'
                ? 'border-[#2962FF] text-white'
                : 'border-transparent text-[#94A3B8] hover:text-white'
            }`}
          >
            Style ({styleInputs.length})
          </button>
        </div>

        {/* Inputs Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
          {groups.length === 0 ? (
            <p className="py-8 text-center text-xs text-[#94A3B8]">
              No editable {activeTab} inputs found in this Pine script.
            </p>
          ) : (
            groups.map((grp) => (
              <div key={grp.name} className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8] border-b border-[#262B36] pb-1">
                  {grp.name}
                </div>
                <div className="space-y-2">
                  {grp.items.map((inp) => {
                    const val = getEffectiveValue(inp);

                    if (inp.kind === 'bool') {
                      const checked = val.trim() === 'true';
                      return (
                        <label
                          key={inp.varName}
                          className="flex items-center justify-between gap-3 text-xs text-[#E2E8F0] cursor-pointer py-0.5"
                        >
                          <span className="truncate">{inp.label}</span>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setInputValue(inp.varName, e.target.checked ? 'true' : 'false')
                            }
                            className="w-4 h-4 rounded accent-[#2962FF] cursor-pointer"
                          />
                        </label>
                      );
                    }

                    if (inp.kind === 'color') {
                      const hex = /^#[0-9a-fA-F]{6}$/.test(val) ? val : '#2962FF';
                      return (
                        <div
                          key={inp.varName}
                          className="flex items-center justify-between gap-3 text-xs text-[#E2E8F0]"
                        >
                          <span className="truncate">{inp.label}</span>
                          <div className="flex items-center gap-2">
                            <input
                              type="color"
                              value={hex}
                              onChange={(e) => setInputValue(inp.varName, e.target.value)}
                              aria-label={inp.label}
                              className="w-7 h-7 rounded border border-[#363A45] bg-transparent cursor-pointer"
                            />
                            <span className="font-mono text-[11px] text-[#94A3B8] w-16 uppercase">
                              {hex}
                            </span>
                          </div>
                        </div>
                      );
                    }

                    if (inp.kind === 'string' && inp.options && inp.options.length > 0) {
                      return (
                        <div
                          key={inp.varName}
                          className="flex items-center justify-between gap-3 text-xs text-[#E2E8F0]"
                        >
                          <span className="truncate">{inp.label}</span>
                          <select
                            aria-label={inp.label}
                            value={val}
                            onChange={(e) => setInputValue(inp.varName, e.target.value)}
                            className="h-8 px-2 rounded bg-[#0E1117] border border-[#2E3340] text-xs text-white focus:outline-none focus:border-[#2962FF] cursor-pointer min-w-[136px]"
                          >
                            {inp.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    }

                    if (inp.kind === 'int' || inp.kind === 'float') {
                      return (
                        <div
                          key={inp.varName}
                          className="flex items-center justify-between gap-3 text-xs text-[#E2E8F0]"
                        >
                          <span className="truncate">{inp.label}</span>
                          <input
                            type="number"
                            aria-label={inp.label}
                            value={val}
                            min={inp.minval}
                            max={inp.maxval}
                            step={inp.kind === 'float' ? '0.1' : '1'}
                            onChange={(e) => setInputValue(inp.varName, e.target.value)}
                            className="h-8 w-24 px-2 rounded bg-[#0E1117] border border-[#2E3340] font-mono text-xs text-white text-right focus:outline-none focus:border-[#2962FF]"
                          />
                        </div>
                      );
                    }

                    return (
                      <div
                        key={inp.varName}
                        className="flex items-center justify-between gap-3 text-xs text-[#E2E8F0]"
                      >
                        <span className="truncate">{inp.label}</span>
                        <input
                          type="text"
                          aria-label={inp.label}
                          value={val}
                          onChange={(e) => setInputValue(inp.varName, e.target.value)}
                          className="h-8 w-36 px-2 rounded bg-[#0E1117] border border-[#2E3340] font-mono text-xs text-white focus:outline-none focus:border-[#2962FF]"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-[#2A2E39] bg-[#14171F] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleResetDefaults}
            className="h-8 px-2.5 rounded border border-[#343A47] hover:bg-white/8 text-xs font-medium text-[#CBD5E1] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Defaults</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-xs font-semibold text-white cursor-pointer"
          >
            Ok
          </button>
        </div>
      </div>
    </div>
  );
}
