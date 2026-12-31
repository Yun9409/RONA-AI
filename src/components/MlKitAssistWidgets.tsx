import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCheck,
  FileText,
  Languages,
  Loader2,
  Mic,
  MicOff,
  RotateCcw,
  Sparkles,
  Square,
  Volume2,
  Wand2,
} from 'lucide-react';
import type {
  CharacterCard,
  ChatEmotionState,
  EngineSettings,
  LocalModel,
  MlKitGenAiFeatureId,
  MlKitRewriteTone,
} from '../types/studio';
import {
  checkMlKitFeatureReadyOrExplain,
  describeImageWithMlKit,
  ensureMlKitCapabilitiesChecked,
  formatMlKitError,
  getMlKitFeatureCapability,
  proofreadWithMlKit,
  rewriteWithMlKit,
  shouldShowMlKitFeatureButton,
  startMlKitSpeechTranslation,
  stopMlKitSpeechTranslation,
  subscribeMlKitCapabilities,
  summarizeWithMlKit,
  type MlKitCapabilitiesSnapshot,
} from '../utils/mlKitGenAiService';
import {
  isUnifiedSttAvailable,
  isUnifiedTtsAvailable,
  speakWithUnifiedTts,
  startUnifiedStt,
  stopUnifiedStt,
  stopUnifiedTts,
  subscribeUnifiedTtsState,
  type UnifiedTtsState,
} from '../utils/unifiedVoiceRouter';
import { AnchoredPortalPopover } from './AnchoredPortalPopover';

function FeatureStatusDot({ feature }: { feature: MlKitGenAiFeatureId }) {
  const cap = getMlKitFeatureCapability(feature);
  if (!cap.checked) {
    return (
      <span
        className="w-1.5 h-1.5 rounded-full bg-slate-400/70 shrink-0"
        title="상태 확인 중"
      />
    );
  }
  if (cap.status === 'available') return null;
  if (cap.status === 'downloading') {
    return (
      <span
        className="w-1.5 h-1.5 rounded-full bg-[var(--kora-accent)] animate-pulse shrink-0"
        title="모델 다운로드 중"
      />
    );
  }
  if (cap.status === 'downloadable') {
    return (
      <span
        className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
        title="모델 다운로드 필요"
      />
    );
  }
  return (
    <span
      className="w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-zinc-500 shrink-0"
      title={cap.reason || '기기 미지원'}
    />
  );
}

export type MlKitTextAssistAction =
  | 'stt'
  | 'speech_translate'
  | 'proofread'
  | 'rewrite'
  | 'summarize';

const REWRITE_TONE_OPTIONS: Array<{ value: MlKitRewriteTone; label: string }> = [
  { value: 'rephrase', label: '자연스럽게' },
  { value: 'friendly', label: '친근하게' },
  { value: 'professional', label: '전문적으로' },
  { value: 'shorten', label: '짧게 요약' },
  { value: 'elaborate', label: '풍부하게' },
  { value: 'emojify', label: '이모지 추가' },
];

interface MlKitTextAssistBarProps {
  value: string;
  onChange: (next: string) => void;
  settings: EngineSettings;
  models?: LocalModel[];
  actions?: MlKitTextAssistAction[];
  summarizeInputType?: 'conversation' | 'article';
  onSummarizeResult?: (summary: string) => void;
  compact?: boolean;
  disabled?: boolean;
  onNotice?: (msg: string) => void;
  className?: string;
}

export const MlKitTextAssistBar: React.FC<MlKitTextAssistBarProps> = ({
  value,
  onChange,
  settings,
  models,
  actions = ['stt', 'speech_translate', 'proofread', 'rewrite', 'summarize'],
  summarizeInputType = 'conversation',
  onSummarizeResult,
  compact = false,
  disabled = false,
  onNotice,
  className = '',
}) => {
  const [, setCapVersion] = useState<MlKitCapabilitiesSnapshot | null>(null);
  const [busyAction, setBusyAction] = useState<MlKitTextAssistAction | null>(null);
  const [listening, setListening] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [showRewriteMenu, setShowRewriteMenu] = useState(false);
  const rewriteBtnRef = useRef<HTMLButtonElement | null>(null);
  const [undoText, setUndoText] = useState<string | null>(null);
  const [inlineMsg, setInlineMsg] = useState<string | null>(null);
  const sttBaseTextRef = useRef('');
  const sttAccumulatedFinalRef = useRef('');
  const translateBaseTextRef = useRef('');
  const translateAccumulatedRef = useRef('');

  useEffect(() => {
    ensureMlKitCapabilitiesChecked();
    return subscribeMlKitCapabilities((snap) => {
      setCapVersion(snap);
    });
  }, []);

  useEffect(() => {
    return () => {
      if (listening) {
        void stopUnifiedStt();
      }
      if (translating) {
        void stopMlKitSpeechTranslation();
      }
    };
  }, [listening, translating]);

  // 음성 입력은 보조 모델 OFF 상태에서도 독립 통합 음성 라우터로 항상 동작
  const canStt = actions.includes('stt') && isUnifiedSttAvailable(settings);
  const canTranslate =
    actions.includes('speech_translate') && shouldShowMlKitFeatureButton('speech_translation', settings);
  const canProofread = actions.includes('proofread') && shouldShowMlKitFeatureButton('proofreading', settings);
  const canRewrite = actions.includes('rewrite') && shouldShowMlKitFeatureButton('rewriting', settings);
  const canSummarize =
    actions.includes('summarize') && shouldShowMlKitFeatureButton('summarization', settings);

  if (!canStt && !canTranslate && !canProofread && !canRewrite && !canSummarize) {
    return null;
  }

  const notify = (msg: string) => {
    if (onNotice) {
      onNotice(msg);
      return;
    }
    setInlineMsg(msg);
    window.setTimeout(() => {
      setInlineMsg((cur) => (cur === msg ? null : cur));
    }, 3800);
  };

  const handleToggleStt = async () => {
    if (disabled) return;
    if (listening) {
      await stopUnifiedStt();
      setListening(false);
      return;
    }
    setShowRewriteMenu(false);
    setInlineMsg(null);
    sttBaseTextRef.current = value;
    sttAccumulatedFinalRef.current = '';
    setListening(true);
    try {
      await startUnifiedStt({
        settings,
        onPartial: (partial) => {
          const base = sttBaseTextRef.current;
          const finals = sttAccumulatedFinalRef.current;
          const combined = [base, finals, partial].filter((p) => p.trim().length > 0).join(' ');
          onChange(combined);
        },
        onFinal: (finalText) => {
          const base = sttBaseTextRef.current;
          sttAccumulatedFinalRef.current = [sttAccumulatedFinalRef.current, finalText]
            .filter((p) => p.trim().length > 0)
            .join(' ');
          const combined = [base, sttAccumulatedFinalRef.current]
            .filter((p) => p.trim().length > 0)
            .join(' ');
          onChange(combined);
        },
        onCompleted: () => {
          setListening(false);
        },
        onError: (msg) => {
          setListening(false);
          notify(msg);
        },
      });
    } catch (err) {
      setListening(false);
      notify(err instanceof Error ? err.message : formatMlKitError(err));
    }
  };

  const handleSpeechTranslate = async () => {
    if (disabled) return;
    if (translating) {
      await stopMlKitSpeechTranslation();
      setTranslating(false);
      return;
    }
    if (listening) {
      await stopUnifiedStt();
      setListening(false);
    }
    if (busyAction) return;
    setShowRewriteMenu(false);
    setInlineMsg(null);
    const gate = await checkMlKitFeatureReadyOrExplain('speech_translation');
    if (!gate.ready) {
      notify(gate.message || '음성 번역 모델을 사용할 수 없습니다.');
      return;
    }
    translateBaseTextRef.current = value;
    translateAccumulatedRef.current = '';
    setTranslating(true);
    try {
      const sourceLocale = settings.mlKitGenAi?.preferredSpeechLocale || 'ko-KR';
      const targetLocale = sourceLocale.toLowerCase().startsWith('en') ? 'ko-KR' : 'en-US';
      await startMlKitSpeechTranslation({
        settings,
        models,
        sourceLocale,
        targetLocale,
        onText: (translated) => {
          const base = translateBaseTextRef.current;
          translateAccumulatedRef.current = [translateAccumulatedRef.current, translated]
            .filter((p) => p.trim().length > 0)
            .join(' ');
          const combined = [base, translateAccumulatedRef.current]
            .filter((p) => p.trim().length > 0)
            .join(' ');
          onChange(combined);
        },
        onCompleted: () => {
          setTranslating(false);
        },
        onError: (msg) => {
          setTranslating(false);
          notify(msg);
        },
      });
    } catch (err) {
      setTranslating(false);
      notify(formatMlKitError(err));
    }
  };

  const handleProofread = async () => {
    if (disabled || busyAction) return;
    setShowRewriteMenu(false);
    const gate = await checkMlKitFeatureReadyOrExplain('proofreading');
    if (!gate.ready) {
      notify(gate.message || '문장 교정 모델을 사용할 수 없습니다.');
      return;
    }
    if (!value.trim()) {
      notify('교정할 텍스트를 먼저 입력해 주세요.');
      return;
    }
    setBusyAction('proofread');
    const prev = value;
    try {
      const res = await proofreadWithMlKit({
        text: prev,
        settings,
        models,
      });
      if (res.text && res.text !== prev) {
        setUndoText(prev);
        onChange(res.text);
        notify('온디바이스 문장 교정을 적용했습니다.');
      } else {
        notify('교정할 부분이 없거나 원문과 동일합니다.');
      }
    } catch (err) {
      notify(formatMlKitError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleRewriteMenu = async () => {
    if (disabled || busyAction) return;
    if (showRewriteMenu) {
      setShowRewriteMenu(false);
      return;
    }
    const gate = await checkMlKitFeatureReadyOrExplain('rewriting');
    if (!gate.ready) {
      notify(gate.message || '다시 작성 모델을 사용할 수 없습니다.');
      return;
    }
    if (!value.trim()) {
      notify('다시 작성할 텍스트를 먼저 입력해 주세요.');
      return;
    }
    setShowRewriteMenu(true);
  };

  const handleRewrite = async (tone: MlKitRewriteTone) => {
    setShowRewriteMenu(false);
    if (disabled || busyAction) return;
    const gate = await checkMlKitFeatureReadyOrExplain('rewriting');
    if (!gate.ready) {
      notify(gate.message || '다시 작성 모델을 사용할 수 없습니다.');
      return;
    }
    if (!value.trim()) {
      notify('다시 작성할 텍스트를 먼저 입력해 주세요.');
      return;
    }
    setBusyAction('rewrite');
    const prev = value;
    try {
      const res = await rewriteWithMlKit({
        text: prev,
        tone,
        settings,
        models,
      });
      if (res.text) {
        setUndoText(prev);
        onChange(res.text);
        const toneLabel = REWRITE_TONE_OPTIONS.find((t) => t.value === tone)?.label || tone;
        notify(`어조 변환(${toneLabel})을 적용했습니다.`);
      }
    } catch (err) {
      notify(formatMlKitError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSummarize = async () => {
    if (disabled || busyAction) return;
    setShowRewriteMenu(false);
    const gate = await checkMlKitFeatureReadyOrExplain('summarization');
    if (!gate.ready) {
      notify(gate.message || '요약 모델을 사용할 수 없습니다.');
      return;
    }
    if (!value.trim()) {
      notify('요약할 텍스트를 먼저 입력해 주세요.');
      return;
    }
    setBusyAction('summarize');
    const prev = value;
    try {
      const summary = await summarizeWithMlKit({
        text: prev,
        settings,
        models,
        inputType: summarizeInputType,
        outputType: 'three_bullets',
      });
      if (summary) {
        if (onSummarizeResult) {
          onSummarizeResult(summary);
        } else {
          setUndoText(prev);
          onChange(summary);
        }
        notify('온디바이스 요약을 완료했습니다.');
      }
    } catch (err) {
      notify(formatMlKitError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const btnBase = compact
    ? 'inline-flex items-center justify-center gap-1 min-h-[32px] h-8 px-2.5 rounded-full text-[12px] font-medium leading-none whitespace-nowrap shrink-0 kora-press disabled:opacity-40'
    : 'inline-flex items-center justify-center gap-1 min-h-[36px] px-3 rounded-full text-[12px] font-medium leading-none whitespace-nowrap shrink-0 kora-press disabled:opacity-40';

  const neutralBtn =
    `${btnBase} bg-black/[0.045] dark:bg-white/[0.06] text-zinc-700 dark:text-zinc-200 border border-black/[0.06] dark:border-white/[0.09]`;

  return (
    <div className={`relative w-full min-w-0 ${className}`}>
      <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto py-0.5">
      {canStt && (
        <button
          type="button"
          onClick={() => void handleToggleStt()}
          disabled={disabled || (busyAction !== null && !listening)}
          className={`${btnBase} border ${
            listening
              ? 'bg-rose-500/20 border-rose-500/40 text-rose-600 dark:text-rose-300 animate-pulse'
              : 'bg-black/[0.045] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.11] text-zinc-700 dark:text-zinc-200 border-black/[0.05] dark:border-white/[0.08]'
          }`}
          title="음성 입력"
        >
          {listening ? <MicOff className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
          <span>{listening ? '음성 중지' : '음성 입력'}</span>
        </button>
      )}

      {canTranslate && (
        <button
          type="button"
          onClick={() => void handleSpeechTranslate()}
          disabled={disabled || (busyAction !== null && !translating)}
          className={`${btnBase} border ${
            translating
              ? 'bg-[var(--kora-accent-soft)] border-[var(--kora-accent-border)] text-[var(--kora-accent-text)] animate-pulse'
              : 'bg-black/[0.045] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.11] text-zinc-700 dark:text-zinc-200 border-black/[0.05] dark:border-white/[0.08]'
          }`}
          title="실시간 음성 번역"
        >
          <Languages className="w-3 h-3" />
          <span>{translating ? '음성 번역 중지' : '음성 번역'}</span>
          <FeatureStatusDot feature="speech_translation" />
        </button>
      )}

      {canProofread && (
        <button
          type="button"
          onClick={() => void handleProofread()}
          disabled={disabled || busyAction !== null}
          className={`${neutralBtn} ${!value.trim() ? 'opacity-70' : ''}`}
          title="맞춤법 · 문장 교정"
        >
          {busyAction === 'proofread' ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : (
            <CheckCheck className="w-3 h-3" />
          )}
          <span>교정</span>
          <FeatureStatusDot feature="proofreading" />
        </button>
      )}

      {canRewrite && (
        <button
          ref={rewriteBtnRef}
          type="button"
          onClick={() => void handleToggleRewriteMenu()}
          disabled={disabled || busyAction !== null}
          className={`${neutralBtn} ${!value.trim() ? 'opacity-70' : ''}`}
          title="어조 · 스타일 다시 작성"
        >
          {busyAction === 'rewrite' ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : (
            <Wand2 className="w-3 h-3" />
          )}
          <span>다시 작성</span>
          <FeatureStatusDot feature="rewriting" />
        </button>
      )}

      {canSummarize && (
        <button
          type="button"
          onClick={() => void handleSummarize()}
          disabled={disabled || busyAction !== null}
          className={`${neutralBtn} ${!value.trim() ? 'opacity-70' : ''}`}
          title="온디바이스 요약"
        >
          {busyAction === 'summarize' ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : (
            <FileText className="w-3 h-3" />
          )}
          <span>요약</span>
          <FeatureStatusDot feature="summarization" />
        </button>
      )}

      {undoText !== null && (
        <button
          type="button"
          onClick={() => {
            onChange(undoText);
            setUndoText(null);
          }}
          className={`${btnBase} bg-amber-500/12 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/25`}
          title="이전 텍스트로 되돌리기"
        >
          <RotateCcw className="w-3 h-3" />
          <span>되돌리기</span>
        </button>
      )}

      {!onNotice && inlineMsg && (
        <span className="text-[12px] text-[var(--kora-accent-text)] px-1.5 py-0.5 rounded-md bg-[var(--kora-accent-soft)] whitespace-nowrap shrink-0">
          {inlineMsg}
        </span>
      )}
      </div>
      <AnchoredPortalPopover
        open={showRewriteMenu}
        anchorEl={rewriteBtnRef.current}
        onClose={() => setShowRewriteMenu(false)}
        align="start"
        side="top"
        role="menu"
        className="min-w-[140px] rounded-2xl border border-black/[0.08] dark:border-white/[0.12] bg-white/95 dark:bg-zinc-900/95 backdrop-blur-xl shadow-xl p-1.5 flex flex-col gap-0.5"
      >
        {REWRITE_TONE_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => void handleRewrite(opt.value)}
            className="text-left px-3 py-1.5 rounded-xl text-[12px] font-medium text-zinc-700 dark:text-zinc-200 hover:bg-[var(--kora-accent-soft)] hover:text-[var(--kora-accent-text)] transition"
          >
            {opt.label}
          </button>
        ))}
      </AnchoredPortalPopover>
    </div>
  );
};

interface MlKitTtsButtonProps {
  text: string;
  itemId: string;
  settings: EngineSettings;
  character?: CharacterCard;
  models?: LocalModel[];
  emotion?: ChatEmotionState | null;
  locale?: string;
  compact?: boolean;
  variant?: 'pill' | 'ghost' | 'menu';
  onAfterToggle?: () => void;
  onNotice?: (msg: string) => void;
  className?: string;
}

export const MlKitTtsButton: React.FC<MlKitTtsButtonProps> = ({
  text,
  itemId,
  settings,
  character,
  models,
  emotion,
  compact = false,
  variant = 'pill',
  onAfterToggle,
  onNotice,
  className = '',
}) => {
  const [ttsState, setTtsState] = useState<UnifiedTtsState>(() => ({
    activeItemId: null,
    speaking: false,
    engineLabel: '',
  }));
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    return subscribeUnifiedTtsState(setTtsState);
  }, []);

  if (!text.trim() || !isUnifiedTtsAvailable(settings)) {
    return null;
  }

  const isPlayingThis = ttsState.speaking && ttsState.activeItemId === itemId;
  const isMenu = variant === 'menu';
  const iconCls = isMenu ? 'w-4 h-4 shrink-0' : 'w-3.5 h-3.5 shrink-0';

  const handleToggle = async () => {
    if (isPlayingThis) {
      onAfterToggle?.();
      await stopUnifiedTts();
      return;
    }
    setStarting(true);
    onAfterToggle?.();
    try {
      await speakWithUnifiedTts({
        itemId,
        text,
        settings,
        character,
        models,
        emotion,
      });
    } catch (err) {
      onNotice?.(err instanceof Error ? err.message : formatMlKitError(err));
    } finally {
      setStarting(false);
    }
  };

  return (
    <button
      type="button"
      role={isMenu ? 'menuitem' : undefined}
      onClick={() => void handleToggle()}
      disabled={starting}
      className={
        isMenu
          ? `w-full min-h-[42px] px-3 py-2 rounded-xl text-[13px] font-medium leading-none whitespace-nowrap transition-colors inline-flex items-center justify-start gap-2.5 disabled:opacity-40 ${
              isPlayingThis
                ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                : 'text-[var(--kora-text)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:bg-black/[0.08] dark:active:bg-white/[0.12]'
            } ${className}`
          : `inline-flex items-center justify-center gap-1 leading-none whitespace-nowrap shrink-0 font-medium transition ${
              variant === 'ghost'
                ? `min-h-[36px] px-2 rounded-lg text-[12px] ${
                    isPlayingThis
                      ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                      : 'text-slate-500 dark:text-slate-400 hover:text-[var(--kora-accent-text)] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                  }`
                : `${
                    compact ? 'min-h-[32px] px-2 text-[12px] rounded-lg' : 'min-h-[36px] px-2.5 text-[12px] rounded-lg'
                  } border ${
                    isPlayingThis
                      ? 'bg-[var(--kora-accent-soft)] border-[var(--kora-accent-border)] text-[var(--kora-accent-text)]'
                      : 'bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.11] text-zinc-600 dark:text-zinc-300 border-black/[0.05] dark:border-white/[0.08]'
                  }`
            } ${className}`
      }
      title={isPlayingThis ? '음성 읽기 중지' : '음성으로 듣기'}
    >
      {starting ? (
        <Loader2 className={`${iconCls} animate-spin`} />
      ) : isPlayingThis ? (
        <Square className={`${iconCls} fill-current`} />
      ) : (
        <Volume2 className={iconCls} />
      )}
      <span>{isPlayingThis ? '중지' : isMenu ? '음성 읽기' : '읽기'}</span>
    </button>
  );
};

interface MlKitImageDescribeButtonProps {
  imageDataUrl?: string;
  imageUri?: string;
  settings: EngineSettings;
  models?: LocalModel[];
  label?: string;
  compact?: boolean;
  disabled?: boolean;
  onDescribed: (description: string) => void;
  onNotice?: (msg: string) => void;
  className?: string;
}

export const MlKitImageDescribeButton: React.FC<MlKitImageDescribeButtonProps> = ({
  imageDataUrl,
  imageUri,
  settings,
  models,
  label = '온디바이스 묘사 추출',
  compact = false,
  disabled = false,
  onDescribed,
  onNotice,
  className = '',
}) => {
  const [, setCapSnap] = useState<MlKitCapabilitiesSnapshot | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    ensureMlKitCapabilitiesChecked();
    return subscribeMlKitCapabilities(setCapSnap);
  }, []);

  const hasImage = Boolean((imageDataUrl && imageDataUrl.trim()) || (imageUri && imageUri.trim()));
  if (!hasImage || !shouldShowMlKitFeatureButton('image_description', settings)) {
    return null;
  }

  const handleClick = async () => {
    if (disabled || running) return;
    const gate = await checkMlKitFeatureReadyOrExplain('image_description');
    if (!gate.ready) {
      onNotice?.(gate.message || '이미지 설명 모델을 사용할 수 없습니다.');
      return;
    }
    setRunning(true);
    try {
      const desc = await describeImageWithMlKit({
        imageDataUrl,
        imageUri,
        settings,
        models,
      });
      if (desc) {
        onDescribed(desc);
      } else {
        onNotice?.('이미지에서 추출된 설명이 비어 있습니다.');
      }
    } catch (err) {
      onNotice?.(formatMlKitError(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={disabled || running}
      className={`inline-flex items-center justify-center gap-1.5 leading-none whitespace-nowrap shrink-0 ${
        compact ? 'min-h-[32px] px-2.5 text-[12px] rounded-lg' : 'min-h-[36px] px-3 text-[12px] rounded-xl'
      } font-semibold bg-[var(--kora-accent-soft)] hover:bg-[var(--kora-accent)]/20 text-[var(--kora-accent-text)] border border-[var(--kora-accent-border)]/60 transition disabled:opacity-50 ${className}`}
      title="온디바이스 이미지 묘사 추출"
    >
      {running ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : <Sparkles className="w-3.5 h-3.5 shrink-0" />}
      <span>{running ? '묘사 추출 중…' : label}</span>
      <FeatureStatusDot feature="image_description" />
    </button>
  );
};
