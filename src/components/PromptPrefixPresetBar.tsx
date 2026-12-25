import React, { useMemo, useState } from 'react';
import { Edit3, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import type { ImagePrefixPreset } from '../types/studio';
import { DEFAULT_IMAGE_PREFIX_PRESETS } from '../data/defaults';
import { PromptTagAutocompleteDropdown, useTagInputFocus } from './TagAutocompletePanel';

interface PromptPrefixPresetBarProps {
  prefix: string;
  presets?: ImagePrefixPreset[];
  onChangePrefix: (nextPrefix: string) => void;
  onChangePresets: (nextPresets: ImagePrefixPreset[]) => void;
  compact?: boolean;
}

export const PromptPrefixPresetBar: React.FC<PromptPrefixPresetBarProps> = ({
  prefix,
  presets,
  onChangePrefix,
  onChangePresets,
  compact = false,
}) => {
  const effectivePresets = useMemo(
    () => (presets && presets.length > 0 ? presets : DEFAULT_IMAGE_PREFIX_PRESETS),
    [presets]
  );

  const [editor, setEditor] = useState<{
    mode: 'add' | 'edit';
    id?: string;
    label: string;
    prefix: string;
  } | null>(null);
  const {
    focusedField,
    setFocusedField,
    cursorPos,
    setCursorPos,
    syncCursor,
    handleFocus,
    handleBlur,
    markDropdownInteraction,
  } = useTagInputFocus<'prefix' | 'draft'>();

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label
          className={`block font-semibold text-slate-700 dark:text-slate-300 truncate ${
            compact ? 'text-[11px]' : 'text-xs'
          }`}
        >
          프롬프트 접두사
        </label>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              setEditor({
                mode: 'add',
                label: '',
                prefix: prefix || '',
              })
            }
            className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded-lg text-[11px] font-medium bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] hover:brightness-105 transition-colors whitespace-nowrap"
          >
            <Plus className="w-3 h-3 shrink-0" />
            프리셋 추가
          </button>
          {presets && (
            <button
              type="button"
              onClick={() => onChangePresets(DEFAULT_IMAGE_PREFIX_PRESETS)}
              title="기본 프리셋으로 복원"
              className="h-7 inline-flex items-center justify-center gap-1 px-2 rounded-lg text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-500/10 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3 shrink-0" />
              기본값
            </button>
          )}
        </div>
      </div>

      {/* Preset chips */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
        {effectivePresets.map((preset) => {
          const isSelected = (prefix || '').trim() === preset.prefix.trim();
          return (
            <div
              key={preset.id}
              className={`inline-flex w-full min-w-0 items-center justify-between rounded-lg border text-[11px] transition-colors ${
                isSelected
                  ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] font-semibold'
                  : 'border-slate-300/60 dark:border-white/[0.1] bg-white/50 dark:bg-white/[0.04] text-slate-700 dark:text-slate-300'
              }`}
            >
              <button
                type="button"
                onClick={() => onChangePrefix(preset.prefix)}
                className="min-h-[36px] flex-1 min-w-0 px-2.5 rounded-l-lg text-left truncate hover:opacity-85 transition-opacity"
              >
                {preset.label}
              </button>
              <button
                type="button"
                title="프리셋 수정"
                aria-label="프리셋 수정"
                onClick={() =>
                  setEditor({
                    mode: 'edit',
                    id: preset.id,
                    label: preset.label,
                    prefix: preset.prefix,
                  })
                }
                className="min-h-[36px] min-w-[36px] shrink-0 flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-[var(--kora-accent-text)] transition-colors"
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
              {effectivePresets.length > 1 && (
                <button
                  type="button"
                  title="프리셋 삭제"
                  aria-label="프리셋 삭제"
                  onClick={() => {
                    const nextPresets = effectivePresets.filter((p) => p.id !== preset.id);
                    onChangePresets(nextPresets);
                    if (editor?.id === preset.id) {
                      setEditor(null);
                    }
                  }}
                  className="min-h-[36px] min-w-[36px] shrink-0 flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-rose-500 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Inline preset add/edit form */}
      {editor && (
        <div className="p-2.5 rounded-xl border border-[var(--kora-accent)]/35 bg-[var(--kora-accent-soft)] space-y-2">
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--kora-accent-text)]">
            <span>
              {editor.mode === 'add' ? '새 접두사 프리셋 추가' : '접두사 프리셋 수정'}
            </span>
            <button
              type="button"
              onClick={() => setEditor(null)}
              className="text-slate-500 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <input
            type="text"
            value={editor.label}
            onChange={(e) =>
              setEditor((prev) => (prev ? { ...prev, label: e.target.value } : null))
            }
            placeholder="프리셋 이름 (예: 실사, 2D 애니, 반실사)"
            className="kora-input w-full h-9 px-2.5 rounded-lg text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
          />
          <textarea
            rows={2}
            value={editor.prefix}
            onFocus={(e) => handleFocus('draft', e.currentTarget)}
            onBlur={() => handleBlur('draft')}
            onClick={(e) => syncCursor(e.currentTarget)}
            onKeyUp={(e) => syncCursor(e.currentTarget)}
            onSelect={(e) => syncCursor(e.currentTarget)}
            onChange={(e) => {
              syncCursor(e.currentTarget);
              setEditor((prev) => (prev ? { ...prev, prefix: e.target.value } : null));
            }}
            placeholder="접두사 태그/문구 (비워 두면 '사용 안 함' 프리셋)"
            className="kora-input w-full px-2.5 py-1.5 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none resize-y"
          />
          <PromptTagAutocompleteDropdown
            value={editor.prefix}
            onChange={(next) =>
              setEditor((prev) => (prev ? { ...prev, prefix: next } : null))
            }
            active={focusedField === 'draft'}
            cursorPos={cursorPos}
            onCursorAdvance={setCursorPos}
            onInteract={markDropdownInteraction}
            onClose={() => setFocusedField(null)}
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setEditor(null)}
              className="px-2.5 py-1 rounded-lg text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-500/10"
            >
              취소
            </button>
            <button
              type="button"
              onClick={() => {
                const label = editor.label.trim();
                if (!label) return;
                const nextPrefix = editor.prefix.trim();
                if (editor.mode === 'add') {
                  const newPreset: ImagePrefixPreset = {
                    id: `preset-${Date.now()}`,
                    label,
                    prefix: nextPrefix,
                  };
                  onChangePresets([...effectivePresets, newPreset]);
                  onChangePrefix(nextPrefix);
                } else if (editor.id) {
                  const targetPreset = effectivePresets.find((p) => p.id === editor.id);
                  const wasActive =
                    targetPreset &&
                    (prefix || '').trim() === targetPreset.prefix.trim();
                  const nextPresets = effectivePresets.map((p) =>
                    p.id === editor.id ? { ...p, label, prefix: nextPrefix } : p
                  );
                  onChangePresets(nextPresets);
                  if (wasActive) {
                    onChangePrefix(nextPrefix);
                  }
                }
                setEditor(null);
              }}
              className="kora-btn-primary px-2.5 py-1 rounded-lg text-[11px] font-medium"
            >
              저장
            </button>
          </div>
        </div>
      )}

      <textarea
        rows={2}
        value={prefix || ''}
        onFocus={(e) => handleFocus('prefix', e.currentTarget)}
        onBlur={() => handleBlur('prefix')}
        onClick={(e) => syncCursor(e.currentTarget)}
        onKeyUp={(e) => syncCursor(e.currentTarget)}
        onSelect={(e) => syncCursor(e.currentTarget)}
        onChange={(e) => {
          syncCursor(e.currentTarget);
          onChangePrefix(e.target.value);
        }}
        placeholder="예: masterpiece, best quality, anime illustration (비워 두면 접두사 없이 전송)"
        className="kora-input w-full px-3 py-2 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none resize-y"
      />
      <PromptTagAutocompleteDropdown
        value={prefix || ''}
        onChange={onChangePrefix}
        active={focusedField === 'prefix'}
        cursorPos={cursorPos}
        onCursorAdvance={setCursorPos}
        onInteract={markDropdownInteraction}
        onClose={() => setFocusedField(null)}
      />
    </div>
  );
};
