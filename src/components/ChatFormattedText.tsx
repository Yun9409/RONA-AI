import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Sparkles } from 'lucide-react';
import type { ChatTextColorSettings } from '../types/studio';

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

export const DEFAULT_CHAT_TEXT_COLORS: ChatTextColorSettings = {
  enabled: true,
  plainColor: '',
  asteriskColor: '#8B95A7',
  asteriskItalic: true,
  doubleQuoteColor: '#7DD3FC',
  singleQuoteColor: '#FCD34D',
  boldColor: '',
  applyToUserMessages: true,
};

export interface ChatColorPresetItem {
  id: string;
  label: string;
  desc: string;
  colors: Omit<ChatTextColorSettings, 'enabled' | 'applyToUserMessages'>;
}

export const CHAT_COLOR_PRESETS: ChatColorPresetItem[] = [
  {
    id: 'risu_classic',
    label: 'RisuAI 클래식',
    desc: '대사 하늘빛 · 속마음 앰버 · *지문* 슬레이트',
    colors: {
      plainColor: '',
      asteriskColor: '#8B95A7',
      asteriskItalic: true,
      doubleQuoteColor: '#7DD3FC',
      singleQuoteColor: '#FCD34D',
      boldColor: '#F8FAFC',
    },
  },
  {
    id: 'risu_mono',
    label: 'RisuAI 모노 소프트',
    desc: '대사 순백 · 속마음 라벤더 · *지문* 은회색',
    colors: {
      plainColor: '#D4D8E2',
      asteriskColor: '#94A3B8',
      asteriskItalic: true,
      doubleQuoteColor: '#FFFFFF',
      singleQuoteColor: '#C4B5FD',
      boldColor: '#F1F5F9',
    },
  },
  {
    id: 'risu_warm',
    label: '웜 노블 · 야간 독서',
    desc: '대사 로즈코랄 · 속마음 골드 · *지문* 웜그레이',
    colors: {
      plainColor: '#E2DDD5',
      asteriskColor: '#9E9589',
      asteriskItalic: true,
      doubleQuoteColor: '#FDA4AF',
      singleQuoteColor: '#FDE68A',
      boldColor: '#FFF7ED',
    },
  },
  {
    id: 'risu_light',
    label: '라이트 노블 · 밝은 테마',
    desc: '대사 딥블루 · 속마음 앰버브라운 · *지문* 쿨그레이',
    colors: {
      plainColor: '#1E293B',
      asteriskColor: '#64748B',
      asteriskItalic: true,
      doubleQuoteColor: '#0284C7',
      singleQuoteColor: '#B45309',
      boldColor: '#0F172A',
    },
  },
];

type TokenKind =
  | 'plain'
  | 'bold'
  | 'asterisk'
  | 'doubleQuote'
  | 'singleQuote'
  | 'code'
  | 'strike'
  | 'link';

export interface FormattedToken {
  kind: TokenKind;
  text: string;
  href?: string;
  openMark?: string;
  closeMark?: string;
  children?: FormattedToken[];
}

const MAX_PARSE_DEPTH = 4;

/**
 * Recursively tokenizes roleplay/chat text in RisuAI + Markdown style:
 * - `inline code` (stripped backticks, literal inner text)
 * - [label](https://...) safe links
 * - ~~strikethrough~~
 * - ***bold italic***
 * - **bold** / __bold__
 * - *italic / narration* / _italic_
 * - "dialogue" / “dialogue” / 「dialogue」 (when enableQuotes=true)
 * - 'thought' / ‘thought’ / 『thought』 (when enableQuotes=true, avoiding English contractions)
 */
export function tokenizeChatText(
  input: string,
  activeKinds: ReadonlySet<TokenKind> = new Set(),
  depth = 0,
  enableQuotes = true
): FormattedToken[] {
  const tokens: FormattedToken[] = [];
  const len = input.length;
  let i = 0;
  let plainBuf = '';

  const flushPlain = () => {
    if (plainBuf) {
      tokens.push({ kind: 'plain', text: plainBuf });
      plainBuf = '';
    }
  };

  const isAsciiWord = (ch: string | undefined): boolean =>
    Boolean(ch && /[A-Za-z0-9]/.test(ch));

  const parseChildren = (inner: string, addedKind: TokenKind): FormattedToken[] => {
    if (!inner || depth >= MAX_PARSE_DEPTH) {
      return inner ? [{ kind: 'plain', text: inner }] : [];
    }
    const nextKinds = new Set(activeKinds);
    nextKinds.add(addedKind);
    return tokenizeChatText(inner, nextKinds, depth + 1, enableQuotes);
  };

  while (i < len) {
    const ch = input[i];

    // -2. Inline code `...`
    if (ch === '`' && input[i + 1] !== '`') {
      const end = input.indexOf('`', i + 1);
      if (end > i + 1 && !input.slice(i + 1, end).includes('\n')) {
        const inner = input.slice(i + 1, end);
        flushPlain();
        tokens.push({ kind: 'code', text: inner });
        i = end + 1;
        continue;
      }
    }

    // -1. Markdown link [label](https://...)
    if (ch === '[') {
      const closeBracket = input.indexOf(']', i + 1);
      if (
        closeBracket > i + 1 &&
        input[closeBracket + 1] === '(' &&
        !input.slice(i + 1, closeBracket).includes('\n')
      ) {
        const closeParen = input.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const href = input.slice(closeBracket + 2, closeParen).trim();
          if (/^https?:\/\/\S+$/i.test(href)) {
            const label = input.slice(i + 1, closeBracket);
            flushPlain();
            tokens.push({
              kind: 'link',
              text: label,
              href,
              children: parseChildren(label, 'link'),
            });
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // -0.5 ~~strikethrough~~
    if (
      !activeKinds.has('strike') &&
      ch === '~' &&
      input[i + 1] === '~' &&
      input[i + 2] !== '~' &&
      input[i + 2] !== ' ' &&
      input[i + 2] !== '\n'
    ) {
      const end = input.indexOf('~~', i + 2);
      if (end > i + 2 && !input.slice(i + 2, end).includes('\n\n')) {
        const inner = input.slice(i + 2, end);
        flushPlain();
        tokens.push({
          kind: 'strike',
          text: inner,
          children: parseChildren(inner, 'strike'),
        });
        i = end + 2;
        continue;
      }
    }

    // 0. ***bold + asterisk***
    if (
      !activeKinds.has('bold') &&
      !activeKinds.has('asterisk') &&
      ch === '*' &&
      input[i + 1] === '*' &&
      input[i + 2] === '*' &&
      input[i + 3] !== '*' &&
      input[i + 3] !== ' ' &&
      input[i + 3] !== '\n'
    ) {
      const end = input.indexOf('***', i + 3);
      if (end > i + 3 && !input.slice(i + 3, end).includes('\n\n')) {
        const inner = input.slice(i + 3, end);
        flushPlain();
        const nestedKinds = new Set(activeKinds);
        nestedKinds.add('bold');
        nestedKinds.add('asterisk');
        tokens.push({
          kind: 'bold',
          text: inner,
          children: [
            {
              kind: 'asterisk',
              text: inner,
              children:
                depth + 1 < MAX_PARSE_DEPTH
                  ? tokenizeChatText(inner, nestedKinds, depth + 2, enableQuotes)
                  : [{ kind: 'plain', text: inner }],
            },
          ],
        });
        i = end + 3;
        continue;
      }
    }

    // 1. **bold** or __bold__
    if (
      !activeKinds.has('bold') &&
      ((ch === '*' && input[i + 1] === '*' && input[i + 2] !== '*') ||
        (ch === '_' && input[i + 1] === '_' && input[i + 2] !== '_')) &&
      input[i + 2] !== '\n'
    ) {
      const marker = ch === '*' ? '**' : '__';
      const end = input.indexOf(marker, i + 2);
      if (end > i + 2 && !input.slice(i + 2, end).includes('\n\n')) {
        const inner = input.slice(i + 2, end);
        flushPlain();
        tokens.push({
          kind: 'bold',
          text: inner,
          children: parseChildren(inner, 'bold'),
        });
        i = end + 2;
        continue;
      }
    }

    // 2. *asterisk* (skips nested **...** pairs so *action **bold** end* parses cleanly)
    if (
      !activeKinds.has('asterisk') &&
      ch === '*' &&
      input[i + 1] !== '*' &&
      input[i + 1] !== ' ' &&
      input[i + 1] !== '\n'
    ) {
      let end = -1;
      let inInnerBold = false;
      for (let j = i + 1; j < len; j++) {
        if (input[j] === '\n') break;
        if (input[j] === '*' && input[j + 1] === '*') {
          inInnerBold = !inInnerBold;
          j += 1;
          continue;
        }
        if (!inInnerBold && input[j] === '*' && input[j - 1] !== ' ') {
          end = j;
          break;
        }
      }
      if (end > i + 1) {
        const inner = input.slice(i + 1, end);
        flushPlain();
        tokens.push({
          kind: 'asterisk',
          text: inner,
          children: parseChildren(inner, 'asterisk'),
        });
        i = end + 1;
        continue;
      }
    }

    // 2.5 _italic_ (only on non-word boundary so snake_case_identifiers stay untouched)
    if (
      !activeKinds.has('asterisk') &&
      ch === '_' &&
      input[i + 1] !== '_' &&
      input[i + 1] !== ' ' &&
      input[i + 1] !== '\n' &&
      !isAsciiWord(i > 0 ? input[i - 1] : undefined)
    ) {
      let end = -1;
      for (let j = i + 1; j < len; j++) {
        if (input[j] === '\n') break;
        if (
          input[j] === '_' &&
          input[j - 1] !== ' ' &&
          input[j + 1] !== '_' &&
          !isAsciiWord(j + 1 < len ? input[j + 1] : undefined)
        ) {
          end = j;
          break;
        }
      }
      if (end > i + 1) {
        const inner = input.slice(i + 1, end);
        flushPlain();
        tokens.push({
          kind: 'asterisk',
          text: inner,
          children: parseChildren(inner, 'asterisk'),
        });
        i = end + 1;
        continue;
      }
    }

    // 3. Double quotes: "...", “...”, 「...」
    if (
      enableQuotes &&
      !activeKinds.has('doubleQuote') &&
      (ch === '"' || ch === '“' || ch === '「')
    ) {
      const closer = ch === '"' ? '"' : ch === '“' ? '”' : '」';
      let end = -1;
      for (let j = i + 1; j < len; j++) {
        if (input[j] === '\n') break;
        if (input[j] === closer) {
          end = j;
          break;
        }
      }
      if (end > i + 1) {
        const inner = input.slice(i + 1, end);
        flushPlain();
        tokens.push({
          kind: 'doubleQuote',
          text: input.slice(i, end + 1),
          openMark: ch,
          closeMark: closer,
          children: parseChildren(inner, 'doubleQuote'),
        });
        i = end + 1;
        continue;
      }
    }

    // 4. Single quotes: '...', ‘...’, 『...』 (skip contractions like don't / I'm / don’t)
    if (
      enableQuotes &&
      !activeKinds.has('singleQuote') &&
      (ch === "'" || ch === '‘' || ch === '『')
    ) {
      const prev = i > 0 ? input[i - 1] : undefined;
      const isContractionOpen = (ch === "'" || ch === '‘') && isAsciiWord(prev);
      if (!isContractionOpen) {
        const closer = ch === "'" ? "'" : ch === '‘' ? '’' : '』';
        let end = -1;
        for (let j = i + 1; j < len; j++) {
          if (input[j] === '\n') break;
          if (input[j] === closer) {
            const next = j + 1 < len ? input[j + 1] : undefined;
            if ((closer === "'" || closer === '’') && isAsciiWord(input[j - 1]) && isAsciiWord(next)) {
              continue;
            }
            end = j;
            break;
          }
        }
        if (end > i + 1) {
          const inner = input.slice(i + 1, end);
          flushPlain();
          tokens.push({
            kind: 'singleQuote',
            text: input.slice(i, end + 1),
            openMark: ch,
            closeMark: closer,
            children: parseChildren(inner, 'singleQuote'),
          });
          i = end + 1;
          continue;
        }
      }
    }

    plainBuf += ch;
    i += 1;
  }

  flushPlain();
  return tokens;
}

type MarkdownBlock =
  | { kind: 'code'; lang: string; code: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'blockquote'; lines: string[] }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }
  | { kind: 'hr' }
  | { kind: 'paragraph'; text: string };

function parseMarkdownBlocks(input: string): MarkdownBlock[] {
  const normalized = (input || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // 1. Fenced code block ```lang ... ```
    const fenceMatch = line.match(/^\s*```([a-zA-Z0-9_+-]*)\s*$/);
    if (fenceMatch) {
      const lang = (fenceMatch[1] || '').trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && /^\s*```\s*$/.test(lines[i])) {
        i += 1;
      }
      blocks.push({ kind: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // 2. Horizontal rule
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      blocks.push({ kind: 'hr' });
      i += 1;
      continue;
    }

    // 3. Heading (# .. ####)
    const headingMatch = line.match(/^\s*(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        kind: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // 4. Blockquote (> ...)
    if (/^\s*>\s?/.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push({ kind: 'blockquote', lines: qLines });
      continue;
    }

    // 5. Unordered list (- / * / + )
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ''));
        i += 1;
      }
      blocks.push({ kind: 'ul', items });
      continue;
    }

    // 6. Ordered list (1. ...)
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push({ kind: 'ol', items });
      continue;
    }

    // Skip blank separator lines between blocks
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 7. Paragraph lines (collect until blank line or next block marker)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*```/.test(lines[i]) &&
      !/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(lines[i]) &&
      !/^\s*(#{1,4})\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ kind: 'paragraph', text: paraLines.join('\n') });
    }
  }

  return blocks;
}

interface ChatFormattedTextProps {
  text: string;
  colors?: ChatTextColorSettings;
  theme?: 'dark' | 'light' | 'system';
  isUser?: boolean;
  className?: string;
  onGeneratePrompt?: (code: string) => void;
}

export const ChatFormattedText: React.FC<ChatFormattedTextProps> = React.memo(({
  text,
  colors,
  theme = 'dark',
  isUser = false,
  className,
  onGeneratePrompt,
}) => {
  const cfg = colors || DEFAULT_CHAT_TEXT_COLORS;
  const colorActive = cfg.enabled && (!isUser || cfg.applyToUserMessages);

  const blocks = useMemo(() => parseMarkdownBlocks(text), [text]);

  // Provide clean light-mode optical fallback if the user hasn't customized colors away from dark defaults
  const resolvedDark =
    theme === 'dark'
      ? true
      : theme === 'light'
        ? false
        : typeof window !== 'undefined' &&
            window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const isLight = !resolvedDark;
  const resolvedPlain = colorActive ? cfg.plainColor.trim() || undefined : undefined;
  const resolvedAsterisk = colorActive
    ? cfg.asteriskColor.trim() || (isLight ? '#64748B' : '#8B95A7')
    : undefined;
  const resolvedDoubleQuote = colorActive
    ? isLight && cfg.doubleQuoteColor.toUpperCase() === '#7DD3FC'
      ? '#0284C7'
      : cfg.doubleQuoteColor.trim() || (isLight ? '#0284C7' : '#7DD3FC')
    : undefined;
  const resolvedSingleQuote = colorActive
    ? isLight && cfg.singleQuoteColor.toUpperCase() === '#FCD34D'
      ? '#B45309'
      : cfg.singleQuoteColor.trim() || (isLight ? '#B45309' : '#FCD34D')
    : undefined;
  const resolvedBold = colorActive ? cfg.boldColor?.trim() || undefined : undefined;

  const renderTokens = (list: FormattedToken[], keyPrefix: string): React.ReactNode =>
    list.map((tok, idx) => {
      const key = `${keyPrefix}-${idx}`;
      const renderedChildren =
        tok.children && tok.children.length > 0 ? renderTokens(tok.children, key) : tok.text;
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
              className="underline decoration-[#3B9EFF]/70 text-[#1A7FE8] dark:text-[#7CC4FF] hover:opacity-80"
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
            <span
              key={key}
              className={cfg.asteriskItalic ? 'italic' : undefined}
              style={{ color: resolvedAsterisk }}
            >
              {renderedChildren}
            </span>
          ) : (
            <em key={key} className="italic">
              {renderedChildren}
            </em>
          );
        case 'bold':
          return (
            <strong
              key={key}
              className="font-semibold"
              style={resolvedBold ? { color: resolvedBold } : undefined}
            >
              {renderedChildren}
            </strong>
          );
        case 'doubleQuote':
          return (
            <span
              key={key}
              className="font-medium not-italic"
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
              className="not-italic"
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
    renderTokens(tokenizeChatText(lineText, new Set(), 0, colorActive), keyPrefix);

  return (
    <div
      className={className ? `space-y-1.5 ${className}` : 'space-y-1.5'}
      style={resolvedPlain ? { color: resolvedPlain } : undefined}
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
