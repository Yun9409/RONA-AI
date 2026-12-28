/**
 * 한국어 온디바이스/로컬 TTS(Supertonic-3 등) 앞단 발음 정규화기.
 * 숫자, 날짜·시각, 고유어 수량 표현, 소수점·만 단위, 영문 단위·약어, 조사 받침 및 전화번호를
 * 자연스러운 한국어 발음 텍스트로 변환합니다.
 */

const SINO_DIGITS = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
const DIGIT_BY_DIGIT = ['공', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
const SMALL_UNITS = ['', '십', '백', '천'];
const LARGE_UNITS = ['', '만', '억', '조', '경'];

const NATIVE_TENS = ['', '열', '스물', '서른', '마흔', '쉰', '예순', '일흔', '여든', '아흔'];
const NATIVE_UNITS_DETERMINER = ['', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉'];

const NATIVE_COUNTERS = [
  '시간',
  '마리',
  '켤레',
  '송이',
  '자루',
  '군데',
  '가지',
  '시',
  '번',
  '개',
  '명',
  '살',
  '잔',
  '권',
  '장',
  '달',
  '벌',
  '병',
  '대',
  '채',
  '척',
  '곳',
  '쪽',
];

const UNIT_REPLACEMENTS: ReadonlyArray<{ pattern: string; ko: string; caseSensitive?: boolean }> = [
  { pattern: 'kHz', ko: '킬로헤르츠' },
  { pattern: 'MHz', ko: '메가헤르츠' },
  { pattern: 'GHz', ko: '기가헤르츠' },
  { pattern: 'Hz', ko: '헤르츠' },
  { pattern: 'TB', ko: '테라바이트', caseSensitive: true },
  { pattern: 'GB', ko: '기가바이트', caseSensitive: true },
  { pattern: 'MB', ko: '메가바이트', caseSensitive: true },
  { pattern: 'KB', ko: '킬로바이트', caseSensitive: true },
  { pattern: 'mg', ko: '밀리그램' },
  { pattern: 'kg', ko: '킬로그램' },
  { pattern: 'km', ko: '킬로미터' },
  { pattern: 'cm', ko: '센티미터' },
  { pattern: 'mm', ko: '밀리미터' },
  { pattern: 'ml', ko: '밀리리터' },
  { pattern: 'g', ko: '그램' },
  { pattern: 'L', ko: '리터', caseSensitive: true },
  { pattern: '℃', ko: '도' },
  { pattern: '°C', ko: '도' },
  { pattern: '%', ko: '퍼센트' },
];

const ABBREVIATION_MAP: ReadonlyArray<{ re: RegExp; ko: string }> = [
  { re: /비타민\s*A(?![A-Za-z])/gi, ko: '비타민 에이' },
  { re: /비타민\s*B(\d+)(?![A-Za-z])/gi, ko: '비타민 비 $1' },
  { re: /비타민\s*B(?![A-Za-z0-9])/gi, ko: '비타민 비' },
  { re: /비타민\s*C(?![A-Za-z])/gi, ko: '비타민 씨' },
  { re: /비타민\s*D(?![A-Za-z])/gi, ko: '비타민 디' },
  { re: /비타민\s*E(?![A-Za-z])/gi, ko: '비타민 이' },
  { re: /비타민\s*K(?![A-Za-z])/gi, ko: '비타민 케이' },
  { re: /(?<![A-Za-z])PDF(?![A-Za-z])/g, ko: '피디에프' },
  { re: /(?<![A-Za-z])TTS(?![A-Za-z])/g, ko: '티티에스' },
  { re: /(?<![A-Za-z])STT(?![A-Za-z])/g, ko: '에스티티' },
  { re: /(?<![A-Za-z])API(?![A-Za-z])/g, ko: '에이피아이' },
  { re: /(?<![A-Za-z])URL(?![A-Za-z])/g, ko: '유알엘' },
  { re: /(?<![A-Za-z])USB(?![A-Za-z])/g, ko: '유에스비' },
  { re: /(?<![A-Za-z])VRAM(?![A-Za-z])/g, ko: '브이램' },
  { re: /(?<![A-Za-z])GPU(?![A-Za-z])/g, ko: '지피유' },
  { re: /(?<![A-Za-z])CPU(?![A-Za-z])/g, ko: '씨피유' },
  { re: /(?<![A-Za-z])NPU(?![A-Za-z])/g, ko: '엔피유' },
  { re: /(?<![A-Za-z])RAM(?![A-Za-z])/g, ko: '램' },
  { re: /(?<![A-Za-z])WAV(?![A-Za-z])/g, ko: '웨이브' },
  { re: /(?<![A-Za-z])MP3(?![A-Za-z0-9])/gi, ko: '엠피쓰리' },
  { re: /(?<![A-Za-z])MP4(?![A-Za-z0-9])/gi, ko: '엠피포' },
  { re: /(?<![A-Za-z])PNG(?![A-Za-z])/g, ko: '피엔지' },
  { re: /(?<![A-Za-z])JPG(?![A-Za-z])/g, ko: '제이피지' },
  { re: /(?<![A-Za-z])JPEG(?![A-Za-z])/g, ko: '제이펙' },
  { re: /(?<![A-Za-z])SNS(?![A-Za-z])/g, ko: '에스엔에스' },
  { re: /(?<![A-Za-z])VIP(?![A-Za-z])/g, ko: '브이아이피' },
  { re: /(?<![A-Za-z])AI(?![A-Za-z])/g, ko: '에이아이' },
  { re: /(?<![A-Za-z])PC(?![A-Za-z])/g, ko: '피씨' },
];

const PARTICLE_OPT_SRC = '(?:(을|를|이|가|은|는|과|와|으로|로)(?![가-힣]))?';

function getLastHangulJong(word: string): { isHangul: boolean; hasBatchim: boolean; isRieul: boolean } {
  const trimmed = word.trim();
  for (let i = trimmed.length - 1; i >= 0; i -= 1) {
    const code = trimmed.charCodeAt(i);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const jong = (code - 0xac00) % 28;
      return { isHangul: true, hasBatchim: jong !== 0, isRieul: jong === 8 };
    }
  }
  return { isHangul: false, hasBatchim: false, isRieul: false };
}

export function fixKoreanParticle(prevKorean: string, particle?: string): string {
  if (!particle) return '';
  const info = getLastHangulJong(prevKorean);
  if (!info.isHangul) return particle;
  switch (particle) {
    case '을':
    case '를':
      return info.hasBatchim ? '을' : '를';
    case '이':
    case '가':
      return info.hasBatchim ? '이' : '가';
    case '은':
    case '는':
      return info.hasBatchim ? '은' : '는';
    case '과':
    case '와':
      return info.hasBatchim ? '과' : '와';
    case '으로':
    case '로':
      return info.hasBatchim && !info.isRieul ? '으로' : '로';
    default:
      return particle;
  }
}

function readFourDigitGroup(num: number, omitLeadingOne: boolean): string {
  if (num <= 0) return '';
  let out = '';
  const d = [
    Math.floor(num / 1000) % 10,
    Math.floor(num / 100) % 10,
    Math.floor(num / 10) % 10,
    num % 10,
  ];
  for (let i = 0; i < 4; i += 1) {
    const digit = d[i];
    if (digit === 0) continue;
    const unitPos = 3 - i;
    if (digit === 1 && unitPos > 0) {
      if (omitLeadingOne || out.length > 0 || unitPos <= 3) {
        out += SMALL_UNITS[unitPos];
        continue;
      }
    }
    out += SINO_DIGITS[digit] + SMALL_UNITS[unitPos];
  }
  return out;
}

export function intToSinoKorean(raw: number, opts: { spaceBetweenLargeUnits?: boolean } = {}): string {
  if (!Number.isFinite(raw)) return String(raw);
  const n = Math.trunc(raw);
  if (n === 0) return '영';
  if (n < 0) return `마이너스 ${intToSinoKorean(-n, opts)}`;

  const groups: number[] = [];
  let rem = n;
  while (rem > 0) {
    groups.push(rem % 10000);
    rem = Math.floor(rem / 10000);
  }
  if (groups.length > LARGE_UNITS.length) {
    return String(n)
      .split('')
      .map((ch) => DIGIT_BY_DIGIT[Number(ch)] ?? ch)
      .join('');
  }

  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i -= 1) {
    const g = groups[i];
    if (g === 0) continue;
    const largeUnit = LARGE_UNITS[i];
    if (g === 1 && i === 1 && parts.length === 0) {
      // 10000 -> "만" (not "일만")
      parts.push('만');
    } else {
      parts.push(readFourDigitGroup(g, true) + largeUnit);
    }
  }
  return parts.join(opts.spaceBetweenLargeUnits ? ' ' : '');
}

export function decimalToSinoKorean(rawStr: string): string {
  const clean = rawStr.replace(/,/g, '').trim();
  if (!clean.includes('.')) {
    return intToSinoKorean(Number.parseInt(clean, 10));
  }
  const [intPart, fracPart] = clean.split('.');
  const intRead = intPart ? intToSinoKorean(Number.parseInt(intPart, 10)) : '영';
  const fracRead = fracPart
    .split('')
    .map((ch) => (ch === '0' ? '영' : SINO_DIGITS[Number(ch)] || ch))
    .join('');
  return `${intRead} 점 ${fracRead}`;
}

export function intToNativeKoreanDeterminer(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '영';
  const v = Math.trunc(n);
  if (v === 20) return '스무';
  if (v >= 100) return intToSinoKorean(v);
  const tens = Math.floor(v / 10);
  const ones = v % 10;
  return `${NATIVE_TENS[tens]}${NATIVE_UNITS_DETERMINER[ones]}`;
}

function readDigitsIndividually(digits: string): string {
  return digits
    .split('')
    .map((ch) => DIGIT_BY_DIGIT[Number(ch)] ?? ch)
    .join('');
}

/**
 * 말줄임표(..., ……, …, ⋯, ..)를 TTS가 과도한 무음을 생성하지 않도록 정규화합니다.
 * - 문장 중간 말줄임표 -> 짧은 자연 쉼표 `, `
 * - 물음표/느낌표 앞 말줄임표 -> 제거 (`정말...?` -> `정말?`)
 * - 문장 끝(문자열/줄바꿈 끝, 닫는 따옴표/괄호 앞 포함) 말줄임표 -> 마침표 `.`
 * - 줄 맨 앞 선행 말줄임표 -> 제거
 * - 소수점(3.5, 1.2 등)의 단일 마침표는 절대 변경하지 않습니다.
 */
export function normalizeEllipsisForTts(rawText: string): string {
  if (typeof rawText !== 'string' || !rawText) return '';
  let text = rawText;
  // 연속/혼합 말줄임표(…, ⋯, ..., .. 등)를 임시 단일 마커로 치환 (단일 마침표는 보존)
  const MARKER = '__RONA_ELLIPSIS__';
  text = text.replace(/(?:[…⋯]+|\.{2,})(?:\s*(?:[…⋯]+|\.{2,}))*/g, MARKER);
  if (!text.includes(MARKER)) return rawText;

  // 선행 말줄임표 제거 (줄 시작 또는 여는 따옴표/괄호 직후)
  text = text.replace(new RegExp(`(^|\\n)([ \\t]*["'“”‘’(\\[\\s]*)${MARKER}[ \\t]*`, 'g'), '$1$2');
  // 물음표/느낌표 직전 말줄임표 제거
  text = text.replace(new RegExp(`[ \\t]*${MARKER}[ \\t]*([!?]+)`, 'g'), '$1');
  // 문장/줄 끝 (닫는 따옴표·괄호 앞 포함) 말줄임표 -> 마침표 `.`
  text = text.replace(new RegExp(`[ \\t]*${MARKER}(?=[ \\t]*["'”’)\\]]*(?:\\r?\\n|$))`, 'g'), '.');
  // 쉼표 직전/직후 중복 구두점 정리
  text = text.replace(new RegExp(`[,;][ \\t]*${MARKER}[ \\t]*`, 'g'), ', ');
  text = text.replace(new RegExp(`[ \\t]*${MARKER}[ \\t]*[,;]`, 'g'), ', ');
  // 문장 중간 말줄임표 -> 짧은 자연 쉼표 `, `
  text = text.replace(new RegExp(`[ \\t]*${MARKER}[ \\t]*`, 'g'), ', ');
  // 종결부호(. ! ?) 직후 공백으로 이어지지 않은 중복 쉼표 및 잔여 점 정리
  text = text.replace(/([.!?])[ \t]*,[ \t]*/g, '$1 ');
  text = text.replace(/[ \t]+([.,!?])/g, '$1');
  text = text.replace(/,[ \t]*,+/g, ', ');
  text = text.replace(/^[ \t]*,[ \t]*/gm, '');
  text = text.replace(/[ \t]{2,}/g, ' ');
  return text.trim();
}

/**
 * 한국어 온디바이스/로컬 TTS 입력 직전 텍스트 발음 정규화.
 */
export function normalizeKoreanTextForLocalTts(rawText: string): string {
  if (typeof rawText !== 'string' || !rawText.trim()) return '';
  let text = rawText.normalize('NFC');

  // 1) 전화번호 변환 (예: 010-1234-5678로 -> 공일공, 일이삼사, 오육칠팔로)
  text = text.replace(
    new RegExp(`(?<!\\d)(0\\d{1,2}|1\\d{3})-(\\d{3,4})-(\\d{4})${PARTICLE_OPT_SRC}`, 'g'),
    (_m, a: string, b: string, c: string, particle?: string) => {
      const spoken = `${readDigitsIndividually(a)}, ${readDigitsIndividually(b)}, ${readDigitsIndividually(c)}`;
      return spoken + fixKoreanParticle(spoken, particle);
    }
  );
  // 2단 대표번호 (예: 1588-1234로 -> 일오팔팔, 일이삼사로)
  text = text.replace(
    new RegExp(`(?<!\\d)(1[568]\\d{2})-(\\d{4})${PARTICLE_OPT_SRC}`, 'g'),
    (_m, a: string, b: string, particle?: string) => {
      const spoken = `${readDigitsIndividually(a)}, ${readDigitsIndividually(b)}`;
      return spoken + fixKoreanParticle(spoken, particle);
    }
  );

  // 2) 소수점 + 만/억/조 단위 (예: 1.2만 명 -> 만 이천 명, 3.5만 원 -> 삼만 오천 원)
  text = text.replace(/(\d+(?:\.\d+)?)\s*(조|억|만)(?=\s|$|[가-힣.,!?])/g, (_m, numStr: string, unit: string) => {
    const val = Number.parseFloat(numStr);
    if (!Number.isFinite(val)) return _m;
    const multiplier = unit === '만' ? 10_000 : unit === '억' ? 100_000_000 : 1_000_000_000_000;
    const scaled = val * multiplier;
    if (numStr.includes('.') && Math.abs(scaled - Math.round(scaled)) < 1e-4 && scaled < 1e15) {
      return intToSinoKorean(Math.round(scaled), { spaceBetweenLargeUnits: true });
    }
    if (!numStr.includes('.')) {
      const n = Math.trunc(val);
      if (n === 1 && unit === '만') return '만';
      return `${intToSinoKorean(n)}${unit}`;
    }
    return `${decimalToSinoKorean(numStr)}${unit}`;
  });

  // 3) 숫자 + 천/백 단위 결합 (예: 1만 2천 원 -> 만 이천 원, 3천 원 -> 삼천 원)
  text = text.replace(/(?<!\d)(\d+)\s*(천|백)(?=\s|$|[가-힣.,!?])/g, (_m, numStr: string, unit: string) => {
    const n = Number.parseInt(numStr, 10);
    if (!Number.isFinite(n)) return _m;
    if (n === 1) return unit;
    return `${intToSinoKorean(n)}${unit}`;
  });

  // 4) 날짜 (년 / 월 / 일)
  text = text.replace(/(?<!\d)(\d{1,4})년/g, (_m, y: string) => `${intToSinoKorean(Number.parseInt(y, 10))}년`);
  text = text.replace(/(?<!\d)(1[0-2]|0?[1-9])월/g, (_m, mo: string) => {
    const m = Number.parseInt(mo, 10);
    if (m === 6) return '유월';
    if (m === 10) return '시월';
    return `${intToSinoKorean(m)}월`;
  });
  text = text.replace(/(?<!\d)(3[01]|[12]?\d)일(?![가-힣]?[a-zA-Z])/g, (_m, d: string) => {
    const day = Number.parseInt(d, 10);
    if (day <= 0) return _m;
    return `${intToSinoKorean(day)}일`;
  });

  // 5) 시각의 분/초 (35분 -> 삼십오분, 20초 -> 이십초)
  text = text.replace(/(?<!\d)(\d{1,2})분/g, (_m, mStr: string) => `${intToSinoKorean(Number.parseInt(mStr, 10))}분`);
  text = text.replace(/(?<!\d)(\d{1,2})초/g, (_m, sStr: string) => `${intToSinoKorean(Number.parseInt(sStr, 10))}초`);

  // 6) 숫자 + 영문/기호 단위 + 선택적 조사 받침 자동 교정 (예: 500mg을 -> 오백 밀리그램을, 3.5% -> 삼 점 오 퍼센트)
  for (const unit of UNIT_REPLACEMENTS) {
    const escaped = unit.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const isAlpha = /^[A-Za-z]+$/.test(unit.pattern);
    const boundaryAfter = isAlpha ? `(?![A-Za-z])${PARTICLE_OPT_SRC}` : `${PARTICLE_OPT_SRC}`;
    const flags = unit.caseSensitive ? 'g' : 'gi';
    const re = new RegExp(`(?<!\\d)(\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)\\s*${escaped}${boundaryAfter}`, flags);
    text = text.replace(re, (_m, numStr: string, particle?: string) => {
      const spokenNum = decimalToSinoKorean(numStr);
      const combined = `${spokenNum} ${unit.ko}`;
      return combined + fixKoreanParticle(unit.ko, particle);
    });
  }

  // 7) 고유어 수사 결합 명사 (1시~24시, 1번~99번, 개/명/살/잔/권/장/마리/시간/달 등)
  const counterAlt = [...NATIVE_COUNTERS].sort((a, b) => b.length - a.length).join('|');
  const nativeSuffixAlt = [
    '에서', '부터', '까지', '으로', '이랑', '이나', '밖에', '마다', '보다', '처럼', '같이', '짜리', '동안',
    '에', '쯤', '경', '반', '은', '는', '이', '가', '을', '를', '도', '만', '씩', '의', '로', '와', '과', '랑', '나', '째',
  ].join('|');
  const nativeCounterRe = new RegExp(
    `(?<!\\d)(\\d{1,2})\\s*(${counterAlt})((?:${nativeSuffixAlt}){0,3})(?![가-힣])`,
    'g'
  );
  text = text.replace(nativeCounterRe, (_m, numStr: string, counter: string, suffix = '') => {
    const n = Number.parseInt(numStr, 10);
    if (!Number.isFinite(n)) return _m;
    if (n === 0) return `영 ${counter}${suffix}`;
    if (counter === '시' && n > 24) {
      return `${intToSinoKorean(n)} ${counter}${suffix}`;
    }
    return `${intToNativeKoreanDeterminer(n)} ${counter}${suffix}`;
  });

  // 8) 영문 약어 및 비타민 + 뒤따르는 조사 받침 교정
  for (const abbr of ABBREVIATION_MAP) {
    const withParticle = new RegExp(`(${abbr.re.source})${PARTICLE_OPT_SRC}`, abbr.re.flags);
    text = text.replace(withParticle, (_m, matchedBase: string, ...args: unknown[]) => {
      const baseOnly = matchedBase.replace(abbr.re, abbr.ko);
      const particleIdx = args.length - 3;
      const particle = typeof args[particleIdx] === 'string' ? (args[particleIdx] as string) : undefined;
      return baseOnly + fixKoreanParticle(baseOnly, particle);
    });
  }

  // 9) 잔여 소수점 및 정수 변환 (한자어 수사)
  text = text.replace(/(?<!\d)(\d{1,3}(?:,\d{3})+|\d+)\.(\d+)/g, (_m, iPart: string, fPart: string) => {
    return decimalToSinoKorean(`${iPart}.${fPart}`);
  });
  text = text.replace(
    new RegExp(`(?<!\\d)(\\d{1,3}(?:,\\d{3})+|\\d+)${PARTICLE_OPT_SRC}`, 'g'),
    (_m, numStr: string, particle?: string) => {
      const clean = numStr.replace(/,/g, '');
      const val = Number.parseInt(clean, 10);
      if (!Number.isFinite(val)) return _m;
      const spoken = intToSinoKorean(val, { spaceBetweenLargeUnits: true });
      return spoken + fixKoreanParticle(spoken, particle);
    }
  );

  // 10) 말줄임표(..., ……, …, ..) 무음 지연 원천 차단 정규화
  text = normalizeEllipsisForTts(text);

  return text.replace(/[ \t]{2,}/g, ' ').trim();
}
