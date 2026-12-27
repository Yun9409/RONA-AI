import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw, Sliders } from 'lucide-react';
import type { EngineSettings, PresetSamplingOverrides, RisuPreset } from '../types/studio';
import { normalizePresetSamplingOverrides } from '../utils/presetUtils';

interface PresetSamplingEditorProps {
  preset: RisuPreset;
  settings: EngineSettings;
  onUpdatePreset: (preset: RisuPreset) => void;
  compact?: boolean;
  defaultExpanded?: boolean;
  onNotice?: (message: string) => void;
}

interface OptionalNumericInputProps {
  value: number | undefined;
  onChange: (next: number | undefined) => void;
  placeholder?: string;
  allowFloat?: boolean;
  min?: number;
  max?: number;
  clampValue: (raw: number) => number | undefined;
  className?: string;
  ariaLabel: string;
}

const round4 = (v: number) => Math.round(v * 10000) / 10000;

const OptionalNumericInput: React.FC<OptionalNumericInputProps> = ({
  value,
  onChange,
  placeholder,
  allowFloat = false,
  min,
  max,
  clampValue,
  className = '',
  ariaLabel,
}) => {
  const [draft, setDraft] = useState<string>(() => (value !== undefined ? String(value) : ''));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(value !== undefined ? String(value) : '');
    }
  }, [value, focused]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (
      raw === '' ||
      raw === '-' ||
      (allowFloat && (raw === '.' || raw === '-.' || /^-?\d*\.\d*$/.test(raw))) ||
      /^-?\d+$/.test(raw)
    ) {
      setDraft(raw);
      if (raw === '') {
        onChange(undefined);
        return;
      }
      if (raw !== '-' && raw !== '.' && raw !== '-.') {
        const parsed = Number(raw);
        if (
          Number.isFinite(parsed) &&
          (min === undefined || parsed >= min) &&
          (max === undefined || parsed <= max)
        ) {
          onChange(allowFloat ? round4(parsed) : Math.trunc(parsed));
        }
      }
    }
  };

  const handleBlur = () => {
    setFocused(false);
    const trimmed = draft.trim();
    if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') {
      onChange(undefined);
      setDraft('');
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(value !== undefined ? String(value) : '');
      return;
    }
    const next = clampValue(parsed);
    onChange(next);
    setDraft(next !== undefined ? String(next) : '');
  };

  return (
    <input
      type="text"
      inputMode={allowFloat ? 'decimal' : 'numeric'}
      value={draft}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onFocus={() => setFocused(true)}
      onChange={handleChange}
      onBlur={handleBlur}
      className={className}
    />
  );
};

function areOverridesEqual(
  a?: PresetSamplingOverrides,
  b?: PresetSamplingOverrides
): boolean {
  const keys: Array<keyof PresetSamplingOverrides> = [
    'temperature',
    'repeatPenalty',
    'topP',
    'topK',
    'minP',
    'frequencyPenalty',
    'presencePenalty',
    'maxTokens',
  ];
  return keys.every((k) => a?.[k] === b?.[k]);
}

export function formatSamplingSummary(ov?: PresetSamplingOverrides): string {
  if (!ov) return '전역 설정 사용';
  const parts: string[] = [];
  if (ov.temperature !== undefined) parts.push(`Temp ${ov.temperature}`);
  if (ov.repeatPenalty !== undefined) {
    parts.push(ov.repeatPenalty <= 0 ? 'Rep 생략' : `Rep ${ov.repeatPenalty}`);
  }
  if (ov.topP !== undefined) parts.push(`Top-P ${ov.topP}`);
  if (ov.topK !== undefined) parts.push(ov.topK <= 0 ? 'Top-K 생략' : `Top-K ${ov.topK}`);
  if (ov.minP !== undefined) parts.push(ov.minP <= 0 ? 'Min-P 생략' : `Min-P ${ov.minP}`);
  if (ov.frequencyPenalty !== undefined) parts.push(`Freq ${ov.frequencyPenalty}`);
  if (ov.presencePenalty !== undefined) parts.push(`Pres ${ov.presencePenalty}`);
  if (ov.maxTokens !== undefined) parts.push(`MaxTok ${ov.maxTokens}`);
  return parts.length > 0 ? parts.join(' · ') : '전역 설정 사용';
}

export const PresetSamplingEditor: React.FC<PresetSamplingEditorProps> = ({
  preset,
  settings,
  onUpdatePreset,
  compact = false,
  defaultExpanded = false,
  onNotice,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const ov = normalizePresetSamplingOverrides(preset.samplingOverrides);
  const orig = normalizePresetSamplingOverrides(preset.originalSamplingOverrides);
  const summaryText = formatSamplingSummary(ov);
  const canRestore = !areOverridesEqual(ov, orig);

  const patchOverride = <K extends keyof PresetSamplingOverrides>(
    key: K,
    nextVal: PresetSamplingOverrides[K] | undefined
  ) => {
    const nextRaw: PresetSamplingOverrides = { ...(ov || {}) };
    if (nextVal === undefined) {
      delete nextRaw[key];
    } else {
      nextRaw[key] = nextVal;
    }
    const normalized = normalizePresetSamplingOverrides(nextRaw);
    onUpdatePreset({
      ...preset,
      samplingOverrides: normalized,
    });
  };

  const handleRestoreOriginal = () => {
    const restored = orig ? { ...orig } : undefined;
    onUpdatePreset({
      ...preset,
      samplingOverrides: restored,
    });
    onNotice?.(
      restored
        ? `"${preset.name}" 프리셋의 원본 샘플링 수치로 복원했습니다.`
        : `"${preset.name}" 프리셋의 샘플링 덮어쓰기를 기본값(전역 설정)으로 초기화했습니다.`
    );
  };

  const inputClass = compact
    ? 'kora-input w-full h-8 px-2.5 rounded-lg text-[12px] font-mono tabular-nums text-slate-900 dark:text-slate-100'
    : 'kora-input w-full h-9 px-2.5 rounded-xl text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100';

  const labelClass = compact
    ? 'flex items-center justify-between gap-1 text-[12px] font-medium text-slate-600 dark:text-slate-400'
    : 'flex items-center justify-between gap-1 text-[12px] font-medium text-slate-600 dark:text-slate-400';

  return (
    <div
      className={
        compact
          ? 'rounded-xl border border-slate-200/70 dark:border-white/[0.08] bg-[var(--kora-surface-2)]/70 overflow-hidden'
          : 'rounded-xl border border-slate-200/70 dark:border-white/[0.08] bg-white/40 dark:bg-white/[0.03] overflow-hidden'
      }
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className={`w-full flex items-center justify-between gap-2 text-left transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.03] ${
          compact ? 'px-2.5 py-2' : 'px-3 py-2.5'
        }`}
      >
        <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="inline-flex items-center gap-1.5 shrink-0">
            <Sliders className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
              프리셋 샘플링 설정
            </span>
          </span>
          <span className="text-[12px] font-mono text-slate-500 dark:text-slate-400 break-words">
            {summaryText}
          </span>
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
        )}
      </button>

      {expanded && (
        <div
          className={`border-t border-slate-200/60 dark:border-white/[0.08] space-y-2.5 ${
            compact ? 'p-2.5' : 'p-3'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] text-slate-500 dark:text-slate-400 leading-snug">
              비워두면 전역 설정을 따르며, <code className="font-mono">0</code>(Rep/Top-K/Min-P)은 원격 API 요청에서 안전 생략됩니다.
            </p>
            <button
              type="button"
              onClick={handleRestoreOriginal}
              disabled={!canRestore}
              className="kora-btn-glass h-7 px-2.5 rounded-lg text-[12px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-45"
            >
              <RotateCcw className="w-3 h-3 text-[#3B9EFF]" />
              {orig ? '기본값/원본 복원' : '기본값 복원'}
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="space-y-1">
              <label className={labelClass}>
                <span>Temperature</span>
                <span className="text-[12px] opacity-70">0~2</span>
              </label>
              <OptionalNumericInput
                value={ov?.temperature}
                allowFloat
                min={0}
                max={2}
                placeholder={`전역 (${settings.temperature})`}
                ariaLabel="프리셋 Temperature"
                clampValue={(n) => round4(Math.min(2.0, Math.max(0.0, n)))}
                onChange={(next) => patchOverride('temperature', next)}
                className={inputClass}
              />
            </div>

            <div className="space-y-1">
              <label className={labelClass}>
                <span>Repetition Penalty</span>
                {ov?.repeatPenalty === 0 ? (
                  <span className="text-[12px] text-amber-600 dark:text-amber-300">생략</span>
                ) : (
                  <span className="text-[12px] opacity-70">0/0.01~2</span>
                )}
              </label>
              <OptionalNumericInput
                value={ov?.repeatPenalty}
                allowFloat
                min={0}
                max={2}
                placeholder={`전역 (${settings.repeatPenalty})`}
                ariaLabel="프리셋 Repetition Penalty"
                clampValue={(n) =>
                  n <= 0 ? 0 : round4(Math.min(2.0, Math.max(0.01, n)))
                }
                onChange={(next) => patchOverride('repeatPenalty', next)}
                className={inputClass}
              />
            </div>

            <div className="space-y-1">
              <label className={labelClass}>
                <span>Top-P</span>
                <span className="text-[12px] opacity-70">0.01~1</span>
              </label>
              <OptionalNumericInput
                value={ov?.topP}
                allowFloat
                min={0.01}
                max={1}
                placeholder={`전역 (${settings.topP})`}
                ariaLabel="프리셋 Top-P"
                clampValue={(n) => round4(Math.min(1.0, Math.max(0.01, n)))}
                onChange={(next) => patchOverride('topP', next)}
                className={inputClass}
              />
            </div>

            <div className="space-y-1">
              <label className={labelClass}>
                <span>Top-K</span>
                {ov?.topK === 0 ? (
                  <span className="text-[12px] text-amber-600 dark:text-amber-300">생략</span>
                ) : (
                  <span className="text-[12px] opacity-70">0/정수</span>
                )}
              </label>
              <OptionalNumericInput
                value={ov?.topK}
                min={0}
                max={10000}
                placeholder={`전역 (${settings.topK})`}
                ariaLabel="프리셋 Top-K"
                clampValue={(n) =>
                  n <= 0 ? 0 : Math.min(10000, Math.max(1, Math.round(n)))
                }
                onChange={(next) => patchOverride('topK', next)}
                className={inputClass}
              />
            </div>

            <div className="space-y-1">
              <label className={labelClass}>
                <span>Min-P</span>
                {ov?.minP === 0 ? (
                  <span className="text-[12px] text-amber-600 dark:text-amber-300">생략</span>
                ) : (
                  <span className="text-[12px] opacity-70">0/0.01~1</span>
                )}
              </label>
              <OptionalNumericInput
                value={ov?.minP}
                allowFloat
                min={0}
                max={1}
                placeholder={`전역 (${settings.minP})`}
                ariaLabel="프리셋 Min-P"
                clampValue={(n) =>
                  n <= 0 ? 0 : round4(Math.min(1.0, Math.max(0.01, n)))
                }
                onChange={(next) => patchOverride('minP', next)}
                className={inputClass}
              />
            </div>

            <div className="space-y-1">
              <label className={labelClass}>
                <span>Frequency Penalty</span>
                <span className="text-[12px] opacity-70">-2~2</span>
              </label>
              <OptionalNumericInput
                value={ov?.frequencyPenalty}
                allowFloat
                min={-2}
                max={2}
                placeholder={`전역 (${settings.frequencyPenalty})`}
                ariaLabel="프리셋 Frequency Penalty"
                clampValue={(n) => round4(Math.min(2.0, Math.max(-2.0, n)))}
                onChange={(next) => patchOverride('frequencyPenalty', next)}
                className={inputClass}
              />
            </div>

            <div className="space-y-1">
              <label className={labelClass}>
                <span>Presence Penalty</span>
                <span className="text-[12px] opacity-70">-2~2</span>
              </label>
              <OptionalNumericInput
                value={ov?.presencePenalty}
                allowFloat
                min={-2}
                max={2}
                placeholder={`전역 (${settings.presencePenalty})`}
                ariaLabel="프리셋 Presence Penalty"
                clampValue={(n) => round4(Math.min(2.0, Math.max(-2.0, n)))}
                onChange={(next) => patchOverride('presencePenalty', next)}
                className={inputClass}
              />
            </div>

            <div className="space-y-1">
              <label className={labelClass}>
                <span>Max Tokens</span>
                <span className="text-[12px] opacity-70">1~200k</span>
              </label>
              <OptionalNumericInput
                value={ov?.maxTokens}
                min={1}
                max={200000}
                placeholder={
                  settings.maxTokens > 0 ? `전역 (${settings.maxTokens})` : '전역 기본값'
                }
                ariaLabel="프리셋 Max Tokens"
                clampValue={(n) =>
                  n <= 0 ? undefined : Math.min(200000, Math.max(1, Math.round(n)))
                }
                onChange={(next) => patchOverride('maxTokens', next)}
                className={inputClass}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
