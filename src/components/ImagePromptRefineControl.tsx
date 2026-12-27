import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, RotateCcw, Sparkles, X } from 'lucide-react';
import { ViewportSelect } from './ViewportDropdown';
import type { EngineSettings, LocalModel, PromptRefineEngineMode } from '../types/studio';
import { refineAndTranslateImagePrompt } from '../utils/imageBackends';

const REFINE_ENGINE_STORAGE_KEY = 'kora_prompt_refine_engine';
const REFINE_ENGINE_EVENT = 'kora-prompt-refine-engine-change';

const REFINE_ENGINE_OPTIONS: Array<{ id: PromptRefineEngineMode; label: string }> = [
  { id: 'chat_room', label: '채팅룸 엔진' },
  { id: 'aicore', label: 'Android AICore' },
  { id: 'local_main', label: '메인 로컬 모델' },
  { id: 'remote_api', label: '원격 API' },
];

function readSavedRefineEngine(fallback?: PromptRefineEngineMode): PromptRefineEngineMode {
  try {
    const raw =
      typeof localStorage !== 'undefined'
        ? localStorage.getItem(REFINE_ENGINE_STORAGE_KEY)
        : null;
    if (
      raw === 'chat_room' ||
      raw === 'aicore' ||
      raw === 'local_main' ||
      raw === 'remote_api'
    ) {
      return raw;
    }
  } catch {
    // Ignore storage error
  }
  return fallback || 'chat_room';
}

interface ImagePromptRefineControlProps {
  value: string;
  onChange: (next: string) => void;
  settings: EngineSettings;
  models: LocalModel[];
  stylePrefix?: string;
  fixedAppearance?: string;
  disabled?: boolean;
  compact?: boolean;
}

export const ImagePromptRefineControl: React.FC<ImagePromptRefineControlProps> = ({
  value,
  onChange,
  settings,
  models,
  stylePrefix,
  fixedAppearance,
  disabled = false,
  compact = false,
}) => {
  const [refining, setRefining] = useState(false);
  const [undoDraft, setUndoDraft] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [engineMode, setEngineMode] = useState<PromptRefineEngineMode>(() =>
    readSavedRefineEngine(settings.promptRefineEngine)
  );
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const onEngineSync = (ev: Event) => {
      const detail = (ev as CustomEvent<PromptRefineEngineMode>).detail;
      if (detail) setEngineMode(detail);
    };
    window.addEventListener(REFINE_ENGINE_EVENT, onEngineSync);
    return () => window.removeEventListener(REFINE_ENGINE_EVENT, onEngineSync);
  }, []);

  useEffect(() => {
    if (!value.trim() && undoDraft !== null) {
      setUndoDraft(null);
    }
  }, [value, undoDraft]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleEngineChange = (next: PromptRefineEngineMode) => {
    setEngineMode(next);
    setErrorMsg(null);
    try {
      localStorage.setItem(REFINE_ENGINE_STORAGE_KEY, next);
    } catch {
      // Ignore storage error
    }
    window.dispatchEvent(new CustomEvent<PromptRefineEngineMode>(REFINE_ENGINE_EVENT, { detail: next }));
  };

  const handleRefine = async () => {
    if (refining || disabled) return;
    const raw = value.trim();
    if (!raw) {
      setErrorMsg('다듬을 한글이나 초안 문장을 먼저 입력해 주세요.');
      return;
    }

    setErrorMsg(null);
    setRefining(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const refined = await refineAndTranslateImagePrompt({
        settings,
        models,
        rawPrompt: raw,
        stylePrefix,
        fixedAppearance,
        engineMode,
        signal: controller.signal,
      });
      setUndoDraft(value);
      onChange(refined);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'AI 프롬프트 다듬기에 실패했습니다. 선택한 실행 엔진 설정을 확인해 주세요.'
      );
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setRefining(false);
    }
  };

  const handleUndo = () => {
    if (undoDraft === null || refining) return;
    const prev = undoDraft;
    setUndoDraft(null);
    setErrorMsg(null);
    onChange(prev);
  };

  const refineSelectOptions = useMemo(
    () => REFINE_ENGINE_OPTIONS.map((opt) => ({ value: opt.id, label: opt.label })),
    []
  );

  return (
    <div className="inline-flex flex-col items-end gap-1">
      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
        {undoDraft !== null && !refining && (
          <button
            type="button"
            onClick={handleUndo}
            className={`${
              compact ? 'h-7 px-2 text-[12px]' : 'h-8 px-2.5 text-[12px]'
            } kora-btn-glass rounded-lg font-semibold text-amber-600 dark:text-amber-300 flex items-center gap-1 whitespace-nowrap`}
            title="변환 전 원본 문장으로 되돌리기"
          >
            <RotateCcw className="w-3 h-3 shrink-0" />
            원문 되돌리기
          </button>
        )}
        <ViewportSelect
          ariaLabel="AI 다듬기 실행 엔진"
          disabled={disabled || refining}
          value={engineMode}
          options={refineSelectOptions}
          align="end"
          matchTriggerWidth={false}
          minMenuWidth={150}
          onChange={(val) => handleEngineChange(val as PromptRefineEngineMode)}
          className={`${
            compact ? 'h-7 px-2 text-[12px]' : 'h-8 px-2.5 text-[12px]'
          } kora-input rounded-lg font-semibold text-slate-700 dark:text-slate-200 max-w-[138px] disabled:opacity-45`}
          title="프롬프트 AI 다듬기 & 영문 번역에 사용할 엔진 선택"
        />
        <button
          type="button"
          disabled={disabled || refining || !value.trim()}
          onClick={() => void handleRefine()}
          className={`${
            compact ? 'h-7 px-2.5 text-[12px]' : 'h-8 px-2.5 text-[12px]'
          } rounded-lg border border-[var(--kora-accent)]/45 bg-[var(--kora-accent-soft)] hover:brightness-105 text-[var(--kora-accent-text)] font-semibold flex items-center gap-1 whitespace-nowrap transition-colors disabled:opacity-45`}
          title="한글 초안을 디테일한 영문 이미지 생성 프롬프트로 다듬어 번역합니다"
        >
          {refining ? (
            <>
              <Loader2 className="w-3 h-3 animate-spin shrink-0" />
              다듬는 중...
            </>
          ) : (
            <>
              <Sparkles className="w-3 h-3 shrink-0" />
              AI 다듬기 &amp; 영문 번역
            </>
          )}
        </button>
      </div>

      {errorMsg && (
        <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-rose-500/12 border border-rose-500/30 text-[12px] text-rose-600 dark:text-rose-300 max-w-xs">
          <span className="truncate">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="shrink-0 hover:opacity-75"
            aria-label="오류 닫기"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>
  );
};
