import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, Sparkles } from 'lucide-react';
import type { ChatTextColorSettings } from '../types/studio';
import {
  CHAT_COLOR_PRESETS,
  DEFAULT_CHAT_TEXT_COLORS,
  DEFAULT_DARK_CHAT_PALETTE,
  DEFAULT_LIGHT_CHAT_PALETTE,
  ensureReadableHexForTheme,
  getEffectivePaletteForMode,
  inferChatColorPresetId,
  isImagePromptCodeLang,
  isStatusCodeBlock,
  parseMarkdownBlocks,
  resolveChatColorsForTheme,
  sanitizeLightweightStatusHtml,
  sanitizeScopedStatusCss,
  tokenizeChatText,
  type ChatColorPalette,
  type ChatColorPresetItem,
  type FormattedToken,
  type MarkdownBlock,
  type MarkdownListItem,
  type ResolvedChatColors,
} from '../utils/chatFormatting';
import { stripEmotionTags, stripEmotionTagsForStreaming } from '../utils/emotionEngine';

export {
  CHAT_COLOR_PRESETS,
  DEFAULT_CHAT_TEXT_COLORS,
  DEFAULT_DARK_CHAT_PALETTE,
  DEFAULT_LIGHT_CHAT_PALETTE,
  ensureReadableHexForTheme,
  getEffectivePaletteForMode,
  inferChatColorPresetId,
  isImagePromptCodeLang,
  isStatusCodeBlock,
  parseMarkdownBlocks,
  resolveChatColorsForTheme,
  sanitizeLightweightStatusHtml,
  sanitizeScopedStatusCss,
  tokenizeChatText,
  type ChatColorPalette,
  type ChatColorPresetItem,
  type FormattedToken,
  type MarkdownBlock,
  type MarkdownListItem,
  type ResolvedChatColors,
};

function useResolvedIsLight(theme: 'dark' | 'light' | 'system'): boolean {
  const [systemDark, setSystemDark] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return true;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  useEffect(() => {
    if (theme !== 'system' || typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [theme]);

  if (theme === 'dark') return false;
  if (theme === 'light') return true;
  return !systemDark;
}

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
  isLight?: boolean;
  onGeneratePrompt?: (code: string) => void;
}> = ({ lang, code, isLight = false, onGeneratePrompt }) => {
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

  const containerCls = isLight
    ? 'border-slate-300/80 bg-slate-100 text-slate-900'
    : 'border-white/[0.12] bg-[#111622] text-slate-100';
  const headerCls = isLight
    ? 'bg-slate-200/70 border-slate-300/70'
    : 'bg-white/[0.06] border-white/[0.08]';
  const langCls = isLight ? 'text-slate-600' : 'text-slate-300';
  const copyCls = copied
    ? isLight
      ? 'bg-emerald-600/15 text-emerald-700'
      : 'bg-emerald-500/20 text-emerald-300'
    : isLight
      ? 'bg-white/80 hover:bg-white text-slate-700 border border-slate-300/70'
      : 'bg-white/[0.08] hover:bg-white/[0.15] text-slate-200';

  return (
    <div className={`my-1.5 min-w-0 max-w-full rounded-xl overflow-hidden border ${containerCls}`}>
      <div className={`px-3 py-1.5 border-b flex items-center justify-between gap-2 ${headerCls}`}>
        <span className={`text-[12px] font-mono uppercase tracking-wide truncate ${langCls}`}>
          {lang || 'CODE'}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          {onGeneratePrompt && code.trim().length > 0 && (
            <button
              type="button"
              onClick={() => onGeneratePrompt(code)}
              className="inline-flex items-center gap-1 min-h-[38px] px-3 py-1 rounded-lg text-[12px] font-semibold transition-colors whitespace-nowrap shrink-0 bg-[var(--kora-accent-soft)] hover:bg-[var(--kora-accent)]/25 text-[var(--kora-accent-text)] border border-[var(--kora-accent-border)]/50"
              aria-label="이 프롬프트로 이미지 생성"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>생성</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleCopy()}
            className={`inline-flex items-center gap-1 min-h-[38px] px-3 py-1 rounded-lg text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${copyCls}`}
            aria-label="코드 복사"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>복사됨</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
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

const StatusCodeCard: React.FC<{
  lang: string;
  code: string;
  isLight: boolean;
}> = ({ lang, code, isLight }) => {
  const [open, setOpen] = useState(true);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const lines = useMemo(
    () =>
      code
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter((l) => l.trim().length > 0),
    [code]
  );

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const ok = await copyTextToClipboard(code);
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 1800);
  };

  const titleLabel =
    lang.toLowerCase() === 'hud'
      ? '상태 HUD'
      : lang.toLowerCase() === 'yaml' || lang.toLowerCase() === 'yml'
        ? '상태 정보'
        : '상태창';

  return (
    <div
      className={`my-2 rounded-xl overflow-hidden border border-[var(--kora-accent-border)] ${
        isLight
          ? 'bg-white/95 text-slate-800 shadow-xs'
          : 'bg-[#121927]/95 text-slate-100'
      }`}
    >
      <div
        className="flex items-center justify-between gap-2 px-3 min-h-[40px] border-b border-[var(--kora-border)] bg-[var(--kora-accent-soft)]"
      >
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-1.5 min-w-0 flex-1 text-left min-h-[38px] py-1.5 whitespace-nowrap"
        >
          <ChevronDown
            className={`w-4 h-4 shrink-0 transition-transform text-[var(--kora-accent-text)] ${
              open ? '' : '-rotate-90'
            }`}
          />
          <span className="text-[13px] font-semibold truncate text-[var(--kora-accent-text)]">
            {titleLabel}
          </span>
        </button>
        <button
          type="button"
          onClick={(e) => void handleCopy(e)}
          className="inline-flex items-center gap-1 min-h-[38px] px-3 py-1 rounded-lg text-[12px] font-medium whitespace-nowrap shrink-0 text-[var(--kora-text-secondary)] hover:bg-[var(--kora-accent-soft)] hover:text-[var(--kora-accent-text)]"
        >
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? '복사됨' : '복사'}</span>
        </button>
      </div>
      {open && (
        <div className="px-3.5 py-2.5 space-y-1 text-[13px] leading-relaxed">
          {lines.map((line, idx) => {
            const kv = line.match(/^([^:=[\]]{1,28})\s*[:=]\s*(.+)$/);
            if (kv && !line.trim().startsWith('http')) {
              return (
                <div key={idx} className="flex items-start justify-between gap-3">
                  <span className="font-semibold shrink-0 text-[var(--kora-accent-text)]">
                    {kv[1].trim()}
                  </span>
                  <span
                    className={`text-right break-words min-w-0 ${
                      isLight ? 'text-slate-900' : 'text-slate-100'
                    }`}
                  >
                    {kv[2].trim()}
                  </span>
                </div>
              );
            }
            return (
              <div
                key={idx}
                className={`whitespace-pre-wrap break-words font-mono text-[12.5px] ${
                  isLight ? 'text-slate-700' : 'text-slate-200'
                }`}
              >
                {line}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

const StatusHtmlCard: React.FC<{
  html: string;
  styleCss?: string;
  title?: string;
  isLight: boolean;
}> = ({ html, styleCss, title, isLight }) => {
  const [open, setOpen] = useState(true);
  const safe = useMemo(() => sanitizeLightweightStatusHtml(html), [html]);
  const safeStyle = useMemo(
    () => (styleCss ? sanitizeScopedStatusCss(styleCss) : safe.styleCss),
    [styleCss, safe.styleCss]
  );

  return (
    <div
      className={`my-2 rounded-xl overflow-hidden border ${
        isLight
          ? 'border-slate-300/80 bg-white/95 text-slate-900'
          : 'border-white/[0.12] bg-[#121826]/95 text-slate-100'
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`w-full px-3 min-h-[40px] flex items-center justify-between gap-2 border-b text-left ${
          isLight
            ? 'border-slate-200 bg-slate-50/90 text-slate-800'
            : 'border-white/[0.08] bg-white/[0.04] text-slate-200'
        }`}
      >
        <span className="text-[13px] font-semibold truncate">{title || safe.title || '상태창'}</span>
        <span className="inline-flex items-center gap-1 text-[12px] text-[var(--kora-text-muted)] shrink-0 whitespace-nowrap">
          <span>{open ? '접기' : '펼치기'}</span>
          <ChevronDown className={`w-4 h-4 transition-transform ${open ? '' : '-rotate-90'}`} />
        </span>
      </button>
      {open && (
        <div className="rona-status-card-scope px-3.5 py-3 overflow-x-auto text-[13px] leading-relaxed [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:px-2.5 [&_th]:py-1.5 [&_td]:border [&_td]:px-2.5 [&_td]:py-1.5 [&_th]:border-slate-300/70 [&_td]:border-slate-300/70 dark:[&_th]:border-white/15 dark:[&_td]:border-white/15">
          {safeStyle ? <style>{safeStyle}</style> : null}
          <div dangerouslySetInnerHTML={{ __html: safe.html }} />
        </div>
      )}
    </div>
  );
};

const SafeInlineMarkdownImage: React.FC<{ src: string; alt: string }> = ({ src, alt }) => {
  const [failed, setFailed] = useState(false);
  if (failed || !src) {
    return /^https?:\/\//i.test(src) ? (
      <a
        href={src}
        target="_blank"
        rel="noopener noreferrer"
        className="underline decoration-[var(--kora-accent)]/70 text-[var(--kora-accent-text)] hover:opacity-80"
      >
        {alt || src}
      </a>
    ) : (
      <span>{alt || '[이미지]'}</span>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="my-1.5 max-w-full max-h-80 rounded-xl border border-[var(--kora-border)] object-contain"
    />
  );
};

interface InlineStyleRenderConfig {
  colorActive: boolean;
  asteriskItalic: boolean;
  resolvedAsterisk?: string;
  resolvedDoubleQuote?: string;
  resolvedSingleQuote?: string;
  resolvedBold?: string;
}

function renderFormattedTokens(
  list: FormattedToken[],
  keyPrefix: string,
  styleCfg: InlineStyleRenderConfig,
  insideItalic = false,
  insideBold = false
): React.ReactNode {
  return list.map((tok, idx) => {
    const key = `${keyPrefix}-${idx}`;
    const nextInsideItalic =
      tok.kind === 'asterisk'
        ? styleCfg.colorActive
          ? Boolean(styleCfg.asteriskItalic)
          : true
        : insideItalic;
    const nextInsideBold = tok.kind === 'bold' ? true : insideBold;
    const renderedChildren =
      tok.children && tok.children.length > 0
        ? renderFormattedTokens(tok.children, key, styleCfg, nextInsideItalic, nextInsideBold)
        : tok.text;

    switch (tok.kind) {
      case 'lineBreak':
        return <br key={key} />;
      case 'code':
        return (
          <code
            key={key}
            className="px-1.5 py-0.5 mx-0.5 rounded-md bg-[var(--kora-accent-soft)] font-mono text-[0.88em] text-[var(--kora-accent-text)] break-all"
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
            className="underline decoration-[var(--kora-accent)]/70 text-[var(--kora-accent-text)] hover:opacity-80 break-all"
          >
            {renderedChildren}
          </a>
        );
      case 'image':
        return <SafeInlineMarkdownImage key={key} src={tok.href || ''} alt={tok.text} />;
      case 'strike':
        return (
          <del key={key} className="line-through opacity-75">
            {renderedChildren}
          </del>
        );
      case 'underline':
        return (
          <u key={key} className="underline decoration-current underline-offset-2">
            {renderedChildren}
          </u>
        );
      case 'sub':
        return (
          <sub key={key} className="text-[0.82em] align-sub">
            {renderedChildren}
          </sub>
        );
      case 'sup':
        return (
          <sup key={key} className="text-[0.82em] align-super">
            {renderedChildren}
          </sup>
        );
      case 'mark':
        return (
          <mark
            key={key}
            className="px-1 py-0.5 rounded bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]"
          >
            {renderedChildren}
          </mark>
        );
      case 'asterisk':
        return styleCfg.colorActive ? (
          <em
            key={key}
            className={styleCfg.asteriskItalic ? 'italic' : 'not-italic'}
            style={{
              color: styleCfg.resolvedAsterisk,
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
              ...(styleCfg.resolvedBold ? { color: styleCfg.resolvedBold } : {}),
              fontSynthesis: 'weight style',
            }}
          >
            {renderedChildren}
          </strong>
        );
      case 'doubleQuote': {
        const dqWeightCls = insideBold ? 'font-bold' : 'font-medium';
        return (
          <span
            key={key}
            className={insideItalic ? dqWeightCls : `${dqWeightCls} not-italic`}
            style={
              insideBold
                ? {
                    ...(styleCfg.resolvedDoubleQuote ? { color: styleCfg.resolvedDoubleQuote } : {}),
                    fontWeight: 700,
                    fontSynthesis: 'weight style',
                  }
                : styleCfg.resolvedDoubleQuote
                  ? { color: styleCfg.resolvedDoubleQuote }
                  : undefined
            }
          >
            {tok.openMark}
            {renderedChildren}
            {tok.closeMark}
          </span>
        );
      }
      case 'singleQuote':
        return (
          <span
            key={key}
            className={
              insideBold
                ? insideItalic
                  ? 'font-bold'
                  : 'font-bold not-italic'
                : insideItalic
                  ? undefined
                  : 'not-italic'
            }
            style={
              insideBold
                ? {
                    ...(styleCfg.resolvedSingleQuote ? { color: styleCfg.resolvedSingleQuote } : {}),
                    fontWeight: 700,
                    fontSynthesis: 'weight style',
                  }
                : styleCfg.resolvedSingleQuote
                  ? { color: styleCfg.resolvedSingleQuote }
                  : undefined
            }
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
}

function areListEntriesEqual(a?: MarkdownListItem[], b?: MarkdownListItem[]): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (
      a[i].text !== b[i].text ||
      a[i].indent !== b[i].indent ||
      a[i].checked !== b[i].checked ||
      a[i].marker !== b[i].marker
    ) {
      return false;
    }
  }
  return true;
}

export function areMarkdownBlocksEqual(a: MarkdownBlock, b: MarkdownBlock): boolean {
  if (a === b) return true;
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'hr':
      return true;
    case 'paragraph':
      return b.kind === 'paragraph' && a.text === b.text;
    case 'heading':
      return b.kind === 'heading' && a.level === b.level && a.text === b.text;
    case 'code':
      return b.kind === 'code' && a.lang === b.lang && a.code === b.code;
    case 'blockquote':
      return (
        b.kind === 'blockquote' &&
        a.lines.length === b.lines.length &&
        a.lines.every((l, idx) => l === b.lines[idx])
      );
    case 'ul':
    case 'ol':
      return (
        b.kind === a.kind &&
        a.items.length === b.items.length &&
        a.items.every((it, idx) => it === b.items[idx]) &&
        areListEntriesEqual(a.entries, b.entries)
      );
    case 'table':
      return (
        b.kind === 'table' &&
        a.headers.length === b.headers.length &&
        a.rows.length === b.rows.length &&
        a.headers.every((h, idx) => h === b.headers[idx]) &&
        a.alignments.every((al, idx) => al === b.alignments[idx]) &&
        a.rows.every(
          (row, rIdx) =>
            row.length === b.rows[rIdx].length && row.every((cell, cIdx) => cell === b.rows[rIdx][cIdx])
        )
      );
    case 'details':
      return (
        b.kind === 'details' &&
        a.summary === b.summary &&
        a.body === b.body &&
        a.defaultOpen === b.defaultOpen
      );
    case 'statusHtml':
      return (
        b.kind === 'statusHtml' &&
        a.html === b.html &&
        a.styleCss === b.styleCss &&
        a.title === b.title
      );
  }
}

interface MemoizedMarkdownBlockProps {
  block: MarkdownBlock;
  blockKey: string;
  isLight: boolean;
  isUser: boolean;
  isNovel: boolean;
  theme: 'dark' | 'light' | 'system';
  cfg: ChatTextColorSettings;
  styleCfg: InlineStyleRenderConfig;
  onGeneratePrompt?: (code: string) => void;
}

const MemoizedMarkdownBlock: React.FC<MemoizedMarkdownBlockProps> = React.memo(
  ({ block, blockKey, isLight, isUser, isNovel, theme, cfg, styleCfg, onGeneratePrompt }) => {
    const renderInline = (lineText: string, keyPrefix: string) =>
      renderFormattedTokens(
        tokenizeChatText(lineText, new Set(), 0, styleCfg.colorActive),
        keyPrefix,
        styleCfg,
        false,
        false
      );

    switch (block.kind) {
      case 'code':
        if (!isUser && isStatusCodeBlock(block.lang, block.code)) {
          return <StatusCodeCard lang={block.lang} code={block.code} isLight={isLight} />;
        }
        return (
          <ChatCodeBlock
            lang={block.lang}
            code={block.code}
            isLight={isLight}
            onGeneratePrompt={!isUser ? onGeneratePrompt : undefined}
          />
        );
      case 'table':
        return (
          <div
            className={`my-2 w-full max-w-full overflow-x-auto rounded-xl border ${
              isLight
                ? 'border-slate-300/80 bg-white/95'
                : 'border-white/[0.12] bg-[#121826]/90'
            }`}
          >
            <table className="w-full border-collapse text-[13px] leading-snug">
              <thead
                className={
                  isLight
                    ? 'bg-[var(--kora-accent-soft)] text-slate-800'
                    : 'bg-white/[0.06] text-slate-100'
                }
              >
                <tr>
                  {block.headers.map((h, hIdx) => {
                    const align = block.alignments[hIdx] || 'left';
                    return (
                      <th
                        key={`${blockKey}-h-${hIdx}`}
                        style={{ textAlign: align }}
                        className={`px-3 py-2 font-semibold border-b whitespace-nowrap ${
                          isLight ? 'border-slate-300/70' : 'border-white/[0.12]'
                        }`}
                      >
                        {renderInline(h, `${blockKey}-h-${hIdx}`)}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rIdx) => (
                  <tr
                    key={`${blockKey}-r-${rIdx}`}
                    className={
                      rIdx % 2 === 1
                        ? isLight
                          ? 'bg-slate-50/70'
                          : 'bg-white/[0.025]'
                        : undefined
                    }
                  >
                    {block.headers.map((_, cIdx) => {
                      const align = block.alignments[cIdx] || 'left';
                      return (
                        <td
                          key={`${blockKey}-r-${rIdx}-c-${cIdx}`}
                          style={{ textAlign: align }}
                          className={`px-3 py-2 border-t break-words ${
                            isLight ? 'border-slate-200/80' : 'border-white/[0.08]'
                          }`}
                        >
                          {renderInline(row[cIdx] ?? '', `${blockKey}-r-${rIdx}-c-${cIdx}`)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case 'details':
        return (
          <details
            open={block.defaultOpen}
            className={`group my-2 rounded-xl overflow-hidden border ${
              isLight
                ? 'border-slate-300/80 bg-white/95 text-slate-900'
                : 'border-white/[0.12] bg-[#121826]/90 text-slate-100'
            }`}
          >
            <summary
              className={`cursor-pointer select-none list-none min-h-[42px] px-3.5 py-2 flex items-center justify-between gap-2 text-[13.5px] font-semibold ${
                isLight
                  ? 'bg-slate-100/80 text-slate-800 hover:bg-slate-100'
                  : 'bg-white/[0.05] text-slate-100 hover:bg-white/[0.08]'
              }`}
            >
              <span className="truncate">{block.summary}</span>
              <ChevronDown className="w-4 h-4 shrink-0 text-[var(--kora-text-muted)] transition-transform group-open:rotate-180" />
            </summary>
            <div
              className={`px-3.5 py-2.5 border-t ${
                isLight ? 'border-slate-200/80' : 'border-white/[0.08]'
              }`}
            >
              <ChatFormattedText
                text={block.body}
                colors={cfg}
                theme={theme}
                isUser={isUser}
                isNovel={isNovel}
                onGeneratePrompt={!isUser ? onGeneratePrompt : undefined}
              />
            </div>
          </details>
        );
      case 'statusHtml':
        return (
          <StatusHtmlCard
            html={block.html}
            styleCss={block.styleCss}
            title={block.title}
            isLight={isLight}
          />
        );
      case 'heading': {
        const sizeCls =
          block.level === 1
            ? 'text-[1.18em] font-bold'
            : block.level === 2
              ? 'text-[1.1em] font-bold'
              : block.level === 3
                ? 'text-[1.04em] font-semibold'
                : block.level === 4
                  ? 'text-[1.0em] font-semibold'
                  : block.level === 5
                    ? 'text-[0.95em] font-semibold opacity-95'
                    : 'text-[0.92em] font-semibold opacity-85';
        return (
          <div
            role="heading"
            aria-level={Math.min(6, Math.max(1, block.level))}
            className={`${sizeCls} leading-snug pt-0.5`}
          >
            {renderInline(block.text, blockKey)}
          </div>
        );
      }
      case 'blockquote':
        return (
          <blockquote
            className={`my-1 pl-3 border-l-2 border-[var(--kora-accent)]/70 space-y-0.5 whitespace-pre-wrap break-words ${
              isLight ? 'text-slate-700' : 'text-slate-300'
            }`}
          >
            {renderInline(block.lines.join('\n'), blockKey)}
          </blockquote>
        );
      case 'ul': {
        const entries: MarkdownListItem[] =
          block.entries && block.entries.length === block.items.length
            ? block.entries
            : block.items.map((text) => ({ text, indent: 0 }));
        const hasChecklistOrIndent = entries.some((e) => e.checked !== undefined || e.indent > 0);
        if (!hasChecklistOrIndent) {
          return (
            <ul className="my-1 pl-5 list-disc space-y-0.5 break-words">
              {entries.map((entry, idx) => (
                <li key={`${blockKey}-li-${idx}`}>
                  {renderInline(entry.text, `${blockKey}-li-${idx}`)}
                </li>
              ))}
            </ul>
          );
        }
        return (
          <ul className="my-1 space-y-0.5 break-words list-none pl-0">
            {entries.map((entry, idx) => {
              const isTask = entry.checked !== undefined;
              const bulletChar = entry.indent === 0 ? '•' : entry.indent === 1 ? '◦' : '▪';
              return (
                <li
                  key={`${blockKey}-li-${idx}`}
                  style={{ paddingLeft: `${entry.indent * 16}px` }}
                  className="flex items-start gap-2"
                >
                  {isTask ? (
                    <span
                      role="checkbox"
                      aria-checked={entry.checked}
                      className={`mt-[0.22em] inline-flex items-center justify-center w-4 h-4 rounded border shrink-0 ${
                        entry.checked
                          ? 'bg-[var(--kora-accent)] border-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                          : 'border-[var(--kora-border-strong)] bg-transparent'
                      }`}
                    >
                      {entry.checked ? <Check className="w-3 h-3" strokeWidth={3} /> : null}
                    </span>
                  ) : (
                    <span
                      aria-hidden="true"
                      className="select-none text-[var(--kora-accent-text)] opacity-80 shrink-0 w-3 text-center"
                    >
                      {bulletChar}
                    </span>
                  )}
                  <span className={`min-w-0 flex-1 ${entry.checked ? 'line-through opacity-75' : ''}`}>
                    {renderInline(entry.text, `${blockKey}-li-${idx}`)}
                  </span>
                </li>
              );
            })}
          </ul>
        );
      }
      case 'ol': {
        const entries: MarkdownListItem[] =
          block.entries && block.entries.length === block.items.length
            ? block.entries
            : block.items.map((text, idx) => ({ text, indent: 0, marker: `${idx + 1}.` }));
        const hasChecklistOrIndent = entries.some((e) => e.checked !== undefined || e.indent > 0);
        if (!hasChecklistOrIndent) {
          return (
            <ol className="my-1 pl-5 list-decimal space-y-0.5 break-words">
              {entries.map((entry, idx) => (
                <li key={`${blockKey}-li-${idx}`}>
                  {renderInline(entry.text, `${blockKey}-li-${idx}`)}
                </li>
              ))}
            </ol>
          );
        }
        return (
          <ol className="my-1 space-y-0.5 break-words list-none pl-0">
            {entries.map((entry, idx) => (
              <li
                key={`${blockKey}-li-${idx}`}
                style={{ paddingLeft: `${entry.indent * 16}px` }}
                className="flex items-start gap-2"
              >
                <span className="select-none tabular-nums text-[var(--kora-text-muted)] shrink-0">
                  {entry.marker || `${idx + 1}.`}
                </span>
                <span className="min-w-0 flex-1">
                  {renderInline(entry.text, `${blockKey}-li-${idx}`)}
                </span>
              </li>
            ))}
          </ol>
        );
      }
      case 'hr':
        return <hr className="my-2 border-slate-300/60 dark:border-white/[0.14]" />;
      default:
        return (
          <div className="whitespace-pre-wrap break-words">
            {renderInline(block.text, blockKey)}
          </div>
        );
    }
  },
  (prev, next) =>
    prev.blockKey === next.blockKey &&
    prev.isLight === next.isLight &&
    prev.isUser === next.isUser &&
    prev.isNovel === next.isNovel &&
    prev.theme === next.theme &&
    prev.onGeneratePrompt === next.onGeneratePrompt &&
    prev.styleCfg.colorActive === next.styleCfg.colorActive &&
    prev.styleCfg.asteriskItalic === next.styleCfg.asteriskItalic &&
    prev.styleCfg.resolvedAsterisk === next.styleCfg.resolvedAsterisk &&
    prev.styleCfg.resolvedDoubleQuote === next.styleCfg.resolvedDoubleQuote &&
    prev.styleCfg.resolvedSingleQuote === next.styleCfg.resolvedSingleQuote &&
    prev.styleCfg.resolvedBold === next.styleCfg.resolvedBold &&
    areMarkdownBlocksEqual(prev.block, next.block)
);
MemoizedMarkdownBlock.displayName = 'MemoizedMarkdownBlock';

interface ChatFormattedTextProps {
  text: string;
  colors?: ChatTextColorSettings;
  theme?: 'dark' | 'light' | 'system';
  isUser?: boolean;
  isNovel?: boolean;
  isStreaming?: boolean;
  className?: string;
  onGeneratePrompt?: (code: string) => void;
}

export const ChatFormattedText: React.FC<ChatFormattedTextProps> = React.memo(({
  text,
  colors,
  theme = 'dark',
  isUser = false,
  isNovel = false,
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

  // Preserve stable object references for unchanged leading blocks during streaming
  // so MemoizedMarkdownBlock skips re-tokenization and DOM reconciliation on completed blocks.
  const prevBlocksRef = useRef<MarkdownBlock[]>([]);
  const blocks = useMemo(() => {
    const parsed = parseMarkdownBlocks(sanitizedText);
    const prev = prevBlocksRef.current;
    if (prev.length > 0 && parsed.length > 0) {
      const stabilized = parsed.map((blk, idx) => {
        const oldBlk = prev[idx];
        return oldBlk && areMarkdownBlocksEqual(oldBlk, blk) ? oldBlk : blk;
      });
      prevBlocksRef.current = stabilized;
      return stabilized;
    }
    prevBlocksRef.current = parsed;
    return parsed;
  }, [sanitizedText]);

  const isLight = useResolvedIsLight(theme);

  const resolvedColors = useMemo(
    () => resolveChatColorsForTheme(cfg, isLight, isUser, isNovel),
    [cfg, isLight, isUser, isNovel]
  );

  const resolvedPlain = colorActive ? resolvedColors.plainColor : undefined;
  const styleCfg = useMemo<InlineStyleRenderConfig>(
    () => ({
      colorActive,
      asteriskItalic: Boolean(cfg.asteriskItalic),
      resolvedAsterisk: colorActive ? resolvedColors.asteriskColor : undefined,
      resolvedDoubleQuote: colorActive ? resolvedColors.doubleQuoteColor : undefined,
      resolvedSingleQuote: colorActive ? resolvedColors.singleQuoteColor : undefined,
      resolvedBold: colorActive ? resolvedColors.boldColor : isLight ? '#0F172A' : '#F8FAFC',
    }),
    [
      colorActive,
      cfg.asteriskItalic,
      resolvedColors.asteriskColor,
      resolvedColors.doubleQuoteColor,
      resolvedColors.singleQuoteColor,
      resolvedColors.boldColor,
      isLight,
    ]
  );

  return (
    <div
      className={
        className
          ? `kora-selectable select-text space-y-1.5 ${className}`
          : 'kora-selectable select-text space-y-1.5'
      }
      style={{
        ...(resolvedPlain ? { color: resolvedPlain } : {}),
        fontSynthesis: 'weight style',
      }}
    >
      {blocks.map((block, bIdx) => {
        const key = `b-${bIdx}`;
        return (
          <MemoizedMarkdownBlock
            key={key}
            block={block}
            blockKey={key}
            isLight={isLight}
            isUser={isUser}
            isNovel={isNovel}
            theme={theme}
            cfg={cfg}
            styleCfg={styleCfg}
            onGeneratePrompt={onGeneratePrompt}
          />
        );
      })}
    </div>
  );
});
