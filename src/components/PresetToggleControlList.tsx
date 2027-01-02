import React, { useMemo } from 'react';
import type { PresetToggle, RisuPreset } from '../types/studio';
import {
  normalizeTogglesWithCaptions,
  parseMultiSelectIndices,
  toggleMultiSelectIndex,
} from '../utils/risupCodec';

export type PresetRegexScriptItem = RisuPreset['regexScripts'][number];

interface PresetToggleControlListProps {
  toggles: PresetToggle[];
  filterQuery: string;
  onUpdateToggle: (toggleId: string, patch: Partial<PresetToggle>) => void;
}

export const PresetToggleControlList: React.FC<PresetToggleControlListProps> = ({
  toggles,
  filterQuery,
  onUpdateToggle,
}) => {
  const normalizedToggles = useMemo(
    () => normalizeTogglesWithCaptions(toggles),
    [toggles]
  );

  const q = filterQuery.trim().toLowerCase();
  const filtered = q
    ? normalizedToggles.filter((t) =>
        `${t.label} ${t.key} ${t.group} ${t.description || ''} ${t.promptSnippet || ''} ${(t.options || []).join(' ')}`
          .toLowerCase()
          .includes(q)
      )
    : normalizedToggles;

  if (filtered.length === 0) {
    return (
      <div className="kora-glass-tile p-6 text-center text-[13px] text-slate-500 dark:text-slate-400 rounded-xl border-dashed">
        {q ? '검색 결과와 일치하는 설정이 없습니다.' : '표시할 설정 항목이 없습니다.'}
      </div>
    );
  }

  return (
    <>
      {filtered.map((toggle) => {
        if (toggle.kind === 'divider' || toggle.kind === 'group') {
          return (
            <div
              key={toggle.id}
              className="pt-3 pb-1.5 px-1 flex items-center gap-2 border-b border-slate-200/60 dark:border-white/[0.08]"
            >
              <span className="text-[15px] font-bold tracking-tight text-slate-800 dark:text-slate-100">
                {toggle.label}
              </span>
            </div>
          );
        }

        if (toggle.kind === 'caption') {
          return (
            <div
              key={toggle.id}
              className="kora-glass-tile px-3.5 py-2.5 rounded-xl text-[12px] text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line"
            >
              {toggle.label}
            </div>
          );
        }

        if (toggle.kind === 'select' && toggle.options && toggle.options.length > 0) {
          const curVal = toggle.value ?? '0';
          const isMulti = Boolean(toggle.multiSelect);
          const selectedIndices = parseMultiSelectIndices(curVal, toggle.options.length);

          return (
            <div
              key={toggle.id}
              className="kora-glass-tile p-3.5 rounded-xl space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[14px] font-medium text-slate-900 dark:text-slate-100">
                    {toggle.label}
                  </p>
                  <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {toggle.group} · {toggle.key}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (isMulti) {
                      const firstIdx = selectedIndices[0] ?? '0';
                      const firstLabel = toggle.options?.[Number(firstIdx)] || firstIdx;
                      onUpdateToggle(toggle.id, {
                        multiSelect: false,
                        value: firstIdx,
                        enabled: firstIdx !== '0',
                        promptSnippet: `${toggle.label}: ${firstLabel}`,
                      });
                    } else {
                      onUpdateToggle(toggle.id, { multiSelect: true });
                    }
                  }}
                  className={`min-h-[38px] px-3 rounded-xl text-[12px] font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                    isMulti
                      ? 'border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                      : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {isMulti ? '다중선택 ON' : '다중선택'}
                </button>
              </div>

              {!isMulti ? (
                <select
                  value={selectedIndices[0] ?? '0'}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    const optLabel = toggle.options?.[Number(nextVal)] || nextVal;
                    onUpdateToggle(toggle.id, {
                      value: nextVal,
                      enabled: nextVal !== '0',
                      promptSnippet: `${toggle.label}: ${optLabel}`,
                    });
                  }}
                  className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[13px] text-slate-900 dark:text-slate-100"
                >
                  {toggle.options.map((opt: string, oIdx: number) => (
                    <option key={`${toggle.id}-opt-${oIdx}`} value={String(oIdx)}>
                      {opt}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {toggle.options.map((opt: string, oIdx: number) => {
                    const idxStr = String(oIdx);
                    const active = selectedIndices.includes(idxStr);
                    return (
                      <button
                        key={`${toggle.id}-mopt-${oIdx}`}
                        type="button"
                        onClick={() => {
                          const nextVal = toggleMultiSelectIndex(
                            curVal,
                            idxStr,
                            toggle.options || []
                          );
                          onUpdateToggle(toggle.id, {
                            value: nextVal,
                            enabled: nextVal !== '0',
                          });
                        }}
                        className={`min-h-[38px] px-3 rounded-xl text-[13px] border transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-[var(--kora-accent-soft)] border-[var(--kora-accent-border)] text-[var(--kora-accent-text)] font-semibold'
                            : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              )}

              {toggle.description && (
                <p className="mt-1.5 text-[12px] leading-relaxed whitespace-pre-line text-slate-600 dark:text-slate-400">
                  {toggle.description}
                </p>
              )}
            </div>
          );
        }

        if (toggle.kind === 'text' || toggle.kind === 'number') {
          return (
            <div
              key={toggle.id}
              className="kora-glass-tile p-3.5 rounded-xl space-y-2"
            >
              <div className="min-w-0">
                <p className="text-[14px] font-medium text-slate-900 dark:text-slate-100">
                  {toggle.label}
                </p>
                <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {toggle.group} · {toggle.key}
                </p>
              </div>
              <input
                type="text"
                inputMode={toggle.kind === 'number' ? 'decimal' : 'text'}
                value={toggle.value ?? ''}
                onChange={(e) =>
                  onUpdateToggle(toggle.id, {
                    value: e.target.value,
                    enabled: Boolean(e.target.value.trim()),
                    promptSnippet: e.target.value,
                  })
                }
                placeholder={`${toggle.label} 입력...`}
                className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[13px] text-slate-900 dark:text-slate-100"
              />
              {toggle.description && (
                <p className="mt-1.5 text-[12px] leading-relaxed whitespace-pre-line text-slate-600 dark:text-slate-400">
                  {toggle.description}
                </p>
              )}
            </div>
          );
        }

        return (
          <div
            key={toggle.id}
            className="kora-glass-tile p-3.5 rounded-xl space-y-1.5"
          >
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-[14px] font-medium text-slate-900 dark:text-slate-100">
                  {toggle.label}
                </p>
                <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {toggle.group} · {toggle.key}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={toggle.enabled}
                onClick={() =>
                  onUpdateToggle(toggle.id, {
                    enabled: !toggle.enabled,
                    value: !toggle.enabled ? '1' : '0',
                  })
                }
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  toggle.enabled ? 'bg-[var(--kora-accent)]' : 'bg-slate-300/80 dark:bg-white/15'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
                    toggle.enabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
            {toggle.description && (
              <p className="mt-1.5 text-[12px] leading-relaxed whitespace-pre-line text-slate-600 dark:text-slate-400">
                {toggle.description}
              </p>
            )}
          </div>
        );
      })}
    </>
  );
};

interface PresetRegexControlListProps {
  scripts: PresetRegexScriptItem[];
  filterQuery: string;
  onToggleScript: (scriptId: string) => void;
}

export const PresetRegexControlList: React.FC<PresetRegexControlListProps> = ({
  scripts,
  filterQuery,
  onToggleScript,
}) => {
  const q = filterQuery.trim().toLowerCase();
  const filtered = q
    ? scripts.filter((r) => `${r.name} ${r.pattern}`.toLowerCase().includes(q))
    : scripts;

  if (filtered.length === 0) {
    return (
      <div className="kora-glass-tile p-6 text-center text-[13px] text-slate-500 dark:text-slate-400 rounded-xl border-dashed">
        {q ? '검색 결과와 일치하는 설정이 없습니다.' : '표시할 설정 항목이 없습니다.'}
      </div>
    );
  }

  return (
    <>
      {filtered.map((script) => (
        <div
          key={script.id}
          className="kora-glass-tile flex items-center justify-between gap-4 p-3.5 rounded-xl"
        >
          <div className="min-w-0">
            <p className="text-[14px] font-medium text-slate-900 dark:text-slate-100">
              {script.name}
            </p>
            <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
              [{script.phase}] /{script.pattern}/{script.flags}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={script.enabled}
            onClick={() => onToggleScript(script.id)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              script.enabled
                ? 'bg-[var(--kora-accent)]'
                : 'bg-slate-300/80 dark:bg-white/15'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
                script.enabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      ))}
    </>
  );
};
