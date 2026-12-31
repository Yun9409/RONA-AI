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
              className={`inline-flex items-center gap-1 min-h-[38px] px-3 py-1 rounded-lg text-[12px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isLight
                  ? 'bg-sky-600/15 hover:bg-sky-600/25 text-sky-700'
                  : 'bg-[#3B9EFF]/22 hover:bg-[#3B9EFF]/35 text-[#7CC4FF]'
              }`}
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
    window.setTimeout(() => setCopied(false), 1800);
  };

  const titleLabel =
    lang.toLowerCase() === 'hud'
      ? '상태 HUD'
      : lang.toLowerCase() === 'yaml' || lang.toLowerCase() === 'yml'
        ? '상태 정보'
        : '상태창';

  return (
    <div
      className={`my-2 rounded-xl overflow-hidden border ${
        isLight
          ? 'border-sky-200/90 bg-white/95 text-slate-800 shadow-xs'
          : 'border-sky-400/25 bg-[#121927]/95 text-slate-100'
      }`}
    >
      <div
        className={`flex items-center justify-between gap-2 px-3 min-h-[40px] border-b ${
          isLight
            ? 'border-sky-200/70 bg-sky-50/90'
            : 'border-white/[0.08] bg-sky-500/10'
        }`}
      >
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-1.5 min-w-0 flex-1 text-left min-h-[38px] py-1.5 whitespace-nowrap"
        >
          <ChevronDown
            className={`w-4 h-4 shrink-0 transition-transform ${
              isLight ? 'text-sky-700' : 'text-sky-300'
            } ${open ? '' : '-rotate-90'}`}
          />
          <span
            className={`text-[13px] font-semibold truncate ${
              isLight ? 'text-sky-900' : 'text-sky-200'
            }`}
          >
            {titleLabel}
          </span>
        </button>
        <button
          type="button"
          onClick={(e) => void handleCopy(e)}
          className={`inline-flex items-center gap-1 min-h-[38px] px-3 py-1 rounded-lg text-[12px] font-medium whitespace-nowrap shrink-0 ${
            isLight
              ? 'text-slate-600 hover:bg-sky-100'
              : 'text-slate-300 hover:bg-white/10'
          }`}
        >
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? '복사됨' : '복사'}</span>
        </button>
      </div>
      {open && (
        <div className="px-3.5 py-2.5 space-y-1 text-[13px] leading-relaxed">
          {lines.map((line, idx) => {
            const kv = line.match(/^([^:=\[\]]{1,28})\s*[:=]\s*(.+)$/);
            if (kv && !line.trim().startsWith('http')) {
              return (
                <div key={idx} className="flex items-start justify-between gap-3">
                  <span
                    className={`font-semibold shrink-0 ${
                      isLight ? 'text-slate-600' : 'text-sky-300/90'
                    }`}
                  >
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
  const blocks = useMemo(() => parseMarkdownBlocks(sanitizedText), [sanitizedText]);

  const isLight = useResolvedIsLight(theme);

  const resolvedColors = useMemo(
    () => resolveChatColorsForTheme(cfg, isLight, isUser, isNovel),
    [cfg, isLight, isUser, isNovel]
  );

  const resolvedPlain = colorActive ? resolvedColors.plainColor : undefined;
  const resolvedAsterisk = colorActive ? resolvedColors.asteriskColor : undefined;
  const resolvedDoubleQuote = colorActive ? resolvedColors.doubleQuoteColor : undefined;
  const resolvedSingleQuote = colorActive ? resolvedColors.singleQuoteColor : undefined;
  const resolvedBold = colorActive ? resolvedColors.boldColor : isLight ? '#0F172A' : '#F8FAFC';

  const renderTokens = (
    list: FormattedToken[],
    keyPrefix: string,
    insideItalic = false,
    insideBold = false
  ): React.ReactNode =>
    list.map((tok, idx) => {
      const key = `${keyPrefix}-${idx}`;
      const nextInsideItalic =
        tok.kind === 'asterisk'
          ? colorActive
            ? Boolean(cfg.asteriskItalic)
            : true
          : insideItalic;
      const nextInsideBold = tok.kind === 'bold' ? true : insideBold;
      const renderedChildren =
        tok.children && tok.children.length > 0
          ? renderTokens(tok.children, key, nextInsideItalic, nextInsideBold)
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
        case 'doubleQuote': {
          const dqWeightCls = insideBold ? 'font-bold' : 'font-medium';
          return (
            <span
              key={key}
              className={insideItalic ? dqWeightCls : `${dqWeightCls} not-italic`}
              style={
                insideBold
                  ? {
                      ...(resolvedDoubleQuote ? { color: resolvedDoubleQuote } : {}),
                      fontWeight: 700,
                      fontSynthesis: 'weight style',
                    }
                  : resolvedDoubleQuote
                    ? { color: resolvedDoubleQuote }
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
                      ...(resolvedSingleQuote ? { color: resolvedSingleQuote } : {}),
                      fontWeight: 700,
                      fontSynthesis: 'weight style',
                    }
                  : resolvedSingleQuote
                    ? { color: resolvedSingleQuote }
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

  const renderInline = (lineText: string, keyPrefix: string) =>
    renderTokens(tokenizeChatText(lineText, new Set(), 0, colorActive), keyPrefix, false, false);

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
        switch (block.kind) {
          case 'code':
            if (!isUser && isStatusCodeBlock(block.lang, block.code)) {
              return (
                <StatusCodeCard
                  key={key}
                  lang={block.lang}
                  code={block.code}
                  isLight={isLight}
                />
              );
            }
            return (
              <ChatCodeBlock
                key={key}
                lang={block.lang}
                code={block.code}
                isLight={isLight}
                onGeneratePrompt={!isUser ? onGeneratePrompt : undefined}
              />
            );
          case 'table':
            return (
              <div
                key={key}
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
                        ? 'bg-sky-50/90 text-slate-800'
                        : 'bg-white/[0.06] text-slate-100'
                    }
                  >
                    <tr>
                      {block.headers.map((h, hIdx) => {
                        const align = block.alignments[hIdx] || 'left';
                        return (
                          <th
                            key={`${key}-h-${hIdx}`}
                            style={{ textAlign: align }}
                            className={`px-3 py-2 font-semibold border-b whitespace-nowrap ${
                              isLight ? 'border-slate-300/70' : 'border-white/[0.12]'
                            }`}
                          >
                            {renderInline(h, `${key}-h-${hIdx}`)}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rIdx) => (
                      <tr
                        key={`${key}-r-${rIdx}`}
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
                              key={`${key}-r-${rIdx}-c-${cIdx}`}
                              style={{ textAlign: align }}
                              className={`px-3 py-2 border-t break-words ${
                                isLight ? 'border-slate-200/80' : 'border-white/[0.08]'
                              }`}
                            >
                              {renderInline(row[cIdx] ?? '', `${key}-r-${rIdx}-c-${cIdx}`)}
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
                key={key}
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
                key={key}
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
                className={`my-1 pl-3 border-l-2 border-[#3B9EFF]/70 space-y-0.5 whitespace-pre-wrap break-words ${
                  isLight ? 'text-slate-700' : 'text-slate-300'
                }`}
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
