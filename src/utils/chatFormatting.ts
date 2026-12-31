import type { ChatColorPresetId, ChatTextColorSettings } from '../types/studio';

export type ChatColorPalette = Omit<
  ChatTextColorSettings,
  'enabled' | 'applyToUserMessages' | 'presetId'
>;

export interface ChatColorPresetItem {
  id: Exclude<ChatColorPresetId, 'custom'>;
  label: string;
  desc: string;
  darkColors: ChatColorPalette;
  lightColors: ChatColorPalette;
  /** Default dark palette alias kept for legacy consumers */
  colors: ChatColorPalette;
}

const RISU_CLASSIC_DARK: ChatColorPalette = {
  plainColor: '',
  asteriskColor: '#94A3B8',
  asteriskItalic: true,
  doubleQuoteColor: '#7DD3FC',
  singleQuoteColor: '#FCD34D',
  boldColor: '#F9A8D4',
};

const RISU_CLASSIC_LIGHT: ChatColorPalette = {
  plainColor: '',
  asteriskColor: '#475569',
  asteriskItalic: true,
  doubleQuoteColor: '#0369A1',
  singleQuoteColor: '#B45309',
  boldColor: '#BE185D',
};

const RISU_MONO_DARK: ChatColorPalette = {
  plainColor: '#D4D8E2',
  asteriskColor: '#94A3B8',
  asteriskItalic: true,
  doubleQuoteColor: '#F8FAFC',
  singleQuoteColor: '#C4B5FD',
  boldColor: '#7DD3FC',
};

const RISU_MONO_LIGHT: ChatColorPalette = {
  plainColor: '#334155',
  asteriskColor: '#64748B',
  asteriskItalic: true,
  doubleQuoteColor: '#0F172A',
  singleQuoteColor: '#6D28D9',
  boldColor: '#0369A1',
};

const RISU_WARM_DARK: ChatColorPalette = {
  plainColor: '#E7E0D6',
  asteriskColor: '#A89F91',
  asteriskItalic: true,
  doubleQuoteColor: '#FDA4AF',
  singleQuoteColor: '#FDE68A',
  boldColor: '#5EEAD4',
};

const RISU_WARM_LIGHT: ChatColorPalette = {
  plainColor: '#292524',
  asteriskColor: '#57534E',
  asteriskItalic: true,
  doubleQuoteColor: '#BE123C',
  singleQuoteColor: '#92400E',
  boldColor: '#115E59',
};

const RISU_CLEAR_DARK: ChatColorPalette = {
  plainColor: '#E2E8F0',
  asteriskColor: '#94A3B8',
  asteriskItalic: true,
  doubleQuoteColor: '#38BDF8',
  singleQuoteColor: '#FBBF24',
  boldColor: '#D8B4FE',
};

const RISU_CLEAR_LIGHT: ChatColorPalette = {
  plainColor: '#1E293B',
  asteriskColor: '#475569',
  asteriskItalic: true,
  doubleQuoteColor: '#0284C7',
  singleQuoteColor: '#B45309',
  boldColor: '#6D28D9',
};

export const DEFAULT_LIGHT_CHAT_PALETTE: ChatColorPalette = { ...RISU_CLASSIC_LIGHT };
export const DEFAULT_DARK_CHAT_PALETTE: ChatColorPalette = { ...RISU_CLASSIC_DARK };

export const DEFAULT_CHAT_TEXT_COLORS: ChatTextColorSettings = {
  enabled: true,
  presetId: 'risu_classic',
  ...RISU_CLASSIC_DARK,
  lightColors: { ...RISU_CLASSIC_LIGHT },
  darkColors: { ...RISU_CLASSIC_DARK },
  applyToUserMessages: true,
};

export const CHAT_COLOR_PRESETS: ChatColorPresetItem[] = [
  {
    id: 'risu_classic',
    label: 'RisuAI 클래식',
    desc: '대사 스카이블루 · 속마음 앰버 · 지문 슬레이트',
    darkColors: RISU_CLASSIC_DARK,
    lightColors: RISU_CLASSIC_LIGHT,
    colors: RISU_CLASSIC_DARK,
  },
  {
    id: 'risu_mono',
    label: '모노 소프트',
    desc: '대사 차분한 모노 · 속마음 라벤더 · 지문 슬레이트',
    darkColors: RISU_MONO_DARK,
    lightColors: RISU_MONO_LIGHT,
    colors: RISU_MONO_DARK,
  },
  {
    id: 'risu_warm',
    label: '웜 노블',
    desc: '대사 로즈코랄 · 속마음 골드앰버 · 지문 웜그레이',
    darkColors: RISU_WARM_DARK,
    lightColors: RISU_WARM_LIGHT,
    colors: RISU_WARM_DARK,
  },
  {
    id: 'risu_light',
    label: '클리어 노블',
    desc: '대사 딥블루 · 속마음 테라코타 · 지문 쿨그레이',
    darkColors: RISU_CLEAR_DARK,
    lightColors: RISU_CLEAR_LIGHT,
    colors: RISU_CLEAR_DARK,
  },
];

// ==================== WCAG Luminance & Contrast Helpers ====================

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = (hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return null;
}

function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clampByte(r), clampByte(g), clampByte(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function linearizeChannel(channel255: number): number {
  const s = channel255 / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminanceFromRgb(r: number, g: number, b: number): number {
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  );
}

export function computeContrastRatio(fgHex: string, bgHex: string): number {
  const fg = parseHexRgb(fgHex);
  const bg = parseHexRgb(bgHex);
  if (!fg || !bg) return 21;
  const l1 = relativeLuminanceFromRgb(fg[0], fg[1], fg[2]);
  const l2 = relativeLuminanceFromRgb(bg[0], bg[1], bg[2]);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function rgbToHsl(r255: number, g255: number, b255: number): [number, number, number] {
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, tIn: number): number => {
    let t = tIn;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

/**
 * Ensures `hex` achieves at least `minContrast` (WCAG AA default 4.5:1) against `bgHex`.
 * Clamps only HSL Lightness while preserving Hue and Saturation so colors never vanish
 * against light or dark message bubbles.
 */
export function ensureReadableHexForTheme(
  hex: string,
  bgHex: string,
  minContrast = 4.5
): string {
  const fg = parseHexRgb(hex);
  const bg = parseHexRgb(bgHex);
  if (!fg || !bg) return hex;

  const bgLum = relativeLuminanceFromRgb(bg[0], bg[1], bg[2]);
  const fgLum = relativeLuminanceFromRgb(fg[0], fg[1], fg[2]);
  const initialRatio = (Math.max(fgLum, bgLum) + 0.05) / (Math.min(fgLum, bgLum) + 0.05);
  if (initialRatio >= minContrast) {
    return rgbToHex(fg[0], fg[1], fg[2]);
  }

  const [h, s, l] = rgbToHsl(fg[0], fg[1], fg[2]);
  const isLightBg = bgLum > 0.5;

  const contrastAtL = (candL: number): number => {
    const [r, g, b] = hslToRgb(h, s, candL);
    const lum = relativeLuminanceFromRgb(r, g, b);
    return (Math.max(lum, bgLum) + 0.05) / (Math.min(lum, bgLum) + 0.05);
  };

  if (isLightBg) {
    if (contrastAtL(0) < minContrast) return '#0F172A';
    let lo = 0;
    let hi = Math.min(l, 0.95);
    let bestL = 0;
    for (let iter = 0; iter < 20; iter += 1) {
      const mid = (lo + hi) / 2;
      if (contrastAtL(mid) >= minContrast) {
        bestL = mid;
        lo = mid;
      } else {
        hi = mid;
      }
    }
    const [r, g, b] = hslToRgb(h, s, bestL);
    return rgbToHex(r, g, b);
  }

  if (contrastAtL(1) < minContrast) return '#F8FAFC';
  let lo = Math.max(l, 0.05);
  let hi = 1;
  let bestL = 1;
  for (let iter = 0; iter < 20; iter += 1) {
    const mid = (lo + hi) / 2;
    if (contrastAtL(mid) >= minContrast) {
      bestL = mid;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  const [r, g, b] = hslToRgb(h, s, bestL);
  return rgbToHex(r, g, b);
}

function normHex(raw?: string): string {
  return (raw || '').trim().toUpperCase();
}

export function inferChatColorPresetId(cfg: ChatTextColorSettings): ChatColorPresetId {
  if (
    cfg.presetId === 'risu_classic' ||
    cfg.presetId === 'risu_mono' ||
    cfg.presetId === 'risu_warm' ||
    cfg.presetId === 'risu_light' ||
    cfg.presetId === 'custom'
  ) {
    return cfg.presetId;
  }

  const plain = normHex(cfg.plainColor);
  const ast = normHex(cfg.asteriskColor);
  const dq = normHex(cfg.doubleQuoteColor);
  const sq = normHex(cfg.singleQuoteColor);
  const bold = normHex(cfg.boldColor);

  // Match current dark/light palettes
  for (const preset of CHAT_COLOR_PRESETS) {
    for (const pal of [preset.darkColors, preset.lightColors]) {
      if (
        normHex(pal.plainColor) === plain &&
        normHex(pal.asteriskColor) === ast &&
        normHex(pal.doubleQuoteColor) === dq &&
        normHex(pal.singleQuoteColor) === sq &&
        (normHex(pal.boldColor) === bold || (!bold && preset.id === 'risu_classic'))
      ) {
        return preset.id;
      }
    }
  }

  // Legacy saved presets from older app builds
  if (
    plain === '' &&
    (ast === '#8B95A7' || ast === '#94A3B8') &&
    dq === '#7DD3FC' &&
    sq === '#FCD34D' &&
    (bold === '' || bold === '#F8FAFC')
  ) {
    return 'risu_classic';
  }
  if (
    plain === '#D4D8E2' &&
    ast === '#94A3B8' &&
    (dq === '#FFFFFF' || dq === '#F8FAFC') &&
    sq === '#C4B5FD' &&
    (bold === '#F1F5F9' || bold === '#FFFFFF')
  ) {
    return 'risu_mono';
  }
  if (
    (plain === '#E2DDD5' || plain === '#E7E0D6') &&
    (ast === '#9E9589' || ast === '#A89F91') &&
    dq === '#FDA4AF' &&
    sq === '#FDE68A' &&
    bold === '#FFF7ED'
  ) {
    return 'risu_warm';
  }
  if (
    plain === '#1E293B' &&
    (ast === '#64748B' || ast === '#475569') &&
    dq === '#0284C7' &&
    sq === '#B45309' &&
    bold === '#0F172A'
  ) {
    return 'risu_light';
  }

  return 'custom';
}

export function getEffectivePaletteForMode(
  cfgInput: ChatTextColorSettings | undefined,
  mode: 'light' | 'dark'
): ChatColorPalette {
  const cfg = cfgInput || DEFAULT_CHAT_TEXT_COLORS;
  const presetId = inferChatColorPresetId(cfg);
  if (presetId !== 'custom') {
    const preset = CHAT_COLOR_PRESETS.find((p) => p.id === presetId);
    if (preset) {
      return mode === 'light' ? { ...preset.lightColors } : { ...preset.darkColors };
    }
  }
  const explicit = mode === 'light' ? cfg.lightColors : cfg.darkColors;
  if (explicit) {
    return {
      plainColor: explicit.plainColor ?? '',
      asteriskColor: explicit.asteriskColor || (mode === 'light' ? '#475569' : '#94A3B8'),
      asteriskItalic: explicit.asteriskItalic ?? cfg.asteriskItalic,
      doubleQuoteColor: explicit.doubleQuoteColor || (mode === 'light' ? '#0369A1' : '#7DD3FC'),
      singleQuoteColor: explicit.singleQuoteColor || (mode === 'light' ? '#B45309' : '#FCD34D'),
      boldColor:
        explicit.boldColor !== undefined && explicit.boldColor !== ''
          ? explicit.boldColor
          : mode === 'light'
            ? RISU_CLASSIC_LIGHT.boldColor
            : RISU_CLASSIC_DARK.boldColor,
    };
  }
  // Legacy flat custom config: avoid blindly leaking white bold (#F8FAFC) into light mode
  const rawBold = (cfg.boldColor || '').trim();
  const isLightMode = mode === 'light';
  const boldRgb = parseHexRgb(rawBold);
  const safeLegacyBold =
    !rawBold || (isLightMode && boldRgb && relativeLuminanceFromRgb(boldRgb[0], boldRgb[1], boldRgb[2]) > 0.72)
      ? isLightMode
        ? RISU_CLASSIC_LIGHT.boldColor
        : RISU_CLASSIC_DARK.boldColor
      : rawBold;
  return {
    plainColor: cfg.plainColor || '',
    asteriskColor: cfg.asteriskColor || (isLightMode ? '#475569' : '#94A3B8'),
    asteriskItalic: cfg.asteriskItalic,
    doubleQuoteColor: cfg.doubleQuoteColor || (isLightMode ? '#0369A1' : '#7DD3FC'),
    singleQuoteColor: cfg.singleQuoteColor || (isLightMode ? '#B45309' : '#FCD34D'),
    boldColor: safeLegacyBold,
  };
}

export interface ResolvedChatColors {
  presetId: ChatColorPresetId;
  bgHex: string;
  plainColor?: string;
  asteriskColor: string;
  asteriskItalic: boolean;
  doubleQuoteColor: string;
  singleQuoteColor: string;
  boldColor: string;
  /** True if any requested color had to be darkened/lightened for readability */
  autoAdjustedKeys?: Array<keyof ChatColorPalette>;
}

export function resolveChatColorsForTheme(
  cfgInput: ChatTextColorSettings | undefined,
  isLight: boolean,
  isUserBubble = false,
  isNovel = false
): ResolvedChatColors {
  const cfg = cfgInput || DEFAULT_CHAT_TEXT_COLORS;
  const presetId = inferChatColorPresetId(cfg);
  const mode: 'light' | 'dark' = isLight ? 'light' : 'dark';
  const bgHex = isLight
    ? isNovel
      ? '#EFF7FD'
      : isUserBubble
        ? '#DBEAFE'
        : '#F8FAFC'
    : isNovel
      ? '#0B0E17'
      : isUserBubble
        ? '#25182B'
        : '#161B26';

  const basePalette = getEffectivePaletteForMode(cfg, mode);
  const autoAdjustedKeys: Array<keyof ChatColorPalette> = [];

  const fixColor = (
    raw: string | undefined,
    key: keyof ChatColorPalette
  ): string | undefined => {
    const trimmed = (raw || '').trim();
    if (!trimmed) return undefined;
    const adjusted = ensureReadableHexForTheme(trimmed, bgHex, 4.5);
    const origRgb = parseHexRgb(trimmed);
    if (origRgb) {
      const normalizedOrig = rgbToHex(origRgb[0], origRgb[1], origRgb[2]);
      if (adjusted.toUpperCase() !== normalizedOrig.toUpperCase()) {
        autoAdjustedKeys.push(key);
      }
    }
    return adjusted;
  };

  const defaultBold =
    (isLight ? RISU_CLASSIC_LIGHT.boldColor : RISU_CLASSIC_DARK.boldColor) ||
    (isLight ? '#BE185D' : '#F9A8D4');

  return {
    presetId,
    bgHex,
    plainColor: fixColor(basePalette.plainColor, 'plainColor'),
    asteriskColor:
      fixColor(basePalette.asteriskColor, 'asteriskColor') ||
      ensureReadableHexForTheme(isLight ? '#475569' : '#94A3B8', bgHex, 4.5),
    asteriskItalic: basePalette.asteriskItalic ?? cfg.asteriskItalic,
    doubleQuoteColor:
      fixColor(basePalette.doubleQuoteColor, 'doubleQuoteColor') ||
      ensureReadableHexForTheme(isLight ? '#0369A1' : '#7DD3FC', bgHex, 4.5),
    singleQuoteColor:
      fixColor(basePalette.singleQuoteColor, 'singleQuoteColor') ||
      ensureReadableHexForTheme(isLight ? '#B45309' : '#FCD34D', bgHex, 4.5),
    boldColor:
      fixColor(basePalette.boldColor || defaultBold, 'boldColor') || defaultBold,
    autoAdjustedKeys,
  };
}

// ==================== Chat Inline & Block Tokenizer ====================

export type TokenKind =
  | 'plain'
  | 'bold'
  | 'asterisk'
  | 'doubleQuote'
  | 'singleQuote'
  | 'code'
  | 'strike'
  | 'link'
  | 'image'
  | 'underline'
  | 'sub'
  | 'sup'
  | 'mark'
  | 'lineBreak';

export interface FormattedToken {
  kind: TokenKind;
  text: string;
  href?: string;
  openMark?: string;
  closeMark?: string;
  children?: FormattedToken[];
}

const MAX_PARSE_DEPTH = 4;

const ESCAPABLE_MD_CHARS = new Set([
  '*',
  '_',
  '~',
  '`',
  '\\',
  '[',
  ']',
  '(',
  ')',
  '<',
  '>',
  '|',
  '!',
]);

const SAFE_INLINE_HTML_TAG_MAP: Record<string, TokenKind> = {
  b: 'bold',
  strong: 'bold',
  i: 'asterisk',
  em: 'asterisk',
  u: 'underline',
  s: 'strike',
  del: 'strike',
  sub: 'sub',
  sup: 'sup',
  mark: 'mark',
};

function findBalancedParenClose(input: string, startAfterOpenParen: number): number {
  let depth = 0;
  const len = input.length;
  for (let j = startAfterOpenParen; j < len; j += 1) {
    const c = input[j];
    if (c === '\n') return -1;
    if (c === '\\' && j + 1 < len) {
      j += 1;
      continue;
    }
    if (c === '(') {
      depth += 1;
    } else if (c === ')') {
      if (depth === 0) return j;
      depth -= 1;
    }
  }
  return -1;
}

function parseLinkDestination(rawInner: string): string {
  const trimmed = rawInner.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('<')) {
    const closeAngle = trimmed.indexOf('>');
    if (closeAngle > 1) return trimmed.slice(1, closeAngle).trim();
  }
  // Strip optional markdown title `"..."` or `'...'` separated by whitespace
  const spaceIdx = trimmed.search(/\s/);
  return (spaceIdx > 0 ? trimmed.slice(0, spaceIdx) : trimmed).trim();
}

function isSafeChatHttpUrl(url: string): boolean {
  return /^https?:\/\/[^\s<>'"]+$/i.test(url);
}

function isSafeChatImageUrl(url: string): boolean {
  if (!url) return false;
  if (/^https?:\/\/[^\s<>'"]+$/i.test(url)) return true;
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=]+$/i.test(url)) return true;
  if (url.startsWith('/') && !url.startsWith('//') && !url.includes('..') && !url.includes('\\')) {
    return true;
  }
  return false;
}

function scanAutolinkUrl(input: string, start: number): { url: string; end: number } | null {
  if (!input.startsWith('https://', start) && !input.startsWith('http://', start)) {
    return null;
  }
  const len = input.length;
  let j = start;
  let parenDepth = 0;
  while (j < len) {
    const c = input[j];
    if (/[\s<>"'`[\]「」『』“”‘’]/.test(c)) break;
    if (c === '(') {
      parenDepth += 1;
    } else if (c === ')') {
      if (parenDepth === 0) break;
      parenDepth -= 1;
    }
    j += 1;
  }
  // Trim trailing sentence punctuation (keeping balanced closing parens)
  while (j > start && /[.,;:!?~]/.test(input[j - 1])) {
    j -= 1;
  }
  const candidate = input.slice(start, j);
  const protoLen = candidate.startsWith('https://') ? 8 : 7;
  if (candidate.length <= protoLen + 1) return null;
  if (!isSafeChatHttpUrl(candidate)) return null;
  return { url: candidate, end: j };
}

function matchSafeInlineHtmlTag(
  input: string,
  start: number
): { kind: TokenKind; inner: string; end: number } | null {
  const openMatch = /^<(b|strong|i|em|u|s|del|sub|sup|mark)>/i.exec(input.slice(start, start + 12));
  if (!openMatch) return null;
  const tagName = openMatch[1].toLowerCase();
  const kind = SAFE_INLINE_HTML_TAG_MAP[tagName];
  if (!kind) return null;
  const contentStart = start + openMatch[0].length;
  const openRe = new RegExp(`<${tagName}>`, 'gi');
  const closeRe = new RegExp(`</${tagName}\\s*>`, 'gi');
  const combinedRe = new RegExp(`</?${tagName}\\s*>`, 'gi');
  combinedRe.lastIndex = contentStart;
  let depth = 1;
  let m: RegExpExecArray | null;
  while ((m = combinedRe.exec(input)) !== null) {
    if (input.slice(contentStart, m.index).includes('\n\n')) {
      return null;
    }
    if (m[0].startsWith('</')) {
      depth -= 1;
      if (depth === 0) {
        return {
          kind,
          inner: input.slice(contentStart, m.index),
          end: m.index + m[0].length,
        };
      }
    } else if (openRe.test(m[0])) {
      openRe.lastIndex = 0;
      depth += 1;
    }
    closeRe.lastIndex = 0;
  }
  return null;
}

/**
 * Recursively tokenizes roleplay/chat text in RisuAI + Markdown style:
 * - backslash escapes (\*, \_, \~, \`, etc.)
 * - `inline code` and ``multi-backtick inline code``
 * - safe inline HTML (<br>, <b>, <i>, <u>, <s>, <sub>, <sup>, <mark>)
 * - ![alt](url) safe inline images & [label](https://...) links with balanced parentheses
 * - bare https://... autolinks
 * - ~~strikethrough~~
 * - ***bold italic***
 * - **bold** / __bold__ (supports nested *italic* including trailing *** and single newlines)
 * - *italic / narration* / _italic_ (supports nested **bold**, trailing Korean particles, quotes, and single newlines)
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

  const isWs = (ch: string | undefined): boolean =>
    Boolean(ch && /\s/.test(ch));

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

    // -3. Backslash escape (\*, \_, \~, \`, etc.)
    if (ch === '\\' && i + 1 < len && ESCAPABLE_MD_CHARS.has(input[i + 1])) {
      plainBuf += input[i + 1];
      i += 2;
      continue;
    }

    // -2. Inline code `...` and ``...`` (multi-backtick support)
    if (ch === '`') {
      let tickLen = 1;
      while (i + tickLen < len && input[i + tickLen] === '`') {
        tickLen += 1;
      }
      let searchPos = i + tickLen;
      let closePos = -1;
      while (searchPos < len) {
        const idx = input.indexOf('`', searchPos);
        if (idx < 0) break;
        const segment = input.slice(i + tickLen, idx);
        if (tickLen === 1 ? segment.includes('\n') : segment.includes('\n\n')) {
          break;
        }
        let runLen = 1;
        while (idx + runLen < len && input[idx + runLen] === '`') {
          runLen += 1;
        }
        if (runLen === tickLen) {
          closePos = idx;
          break;
        }
        searchPos = idx + runLen;
      }
      if (closePos > i + tickLen) {
        let inner = input.slice(i + tickLen, closePos);
        if (
          tickLen >= 2 &&
          inner.length >= 2 &&
          inner.startsWith(' ') &&
          inner.endsWith(' ') &&
          inner.trim().length > 0
        ) {
          inner = inner.slice(1, -1);
        }
        flushPlain();
        tokens.push({ kind: 'code', text: inner });
        i = closePos + tickLen;
        continue;
      }
      plainBuf += '`'.repeat(tickLen);
      i += tickLen;
      continue;
    }

    // -1.8 Safe inline HTML (<br>, <b>, <i>, <u>, <s>, <sub>, <sup>, <mark>)
    if (ch === '<') {
      const brMatch = /^<br\s*\/?>/i.exec(input.slice(i, i + 10));
      if (brMatch) {
        flushPlain();
        tokens.push({ kind: 'lineBreak', text: '\n' });
        i += brMatch[0].length;
        continue;
      }
      const htmlTag = matchSafeInlineHtmlTag(input, i);
      if (htmlTag && !activeKinds.has(htmlTag.kind)) {
        flushPlain();
        tokens.push({
          kind: htmlTag.kind,
          text: htmlTag.inner,
          children: parseChildren(htmlTag.inner, htmlTag.kind),
        });
        i = htmlTag.end;
        continue;
      }
    }

    // -1.5 Markdown image ![alt](url) with safe URL validation & balanced parentheses
    if (ch === '!' && input[i + 1] === '[') {
      const closeBracket = input.indexOf(']', i + 2);
      if (
        closeBracket >= i + 2 &&
        input[closeBracket + 1] === '(' &&
        !input.slice(i + 2, closeBracket).includes('\n')
      ) {
        const closeParen = findBalancedParenClose(input, closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const alt = input.slice(i + 2, closeBracket).trim();
          const dest = parseLinkDestination(input.slice(closeBracket + 2, closeParen));
          if (isSafeChatImageUrl(dest)) {
            flushPlain();
            tokens.push({
              kind: 'image',
              text: alt || dest,
              href: dest,
            });
            i = closeParen + 1;
            continue;
          }
          // Unsafe scheme (e.g. javascript:) -> strip destination safely into plain label
          if (/^[a-z][a-z0-9+.-]*:/i.test(dest)) {
            plainBuf += alt ? `[${alt}]` : '';
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // -1. Markdown link [label](https://...) with balanced parentheses (handles URLs containing (...))
    if (ch === '[') {
      const closeBracket = input.indexOf(']', i + 1);
      if (
        closeBracket > i + 1 &&
        input[closeBracket + 1] === '(' &&
        !input.slice(i + 1, closeBracket).includes('\n')
      ) {
        const closeParen = findBalancedParenClose(input, closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const href = parseLinkDestination(input.slice(closeBracket + 2, closeParen));
          if (isSafeChatHttpUrl(href)) {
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

    // -0.75 Bare https:// / http:// autolink (preserves balanced parens inside URLs)
    if (
      !activeKinds.has('link') &&
      ch === 'h' &&
      !isAsciiWord(i > 0 ? input[i - 1] : undefined)
    ) {
      const auto = scanAutolinkUrl(input, i);
      if (auto) {
        flushPlain();
        tokens.push({
          kind: 'link',
          text: auto.url,
          href: auto.url,
        });
        i = auto.end;
        continue;
      }
    }

    // -0.5 ~~strikethrough~~
    if (
      !activeKinds.has('strike') &&
      ch === '~' &&
      input[i + 1] === '~' &&
      input[i + 2] !== '~' &&
      !isWs(input[i + 2])
    ) {
      const end = input.indexOf('~~', i + 2);
      if (end > i + 2 && !isWs(input[end - 1]) && !input.slice(i + 2, end).includes('\n\n')) {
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
      !isWs(input[i + 3])
    ) {
      const end = input.indexOf('***', i + 3);
      if (end > i + 3 && !isWs(input[end - 1]) && !input.slice(i + 3, end).includes('\n\n')) {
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

    // 1. **bold** or __bold__ (handles nested *italic* including trailing *** cleanly)
    if (
      !activeKinds.has('bold') &&
      ((ch === '*' && input[i + 1] === '*' && input[i + 2] !== '*') ||
        (ch === '_' && input[i + 1] === '_' && input[i + 2] !== '_')) &&
      !isWs(input[i + 2])
    ) {
      let end = -1;
      if (ch === '*') {
        let inInnerItalic = false;
        for (let j = i + 2; j < len; j += 1) {
          if (input[j] === '\\' && j + 1 < len) {
            j += 1;
            continue;
          }
          if (input[j] === '\n' && input[j + 1] === '\n') break;
          if (input[j] === '*' && input[j + 1] === '*') {
            // If an inner *italic* span is open and we hit ***, first * closes italic and next ** closes bold
            if (inInnerItalic && input[j + 2] === '*' && !isWs(input[j - 1])) {
              end = j + 1;
              break;
            }
            if (!isWs(input[j - 1])) {
              end = j;
              break;
            }
            j += 1;
            continue;
          }
          if (input[j] === '*') {
            if (!inInnerItalic && !isWs(input[j + 1])) {
              inInnerItalic = true;
            } else if (inInnerItalic && !isWs(input[j - 1])) {
              inInnerItalic = false;
            }
          }
        }
      } else {
        for (let j = i + 2; j < len - 1; j += 1) {
          if (input[j] === '\\' && j + 1 < len) {
            j += 1;
            continue;
          }
          if (input[j] === '\n' && input[j + 1] === '\n') break;
          if (input[j] === '_' && input[j + 1] === '_' && !isWs(input[j - 1])) {
            end = j;
            break;
          }
        }
      }
      if (end > i + 2) {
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

    // 2. *asterisk* (skips nested **...** pairs and allows single \n + trailing Korean particles/punctuation)
    if (
      !activeKinds.has('asterisk') &&
      ch === '*' &&
      input[i + 1] !== '*' &&
      !isWs(input[i + 1])
    ) {
      let end = -1;
      let inInnerBold = false;
      for (let j = i + 1; j < len; j += 1) {
        if (input[j] === '\\' && j + 1 < len) {
          j += 1;
          continue;
        }
        if (input[j] === '\n' && input[j + 1] === '\n') break;
        if (input[j] === '*' && input[j + 1] === '*') {
          if (!inInnerBold && !isWs(input[j + 2])) {
            inInnerBold = true;
            j += 1;
            continue;
          }
          if (inInnerBold && !isWs(input[j - 1])) {
            inInnerBold = false;
            j += 1;
            continue;
          }
        }
        if (!inInnerBold && input[j] === '*' && !isWs(input[j - 1])) {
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
      !isWs(input[i + 1]) &&
      !isAsciiWord(i > 0 ? input[i - 1] : undefined)
    ) {
      let end = -1;
      for (let j = i + 1; j < len; j += 1) {
        if (input[j] === '\\' && j + 1 < len) {
          j += 1;
          continue;
        }
        if (input[j] === '\n' && input[j + 1] === '\n') break;
        if (
          input[j] === '_' &&
          !isWs(input[j - 1]) &&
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
      for (let j = i + 1; j < len; j += 1) {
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
        for (let j = i + 1; j < len; j += 1) {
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

export interface MarkdownListItem {
  text: string;
  indent: number;
  checked?: boolean;
  marker?: string;
}

export type MarkdownBlock =
  | { kind: 'code'; lang: string; code: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'blockquote'; lines: string[] }
  | { kind: 'ul'; items: string[]; entries?: MarkdownListItem[] }
  | { kind: 'ol'; items: string[]; entries?: MarkdownListItem[] }
  | { kind: 'table'; headers: string[]; alignments: Array<'left' | 'center' | 'right'>; rows: string[][] }
  | { kind: 'details'; summary: string; body: string; defaultOpen?: boolean }
  | { kind: 'statusHtml'; html: string; styleCss?: string; title?: string }
  | { kind: 'hr' }
  | { kind: 'paragraph'; text: string };

const IMAGE_PROMPT_CODE_LANGS = new Set([
  'image-prompt',
  'imageprompt',
  'prompt',
  'prompts',
  'sd',
  'sd-prompt',
  'tags',
  'img-prompt',
]);

const STATUS_CODE_LANGS = new Set([
  'status',
  'hud',
  'stats',
  'stat',
  'statusbar',
  'sheet',
  'yaml',
  'yml',
  'ini',
  'toml',
  'text',
  'txt',
]);

export function isImagePromptCodeLang(lang: string): boolean {
  return IMAGE_PROMPT_CODE_LANGS.has((lang || '').trim().toLowerCase());
}

export function isStatusCodeBlock(lang: string, code: string): boolean {
  const norm = (lang || '').trim().toLowerCase();
  if (!norm || IMAGE_PROMPT_CODE_LANGS.has(norm)) return false;
  if (!STATUS_CODE_LANGS.has(norm)) return false;
  if (norm === 'status' || norm === 'hud' || norm === 'stats' || norm === 'stat' || norm === 'statusbar' || norm === 'sheet') {
    return true;
  }
  const lines = (code || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return false;
  const kvCount = lines.filter((l) => /^[^:=[\]]{1,24}\s*[:=]\s*.+/.test(l) || /^[│┃|┌┐└┘├┤─═[]/.test(l)).length;
  return kvCount >= 2;
}

function splitCssSelectorsTopLevel(selectorText: string): string[] {
  const out: string[] = [];
  let cur = '';
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: '"' | "'" | '' = '';
  for (let i = 0; i < selectorText.length; i += 1) {
    const ch = selectorText[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && i + 1 < selectorText.length) {
        cur += selectorText[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = '';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === '(') {
      parenDepth += 1;
      cur += ch;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      cur += ch;
    } else if (ch === '[') {
      bracketDepth += 1;
      cur += ch;
    } else if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      cur += ch;
    } else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur);
  return out;
}

function scopeSingleCssSelector(rawSelector: string): string {
  const s = rawSelector.trim();
  if (!s) return '';
  if (/^(?:html|body|:root)(?=[\s>+~.:#[\],]|$)/i.test(s)) {
    return s.replace(/^(?:html|body|:root)/i, '.rona-status-card-scope');
  }
  if (s.includes('.rona-status-card-scope')) return s;
  return `.rona-status-card-scope ${s}`;
}

function scopeCssRuleBlock(cssText: string, depth = 0): string {
  if (!cssText || depth > 8) return '';
  const len = cssText.length;
  let i = 0;
  let out = '';

  const skipWs = () => {
    while (i < len && /\s/.test(cssText[i])) i += 1;
  };

  while (i < len) {
    skipWs();
    if (i >= len) break;

    // Read prelude up to '{' or ';' respecting quotes/parens
    const preludeStart = i;
    let quote: '"' | "'" | '' = '';
    let parenDepth = 0;
    while (i < len) {
      const ch = cssText[i];
      if (quote) {
        if (ch === '\\' && i + 1 < len) {
          i += 2;
          continue;
        }
        if (ch === quote) quote = '';
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        i += 1;
        continue;
      }
      if (ch === '(') {
        parenDepth += 1;
        i += 1;
        continue;
      }
      if (ch === ')') {
        parenDepth = Math.max(0, parenDepth - 1);
        i += 1;
        continue;
      }
      if (parenDepth === 0 && (ch === '{' || ch === ';' || ch === '}')) {
        break;
      }
      i += 1;
    }

    const prelude = cssText.slice(preludeStart, i).trim();
    if (i >= len) break;
    const delim = cssText[i];
    i += 1;
    if (delim === '}') continue;
    if (delim === ';') {
      // Allow harmless non-block at-rules only if not @import/@charset/@namespace
      if (prelude && !/^@(?:import|charset|namespace)\b/i.test(prelude) && prelude.startsWith('@')) {
        out += `${prelude}; `;
      }
      continue;
    }

    // delim === '{': capture matching block body with balanced braces
    const bodyStart = i;
    let braceDepth = 1;
    quote = '';
    while (i < len && braceDepth > 0) {
      const ch = cssText[i];
      if (quote) {
        if (ch === '\\' && i + 1 < len) {
          i += 2;
          continue;
        }
        if (ch === quote) quote = '';
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '{') {
        braceDepth += 1;
      } else if (ch === '}') {
        braceDepth -= 1;
        if (braceDepth === 0) break;
      }
      i += 1;
    }
    const body = cssText.slice(bodyStart, i);
    if (i < len && cssText[i] === '}') i += 1;

    if (!prelude) continue;
    if (prelude.startsWith('@')) {
      const lowerPrelude = prelude.toLowerCase();
      if (/^@(?:import|charset|namespace|page)\b/.test(lowerPrelude)) {
        continue;
      }
      if (/^@(?:media|supports|container|layer|scope|document|-moz-document)\b/.test(lowerPrelude)) {
        const innerScoped = scopeCssRuleBlock(body, depth + 1);
        if (innerScoped.trim()) {
          out += `${prelude} { ${innerScoped} } `;
        }
        continue;
      }
      if (/^@(?:(?:-webkit-|-moz-)?keyframes|font-face|property)\b/.test(lowerPrelude)) {
        out += `${prelude} { ${body.trim()} } `;
        continue;
      }
      continue;
    }

    const scopedSelectors = splitCssSelectorsTopLevel(prelude)
      .map(scopeSingleCssSelector)
      .filter(Boolean)
      .join(', ');
    if (scopedSelectors) {
      out += `${scopedSelectors} { ${body.trim()} } `;
    }
  }
  return out.trim();
}

export function sanitizeScopedStatusCss(rawCss: string): string {
  if (!rawCss) return '';
  const cleaned = rawCss
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<\s*\/\s*style/gi, '')
    .replace(/@import[^;{}]*;?/gi, '')
    .replace(/@charset[^;{}]*;?/gi, '')
    .replace(/@namespace[^;{}]*;?/gi, '')
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/-moz-binding\s*:[^;{}]+;?/gi, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/vbscript\s*:/gi, '')
    .replace(/data\s*:\s*text\/html/gi, '')
    .replace(/behavior\s*:[^;{}]+;?/gi, '')
    .replace(/position\s*:\s*fixed\b/gi, 'position: relative')
    .replace(/min-height\s*:\s*\d+(?:\.\d+)?(?:d|s|l)?vh\b/gi, 'min-height: 0')
    .replace(/\bheight\s*:\s*100(?:d|s|l)?vh\b/gi, 'height: auto');

  return scopeCssRuleBlock(cleaned, 0);
}

const STATUS_HTML_DROP_WITH_CONTENT_TAGS = new Set([
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'noscript',
  'template',
  'textarea',
  'select',
  'form',
  'button',
  'svg',
  'math',
  'style',
  'title',
  'head',
]);

const STATUS_HTML_ALLOWED_TAGS = new Set([
  'a',
  'abbr',
  'article',
  'aside',
  'b',
  'bdi',
  'bdo',
  'blockquote',
  'br',
  'caption',
  'cite',
  'code',
  'col',
  'colgroup',
  'data',
  'dd',
  'del',
  'details',
  'dfn',
  'div',
  'dl',
  'dt',
  'em',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'i',
  'img',
  'ins',
  'kbd',
  'li',
  'main',
  'mark',
  'meter',
  'nav',
  'ol',
  'p',
  'pre',
  'progress',
  'q',
  'rp',
  'rt',
  'ruby',
  's',
  'samp',
  'section',
  'small',
  'span',
  'strong',
  'sub',
  'summary',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'time',
  'tr',
  'u',
  'ul',
  'var',
  'wbr',
]);

const STATUS_HTML_VOID_TAGS = new Set(['br', 'col', 'hr', 'img', 'wbr']);

const STATUS_HTML_URL_ATTRS = new Set(['href', 'src', 'poster', 'cite']);

const STATUS_HTML_ALLOWED_ATTRS = new Set([
  'align',
  'alt',
  'aria-hidden',
  'aria-label',
  'border',
  'cellpadding',
  'cellspacing',
  'class',
  'colspan',
  'datetime',
  'dir',
  'height',
  'high',
  'href',
  'id',
  'lang',
  'loading',
  'low',
  'max',
  'min',
  'open',
  'optimum',
  'rel',
  'role',
  'rowspan',
  'scope',
  'src',
  'start',
  'style',
  'target',
  'title',
  'valign',
  'value',
  'width',
]);

function decodeBasicHtmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);?/g, (_m, dec: string) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&colon;/gi, ':')
    .replace(/&tab;/gi, '\t')
    .replace(/&newline;/gi, '\n')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, '&');
}

function stripControlCharsAndSpaces(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f)) continue;
    out += input[i];
  }
  return out;
}

function isSafeStatusHtmlUrl(attrName: string, rawVal: string): boolean {
  const decoded = stripControlCharsAndSpaces(decodeBasicHtmlEntities(rawVal)).trim();
  if (!decoded) return false;
  const lower = decoded.toLowerCase();
  if (lower.startsWith('#') || (lower.startsWith('/') && !lower.startsWith('//'))) {
    return true;
  }
  if (lower.startsWith('https:') || lower.startsWith('http:')) {
    return true;
  }
  if (attrName === 'href' && lower.startsWith('mailto:')) {
    return true;
  }
  if (attrName === 'src' && /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=]+$/i.test(lower)) {
    return true;
  }
  return false;
}

function sanitizeInlineStatusStyle(rawStyle: string): string {
  const decoded = decodeBasicHtmlEntities(rawStyle);
  return decoded
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/-moz-binding\s*:[^;]*/gi, '')
    .replace(/behavior\s*:[^;]*/gi, '')
    .replace(/url\s*\(([^)]*)\)/gi, (fullMatch, rawInner: string) => {
      const inner = rawInner.trim().replace(/^(['"])([\s\S]*)\1$/, '$2').trim();
      const compact = stripControlCharsAndSpaces(inner);
      const lower = compact.toLowerCase();
      if (!compact) return 'none';
      if (lower.startsWith('https://') || lower.startsWith('http://')) {
        return fullMatch;
      }
      if (/^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=]+$/i.test(compact)) {
        return fullMatch;
      }
      // Allow safe local relative paths such as '/assets/...' or './assets/...'
      // while blocking protocol-relative '//', '/\\', backslashes, and '..' traversal.
      if (
        ((compact.startsWith('/') && !compact.startsWith('//') && !compact.startsWith('/\\')) ||
          compact.startsWith('./')) &&
        !compact.includes('\\') &&
        !/(?:^|\/)\.\.(?:\/|$)/.test(compact)
      ) {
        return fullMatch;
      }
      return 'none';
    })
    .replace(/(?:javascript|vbscript)\s*:[^;]*/gi, '')
    .replace(/position\s*:\s*fixed\b/gi, 'position: relative')
    .replace(/min-height\s*:\s*\d+(?:\.\d+)?(?:d|s|l)?vh\b/gi, 'min-height: 0')
    .replace(/\bheight\s*:\s*100(?:d|s|l)?vh\b/gi, 'height: auto')
    .trim();
}

function escapeStatusAttrValue(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function parseAndSanitizeHtmlAttributes(tagName: string, rawAttrStr: string): string {
  const attrs: Array<[string, string | null]> = [];
  let i = 0;
  const len = rawAttrStr.length;
  while (i < len) {
    // Skip whitespace AND stray '/' delimiters (blocks <img/src=x/onerror=...>)
    while (i < len && (/[\s/]/.test(rawAttrStr[i]) || rawAttrStr[i] === '\0')) i += 1;
    if (i >= len) break;
    const nameStart = i;
    while (i < len && !/[\s=/<>'"`]/.test(rawAttrStr[i])) i += 1;
    const attrName = rawAttrStr.slice(nameStart, i).toLowerCase().trim();
    if (!attrName) {
      i += 1;
      continue;
    }
    while (i < len && /\s/.test(rawAttrStr[i])) i += 1;
    let attrVal: string | null = null;
    if (i < len && rawAttrStr[i] === '=') {
      i += 1;
      while (i < len && /\s/.test(rawAttrStr[i])) i += 1;
      if (i < len && (rawAttrStr[i] === '"' || rawAttrStr[i] === "'")) {
        const quote = rawAttrStr[i];
        i += 1;
        const valStart = i;
        while (i < len && rawAttrStr[i] !== quote) i += 1;
        attrVal = rawAttrStr.slice(valStart, i);
        if (i < len && rawAttrStr[i] === quote) i += 1;
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(rawAttrStr[i])) {
          // Stop unquoted attribute at '/' ONLY if followed by another attribute (e.g. src=x/onerror=1)
          if (rawAttrStr[i] === '/' && /[a-z]/i.test(rawAttrStr[i + 1] || '')) {
            const rest = rawAttrStr.slice(i + 1);
            if (/^on[a-z0-9_-]*\s*=/i.test(rest) || /^[a-z][a-z0-9_-]*\s*=/i.test(rest)) {
              break;
            }
          }
          i += 1;
        }
        attrVal = rawAttrStr.slice(valStart, i);
      }
    }

    // Strict whitelist: drop all event handlers (on*) and unknown attributes
    if (attrName.startsWith('on')) continue;
    const isSafeDataAttr =
      attrName.startsWith('data-') &&
      /^data-[a-z0-9_-]{1,40}$/.test(attrName);
    if (!isSafeDataAttr && !STATUS_HTML_ALLOWED_ATTRS.has(attrName)) continue;

    if (STATUS_HTML_URL_ATTRS.has(attrName)) {
      if (!attrVal || !isSafeStatusHtmlUrl(attrName, attrVal)) continue;
      attrs.push([attrName, decodeBasicHtmlEntities(attrVal).trim()]);
      continue;
    }
    if (attrName === 'style') {
      const cleanStyle = sanitizeInlineStatusStyle(attrVal || '');
      if (cleanStyle) attrs.push(['style', cleanStyle]);
      continue;
    }
    if (attrName === 'target') {
      const cleanTarget = (attrVal || '').trim().toLowerCase();
      if (cleanTarget === '_blank' || cleanTarget === '_self') {
        attrs.push(['target', cleanTarget]);
      }
      continue;
    }
    attrs.push([attrName, attrVal]);
  }

  if (tagName === 'a' && attrs.some(([k]) => k === 'target') && !attrs.some(([k]) => k === 'rel')) {
    attrs.push(['rel', 'noopener noreferrer']);
  }

  if (attrs.length === 0) return '';
  return (
    ' ' +
    attrs
      .map(([k, v]) => (v === null ? k : `${k}="${escapeStatusAttrValue(v)}"`))
      .join(' ')
  );
}

function sanitizeStatusHtmlTokens(rawHtml: string): string {
  let out = '';
  let i = 0;
  const len = rawHtml.length;
  while (i < len) {
    const lt = rawHtml.indexOf('<', i);
    if (lt < 0) {
      out += rawHtml.slice(i);
      break;
    }
    out += rawHtml.slice(i, lt);

    // HTML comments <!-- ... -->
    if (rawHtml.startsWith('<!--', lt)) {
      const endComment = rawHtml.indexOf('-->', lt + 4);
      i = endComment >= 0 ? endComment + 3 : len;
      continue;
    }

    // Find end of tag respecting quoted attribute values
    let j = lt + 1;
    let quote: '"' | "'" | '' = '';
    while (j < len) {
      const ch = rawHtml[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j += 1;
    }
    if (j >= len) {
      // Unclosed '<': emit escaped literal text
      out += '&lt;' + rawHtml.slice(lt + 1);
      break;
    }

    const inner = rawHtml.slice(lt + 1, j);
    const nextPos = j + 1;
    const tagMatch = inner.match(/^(\/?)\s*([a-zA-Z][a-zA-Z0-9:-]*)(.*)$/s);
    if (!tagMatch) {
      out += '&lt;' + inner + '&gt;';
      i = nextPos;
      continue;
    }

    const isClosing = tagMatch[1] === '/';
    const tagName = tagMatch[2].toLowerCase();
    const restAttrs = tagMatch[3] || '';

    if (!isClosing && STATUS_HTML_DROP_WITH_CONTENT_TAGS.has(tagName)) {
      // Skip until matching closing tag (supports </script >, </svg/> etc.)
      const closeRe = new RegExp(`<\\s*/\\s*${tagName}(?:[\\s/>]|$)`, 'gi');
      closeRe.lastIndex = nextPos;
      const cm = closeRe.exec(rawHtml);
      if (cm) {
        const closeEnd = rawHtml.indexOf('>', cm.index);
        i = closeEnd >= 0 ? closeEnd + 1 : len;
      } else {
        i = nextPos;
      }
      continue;
    }

    if (!STATUS_HTML_ALLOWED_TAGS.has(tagName)) {
      i = nextPos;
      continue;
    }

    if (isClosing) {
      if (!STATUS_HTML_VOID_TAGS.has(tagName)) {
        out += `</${tagName}>`;
      }
      i = nextPos;
      continue;
    }

    const selfClose = /\/\s*$/.test(restAttrs.trimEnd());
    const cleanAttrSrc = selfClose ? restAttrs.trimEnd().slice(0, -1) : restAttrs;
    const safeAttrs = parseAndSanitizeHtmlAttributes(tagName, cleanAttrSrc);
    out += `<${tagName}${safeAttrs}${selfClose && STATUS_HTML_VOID_TAGS.has(tagName) ? ' /' : ''}>`;
    i = nextPos;
  }
  return out;
}

export function sanitizeLightweightStatusHtml(rawHtml: string): {
  html: string;
  styleCss: string;
  title?: string;
} {
  if (!rawHtml) return { html: '', styleCss: '' };
  const styles: string[] = [];
  // Extract <style> blocks including slash-separated attributes (<style/type="text/css">)
  const htmlWithoutStyles = rawHtml.replace(
    /<\s*style(?:[\s/][^>]*)?>([\s\S]*?)<\s*\/\s*style\s*>/gi,
    (_m, css: string) => {
      styles.push(css);
      return '';
    }
  );

  const sanitized = sanitizeStatusHtmlTokens(htmlWithoutStyles);

  const titleMatch = sanitized.match(
    /<(?:h[1-5]|summary|caption|div[^>]*class=["'][^"']*(?:title|header)[^"']*["'])[^>]*>([\s\S]{1,80}?)<\/(?:h[1-5]|summary|caption|div)>/i
  );
  const title = titleMatch
    ? titleMatch[1].replace(/<[^>]+>/g, '').trim() || undefined
    : undefined;

  return {
    html: sanitized.trim(),
    styleCss: styles.map((s) => sanitizeScopedStatusCss(s)).filter(Boolean).join('\n'),
    title,
  };
}

function splitMarkdownTableRow(rowLine: string): string[] {
  let trimmed = rowLine.trim();
  if (trimmed.startsWith('|')) {
    trimmed = trimmed.slice(1);
  }
  // Strip trailing pipe only when it is NOT escaped as \|
  if (trimmed.endsWith('|')) {
    let bsCount = 0;
    for (let k = trimmed.length - 2; k >= 0 && trimmed[k] === '\\'; k -= 1) {
      bsCount += 1;
    }
    if (bsCount % 2 === 0) {
      trimmed = trimmed.slice(0, -1);
    }
  }
  const cells: string[] = [];
  let cur = '';
  let inCodeTicks = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      cur += '|';
      i += 1;
      continue;
    }
    if (ch === '`') {
      let run = 1;
      while (i + run < trimmed.length && trimmed[i + run] === '`') {
        run += 1;
      }
      if (inCodeTicks === 0) {
        inCodeTicks = run;
      } else if (inCodeTicks === run) {
        inCodeTicks = 0;
      }
      cur += '`'.repeat(run);
      i += run - 1;
      continue;
    }
    if (ch === '|' && inCodeTicks === 0) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function parseCodeFenceOpen(line: string): { fenceChar: '`' | '~'; fenceLen: number; lang: string } | null {
  const m = line.match(/^\s*(`{3,}|~{3,})[ \t]*(.*)$/);
  if (!m) return null;
  const fence = m[1];
  const fenceChar = fence[0] as '`' | '~';
  const info = (m[2] || '').trim();
  // CommonMark: backtick fence info string cannot contain backticks (prevents matching inline ```code```)
  if (fenceChar === '`' && info.includes('`')) return null;
  const langMatch = info.match(/^([a-zA-Z0-9_.#+-]+)/);
  const lang = langMatch ? langMatch[1] : '';
  return { fenceChar, fenceLen: fence.length, lang };
}

function isCodeFenceClose(line: string, fenceChar: '`' | '~', fenceLen: number): boolean {
  const trimmed = line.trim();
  if (trimmed.length < fenceLen) return false;
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] !== fenceChar) return false;
  }
  return true;
}

function computeListIndentLevel(line: string): number {
  const m = line.match(/^([ \t]*)/);
  if (!m) return 0;
  let spaces = 0;
  for (let i = 0; i < m[1].length; i += 1) {
    spaces += m[1][i] === '\t' ? 2 : 1;
  }
  return Math.min(6, Math.floor(spaces / 2));
}

function parseChecklistItem(rawText: string): { text: string; checked?: boolean } {
  const m = rawText.match(/^\[([ xX])\](?:\s+(.*)|$)/);
  if (!m) return { text: rawText };
  return {
    checked: m[1].toLowerCase() === 'x',
    text: (m[2] || '').trim(),
  };
}

function parseTableAlignRow(sepLine: string): Array<'left' | 'center' | 'right'> | null {
  const trimmed = sepLine.trim();
  if (!trimmed.includes('|') && !trimmed.includes('-')) return null;
  const cells = splitMarkdownTableRow(trimmed);
  if (cells.length === 0) return null;
  const alignments: Array<'left' | 'center' | 'right'> = [];
  for (const c of cells) {
    if (!/^:?-{2,}:?$/.test(c)) return null;
    if (c.startsWith(':') && c.endsWith(':')) alignments.push('center');
    else if (c.endsWith(':')) alignments.push('right');
    else alignments.push('left');
  }
  return alignments;
}

function isStructuralHtmlOpenLine(line: string): boolean {
  return /^\s*(?:<style\b|<div\b|<section\b|<article\b|<table\b|<aside\b|<header\b)/i.test(line);
}

function hasOnlyStyleMarkup(raw: string): boolean {
  const stripped = raw
    .replace(/<\s*style(?:[\s/][^>]*)?>[\s\S]*?<\s*\/\s*style\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  return stripped.length === 0;
}

export function parseMarkdownBlocks(input: string): MarkdownBlock[] {
  const normalized = (input || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // 1. Fenced code block (``` / ```` / ~~~ / ~~~~, with ., #, +, - in language & optional info string)
    const fenceOpen = parseCodeFenceOpen(line);
    if (fenceOpen) {
      const { fenceChar, fenceLen, lang } = fenceOpen;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !isCodeFenceClose(lines[i], fenceChar, fenceLen)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && isCodeFenceClose(lines[i], fenceChar, fenceLen)) {
        i += 1;
      }
      blocks.push({ kind: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // 1.5 Collapsible <details><summary>...</summary>...</details>
    if (/^\s*<details\b/i.test(line)) {
      const openTagMatch = line.match(/^\s*<details\b([^>]*)>/i);
      const defaultOpen = Boolean(openTagMatch && /\bopen\b/i.test(openTagMatch[1] || ''));
      const rawLines: string[] = [line];
      let depth = (line.match(/<details\b/gi) || []).length - (line.match(/<\/details\s*>/gi) || []).length;
      i += 1;
      while (i < lines.length && depth > 0) {
        const cur = lines[i];
        rawLines.push(cur);
        depth += (cur.match(/<details\b/gi) || []).length - (cur.match(/<\/details\s*>/gi) || []).length;
        i += 1;
      }
      const joined = rawLines.join('\n');
      const inner = joined
        .replace(/^\s*<details\b[^>]*>/i, '')
        .replace(/<\/details\s*>\s*$/i, '');
      const summaryMatch = inner.match(/<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i);
      const summary = summaryMatch
        ? summaryMatch[1].replace(/<[^>]+>/g, '').trim() || '상태창 보기'
        : '상태창 보기';
      const body = summaryMatch
        ? inner.replace(summaryMatch[0], '').trim()
        : inner.trim();
      blocks.push({ kind: 'details', summary, body, defaultOpen });
      continue;
    }

    // 1.6 Lightweight HTML/CSS status window card (<style>, <div>, <section>, <table>, ...)
    if (isStructuralHtmlOpenLine(line)) {
      const startLine = i;
      const htmlLines: string[] = [];
      let depth = 0;
      let sawClose = false;
      const tagOpenRe = /<(div|section|article|table|aside|header|style)\b[^>]*>/gi;
      const tagCloseRe = /<\/(div|section|article|table|aside|header|style)\s*>/gi;
      while (i < lines.length) {
        const cur = lines[i];
        const opens = (cur.match(tagOpenRe) || []).length;
        const closes = (cur.match(tagCloseRe) || []).length;
        const selfCloses = (cur.match(/<(div|section|article|table|aside|header|style)\b[^>]*\/>/gi) || []).length;
        depth += opens - selfCloses - closes;
        htmlLines.push(cur);
        i += 1;
        if (closes > 0) sawClose = true;
        if (depth <= 0 && (sawClose || selfCloses > 0)) {
          // Keep consecutive <style>...</style> blocks merged with the immediately following
          // HTML status block (<div>, <section>, <table>, etc.) so styles apply in one card.
          if (hasOnlyStyleMarkup(htmlLines.join('\n'))) {
            let look = i;
            while (look < lines.length && !lines[look].trim()) look += 1;
            if (look < lines.length && isStructuralHtmlOpenLine(lines[look])) {
              i = look;
              depth = 0;
              sawClose = false;
              continue;
            }
          }
          break;
        }
        if (!cur.trim() && depth <= 0) break;
      }
      const rawHtml = htmlLines.join('\n');
      const sanitized = sanitizeLightweightStatusHtml(rawHtml);
      if (sanitized.html || sanitized.styleCss) {
        const prevBlock = blocks[blocks.length - 1];
        if (prevBlock && prevBlock.kind === 'statusHtml' && !prevBlock.html && prevBlock.styleCss) {
          prevBlock.html = sanitized.html;
          prevBlock.styleCss = [prevBlock.styleCss, sanitized.styleCss].filter(Boolean).join('\n') || undefined;
          prevBlock.title = sanitized.title || prevBlock.title;
        } else if (prevBlock && prevBlock.kind === 'statusHtml' && !sanitized.html && sanitized.styleCss) {
          prevBlock.styleCss = [prevBlock.styleCss, sanitized.styleCss].filter(Boolean).join('\n') || undefined;
        } else {
          blocks.push({
            kind: 'statusHtml',
            html: sanitized.html,
            styleCss: sanitized.styleCss || undefined,
            title: sanitized.title,
          });
        }
        continue;
      }
      i = startLine + 1;
      continue;
    }

    // 2. GFM Markdown table
    if (line.includes('|') && i + 1 < lines.length) {
      const alignments = parseTableAlignRow(lines[i + 1]);
      if (alignments) {
        const headers = splitMarkdownTableRow(line);
        if (headers.length >= 1 && headers.some((h) => h.length > 0)) {
          i += 2;
          const rows: string[][] = [];
          while (i < lines.length && lines[i].trim() && lines[i].includes('|') && !parseCodeFenceOpen(lines[i])) {
            rows.push(splitMarkdownTableRow(lines[i]));
            i += 1;
          }
          blocks.push({ kind: 'table', headers, alignments, rows });
          continue;
        }
      }
    }

    // 3. Horizontal rule
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      blocks.push({ kind: 'hr' });
      i += 1;
      continue;
    }

    // 4. Heading (# .. ######)
    const headingMatch = line.match(/^\s*(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        kind: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // 5. Blockquote (> ...)
    if (/^\s*>\s?/.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push({ kind: 'blockquote', lines: qLines });
      continue;
    }

    // 6. Unordered list (- / * / + ) with preserved nested indent & checklist (- [ ] / - [x])
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      const entries: MarkdownListItem[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const indent = computeListIndentLevel(lines[i]);
        const rawItem = lines[i].replace(/^\s*[-*+]\s+/, '');
        const parsedCheck = parseChecklistItem(rawItem);
        items.push(parsedCheck.text);
        entries.push({
          text: parsedCheck.text,
          indent,
          ...(parsedCheck.checked !== undefined ? { checked: parsedCheck.checked } : {}),
        });
        i += 1;
      }
      blocks.push({ kind: 'ul', items, entries });
      continue;
    }

    // 7. Ordered list (1. ...) with preserved nested indent & optional checklist
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      const entries: MarkdownListItem[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const indent = computeListIndentLevel(lines[i]);
        const markerMatch = lines[i].match(/^\s*(\d+\.)\s+(.*)$/);
        const marker = markerMatch ? markerMatch[1] : undefined;
        const rawItem = markerMatch ? markerMatch[2] : lines[i].replace(/^\s*\d+\.\s+/, '');
        const parsedCheck = parseChecklistItem(rawItem);
        items.push(parsedCheck.text);
        entries.push({
          text: parsedCheck.text,
          indent,
          ...(marker ? { marker } : {}),
          ...(parsedCheck.checked !== undefined ? { checked: parsedCheck.checked } : {}),
        });
        i += 1;
      }
      blocks.push({ kind: 'ol', items, entries });
      continue;
    }

    // Skip blank separator lines between blocks
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 8. Paragraph lines (collect until blank line or next block marker)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !parseCodeFenceOpen(lines[i]) &&
      !/^\s*<details\b/i.test(lines[i]) &&
      !isStructuralHtmlOpenLine(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && parseTableAlignRow(lines[i + 1])) &&
      !/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(lines[i]) &&
      !/^\s*(#{1,6})\s+/.test(lines[i]) &&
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

/**
 * Formats a raw model identifier for compact message header display.
 * Strips directory paths (Windows or POSIX) and trailing `.gguf` extension
 * while preserving ordinary API model IDs (including `provider/model` IDs).
 */
export function formatDisplayModelName(rawModel?: string): string {
  const trimmed = (rawModel ?? '').trim();
  if (!trimmed) return '';

  const isWindowsPath = trimmed.includes('\\') || /^[A-Za-z]:\//.test(trimmed);
  const isPosixPath = /^(?:\/|\.\.?\/|~\/)/.test(trimmed);
  const hasGgufExt = /\.gguf$/i.test(trimmed);

  let display = trimmed;
  if (isWindowsPath || isPosixPath || (hasGgufExt && trimmed.includes('/'))) {
    const normalized = trimmed.replace(/[\\/]+$/, '');
    const segments = normalized.split(/[\\/]/).filter(Boolean);
    display = segments.length > 0 ? segments[segments.length - 1] : trimmed;
  }

  if (/\.gguf$/i.test(display)) {
    const stripped = display.replace(/\.gguf$/i, '').trim();
    if (stripped) display = stripped;
  }

  return display;
}
