import {
  clampEmotionIntensity,
  getEmotionDefinition,
  normalizeEmotionKey,
  stripEmotionTags,
} from './emotionEngine';
import { normalizeKoreanTextForLocalTts } from './koreanSpeechNormalizer';

export interface ProsodySegment {
  text: string;
  /** Natural breathing silence padding after this segment (0 or 200..450ms) */
  pauseAfterMs: number;
  boundaryKind: 'none' | 'ellipsis' | 'dash' | 'punct_shift';
}

export interface EmotionVoiceModulation {
  emotionKey: string;
  intensity: number;
  /** Safe speed adjusted within ±5~10% of baseSpeed (clamped 0.5..2.0) */
  speed: number;
  /** Safe pitch adjusted within ±5~10% of basePitch (clamped 0.5..2.0) */
  pitch: number;
  /** Multiplicative speed scale (1 + speedDeltaRatio) */
  speedScale: number;
  /** Multiplicative pitch scale (1 + pitchDeltaRatio) */
  pitchScale: number;
  /** Percentage delta applied to speed (-0.10..+0.10) */
  speedDeltaRatio: number;
  /** Percentage delta applied to pitch (-0.10..+0.10) */
  pitchDeltaRatio: number;
  /** ElevenLabs dynamic voice_settings tuning */
  elevenLabs: {
    stability: number;
    style: number;
    similarityBoost: number;
    speed: number;
  };
  /** Base silence multiplier for prosody pauses (keeps final pause in 200..450ms) */
  pauseScale: number;
}

interface RawVoiceProfile {
  /** Signed ratio at intensity=1.0, strictly within [-0.10, +0.10] */
  speedDelta: number;
  /** Signed ratio at intensity=1.0, strictly within [-0.10, +0.10] */
  pitchDelta: number;
  stability: number;
  style: number;
  pauseScale: number;
}

const VOICE_PROFILES: Record<string, RawVoiceProfile> = {
  neutral: { speedDelta: 0.0, pitchDelta: 0.0, stability: 0.56, style: 0.16, pauseScale: 1.0 },
  happy: { speedDelta: 0.06, pitchDelta: 0.05, stability: 0.44, style: 0.44, pauseScale: 0.9 },
  laugh: { speedDelta: 0.09, pitchDelta: 0.08, stability: 0.36, style: 0.58, pauseScale: 0.85 },
  surprised: { speedDelta: 0.08, pitchDelta: 0.09, stability: 0.36, style: 0.55, pauseScale: 0.88 },
  teasing: { speedDelta: 0.05, pitchDelta: 0.06, stability: 0.42, style: 0.48, pauseScale: 0.94 },
  shy: { speedDelta: -0.06, pitchDelta: 0.03, stability: 0.48, style: 0.36, pauseScale: 1.12 },
  love: { speedDelta: -0.05, pitchDelta: 0.03, stability: 0.48, style: 0.42, pauseScale: 1.1 },
  sad: { speedDelta: -0.08, pitchDelta: -0.06, stability: 0.42, style: 0.48, pauseScale: 1.18 },
  angry: { speedDelta: 0.06, pitchDelta: -0.04, stability: 0.35, style: 0.6, pauseScale: 0.88 },
  contempt: { speedDelta: -0.06, pitchDelta: -0.07, stability: 0.7, style: 0.28, pauseScale: 1.08 },
  serious: { speedDelta: -0.05, pitchDelta: -0.05, stability: 0.68, style: 0.24, pauseScale: 1.06 },
  fear: { speedDelta: 0.05, pitchDelta: 0.06, stability: 0.38, style: 0.5, pauseScale: 0.95 },
  sleepy: { speedDelta: -0.09, pitchDelta: -0.07, stability: 0.6, style: 0.28, pauseScale: 1.2 },
  // Sensitive 7 emotions
  seductive: { speedDelta: -0.08, pitchDelta: -0.06, stability: 0.52, style: 0.48, pauseScale: 1.2 },
  flirty: { speedDelta: -0.04, pitchDelta: 0.04, stability: 0.44, style: 0.5, pauseScale: 1.05 },
  flustered: { speedDelta: 0.05, pitchDelta: 0.05, stability: 0.38, style: 0.52, pauseScale: 1.05 },
  mesmerized: { speedDelta: -0.08, pitchDelta: -0.04, stability: 0.54, style: 0.44, pauseScale: 1.18 },
  pleading: { speedDelta: -0.05, pitchDelta: 0.05, stability: 0.4, style: 0.54, pauseScale: 1.12 },
  intimate: { speedDelta: -0.09, pitchDelta: -0.05, stability: 0.56, style: 0.44, pauseScale: 1.22 },
  afterglow: { speedDelta: -0.1, pitchDelta: -0.06, stability: 0.62, style: 0.34, pauseScale: 1.24 },
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * Computes emotion-aware dynamic voice speed/pitch modulation strictly within
 * safe ±10% of the user's baseline settings, plus ElevenLabs stability/style parameters.
 */
export function resolveEmotionVoiceModulation(params: {
  emotionKey?: string | null;
  intensity?: number | null;
  baseSpeed?: number | null;
  basePitch?: number | null;
  elevenLabsModelId?: string | null;
  similarityBoost?: number | null;
  baseSimilarityBoost?: number | null;
}): EmotionVoiceModulation {
  const normKey = normalizeEmotionKey(params.emotionKey);
  const intensity = clampEmotionIntensity(params.intensity, 0.72);
  const baseSpeed =
    typeof params.baseSpeed === 'number' && Number.isFinite(params.baseSpeed)
      ? clamp(params.baseSpeed, 0.5, 2.0)
      : 1.0;
  const basePitch =
    typeof params.basePitch === 'number' && Number.isFinite(params.basePitch)
      ? clamp(params.basePitch, 0.5, 2.0)
      : 1.0;

  let profile = VOICE_PROFILES[normKey];
  if (!profile) {
    const def = getEmotionDefinition(normKey);
    const parent = def.fallbackChain.find((fb) => Boolean(VOICE_PROFILES[fb])) || 'neutral';
    profile = VOICE_PROFILES[parent] || VOICE_PROFILES.neutral;
  }

  // Smooth scaling by intensity (minimum 0.55 weight so moderate emotions are clearly audible)
  const scale = normKey === 'neutral' ? 0 : 0.55 + 0.45 * intensity;
  const speedDeltaRatio = clamp(profile.speedDelta * scale, -0.1, 0.1);
  const pitchDeltaRatio = clamp(profile.pitchDelta * scale, -0.1, 0.1);
  const speedScale = round3(1 + speedDeltaRatio);
  const pitchScale = round3(1 + pitchDeltaRatio);

  const speed = round3(clamp(baseSpeed * speedScale, 0.5, 2.0));
  const pitch = round3(clamp(basePitch * pitchScale, 0.5, 2.0));

  const neutralStab = VOICE_PROFILES.neutral.stability;
  const neutralStyle = VOICE_PROFILES.neutral.style;
  const rawStability = round3(
    clamp(neutralStab + (profile.stability - neutralStab) * scale, 0.28, 0.82)
  );
  const normalizedElModel = String(params.elevenLabsModelId || '').trim().toLowerCase();
  const isElevenLabsV3 = normalizedElModel.startsWith('eleven_v3');
  const stability = isElevenLabsV3
    ? Math.round(clamp(rawStability, 0, 1) * 2) / 2
    : rawStability;
  const style = round3(
    clamp(neutralStyle + (profile.style - neutralStyle) * scale, 0.05, 0.72)
  );
  const configuredSimilarity =
    typeof params.similarityBoost === 'number' && Number.isFinite(params.similarityBoost)
      ? round3(clamp(params.similarityBoost, 0, 1))
      : typeof params.baseSimilarityBoost === 'number' && Number.isFinite(params.baseSimilarityBoost)
        ? round3(clamp(params.baseSimilarityBoost, 0, 1))
        : 0.78;

  // ElevenLabs API accepts speed in [0.7, 1.2]
  const elevenLabsSpeed = round3(clamp(speed, 0.7, 1.2));

  return {
    emotionKey: normKey,
    intensity,
    speed,
    pitch,
    speedScale,
    pitchScale,
    speedDeltaRatio: round3(speedDeltaRatio),
    pitchDeltaRatio: round3(pitchDeltaRatio),
    elevenLabs: {
      stability,
      style,
      similarityBoost: configuredSimilarity,
      speed: elevenLabsSpeed,
    },
    pauseScale: profile.pauseScale,
  };
}

function hasRealSpeechChars(text: string): boolean {
  return /[가-힣a-zA-Z0-9]/.test(text);
}

/**
 * Splits speakable text at natural prosody breathing boundaries (`...`, `…`, `—`, `--`).
 * Neural single-pass TTS engines handle `!`/`?` intonation natively, so `splitOnPunctShift`
 * defaults to `false` to prevent multi-second re-synthesis gaps after `!`/`?`.
 * Even when `splitOnPunctShift` is enabled, short clauses under `minPunctShiftChars`
 * (default 25 speakable chars) are merged with the following clause.
 */
export function splitTextWithProsodyPauses(
  rawText: string,
  options:
    | number
    | {
        pauseScale?: number;
        maxSegmentChars?: number;
        splitOnPunctShift?: boolean;
        splitOnEllipsis?: boolean;
        minPunctShiftChars?: number;
        skipSplitWithinChars?: number;
      } = {}
): ProsodySegment[] {
  const opts = typeof options === 'number' ? { pauseScale: options } : options;
  const cleaned = stripEmotionTags(rawText).replace(/\s+/g, ' ').trim();
  if (!cleaned || !hasRealSpeechChars(cleaned)) return [];

  const splitOnEllipsis = opts.splitOnEllipsis !== false;
  const effectiveSkipLimit =
    typeof opts.skipSplitWithinChars === 'number' &&
    Number.isFinite(opts.skipSplitWithinChars) &&
    opts.skipSplitWithinChars > 0
      ? opts.skipSplitWithinChars
      : !splitOnEllipsis &&
          typeof opts.maxSegmentChars === 'number' &&
          Number.isFinite(opts.maxSegmentChars) &&
          opts.maxSegmentChars > 0
        ? opts.maxSegmentChars
        : 0;

  if (effectiveSkipLimit > 0 && !splitOnEllipsis && cleaned.length <= effectiveSkipLimit) {
    return [{ text: cleaned, pauseAfterMs: 0, boundaryKind: 'none' }];
  }
  if (
    typeof opts.skipSplitWithinChars === 'number' &&
    Number.isFinite(opts.skipSplitWithinChars) &&
    opts.skipSplitWithinChars > 0 &&
    cleaned.length <= opts.skipSplitWithinChars
  ) {
    return [{ text: cleaned, pauseAfterMs: 0, boundaryKind: 'none' }];
  }

  const pauseScale =
    typeof opts.pauseScale === 'number' && Number.isFinite(opts.pauseScale)
      ? clamp(opts.pauseScale, 0.8, 1.3)
      : 1.0;
  const splitOnPunctShift = opts.splitOnPunctShift === true;
  const minPunctShiftChars =
    typeof opts.minPunctShiftChars === 'number' && Number.isFinite(opts.minPunctShiftChars)
      ? Math.max(0, Math.round(opts.minPunctShiftChars))
      : 25;

  // Match prosody break points:
  // 1) Optional ellipsis (... or …) when splitOnEllipsis !== false
  // 2) Em-dash / double hyphen (— or --)
  // 3) Optional exclamation/question shift (! or ? followed by whitespace) when explicitly enabled
  const boundaryParts: string[] = [];
  if (splitOnEllipsis) boundaryParts.push('\\.{3,}', '…+');
  boundaryParts.push('—', '--');
  if (splitOnPunctShift) boundaryParts.push('[!?]+');
  const boundaryRe = new RegExp(`(${boundaryParts.join('|')})(?=\\s*[^\\s])`, 'g');

  const rawParts: Array<{ text: string; kind: ProsodySegment['boundaryKind']; basePause: number }> = [];
  let cursor = 0;
  let m: RegExpExecArray | null;

  while ((m = boundaryRe.exec(cleaned)) !== null) {
    const token = m[1];
    const tokenEnd = m.index + token.length;
    const isDash = token === '—' || token === '--';
    const isEllipsis = token.includes('…') || token.includes('...');
    const isPunctShift = !isDash && !isEllipsis;

    // For ! / ?, split only when followed by whitespace (avoid splitting mid-token)
    if (isPunctShift) {
      const nextChar = cleaned[tokenEnd] || '';
      if (nextChar && !/[\s"'”’)\]]/.test(nextChar)) {
        continue;
      }
    }

    // Keep terminal punctuation attached to the preceding clause (except standalone dashes)
    const sliceEnd = isDash ? m.index : tokenEnd;
    const piece = cleaned.slice(cursor, sliceEnd).trim();
    const rest = cleaned.slice(tokenEnd).trim();

    if (!piece || !hasRealSpeechChars(piece) || !rest || !hasRealSpeechChars(rest)) {
      continue;
    }

    // Avoid over-fragmenting very short 1-char interjections unless followed by ellipsis
    const speakableLen = piece.replace(/[^가-힣a-zA-Z0-9]/g, '').length;
    if (speakableLen < 2 && !isEllipsis) {
      continue;
    }
    // Keep short exclamation/question clauses (< minPunctShiftChars) merged with the next clause
    if (isPunctShift && speakableLen < minPunctShiftChars) {
      continue;
    }

    const basePause = isEllipsis ? 350 : isDash ? 300 : 240;
    const kind: ProsodySegment['boundaryKind'] = isEllipsis
      ? 'ellipsis'
      : isDash
        ? 'dash'
        : 'punct_shift';

    rawParts.push({ text: piece, kind, basePause });
    cursor = tokenEnd;
  }

  const tail = cleaned.slice(cursor).trim();
  if (tail && hasRealSpeechChars(tail)) {
    rawParts.push({ text: tail, kind: 'none', basePause: 0 });
  } else if (rawParts.length > 0) {
    rawParts[rawParts.length - 1].kind = 'none';
    rawParts[rawParts.length - 1].basePause = 0;
  }

  if (rawParts.length === 0) {
    return [{ text: cleaned, pauseAfterMs: 0, boundaryKind: 'none' }];
  }

  return rawParts.map((part, idx) => {
    const isLast = idx === rawParts.length - 1;
    const pauseAfterMs =
      isLast || part.basePause <= 0
        ? 0
        : Math.round(clamp(part.basePause * pauseScale, 200, 450));
    return {
      text: part.text,
      pauseAfterMs,
      boundaryKind: isLast ? 'none' : part.kind,
    };
  });
}

/**
 * 모바일 온디바이스 직접 재생 경로(ZONOS3-Mini 160자, Supertonic-3 200자)를 위한 세그먼트 빌더.
 * - 문장 전체 길이가 maxChunkChars 이하이면 말줄임표(... / …)나 대시에서 강제 분할하지 않고 단일 청크로 전달해
 *   조각 간 재합성 무음(10초 이상 멈춤)을 원천 차단합니다.
 * - maxChunkChars를 초과할 때만 자연스러운 문장/휴지 경계에서 청크 한도 내로 묶어 최소 횟수로 분할합니다.
 */
export function buildOnDeviceDirectTtsSegments(
  rawText: string,
  options: {
    maxChunkChars: number;
    pauseScale?: number;
    splitChunks?: (text: string, maxChars: number) => string[];
  }
): ProsodySegment[] {
  const cleaned = stripEmotionTags(rawText).replace(/\s+/g, ' ').trim();
  if (!cleaned || !hasRealSpeechChars(cleaned)) return [];
  const limit = Math.max(40, Math.round(options.maxChunkChars || 160));
  if (cleaned.length <= limit) {
    return [{ text: cleaned, pauseAfterMs: 0, boundaryKind: 'none' }];
  }

  const baseSegs = splitTextWithProsodyPauses(cleaned, {
    pauseScale: options.pauseScale,
    splitOnPunctShift: false,
    splitOnEllipsis: false,
    minPunctShiftChars: 25,
  });

  const fallbackSplitWithinLimit = (text: string, maxChars: number): string[] => {
    const out: string[] = [];
    let rest = text.trim();
    while (rest.length > maxChars) {
      const slice = rest.slice(0, maxChars);
      let cut = -1;
      for (const re of [/[.!?…]\s+/g, /,\s+/g, /\s+/g]) {
        let lastEnd = -1;
        let match: RegExpExecArray | null;
        while ((match = re.exec(slice)) !== null) {
          lastEnd = match.index + match[0].length;
        }
        if (lastEnd >= Math.floor(maxChars * 0.4)) {
          cut = lastEnd;
          break;
        }
      }
      if (cut <= 0) cut = maxChars;
      const head = rest.slice(0, cut).trim();
      if (head) out.push(head);
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
    return out;
  };

  const packed: ProsodySegment[] = [];
  const pushPiece = (seg: ProsodySegment) => {
    const subChunks =
      seg.text.length > limit
        ? options.splitChunks
          ? options.splitChunks(seg.text, limit)
          : fallbackSplitWithinLimit(seg.text, limit)
        : [seg.text];
    subChunks.forEach((chunkText, idx) => {
      const trimmed = chunkText.trim();
      if (!trimmed || !hasRealSpeechChars(trimmed)) return;
      const isLastSub = idx === subChunks.length - 1;
      const nextPause = isLastSub ? seg.pauseAfterMs : 0;
      const nextBoundary = isLastSub ? seg.boundaryKind : 'none';
      const prev = packed[packed.length - 1];
      if (prev && prev.text.length + 1 + trimmed.length <= limit) {
        prev.text = `${prev.text} ${trimmed}`;
        prev.pauseAfterMs = Math.max(prev.pauseAfterMs, nextPause);
        if (nextBoundary !== 'none') {
          prev.boundaryKind = nextBoundary;
        }
      } else {
        packed.push({
          text: trimmed,
          pauseAfterMs: nextPause,
          boundaryKind: nextBoundary,
        });
      }
    });
  };

  for (const seg of baseSegs) {
    pushPiece(seg);
  }
  if (packed.length > 0) {
    packed[packed.length - 1].pauseAfterMs = 0;
    packed[packed.length - 1].boundaryKind = 'none';
  }
  return packed.length > 0 ? packed : [{ text: cleaned, pauseAfterMs: 0, boundaryKind: 'none' }];
}

/**
 * 온디바이스 ZONOS3-Mini Phase A 문장 경계 보호 청크 플래너 (보호 엔진·정규화기 무변경 · TS 전용).
 * 1) 정규화 선행(Normalize-First): 숫자·날짜·말줄임표 팽창 이후의 실제 길이를 기준으로 160자 한도를 측정합니다.
 * 2) 실제 문장 종결부 우선 분할: 비종결 음절([요다죠네까]) 오분할("바다", "모두 다", "아까", "보다")을 차단하고
 *    소수점(3.5)을 보존하면서 실제 마침표/물음표/느낌표/개행 경계로 문장을 분리합니다.
 * 3) Soft(135) / Hard(160) 패킹 및 꼬리 자투리(<30자) 균형화로 160자 경계 불필요 재합성 횟수를 최소화합니다.
 */
export function planOnDeviceZonosChunks(
  rawSpeakable: string,
  options: {
    softMaxChars?: number;
    hardMaxChars?: number;
    minTailChars?: number;
    normalizeText?: (text: string) => string;
  } = {}
): string[] {
  const stripped = stripEmotionTags(rawSpeakable || '').trim();
  if (!stripped || !hasRealSpeechChars(stripped)) return [];

  const hardMax = Math.max(40, Math.round(options.hardMaxChars ?? 160));
  const softMax = Math.max(30, Math.min(hardMax, Math.round(options.softMaxChars ?? 135)));
  const minTail = Math.max(12, Math.min(Math.floor(softMax / 2), Math.round(options.minTailChars ?? 30)));
  const normalizer = options.normalizeText ?? normalizeKoreanTextForLocalTts;

  // Preserve explicit line breaks as natural sentence boundaries before normalizing each paragraph
  const rawParagraphs = stripped
    .replace(/\r\n?/g, '\n')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p && hasRealSpeechChars(p));

  const normalizedParagraphs = rawParagraphs
    .map((p) => normalizer(p).replace(/\s+/g, ' ').trim())
    .filter((p) => p && hasRealSpeechChars(p));

  if (normalizedParagraphs.length === 0) return [];
  const fullNormalized = normalizedParagraphs.join(' ');
  if (fullNormalized.length <= hardMax) {
    return [fullNormalized];
  }

  // Split into true sentences (never splitting on non-terminal Korean syllables like 바다/모두 다/아까/보다 or decimals like 3.5)
  const splitIntoRealSentences = (para: string): string[] => {
    const out: string[] = [];
    let start = 0;
    const len = para.length;
    for (let i = 0; i < len; i += 1) {
      const ch = para[i];
      const isAsciiTerm = ch === '.' || ch === '!' || ch === '?';
      const isCjkOrEllipsisTerm = ch === '…' || ch === '。' || ch === '！' || ch === '？';
      if (!isAsciiTerm && !isCjkOrEllipsisTerm) continue;
      // Do not split decimal numbers (e.g. 3.5, 1.0)
      if (ch === '.' && i > 0 && i + 1 < len && /\d/.test(para[i - 1]) && /\d/.test(para[i + 1])) {
        continue;
      }
      const isAsciiEllipsis = ch === '.' && i + 1 < len && para[i + 1] === '.';
      // Consume repeated terminal punctuation (?! / !! / ... / … / 。！？) and closing quotes/brackets
      let end = i + 1;
      while (end < len && /[.!?…。！？]/.test(para[end])) end += 1;
      while (end < len && /["'”’」』)\]]/.test(para[end])) end += 1;
      const allowNoSpaceBreak = isCjkOrEllipsisTerm || isAsciiEllipsis;
      if (end >= len || allowNoSpaceBreak || /\s/.test(para[end])) {
        const sentence = para.slice(start, end).trim();
        if (sentence && hasRealSpeechChars(sentence)) {
          out.push(sentence);
        }
        start = end;
        i = end - 1;
      }
    }
    const rem = para.slice(start).trim();
    if (rem && hasRealSpeechChars(rem)) {
      out.push(rem);
    }
    return out;
  };

  // Split a single oversized sentence (> hardMax) only at natural clause/connective/space boundaries
  const splitOversizedSentence = (sentence: string): string[] => {
    const out: string[] = [];
    let rest = sentence.trim();
    while (rest.length > hardMax) {
      const windowSlice = rest.slice(0, hardMax);
      const minCut = Math.max(24, Math.floor(Math.min(rest.length * 0.35, hardMax * 0.45)));
      const idealMaxCut =
        rest.length <= hardMax * 1.75
          ? Math.min(hardMax, Math.ceil(rest.length * 0.58))
          : hardMax;
      const searchSlice = windowSlice.slice(0, Math.max(minCut + 1, idealMaxCut));

      const findBestBoundary = (slice: string, patterns: RegExp[]): number => {
        for (const re of patterns) {
          re.lastIndex = 0;
          let best = -1;
          let m: RegExpExecArray | null;
          while ((m = re.exec(slice)) !== null) {
            const pos = m.index + m[0].length;
            if (pos >= minCut && pos <= hardMax) {
              best = pos;
            }
          }
          if (best > 0) return best;
        }
        return -1;
      };

      const clausePatterns = [
        /(?:—|--|[;:])\s+/g,
        /,\s+/g,
        /(?:는데|지만|면서|니까|거든|다가|라면|고서|어서|아서)\s+/g,
        /\s+/g,
      ];

      let cut = findBestBoundary(searchSlice, clausePatterns);
      if (cut <= 0 && searchSlice.length < windowSlice.length) {
        cut = findBestBoundary(windowSlice, clausePatterns);
      }
      if (cut <= 0) cut = hardMax;

      const head = rest.slice(0, cut).trim();
      if (head && hasRealSpeechChars(head)) out.push(head);
      rest = rest.slice(cut).trim();
    }
    if (rest && hasRealSpeechChars(rest)) out.push(rest);
    return out;
  };

  const units: string[] = [];
  for (const para of normalizedParagraphs) {
    for (const s of splitIntoRealSentences(para)) {
      if (s.length <= hardMax) {
        units.push(s);
      } else {
        units.push(...splitOversizedSentence(s));
      }
    }
  }
  if (units.length <= 1) return units;

  // Soft/Hard packing: pack sentences up to softMax (135), stretching up to hardMax (160) to finish cleanly
  const chunks: string[][] = [];
  const joinLen = (arr: string[]) => arr.reduce((sum, u, idx) => sum + u.length + (idx > 0 ? 1 : 0), 0);

  for (let idx = 0; idx < units.length; idx += 1) {
    const unit = units[idx];
    const lastGroup = chunks[chunks.length - 1];
    if (!lastGroup) {
      chunks.push([unit]);
      continue;
    }
    const candidateLen = joinLen(lastGroup) + 1 + unit.length;
    const isLastUnit = idx === units.length - 1;
    const nextUnit = !isLastUnit ? units[idx + 1] : null;
    const wouldLeaveTinyTail = isLastUnit && unit.length < minTail;
    const canStretchToHard =
      candidateLen <= hardMax &&
      (isLastUnit || wouldLeaveTinyTail || (nextUnit !== null && unit.length + 1 + nextUnit.length > hardMax));

    if (candidateLen <= softMax || canStretchToHard) {
      lastGroup.push(unit);
    } else {
      chunks.push([unit]);
    }
  }

  // Tail rebalance: if final chunk is tiny (< minTail), pull one sentence from previous chunk if it fits
  if (chunks.length >= 2) {
    const prev = chunks[chunks.length - 2];
    const last = chunks[chunks.length - 1];
    if (joinLen(last) < minTail && prev.length >= 2) {
      const moved = prev[prev.length - 1];
      if (moved.length + 1 + joinLen(last) <= hardMax) {
        prev.pop();
        last.unshift(moved);
      }
    }
  }

  return chunks
    .map((g) => g.join(' ').trim())
    .filter((c) => c && hasRealSpeechChars(c));
}
