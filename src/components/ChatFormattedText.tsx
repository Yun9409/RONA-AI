import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Sparkles } from 'lucide-react';
import type { ChatTextColorSettings } from '../types/studio';
import {
  CHAT_COLOR_PRESETS,
  DEFAULT_CHAT_TEXT_COLORS,
  ensureReadableHexForTheme,
  inferChatColorPresetId,
  parseMarkdownBlocks,
  resolveChatColorsForTheme,
  tokenizeChatText,
  type ChatColorPalette,
  type ChatColorPresetItem,
  type FormattedToken,
  type MarkdownBlock,
  type ResolvedChatColors,
} from '../utils/chatFormatting';
import { stripEmotionTags, stripEmotionTagsForStreaming } from '../utils/emotionEngine';

export {
  CHAT_COLOR_PRESETS,
  DEFAULT_CHAT_TEXT_COLORS,
  ensureReadableHexForTheme,
  inferChatColorPresetId,
  parseMarkdownBlocks,
  resolveChatColorsForTheme,
  tokenizeChatText,
  type ChatColorPalette,
  type ChatColorPresetItem,
  type FormattedToken,
  type MarkdownBlock,
  type ResolvedChatColors,
};

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below
  }
  if (typeof document === 'undefined') return false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const ChatCodeBlock: React.FC<{
  lang: string;
  code: string;
  onGeneratePrompt?: (code: string) => void;
}> = ({ lang, code, onGeneratePrompt }) => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(code);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setCopied(false);
    }, 1800);
  };

  return (
    <div className="my-1.5 min-w-0 max-w-full rounded-xl overflow-hidden border border-slate-300/70 dark:border-white/[0.12] bg-[#111622] text-slate-100">
      <div className="px-3 py-1.5 bg-white/[0.06] border-b border-white/[0.08] flex items-center justify-between gap-2">
        <span className="text-[10.5px] font-mono text-slate-300 uppercase tracking-wide truncate">
          {lang || 'CODE'}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          {onGeneratePrompt && code.trim().length > 0 && (
            <button
              type="button"
              onClick={() => onGeneratePrompt(code)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[#3B9EFF]/22 hover:bg-[#3B9EFF]/35 text-[#7CC4FF] transition-colors shrink-0"
              aria-label="이 프롬프트로 이미지 생성"
            >
              <Sparkles className="w-3 h-3" />
              <span>생성</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleCopy()}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors shrink-0 ${
              copied
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-white/[0.08] hover:bg-white/[0.15] text-slate-200'
            }`}
            aria-label="코드 복사"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3" />
                <span>복사됨 ✓</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                <span>복사</span>
              </>
            )}
          </button>
        </div>
      </div>
      <pre
        style={{
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere',
          wordBreak: 'break-word',
        }}
        className="p-3 text-[12.5px] leading-relaxed font-mono whitespace-pre-wrap break-words max-w-full"
      >
        <code
          style={{
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            wordBreak: 'break-word',
          }}
        >
          {code}
        </code>
      </pre>
    </div>
  );
};

interface ChatFormattedTextProps {
  text: string;
  colors?: ChatTextColorSettings;
  theme?: 'dark' | 'light' | 'system';
  isUser?: boolean;
  isStreaming?: boolean;
  className?: string;
  onGeneratePrompt?: (code: string) => void;
}

export const ChatFormattedText: React.FC<ChatFormattedTextProps> = React.memo(({
  text,
  colors,
  theme = 'dark',
  isUser = false,
  isStreaming = false,
  className,
  onGeneratePrompt,
}) => {
  const cfg = colors || DEFAULT_CHAT_TEXT_COLORS;
  const colorActive = cfg.enabled && (!isUser || cfg.applyToUserMessages);

  const sanitizedText = useMemo(
    () => (isStreaming ? stripEmotionTagsForStreaming(text) : stripEmotionTags(text)),
    [text, isStreaming]
  );
  const blocks = useMemo(() => parseMarkdownBlocks(sanitizedText), [sanitizedText]);

  const resolvedDark =
    theme === 'dark'
      ? true
      : theme === 'light'
        ? false
        : typeof window !== 'undefined' &&
            window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const isLight = !resolvedDark;

  const resolvedColors = useMemo(
    () => resolveChatColorsForTheme(cfg, isLight, isUser),
    [cfg, isLight, isUser]
  );

  const resolvedPlain = colorActive ? resolvedColors.plainColor : undefined;
  const resolvedAsterisk = colorActive ? resolvedColors.asteriskColor : undefined;
  const resolvedDoubleQuote = colorActive ? resolvedColors.doubleQuoteColor : undefined;
  const resolvedSingleQuote = colorActive ? resolvedColors.singleQuoteColor : undefined;
  const resolvedBold = colorActive ? resolvedColors.boldColor : undefined;

  const renderTokens = (
    list: FormattedToken[],
    keyPrefix: string,
    insideItalic = false
  ): React.ReactNode =>
    list.map((tok, idx) => {
      const key = `${keyPrefix}-${idx}`;
      const nextInsideItalic =
        tok.kind === 'asterisk'
          ? colorActive
            ? Boolean(cfg.asteriskItalic)
            : true
          : insideItalic;
      const renderedChildren =
        tok.children && tok.children.length > 0
          ? renderTokens(tok.children, key, nextInsideItalic)
          : tok.text;

      switch (tok.kind) {
        case 'code':
          return (
            <code
              key={key}
              className="px-1.5 py-0.5 mx-0.5 rounded-md bg-slate-900/10 dark:bg-white/10 font-mono text-[0.88em] text-rose-600 dark:text-sky-300 break-all"
            >
              {tok.text}
            </code>
          );
        case 'link':
          return (
            <a
              key={key}
              href={tok.href}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-[#3B9EFF]/70 text-[#0369A1] dark:text-[#7CC4FF] hover:opacity-80"
            >
              {renderedChildren}
            </a>
          );
        case 'strike':
          return (
            <del key={key} className="line-through opacity-75">
              {renderedChildren}
            </del>
          );
        case 'asterisk':
          return colorActive ? (
            <em
              key={key}
              className={cfg.asteriskItalic ? 'italic' : 'not-italic'}
              style={{
                color: resolvedAsterisk,
                fontSynthesis: 'weight style',
              }}
            >
              {renderedChildren}
            </em>
          ) : (
            <em key={key} className="italic" style={{ fontSynthesis: 'weight style' }}>
              {renderedChildren}
            </em>
          );
        case 'bold':
          return (
            <strong
              key={key}
              className="font-bold"
              style={{
                ...(resolvedBold ? { color: resolvedBold } : {}),
                fontSynthesis: 'weight style',
              }}
            >
              {renderedChildren}
            </strong>
          );
        case 'doubleQuote':
          return (
            <span
              key={key}
              className={insideItalic ? 'font-medium' : 'font-medium not-italic'}
              style={resolvedDoubleQuote ? { color: resolvedDoubleQuote } : undefined}
            >
              {tok.openMark}
              {renderedChildren}
              {tok.closeMark}
            </span>
          );
        case 'singleQuote':
          return (
            <span
              key={key}
              className={insideItalic ? undefined : 'not-italic'}
              style={resolvedSingleQuote ? { color: resolvedSingleQuote } : undefined}
            >
              {tok.openMark}
              {renderedChildren}
              {tok.closeMark}
            </span>
          );
        default:
          return <React.Fragment key={key}>{tok.text}</React.Fragment>;
      }
    });

  const renderInline = (lineText: string, keyPrefix: string) =>
    renderTokens(tokenizeChatText(lineText, new Set(), 0, colorActive), keyPrefix, false);

  return (
    <div
      className={className ? `space-y-1.5 ${className}` : 'space-y-1.5'}
      style={{
        ...(resolvedPlain ? { color: resolvedPlain } : {}),
        fontSynthesis: 'weight style',
      }}
    >
      {blocks.map((block, bIdx) => {
        const key = `b-${bIdx}`;
        switch (block.kind) {
          case 'code':
            return (
              <ChatCodeBlock
                key={key}
                lang={block.lang}
                code={block.code}
                onGeneratePrompt={!isUser ? onGeneratePrompt : undefined}
              />
            );
          case 'heading': {
            const sizeCls =
              block.level === 1
                ? 'text-[1.18em] font-bold'
                : block.level === 2
                  ? 'text-[1.1em] font-bold'
                  : 'text-[1.03em] font-semibold';
            return (
              <div key={key} className={`${sizeCls} leading-snug pt-0.5`}>
                {renderInline(block.text, key)}
              </div>
            );
          }
          case 'blockquote':
            return (
              <blockquote
                key={key}
                className="my-1 pl-3 border-l-2 border-[#3B9EFF]/70 text-slate-600 dark:text-slate-300/90 space-y-0.5 whitespace-pre-wrap break-words"
              >
                {renderInline(block.lines.join('\n'), key)}
              </blockquote>
            );
          case 'ul':
            return (
              <ul key={key} className="my-1 pl-5 list-disc space-y-0.5 break-words">
                {block.items.map((item, idx) => (
                  <li key={`${key}-li-${idx}`}>{renderInline(item, `${key}-li-${idx}`)}</li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={key} className="my-1 pl-5 list-decimal space-y-0.5 break-words">
                {block.items.map((item, idx) => (
                  <li key={`${key}-li-${idx}`}>{renderInline(item, `${key}-li-${idx}`)}</li>
                ))}
              </ol>
            );
          case 'hr':
            return (
              <hr key={key} className="my-2 border-slate-300/60 dark:border-white/[0.14]" />
            );
          default:
            return (
              <div key={key} className="whitespace-pre-wrap break-words">
                {renderInline(block.text, key)}
              </div>
            );
        }
      })}
    </div>
  );
});
