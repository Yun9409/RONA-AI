import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Sparkles, User } from 'lucide-react';
import type { AppThemeMode, CharacterAvatarPosition, ChatTextColorSettings } from '../types/studio';
import { EmotionCharacterAvatar } from './CharacterAvatar';
import { TypewriterText } from './MotionPrimitives';
import { ChatFormattedText } from './ChatFormattedText';
import {
  stripEmotionTagsForStreaming,
  type EmotionMotionVariant,
} from '../utils/emotionEngine';
import {
  processRisuStreamingText,
  type RisuStreamingContext,
} from '../utils/risuRenderer';

export interface StreamingSnapshot {
  content: string;
  thinking: string;
  isThinking: boolean;
}

export interface StreamingChannel {
  push: (next: StreamingSnapshot) => void;
  reset: () => void;
  subscribe: (fn: (snap: StreamingSnapshot) => void) => () => void;
  getSnapshot: () => StreamingSnapshot;
}

const EMPTY_STREAM_SNAPSHOT: StreamingSnapshot = {
  content: '',
  thinking: '',
  isThinking: false,
};

/**
 * Coalesces per-token stream updates via requestAnimationFrame (~40ms cadence)
 * so only the isolated streaming bubble re-renders instead of the full chat tree.
 */
export function createStreamingChannel(minIntervalMs = 40): StreamingChannel {
  let latest: StreamingSnapshot = EMPTY_STREAM_SNAPSHOT;
  let lastFlushedAt = 0;
  let rafId: number | null = null;
  let timerId: number | null = null;
  const listeners = new Set<(snap: StreamingSnapshot) => void>();

  const cancelPending = () => {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (timerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(timerId);
      timerId = null;
    }
  };

  const flush = () => {
    cancelPending();
    lastFlushedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    for (const fn of Array.from(listeners)) {
      try {
        fn(latest);
      } catch {
        // Ignore subscriber error
      }
    }
  };

  const scheduleFlush = () => {
    if (rafId !== null || timerId !== null) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsed = now - lastFlushedAt;
    const runRaf = () => {
      timerId = null;
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(() => {
          rafId = null;
          flush();
        });
      } else {
        flush();
      }
    };
    if (elapsed >= minIntervalMs) {
      runRaf();
    } else if (typeof window !== 'undefined') {
      timerId = window.setTimeout(runRaf, Math.max(12, minIntervalMs - elapsed));
    } else {
      flush();
    }
  };

  return {
    push(next) {
      latest = next;
      scheduleFlush();
    },
    reset() {
      cancelPending();
      latest = EMPTY_STREAM_SNAPSHOT;
      lastFlushedAt = 0;
      for (const fn of Array.from(listeners)) {
        try {
          fn(latest);
        } catch {
          // Ignore subscriber error
        }
      }
    },
    subscribe(fn) {
      listeners.add(fn);
      try {
        fn(latest);
      } catch {
        // Ignore initial emit error
      }
      return () => {
        listeners.delete(fn);
      };
    },
    getSnapshot() {
      return latest;
    },
  };
}

interface StreamingAssistantBubbleProps {
  channel: StreamingChannel;
  charId?: string;
  speakerName: string;
  avatar?: string;
  avatarPosition?: CharacterAvatarPosition;
  avatarFallbackText?: string;
  modelBadge?: string;
  bubbleWidth?: 'compact' | 'normal' | 'wide';
  novelView?: boolean;
  fontSize?: number;
  lineHeight?: number;
  chatTextColors?: ChatTextColorSettings;
  theme?: AppThemeMode;
  autoExpandThinking?: boolean;
  compactGroupStyle?: boolean;
  emotionKey?: string;
  emotionMotion?: EmotionMotionVariant;
  emotionGlowColor?: string;
  enableEmotionFx?: boolean;
  typingBreathActive?: boolean;
  risuStreamingCtx?: RisuStreamingContext;
  onContentTick?: () => void;
}

export const StreamingAssistantBubble: React.FC<StreamingAssistantBubbleProps> = React.memo(
  ({
    channel,
    charId,
    speakerName,
    avatar,
    avatarPosition,
    avatarFallbackText,
    modelBadge,
    bubbleWidth = 'normal',
    novelView = false,
    fontSize = 15,
    lineHeight = 1.65,
    chatTextColors,
    theme = 'dark',
    autoExpandThinking = false,
    compactGroupStyle = false,
    emotionKey,
    emotionMotion,
    emotionGlowColor,
    enableEmotionFx = false,
    typingBreathActive = false,
    risuStreamingCtx,
    onContentTick,
  }) => {
    const [snap, setSnap] = useState<StreamingSnapshot>(() => channel.getSnapshot());
    const [thinkingOpen, setThinkingOpen] = useState(Boolean(autoExpandThinking));
    const onContentTickRef = useRef(onContentTick);
    onContentTickRef.current = onContentTick;

    useEffect(() => {
      setThinkingOpen(Boolean(autoExpandThinking));
    }, [autoExpandThinking]);

    useEffect(() => {
      return channel.subscribe((next) => {
        setSnap(next);
      });
    }, [channel]);

    useEffect(() => {
      if (snap.content || snap.thinking) {
        onContentTickRef.current?.();
      }
    }, [snap.content, snap.thinking]);

    const displayContent = useMemo(() => {
      const stripped = stripEmotionTagsForStreaming(snap.content);
      if (!stripped || !risuStreamingCtx) return stripped;
      return processRisuStreamingText(stripped, risuStreamingCtx);
    }, [snap.content, risuStreamingCtx]);

    const widthClass = compactGroupStyle
      ? bubbleWidth === 'compact'
        ? 'max-w-[74%] sm:max-w-[66%]'
        : bubbleWidth === 'wide'
          ? 'max-w-[94%] sm:max-w-[88%]'
          : 'max-w-[85%] sm:max-w-[74%]'
      : bubbleWidth === 'compact'
        ? 'max-w-[74%] sm:max-w-[66%]'
        : bubbleWidth === 'wide'
          ? 'max-w-[96%] sm:max-w-[92%]'
          : 'max-w-[86%] sm:max-w-[78%]';

    if (compactGroupStyle) {
      return (
        <div className="flex gap-2.5 justify-start">
          <div className="shrink-0 mt-0.5">
            <EmotionCharacterAvatar
              src={avatar}
              charId={charId}
              fallbackLabel={avatarFallbackText || speakerName}
              alt={speakerName}
              position={avatarPosition}
              emotionKey={emotionKey}
              emotionMotion={emotionMotion}
              emotionGlowColor={emotionGlowColor}
              enableEmotionFx={enableEmotionFx}
              className="w-9 h-9 rounded-xl border border-white/40 dark:border-white/15 text-xs"
            />
          </div>

          <div className={`${widthClass} kora-surface rounded-2xl px-3.5 py-2.5 space-y-2`}>
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="font-bold text-slate-900 dark:text-white">
                {speakerName}
              </span>
              {modelBadge && (
                <span className="text-[12px] font-mono text-slate-400 truncate max-w-[140px]">
                  · {modelBadge}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(!snap.content || snap.isThinking) && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3B9EFF]">
                  <Sparkles className="w-3.5 h-3.5 animate-pulse shrink-0" />
                  <TypewriterText text="답변을 정리하는 중..." />
                </span>
              )}
              {snap.thinking && (
                <button
                  type="button"
                  onClick={() => setThinkingOpen((v) => !v)}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/[0.06] dark:bg-white/[0.06] hover:bg-slate-900/[0.10] dark:hover:bg-white/[0.11] border border-slate-300/40 dark:border-white/[0.1] text-[12px] font-semibold text-slate-600 dark:text-slate-300 transition-colors"
                >
                  <span>
                    {thinkingOpen ? '추론 과정 숨기기' : '추론 과정 보기'}
                  </span>
                  <ChevronDown
                    className={`w-3 h-3 transition-transform ${
                      thinkingOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              )}
            </div>

            {snap.thinking && thinkingOpen && (
              <div
                data-no-i18n="true"
                className="kora-selectable select-text p-2.5 rounded-xl bg-slate-900/[0.04] dark:bg-black/30 border border-slate-200/60 dark:border-white/[0.08] text-xs text-slate-600 dark:text-slate-300/90 whitespace-pre-wrap break-words leading-relaxed max-h-56 overflow-y-auto"
              >
                {snap.thinking}
              </div>
            )}

            {displayContent && (
              <div
                data-no-i18n="true"
                style={{
                  fontSize: `${fontSize}px`,
                  lineHeight,
                }}
                className="kora-selectable select-text text-slate-800 dark:text-slate-100 break-words"
              >
                <ChatFormattedText
                  text={displayContent}
                  colors={chatTextColors}
                  theme={theme}
                  isUser={false}
                  isStreaming
                />
                {typingBreathActive && (
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center gap-0.5 ml-1.5 align-middle text-[var(--kora-accent)]"
                  >
                    <span className="w-1 h-1 rounded-full bg-current rona-typing-breath-dot" />
                    <span className="w-1 h-1 rounded-full bg-current rona-typing-breath-dot" style={{ animationDelay: '180ms' }} />
                    <span className="w-1 h-1 rounded-full bg-current rona-typing-breath-dot" style={{ animationDelay: '360ms' }} />
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      );
    }

    if (novelView) {
      return (
        <div className="py-4 space-y-2 w-full">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            {avatar && (
              <EmotionCharacterAvatar
                src={avatar}
                charId={charId}
                fallbackLabel={avatarFallbackText || speakerName}
                alt={speakerName}
                position={avatarPosition}
                emotionKey={emotionKey}
                emotionMotion={emotionMotion}
                emotionGlowColor={emotionGlowColor}
                enableEmotionFx={enableEmotionFx}
                className="w-6 h-6 rounded-full shrink-0 border border-white/25 dark:border-white/10 text-[12px]"
              />
            )}
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {speakerName}
            </span>
            {modelBadge && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[12px] truncate max-w-[180px]">{modelBadge}</span>
              </>
            )}
          </div>
          <div
            style={{ fontSize: `${fontSize}px`, lineHeight }}
            className="py-0.5 text-[var(--kora-text)] space-y-2"
          >
            {(!displayContent || snap.isThinking) && (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--kora-accent-text)]">
                <Sparkles className="w-3.5 h-3.5 animate-pulse shrink-0" />
                <TypewriterText text="답변을 정리하는 중..." />
              </span>
            )}
              {snap.thinking && (
                <button
                  type="button"
                  onClick={() => setThinkingOpen((v) => !v)}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/[0.06] dark:bg-white/[0.06] hover:bg-slate-900/[0.10] dark:hover:bg-white/[0.11] border border-slate-300/40 dark:border-white/[0.1] text-[12px] font-semibold text-slate-600 dark:text-slate-300 transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  <span>{thinkingOpen ? '추론 과정 숨기기' : '추론 과정 보기'}</span>
                </button>
              )}
              {thinkingOpen && snap.thinking && (
                <div
                  data-no-i18n="true"
                  className="kora-selectable select-text p-2.5 rounded-xl bg-slate-900/[0.04] dark:bg-black/30 border border-slate-200/60 dark:border-white/[0.08] text-[12.5px] text-slate-600 dark:text-slate-300 whitespace-pre-wrap break-words leading-relaxed max-h-56 overflow-y-auto"
                >
                  {snap.thinking}
                </div>
              )}
              {displayContent && (
                <div data-no-i18n="true" className="kora-selectable select-text break-words">
                  <ChatFormattedText
                    text={displayContent}
                    colors={chatTextColors}
                    theme={theme}
                    isUser={false}
                    isNovel
                    isStreaming
                  />
                {typingBreathActive && (
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center gap-0.5 ml-1.5 align-middle text-[var(--kora-accent)]"
                  >
                    <span className="w-1 h-1 rounded-full bg-current rona-typing-breath-dot" />
                    <span className="w-1 h-1 rounded-full bg-current rona-typing-breath-dot" style={{ animationDelay: '180ms' }} />
                    <span className="w-1 h-1 rounded-full bg-current rona-typing-breath-dot" style={{ animationDelay: '360ms' }} />
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      );
    }

    return (
      <div className="flex gap-3 justify-start">
        <EmotionCharacterAvatar
          src={avatar}
          charId={charId}
          fallbackLabel={avatarFallbackText || speakerName}
          alt={speakerName}
          position={avatarPosition}
          emotionKey={emotionKey}
          emotionMotion={emotionMotion}
          emotionGlowColor={emotionGlowColor}
          enableEmotionFx={enableEmotionFx}
          className="w-9 h-9 rounded-xl shrink-0 mt-0.5 border border-white/25 dark:border-white/10 text-xs"
        />

        <div className={`${widthClass} space-y-1.5 items-start`}>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {speakerName}
            </span>
            {modelBadge && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[12px] truncate max-w-[180px]">
                  {modelBadge}
                </span>
              </>
            )}
          </div>

          <div
            style={{
              fontSize: `${fontSize}px`,
              lineHeight,
            }}
            className="kora-surface px-4 py-3 rounded-2xl text-slate-800 dark:text-slate-100 space-y-2.5"
          >
            <div className="flex flex-wrap items-center gap-2">
              {(!snap.content || snap.isThinking) && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3B9EFF]">
                  <Sparkles className="w-3.5 h-3.5 animate-pulse shrink-0" />
                  <TypewriterText text="답변을 정리하는 중..." />
                </span>
              )}
              {snap.thinking && (
                <button
                  type="button"
                  onClick={() => setThinkingOpen((v) => !v)}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/[0.06] dark:bg-white/[0.06] hover:bg-slate-900/[0.10] dark:hover:bg-white/[0.11] border border-slate-300/40 dark:border-white/[0.1] text-[12px] font-semibold text-slate-600 dark:text-slate-300 transition-colors"
                >
                  <span>
                    {thinkingOpen ? '추론 과정 숨기기' : '추론 과정 보기'}
                  </span>
                  <ChevronDown
                    className={`w-3 h-3 transition-transform ${
                      thinkingOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              )}
            </div>

            {snap.thinking && thinkingOpen && (
              <div
                data-no-i18n="true"
                className="kora-selectable select-text p-2.5 rounded-xl bg-slate-900/[0.04] dark:bg-black/30 border border-slate-200/60 dark:border-white/[0.08] text-xs text-slate-600 dark:text-slate-300/90 whitespace-pre-wrap break-words leading-relaxed max-h-60 overflow-y-auto"
              >
                {snap.thinking}
              </div>
            )}

            {displayContent && (
              <div data-no-i18n="true" className="kora-selectable select-text break-words">
                <ChatFormattedText
                  text={displayContent}
                  colors={chatTextColors}
                  theme={theme}
                  isUser={false}
                  isStreaming
                />
                {typingBreathActive && (
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center gap-0.5 ml-1.5 align-middle text-[var(--kora-accent)]"
                  >
                    <span className="w-1 h-1 rounded-full bg-current rona-typing-breath-dot" />
                    <span className="w-1 h-1 rounded-full bg-current rona-typing-breath-dot" style={{ animationDelay: '180ms' }} />
                    <span className="w-1 h-1 rounded-full bg-current rona-typing-breath-dot" style={{ animationDelay: '360ms' }} />
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }
);
