import React, { forwardRef, memo, useEffect, useImperativeHandle, useState } from 'react';
import { Send } from 'lucide-react';
import { ChatFormattedText } from './ChatFormattedText';
import { RisuMessageView } from './RisuMessageView';
import { createVisibilityAwareInterval } from '../utils/visibilityPolling';

export interface TpsChannel {
  set: (tps: number | null) => void;
  get: () => number | null;
  subscribe: (fn: (tps: number | null) => void) => () => void;
}

export function createTpsChannel(): TpsChannel {
  let current: number | null = null;
  const listeners = new Set<(tps: number | null) => void>();
  return {
    set(tps) {
      if (current === tps) return;
      current = tps;
      for (const fn of listeners) {
        try {
          fn(tps);
        } catch {
          // Ignore listener failure
        }
      }
    },
    get() {
      return current;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

export const StreamingTpsBadge = memo(function StreamingTpsBadge({
  channel,
  visible = true,
}: {
  channel: TpsChannel;
  visible?: boolean;
}) {
  const [tps, setTps] = useState<number | null>(() => channel.get());

  useEffect(() => {
    setTps(channel.get());
    return channel.subscribe(setTps);
  }, [channel]);

  if (!visible || tps === null) return null;
  return (
    <span
      data-no-i18n="true"
      className="text-[12px] font-mono tabular-nums text-[var(--kora-accent-text)] bg-[var(--kora-accent-soft)] px-1.5 py-0.5 rounded-md shrink-0 whitespace-nowrap"
    >
      {tps.toFixed(1)} t/s
    </span>
  );
});

export const StreamingElapsedBadge = memo(function StreamingElapsedBadge({
  active,
  resetKey,
}: {
  active: boolean;
  resetKey?: string | number | null;
}) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!active) {
      setElapsedSec(0);
      return;
    }
    setElapsedSec(0);
    const started = Date.now();
    return createVisibilityAwareInterval(
      () => {
        setElapsedSec(Math.floor((Date.now() - started) / 1000));
      },
      1000,
      { runOnResume: true }
    );
  }, [active, resetKey]);

  return (
    <span
      data-no-i18n="true"
      className="text-xs font-mono tabular-nums text-slate-500 dark:text-[#9AA0A6] shrink-0"
    >
      {String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:
      {String(elapsedSec % 60).padStart(2, '0')}
    </span>
  );
});

export interface IsolatedChatComposerHandle {
  getText: () => string;
  setText: (next: string | ((prev: string) => string)) => void;
  clear: () => void;
}

interface IsolatedChatComposerProps {
  placeholder: string;
  enterToSend: boolean;
  hasAttachment: boolean;
  onSubmit: (text: string) => void;
  onDraftSync?: (text: string) => void;
  renderSendButton?: boolean;
}

export const IsolatedChatComposer = memo(
  forwardRef<IsolatedChatComposerHandle, IsolatedChatComposerProps>(function IsolatedChatComposer(
    { placeholder, enterToSend, hasAttachment, onSubmit, onDraftSync, renderSendButton = true },
    ref
  ) {
    const [draft, setDraft] = useState('');

    useImperativeHandle(
      ref,
      () => ({
        getText: () => draft,
        setText: (next) => {
          setDraft((prev) => {
            const val = typeof next === 'function' ? next(prev) : next;
            onDraftSync?.(val);
            return val;
          });
        },
        clear: () => {
          setDraft('');
          onDraftSync?.('');
        },
      }),
      [draft, onDraftSync]
    );

    const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);

    const syncTextareaHeight = React.useCallback((el: HTMLTextAreaElement | null) => {
      if (!el) return;
      el.style.height = 'auto';
      const nextHeight = Math.max(44, Math.min(128, el.scrollHeight));
      el.style.height = `${nextHeight}px`;
    }, []);

    React.useLayoutEffect(() => {
      syncTextareaHeight(textareaRef.current);
    }, [draft, syncTextareaHeight]);

    const handleChange = (val: string) => {
      setDraft(val);
      onDraftSync?.(val);
    };

    const submitNow = () => {
      if (!draft.trim() && !hasAttachment) return;
      onSubmit(draft);
    };

    return (
      <>
        <textarea
          ref={textareaRef}
          data-no-i18n="true"
          rows={1}
          value={draft}
          onChange={(e) => handleChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (enterToSend && e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submitNow();
            } else if (!enterToSend && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submitNow();
            }
          }}
          placeholder={placeholder}
          className="flex-1 min-w-0 min-h-[44px] max-h-32 resize-none bg-transparent border-0 focus:outline-none px-2.5 pt-[13px] pb-[11px] text-sm leading-[20px] text-slate-900 dark:text-[#E3E3E3] placeholder:text-slate-500 dark:placeholder:text-[#94A3B8]"
        />
        {renderSendButton && (
          <button
            type="button"
            onClick={submitNow}
            disabled={!draft.trim() && !hasAttachment}
            className="kora-btn-primary h-11 w-11 rounded-full flex items-center justify-center disabled:opacity-40 shrink-0"
            aria-label="전송"
            title="전송"
          >
            <Send className="w-4 h-4" />
          </button>
        )}
      </>
    );
  })
);

export const MemoizedChatFormattedText = memo(ChatFormattedText);
export const MemoizedRisuMessageView = memo(RisuMessageView);
