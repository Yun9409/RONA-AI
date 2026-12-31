import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Loader2, X } from 'lucide-react';
import { useViewportFloatingPosition, ViewportSelect } from './ViewportDropdown';
import { SkeletonPill } from './MotionPrimitives';
import {
  applySelectedTagAtCursor,
  extractActiveTagToken,
  getActiveTagDictionaryPresetId,
  getCachedTagDictionaryPreset,
  hasCustomKoreanTagCsvSync,
  loadActiveKoreanTagDictionary,
  loadActiveKoreanTagDictionaryAsync,
  loadTagDictionaryPresetAsync,
  meetsAutocompleteMinLength,
  searchKoreanTags,
  setActiveTagDictionaryPresetId,
  TAG_DICTIONARY_CHANGED_EVENT,
  TAG_DICTIONARY_PRESETS,
  type KoreanTagDictionaryMeta,
  type KoreanTagEntry,
  type TagDictionaryPresetId,
} from '../data/koreanTagCsv';

export interface UseKoreanTagDictionaryResult {
  entries: KoreanTagEntry[];
  meta: KoreanTagDictionaryMeta;
  presetId: TagDictionaryPresetId;
  loading: boolean;
  hasCustomCsv: boolean;
  switchPreset: (nextId: TagDictionaryPresetId) => void;
}

const EMPTY_META: KoreanTagDictionaryMeta = {
  count: 0,
  isCustom: false,
  fileName: '',
  presetId: 'betterwaifu_kr',
};

/**
 * Lazily loads only the currently selected tag dictionary when `enabled` becomes true,
 * and stays synchronized across views via `TAG_DICTIONARY_CHANGED_EVENT`.
 */
export function useKoreanTagDictionary(enabled: boolean): UseKoreanTagDictionaryResult {
  const [presetId, setPresetId] = useState<TagDictionaryPresetId>(() =>
    getActiveTagDictionaryPresetId()
  );
  const [entries, setEntries] = useState<KoreanTagEntry[]>(() => {
    const cached = getCachedTagDictionaryPreset(getActiveTagDictionaryPresetId());
    return cached?.entries || loadActiveKoreanTagDictionary().entries;
  });
  const [meta, setMeta] = useState<KoreanTagDictionaryMeta>(() => {
    const cached = getCachedTagDictionaryPreset(getActiveTagDictionaryPresetId());
    return cached?.meta || loadActiveKoreanTagDictionary().meta || EMPTY_META;
  });
  const [loading, setLoading] = useState(false);
  const [hasCustomCsv, setHasCustomCsv] = useState<boolean>(() =>
    hasCustomKoreanTagCsvSync()
  );
  const hasActivatedRef = useRef(false);
  const requestSeqRef = useRef(0);

  const loadPreset = useCallback(async (targetId?: TagDictionaryPresetId) => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    try {
      const loaded = targetId
        ? await loadTagDictionaryPresetAsync(targetId)
        : await loadActiveKoreanTagDictionaryAsync();
      if (seq !== requestSeqRef.current) return;
      setEntries(loaded.entries);
      setMeta(loaded.meta);
      setPresetId(loaded.meta.presetId || getActiveTagDictionaryPresetId());
      setHasCustomCsv(hasCustomKoreanTagCsvSync());
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (enabled && !hasActivatedRef.current) {
      hasActivatedRef.current = true;
      void loadPreset();
    }
  }, [enabled, loadPreset]);

  // Release the large parsed dictionary (e.g. 150k Danbooru entries) once the consumer is closed / memory is trimmed
  useEffect(() => {
    const releaseIfIdle = () => {
      if (enabled) return;
      hasActivatedRef.current = false;
      requestSeqRef.current += 1;
      setEntries((prev) => (prev.length > 500 ? [] : prev));
    };
    if (!enabled) releaseIfIdle();
    window.addEventListener('kora:engine-memory-trim', releaseIfIdle);
    window.addEventListener('kora:memory-cleanup', releaseIfIdle);
    return () => {
      window.removeEventListener('kora:engine-memory-trim', releaseIfIdle);
      window.removeEventListener('kora:memory-cleanup', releaseIfIdle);
    };
  }, [enabled]);

  useEffect(() => {
    const onChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<{ presetId?: TagDictionaryPresetId }>).detail;
      const nextId = detail?.presetId || getActiveTagDictionaryPresetId();
      setPresetId(nextId);
      setHasCustomCsv(hasCustomKoreanTagCsvSync());
      if (hasActivatedRef.current || enabled) {
        hasActivatedRef.current = true;
        void loadPreset(nextId);
      }
    };
    window.addEventListener(TAG_DICTIONARY_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(TAG_DICTIONARY_CHANGED_EVENT, onChanged);
  }, [enabled, loadPreset]);

  const switchPreset = useCallback((nextId: TagDictionaryPresetId) => {
    setPresetId(nextId);
    hasActivatedRef.current = true;
    setActiveTagDictionaryPresetId(nextId);
  }, []);

  return {
    entries,
    meta,
    presetId,
    loading,
    hasCustomCsv,
    switchPreset,
  };
}

export function useTagInputFocus<T extends string>() {
  const [focusedField, setFocusedField] = useState<T | null>(null);
  const [cursorPos, setCursorPos] = useState<number | undefined>(undefined);
  const interactingRef = useRef(false);
  const blurTimerRef = useRef<number | null>(null);

  const clearBlurTimer = useCallback(() => {
    if (blurTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearBlurTimer, [clearBlurTimer]);

  const syncCursor = useCallback(
    (el: HTMLTextAreaElement | HTMLInputElement | null) => {
      if (!el) return;
      const pos = typeof el.selectionStart === 'number' ? el.selectionStart : el.value.length;
      setCursorPos(pos);
    },
    []
  );

  const handleFocus = useCallback(
    (field: T, el?: HTMLTextAreaElement | HTMLInputElement | null) => {
      clearBlurTimer();
      setFocusedField(field);
      if (el) syncCursor(el);
    },
    [clearBlurTimer, syncCursor]
  );

  const handleBlur = useCallback(
    (field: T) => {
      clearBlurTimer();
      blurTimerRef.current = window.setTimeout(() => {
        if (!interactingRef.current) {
          setFocusedField((cur) => (cur === field ? null : cur));
        }
      }, 220);
    },
    [clearBlurTimer]
  );

  const markDropdownInteraction = useCallback(() => {
    interactingRef.current = true;
    clearBlurTimer();
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        interactingRef.current = false;
      }, 360);
    }
  }, [clearBlurTimer]);

  return {
    focusedField,
    setFocusedField,
    cursorPos,
    setCursorPos,
    syncCursor,
    handleFocus,
    handleBlur,
    markDropdownInteraction,
  };
}

interface TagDictionarySelectorProps {
  presetId: TagDictionaryPresetId;
  onChange: (nextId: TagDictionaryPresetId) => void;
  loading?: boolean;
  count?: number;
  hasCustomCsv?: boolean;
  compact?: boolean;
  onInteract?: () => void;
}

export const TagDictionarySelector: React.FC<TagDictionarySelectorProps> = ({
  presetId,
  onChange,
  loading = false,
  count = 0,
  hasCustomCsv = false,
  compact = false,
  onInteract,
}) => {
  const selectOptions = useMemo(
    () => [
      ...TAG_DICTIONARY_PRESETS.map((preset) => ({
        value: preset.id,
        label: preset.label,
      })),
      ...(hasCustomCsv ? [{ value: 'custom', label: '사용자 커스텀 CSV' }] : []),
    ],
    [hasCustomCsv]
  );

  return (
    <div className="flex items-center gap-1.5 min-w-0">
      <ViewportSelect
        ariaLabel="태그 사전 선택"
        value={presetId}
        options={selectOptions}
        onInteract={onInteract}
        onChange={(val) => onChange(val as TagDictionaryPresetId)}
        minMenuWidth={190}
        className={`${
          compact ? 'h-7 px-2 text-[12px]' : 'h-8 px-2.5 text-xs'
        } kora-input rounded-lg font-medium text-slate-800 dark:text-slate-100 min-w-0 max-w-full flex-1`}
      />
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-900/[0.05] dark:bg-white/[0.06] text-[12px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
        {loading ? (
          <>
            <Loader2 className="w-3 h-3 animate-spin text-[#3B9EFF]" />
            로딩 중
          </>
        ) : count > 0 ? (
          `${count.toLocaleString()}개`
        ) : (
          '대기'
        )}
      </span>
    </div>
  );
};

interface TagSuggestionItemProps {
  entry: KoreanTagEntry;
  onSelect: (entry: KoreanTagEntry) => void;
  onInteract?: () => void;
  dense?: boolean;
}

export const TagSuggestionItem: React.FC<TagSuggestionItemProps> = ({
  entry,
  onSelect,
  onInteract,
  dense = false,
}) => {
  const keywordText = entry.keywords || (!entry.description ? entry.ko : '');

  return (
    <button
      type="button"
      onPointerDown={(e) => {
        e.preventDefault();
        onInteract?.();
      }}
      onMouseDown={(e) => {
        e.preventDefault();
        onInteract?.();
      }}
      onClick={() => onSelect(entry)}
      className={`w-full text-left ${
        dense ? 'px-2.5 py-2' : 'px-3 py-2.5'
      } rounded-xl kora-glass-tile hover:border-[#3B9EFF]/55 transition-colors`}
    >
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <span className="text-xs font-mono font-semibold text-[#1A7FE8] dark:text-[#7CC4FF] shrink-0 max-w-[48%] truncate">
            {entry.tag}
          </span>
          {keywordText && (
            <>
              <span className="text-slate-400 dark:text-slate-500 text-[12px] shrink-0">
                ·
              </span>
              <span className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                {keywordText}
              </span>
            </>
          )}
        </div>
        {entry.category && (
          <span className="px-1.5 py-0.5 rounded-md text-[12px] font-medium bg-[#3B9EFF]/10 text-[#1A7FE8] dark:text-[#7CC4FF] border border-[#3B9EFF]/20 whitespace-nowrap shrink-0">
            [{entry.category}]
          </span>
        )}
      </div>
      {entry.description && (
        <p className="text-[12px] text-slate-500 dark:text-slate-400 leading-snug line-clamp-2 mt-1">
          {entry.description}
        </p>
      )}
    </button>
  );
};

interface PromptTagAutocompleteDropdownProps {
  value: string;
  onChange: (next: string) => void;
  active: boolean;
  cursorPos?: number;
  onCursorAdvance?: (nextCursorPos: number) => void;
  maxResults?: number;
  onInteract?: () => void;
  onClose?: () => void;
  className?: string;
}

export const PromptTagAutocompleteDropdown: React.FC<
  PromptTagAutocompleteDropdownProps
> = ({
  value,
  onChange,
  active,
  cursorPos,
  onCursorAdvance,
  maxResults = 10,
  onInteract,
  onClose,
  className = '',
}) => {
  const { token } = useMemo(
    () => extractActiveTagToken(value, cursorPos),
    [value, cursorPos]
  );
  const deferredToken = useDeferredValue(token);
  // Lazy-load active dictionary (`betterwaifu_tags_kr.csv`) immediately on input focus
  const { entries, meta, presetId, loading, hasCustomCsv, switchPreset } =
    useKoreanTagDictionary(active);

  const matches = useMemo(() => {
    if (!active || !meetsAutocompleteMinLength(deferredToken)) return [];
    return searchKoreanTags(entries, deferredToken, maxResults);
  }, [active, deferredToken, entries, maxResults]);

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const resolveAnchor = useCallback(
    (el: HTMLElement | null) => (el?.previousElementSibling as HTMLElement | null) || el,
    []
  );

  const queryReady = meetsAutocompleteMinLength(token);
  const visible = Boolean(active && queryReady && (loading || matches.length > 0));

  const { style } = useViewportFloatingPosition(anchorRef, visible, {
    align: 'start',
    gap: 6,
    margin: 8,
    matchTriggerWidth: true,
    minWidth: 240,
    maxWidth: 680,
    maxHeight: 296,
    flipThreshold: 185,
    resolveAnchor,
  });

  if (!visible) {
    return <div ref={anchorRef} className="h-0 w-full pointer-events-none" aria-hidden="true" />;
  }

  return (
    <>
      <div ref={anchorRef} className="h-0 w-full pointer-events-none" aria-hidden="true" />
      {typeof document !== 'undefined' &&
        createPortal(
          <div
            style={style}
            onPointerDown={onInteract}
            onMouseDown={onInteract}
            onTouchStart={onInteract}
            className={`z-[140] flex flex-col overflow-hidden rounded-2xl border border-slate-200/80 dark:border-white/[0.12] bg-white/97 dark:bg-[#12161f]/97 backdrop-blur-md shadow-2xl shadow-black/60 p-2 gap-2 ${className}`}
          >
            <div className="flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <BookOpen className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                <TagDictionarySelector
                  presetId={presetId}
                  onChange={switchPreset}
                  loading={loading}
                  count={meta.count}
                  hasCustomCsv={hasCustomCsv}
                  compact
                  onInteract={onInteract}
                />
              </div>
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="kora-btn-glass h-7 w-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 shrink-0"
                  aria-label="자동완성 닫기"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {loading && matches.length === 0 ? (
              <div role="status" aria-label="태그 사전 불러오는 중" className="py-2 flex flex-wrap gap-1.5">
                <SkeletonPill className="h-7 w-20" />
                <SkeletonPill className="h-7 w-24" />
                <SkeletonPill className="h-7 w-16" />
                <SkeletonPill className="h-7 w-28" />
                <SkeletonPill className="h-7 w-20" />
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain space-y-1.5 pr-0.5">
                {matches.map((entry) => (
                  <TagSuggestionItem
                    key={entry.rawTag || entry.tag}
                    entry={entry}
                    dense
                    onInteract={onInteract}
                    onSelect={(selected) => {
                      const applied = applySelectedTagAtCursor(value, selected.tag, cursorPos);
                      onChange(applied.text);
                      onCursorAdvance?.(applied.cursorPos);
                    }}
                  />
                ))}
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  );
};
