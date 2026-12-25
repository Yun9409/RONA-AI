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
  boldColor: '#F8FAFC',
};

const RISU_CLASSIC_LIGHT: ChatColorPalette = {
  plainColor: '',
  asteriskColor: '#475569',
  asteriskItalic: true,
  doubleQuoteColor: '#0369A1',
  singleQuoteColor: '#B45309',
  boldColor: '#0F172A',
};

const RISU_MONO_DARK: ChatColorPalette = {
  plainColor: '#D4D8E2',
  asteriskColor: '#94A3B8',
  asteriskItalic: true,
  doubleQuoteColor: '#F8FAFC',
  singleQuoteColor: '#C4B5FD',
  boldColor: '#FFFFFF',
};

const RISU_MONO_LIGHT: ChatColorPalette = {
  plainColor: '#334155',
  asteriskColor: '#64748B',
  asteriskItalic: true,
  doubleQuoteColor: '#0F172A',
  singleQuoteColor: '#6D28D9',
  boldColor: '#020617',
};

const RISU_WARM_DARK: ChatColorPalette = {
  plainColor: '#E7E0D6',
  asteriskColor: '#A89F91',
  asteriskItalic: true,
  doubleQuoteColor: '#FDA4AF',
  singleQuoteColor: '#FDE68A',
  boldColor: '#FFF7ED',
};

const RISU_WARM_LIGHT: ChatColorPalette = {
  plainColor: '#292524',
  asteriskColor: '#57534E',
  asteriskItalic: true,
  doubleQuoteColor: '#BE123C',
  singleQuoteColor: '#92400E',
  boldColor: '#1C1917',
};

const RISU_CLEAR_DARK: ChatColorPalette = {
  plainColor: '#E2E8F0',
  asteriskColor: '#94A3B8',
  asteriskItalic: true,
  doubleQuoteColor: '#38BDF8',
  singleQuoteColor: '#FBBF24',
  boldColor: '#F8FAFC',
};

const RISU_CLEAR_LIGHT: ChatColorPalette = {
  plainColor: '#1E293B',
  asteriskColor: '#475569',
  asteriskItalic: true,
  doubleQuoteColor: '#0284C7',
  singleQuoteColor: '#B45309',
  boldColor: '#0F172A',
};

export const DEFAULT_CHAT_TEXT_COLORS: ChatTextColorSettings = {
  enabled: true,
  presetId: 'risu_classic',
  ...RISU_CLASSIC_DARK,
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

export interface ResolvedChatColors {
  presetId: ChatColorPresetId;
  bgHex: string;
  plainColor?: string;
  asteriskColor: string;
  asteriskItalic: boolean;
  doubleQuoteColor: string;
  singleQuoteColor: string;
  boldColor?: string;
}

export function resolveChatColorsForTheme(
  cfgInput: ChatTextColorSettings | undefined,
  isLight: boolean,
  isUserBubble = false
): ResolvedChatColors {
  const cfg = cfgInput || DEFAULT_CHAT_TEXT_COLORS;
  const presetId = inferChatColorPresetId(cfg);
  const bgHex = isLight
    ? isUserBubble
      ? '#DBEAFE'
      : '#F8FAFC'
    : isUserBubble
      ? '#1E3A5F'
      : '#161B26';

  const preset =
    presetId !== 'custom'
      ? CHAT_COLOR_PRESETS.find((p) => p.id === presetId) || null
      : null;

  const basePalette: ChatColorPalette = preset
    ? isLight
      ? preset.lightColors
      : preset.darkColors
    : {
        plainColor: cfg.plainColor || '',
        asteriskColor: cfg.asteriskColor || (isLight ? '#475569' : '#94A3B8'),
        asteriskItalic: cfg.asteriskItalic,
        doubleQuoteColor: cfg.doubleQuoteColor || (isLight ? '#0369A1' : '#7DD3FC'),
        singleQuoteColor: cfg.singleQuoteColor || (isLight ? '#B45309' : '#FCD34D'),
        boldColor: cfg.boldColor || '',
      };

  const fixColor = (raw: string | undefined): string | undefined => {
    const trimmed = (raw || '').trim();
    if (!trimmed) return undefined;
    return ensureReadableHexForTheme(trimmed, bgHex, 4.5);
  };

  return {
    presetId,
    bgHex,
    plainColor: fixColor(basePalette.plainColor),
    asteriskColor:
      fixColor(basePalette.asteriskColor) ||
      ensureReadableHexForTheme(isLight ? '#475569' : '#94A3B8', bgHex, 4.5),
    asteriskItalic: cfg.asteriskItalic,
    doubleQuoteColor:
      fixColor(basePalette.doubleQuoteColor) ||
      ensureReadableHexForTheme(isLight ? '#0369A1' : '#7DD3FC', bgHex, 4.5),
    singleQuoteColor:
      fixColor(basePalette.singleQuoteColor) ||
      ensureReadableHexForTheme(isLight ? '#B45309' : '#FCD34D', bgHex, 4.5),
    boldColor: fixColor(basePalette.boldColor),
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
        const found = input.indexOf('__', i + 2);
        if (found > i + 2 && !isWs(input[found - 1]) && !input.slice(i + 2, found).includes('\n\n')) {
          end = found;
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

export type MarkdownBlock =
  | { kind: 'code'; lang: string; code: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'blockquote'; lines: string[] }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }
  | { kind: 'hr' }
  | { kind: 'paragraph'; text: string };

export function parseMarkdownBlocks(input: string): MarkdownBlock[] {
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
