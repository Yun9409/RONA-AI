import fs from 'node:fs';
import path from 'node:path';

const scriptDir = import.meta.dirname ?? path.dirname(path.resolve(process.argv[1] || '.'));
const repoRoot = path.resolve(scriptDir, '..');
const srcRoot = path.join(repoRoot, 'src');
const isStrict = process.argv.includes('--strict');

const TARGET_EXTS = new Set(['.tsx', '.jsx', '.css', '.ts']);
const UI_COPY_EXTS = new Set(['.tsx', '.jsx']);

const KOREAN_FORBIDDEN_TERMS = [
  { label: '본체', regex: /본체/g },
  { label: '내장', regex: /내장/g },
  { label: '분리 모듈', regex: /분리\s*모듈/g },
  { label: '백엔드', regex: /백엔드/g },
  { label: '프론트엔드', regex: /프론트엔드/g },
  { label: '백·프론트', regex: /백·프론트/g },
  { label: '카트리지', regex: /카트리지/g },
  { label: '슬롯', regex: /슬롯/g },
  { label: '훅', regex: /훅/g },
  { label: '무료', regex: /무료/g },
  { label: '0크레딧', regex: /0\s*크레딧/g },
];

const OTA_REGEX = /(?<![A-Za-z0-9_/-])OTA(?![A-Za-z0-9_/-])/g;
const SD_SERVER_REGEX = /\bsd-server\b/gi;
const KNOWN_PAREN_LABEL_REGEX =
  /\((?:[^()\n{}]*(?:기본\s*권장|BigMoeOnEdge|약\s*\d|Qwen\s*등|sage\/|bmoe-server|llama-server|sd-server|\(int8\))[^()\n{}]*|(?:^|[^A-Za-z0-9_])\.gguf|\bint8\b|\s*권장\s*|\s*샘플링\s*)\)/gi;

const TINY_FONT_PATTERNS = [
  /\btext-\[(?:8|9|10|11)(?:\.\d+)?px\]/g,
  /font-size\s*:\s*(?:8|9|10|11)(?:\.\d+)?px\b/gi,
  /font-size\s*:\s*0\.6875rem\b/gi,
];

const HEX_F8FAFC_REGEX = /#f8fafc\b/gi;
const DARK_PREFIX_F8FAFC_REGEX = /\bdark:[a-z0-9:/_-]*\[#f8fafc\]/i;
const LEGACY_COMPARE_F8FAFC_REGEX =
  /(?:[!=]==?\s*['"`]#f8fafc['"`]|['"`]#f8fafc['"`]\s*[!=]==?)/i;
const THEME_BRANCH_KEYWORD_REGEX =
  /\b(?:isDark|isLight|editingIsLight|isLightBg|isLightMode|theme\s*===|mode\s*===\s*['"](?:light|dark)['"])/;
const COUNTERPART_COLOR_REGEX =
  /(?:#(?:0f172a|1e293b|020617|1c1917|161b26)\b|text-slate-900)/i;
const BG_F8FAFC_DARK_TEXT_REGEX =
  /\bbg-\[#f8fafc\].*\btext-(?:slate|zinc|neutral|gray|stone)-(?:800|900|950)\b|\btext-(?:slate|zinc|neutral|gray|stone)-(?:800|900|950)\b.*\bbg-\[#f8fafc\]/i;

const MULTI_COLUMN_REGEX =
  /(?<![A-Za-z0-9_-])(?:(?:sm|md|lg|xl|2xl|max-[a-z]+):)?columns-[2-9]\b/g;

const AI_PROSE_RULES = [
  { label: '~에 있어(서)', regex: /에\s*있어서|에\s*있어(?=\s|[.,])/g },
  { label: '~와/과 관련하여', regex: /[와과]\s*관련하여/g },
  { label: '~에 기반하여', regex: /에\s*기반하여/g },
  { label: '이중 피동', regex: /되어지[는진다졌고며]|지게\s*(?:됩니다|된다|되어)/g },
  { label: '~에 의해(서)', regex: /에\s*의해(?:서)?/g },
  { label: '단순한 X를 넘어', regex: /단순한\s+[^.,\n]{1,20}넘어/g },
  { label: '~하는 것이 가능', regex: /하는\s*것이\s*가능/g },
  { label: '~할 수 있도록 해줍니다', regex: /할\s*수\s*있도록\s*(?:해\s*줍니다|해줍니다)/g },
  { label: '과장 수식어', regex: /(?:혁신적|획기적|압도적|궁극의|최강의|차세대)/g },
  { label: '번역투 버즈워드', regex: /(?:심리스|레버리지|패러다임)/g },
  { label: 'AI 결산 상투어', regex: /(?:시사하는\s*바|주목할\s*만|주목할\s*점은|결론적으로|요약하자면|정리하자면|이를\s*통해)/g },
  { label: '직역 은유', regex: /(?:잠재력[을를]?\s*잠금\s*해제|(?:의미|통찰|교훈)[을를]\s*길어\s*올리|(?:마음|시선|생각)[을를]\s*포개)/g },
];

const TECH_ATTR_REGEX =
  /\b(?:className|data-testid|href|src|id|key)\s*=\s*(?:"[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\})/g;
const URL_LITERAL_REGEX = /https?:\/\/[^\s'"`)}]+/gi;
const STRING_LITERAL_REGEX = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g;
const JSX_BETWEEN_TAGS_REGEX = />([^<>{}]+)</g;
const CODE_DECL_PREFIX_REGEX =
  /^(?:const|let|var|function|return|if|else|type|interface|export|import|case|switch|for|while|try|catch|finally|default|break|continue|throw|new|await|yield)\b/;

function collectFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full));
    } else if (TARGET_EXTS.has(path.extname(entry.name))) {
      results.push(full);
    }
  }
  return results;
}

function isWordChar(ch) {
  return ch !== undefined && /[A-Za-z0-9_]/.test(ch);
}

function hasClosingSingleQuoteOnLine(source, startIdx) {
  for (let j = startIdx + 1; j < source.length; j += 1) {
    const c = source[j];
    if (c === '\n' || c === '\r') return false;
    if (c === '\\') {
      j += 1;
      continue;
    }
    if (c === "'") return true;
  }
  return false;
}

function stripCommentsAndNoise(source, ext) {
  const isCss = ext === '.css';
  const chars = source.split('');
  const len = chars.length;
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inBlockComment = false;
  let inLineComment = false;

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        chars[i] = ' ';
        chars[i + 1] = ' ';
        inBlockComment = false;
        i += 2;
        continue;
      }
      if (ch !== '\n' && ch !== '\r') chars[i] = ' ';
      i += 1;
      continue;
    }

    if (inLineComment) {
      if (ch === '\n' || ch === '\r') {
        inLineComment = false;
      } else {
        chars[i] = ' ';
      }
      i += 1;
      continue;
    }

    if (inSingle) {
      if (ch === '\\' && i + 1 < len) {
        i += 2;
        continue;
      }
      if (ch === "'" || ch === '\n' || ch === '\r') {
        inSingle = false;
      }
      i += 1;
      continue;
    }

    if (inDouble) {
      if (ch === '\\' && i + 1 < len) {
        i += 2;
        continue;
      }
      if (ch === '"') {
        inDouble = false;
      }
      i += 1;
      continue;
    }

    if (inTemplate) {
      if (ch === '\\' && i + 1 < len) {
        i += 2;
        continue;
      }
      if (ch === '`') {
        inTemplate = false;
      }
      i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      chars[i] = ' ';
      chars[i + 1] = ' ';
      inBlockComment = true;
      i += 2;
      continue;
    }

    if (!isCss && ch === '/' && next === '/') {
      chars[i] = ' ';
      chars[i + 1] = ' ';
      inLineComment = true;
      i += 2;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      i += 1;
      continue;
    }

    if (ch === '`') {
      inTemplate = true;
      i += 1;
      continue;
    }

    if (ch === "'" && !isWordChar(source[i - 1]) && hasClosingSingleQuoteOnLine(source, i)) {
      inSingle = true;
      i += 1;
      continue;
    }

    i += 1;
  }

  let cleaned = chars.join('');
  if (isCss) return cleaned;

  // Mask console.(log|warn|error|info|debug|trace)(...) calls while preserving newlines.
  const consoleCallRe = /\bconsole\.(?:log|warn|error|info|debug|trace)\s*\(/g;
  const outChars = cleaned.split('');
  let match;
  while ((match = consoleCallRe.exec(cleaned)) !== null) {
    const start = match.index;
    let p = consoleCallRe.lastIndex;
    let depth = 1;
    let sInSingle = false;
    let sInDouble = false;
    let sInTemplate = false;

    while (p < cleaned.length && depth > 0) {
      const c = cleaned[p];
      if (sInSingle) {
        if (c === '\\') {
          p += 2;
          continue;
        }
        if (c === "'" || c === '\n' || c === '\r') sInSingle = false;
      } else if (sInDouble) {
        if (c === '\\') {
          p += 2;
          continue;
        }
        if (c === '"') sInDouble = false;
      } else if (sInTemplate) {
        if (c === '\\') {
          p += 2;
          continue;
        }
        if (c === '`') sInTemplate = false;
      } else if (c === '"') {
        sInDouble = true;
      } else if (c === '`') {
        sInTemplate = true;
      } else if (c === "'" && !isWordChar(cleaned[p - 1]) && hasClosingSingleQuoteOnLine(cleaned, p)) {
        sInSingle = true;
      } else if (c === '(') {
        depth += 1;
      } else if (c === ')') {
        depth -= 1;
      }
      p += 1;
    }

    for (let k = start; k < p; k += 1) {
      if (outChars[k] !== '\n' && outChars[k] !== '\r') outChars[k] = ' ';
    }
    consoleCallRe.lastIndex = p;
  }

  cleaned = outChars.join('');

  // Mask single-line and multi-line import statements while preserving line count.
  const lines = cleaned.split(/\r?\n/);
  let inImport = false;
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    if (inImport) {
      lines[idx] = '';
      if (/\bfrom\s+['"`][^'"`]+['"`]/.test(line) || /;\s*$/.test(line)) {
        inImport = false;
      }
      continue;
    }
    if (/^\s*import\b(?!\s*[.(])(?:\s+type\b|\s+[\w*{]|\s*['"`])/.test(line)) {
      lines[idx] = '';
      const isSideEffect = /^\s*import\s+['"`][^'"`]+['"`]/.test(line);
      const isComplete =
        isSideEffect || /\bfrom\s+['"`][^'"`]+['"`]/.test(line) || /;\s*$/.test(line);
      if (!isComplete) {
        inImport = true;
      }
    }
  }

  return lines.join('\n');
}

function buildCssDarkLineSet(lines) {
  const darkLines = new Set();
  const stack = [];
  let pendingSelector = '';

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const inDark = stack.some((sel) => /\.dark\b/.test(sel));
    if (inDark) darkLines.add(idx);

    let chunk = '';
    for (let c = 0; c < line.length; c += 1) {
      const ch = line[c];
      if (ch === '{') {
        const selector = (pendingSelector + ' ' + chunk).trim();
        stack.push(selector);
        if (/\.dark\b/.test(selector)) darkLines.add(idx);
        pendingSelector = '';
        chunk = '';
      } else if (ch === '}') {
        stack.pop();
        pendingSelector = '';
        chunk = '';
      } else {
        chunk += ch;
      }
    }
    const trimmedChunk = chunk.trim();
    if (trimmedChunk) {
      pendingSelector = pendingSelector ? `${pendingSelector} ${trimmedChunk}` : trimmedChunk;
      if (trimmedChunk.endsWith(';')) {
        pendingSelector = '';
      }
    }
  }

  return darkLines;
}

function buildDarkPaletteLineSet(lines) {
  const fullText = lines.join('\n');
  const hasLightConst = /\b[A-Z0-9_]*_LIGHT\b/.test(fullText);
  const darkPaletteLines = new Set();
  if (!hasLightConst) return darkPaletteLines;

  let insideDarkConst = false;
  let braceDepth = 0;
  let sawOpenBrace = false;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    if (!insideDarkConst && /\b(?:const|let|var)\s+[A-Z0-9_]*_DARK\b/.test(line)) {
      insideDarkConst = true;
      braceDepth = 0;
      sawOpenBrace = false;
    }
    if (insideDarkConst) {
      darkPaletteLines.add(idx);
      for (const ch of line) {
        if (ch === '{') {
          braceDepth += 1;
          sawOpenBrace = true;
        } else if (ch === '}') {
          braceDepth -= 1;
        }
      }
      if ((sawOpenBrace && braceDepth <= 0) || (!sawOpenBrace && /;\s*$/.test(line))) {
        insideDarkConst = false;
      }
    }
  }

  return darkPaletteLines;
}

function isSafeF8fafcLine(lines, idx, ext, cssDarkLines, darkPaletteLines) {
  const line = lines[idx];

  if (DARK_PREFIX_F8FAFC_REGEX.test(line)) return true;
  if (ext === '.css' && cssDarkLines.has(idx)) return true;
  if (LEGACY_COMPARE_F8FAFC_REGEX.test(line)) return true;
  if (BG_F8FAFC_DARK_TEXT_REGEX.test(line)) return true;

  // Light/dark conditional branch pair within ±6 lines.
  const pairStart = Math.max(0, idx - 6);
  const pairEnd = Math.min(lines.length - 1, idx + 6);
  const pairWindow = lines.slice(pairStart, pairEnd + 1).join('\n');
  if (THEME_BRANCH_KEYWORD_REGEX.test(pairWindow) && COUNTERPART_COLOR_REGEX.test(pairWindow)) {
    return true;
  }

  // Explicit dark/light palette object pair within ±16 lines or inside *_DARK const block.
  const paletteStart = Math.max(0, idx - 16);
  const paletteEnd = Math.min(lines.length - 1, idx + 16);
  const paletteWindow = lines.slice(paletteStart, paletteEnd + 1).join('\n');
  if (/\bdarkColors\b/.test(paletteWindow) && /\blightColors\b/.test(paletteWindow)) {
    return true;
  }
  if (darkPaletteLines.has(idx)) {
    return true;
  }

  // Contrast adjustment helper dark branch with prior if (isLightBg) + #0F172A early return.
  const prevStart = Math.max(0, idx - 20);
  const prevWindow = lines.slice(prevStart, idx + 1).join('\n');
  if (/\bif\s*\(\s*isLightBg\s*\)/.test(prevWindow) && /return\s+['"]#0f172a['"]/i.test(prevWindow)) {
    return true;
  }

  return false;
}

export function findAiProseMatches(line) {
  const scrubbed = line.replace(TECH_ATTR_REGEX, ' ').replace(URL_LITERAL_REGEX, ' ');
  const found = new Set();
  const candidateSegments = [];

  STRING_LITERAL_REGEX.lastIndex = 0;
  let strMatch;
  while ((strMatch = STRING_LITERAL_REGEX.exec(scrubbed)) !== null) {
    candidateSegments.push(strMatch[0]);
  }
  JSX_BETWEEN_TAGS_REGEX.lastIndex = 0;
  let jsxMatch;
  while ((jsxMatch = JSX_BETWEEN_TAGS_REGEX.exec(scrubbed)) !== null) {
    candidateSegments.push(jsxMatch[1]);
  }
  const trimmed = scrubbed.trim();
  if (
    trimmed &&
    !CODE_DECL_PREFIX_REGEX.test(trimmed) &&
    !trimmed.includes('=>') &&
    !/=\s/.test(trimmed) &&
    !/\($/.test(trimmed) &&
    !trimmed.startsWith('{') &&
    !trimmed.startsWith('}') &&
    !trimmed.startsWith('<') &&
    !trimmed.startsWith('//')
  ) {
    candidateSegments.push(trimmed);
  }

  for (const segment of candidateSegments) {
    for (const rule of AI_PROSE_RULES) {
      rule.regex.lastIndex = 0;
      if (rule.regex.test(segment)) {
        found.add(rule.label);
      }
    }
  }

  return [...found];
}

function findForbiddenCopyMatches(line) {
  const scrubbed = line.replace(TECH_ATTR_REGEX, ' ').replace(URL_LITERAL_REGEX, ' ');
  const found = new Set();

  for (const term of KOREAN_FORBIDDEN_TERMS) {
    term.regex.lastIndex = 0;
    if (term.regex.test(scrubbed)) {
      found.add(term.label);
    }
  }

  // Check OTA only in user-visible contexts: string/template literals, JSX tag text, or standalone JSX text lines.
  const candidateSegments = [];
  STRING_LITERAL_REGEX.lastIndex = 0;
  let strMatch;
  while ((strMatch = STRING_LITERAL_REGEX.exec(scrubbed)) !== null) {
    candidateSegments.push(strMatch[0]);
  }
  JSX_BETWEEN_TAGS_REGEX.lastIndex = 0;
  let jsxMatch;
  while ((jsxMatch = JSX_BETWEEN_TAGS_REGEX.exec(scrubbed)) !== null) {
    candidateSegments.push(jsxMatch[1]);
  }
  const trimmed = scrubbed.trim();
  if (
    trimmed &&
    !CODE_DECL_PREFIX_REGEX.test(trimmed) &&
    !trimmed.includes('=>') &&
    !/=\s/.test(trimmed) &&
    !/\($/.test(trimmed) &&
    !trimmed.startsWith('{') &&
    !trimmed.startsWith('}') &&
    !trimmed.startsWith('<') &&
    !trimmed.startsWith('//')
  ) {
    candidateSegments.push(trimmed);
  }

  for (const segment of candidateSegments) {
    OTA_REGEX.lastIndex = 0;
    if (OTA_REGEX.test(segment)) {
      found.add('OTA');
    }
    SD_SERVER_REGEX.lastIndex = 0;
    if (SD_SERVER_REGEX.test(segment)) {
      found.add('sd-server');
    }
  }

  return [...found];
}

function findParenLabelMatches(line) {
  const scrubbed = line.replace(TECH_ATTR_REGEX, ' ').replace(URL_LITERAL_REGEX, ' ');
  const found = new Set();
  const candidateSegments = [];

  // Only inspect user-visible string literals and JSX tag text (never code expressions / function calls)
  STRING_LITERAL_REGEX.lastIndex = 0;
  let strMatch;
  while ((strMatch = STRING_LITERAL_REGEX.exec(scrubbed)) !== null) {
    candidateSegments.push(strMatch[0]);
  }
  JSX_BETWEEN_TAGS_REGEX.lastIndex = 0;
  let jsxMatch;
  while ((jsxMatch = JSX_BETWEEN_TAGS_REGEX.exec(scrubbed)) !== null) {
    candidateSegments.push(jsxMatch[1]);
  }
  const trimmed = scrubbed.trim();
  if (
    trimmed &&
    !CODE_DECL_PREFIX_REGEX.test(trimmed) &&
    !trimmed.includes('=>') &&
    !/=\s/.test(trimmed) &&
    !/\($/.test(trimmed) &&
    !trimmed.startsWith('{') &&
    !trimmed.startsWith('}') &&
    !trimmed.startsWith('<') &&
    !trimmed.startsWith('//')
  ) {
    candidateSegments.push(trimmed);
  }

  for (const segment of candidateSegments) {
    KNOWN_PAREN_LABEL_REGEX.lastIndex = 0;
    let m;
    while ((m = KNOWN_PAREN_LABEL_REGEX.exec(segment)) !== null) {
      if (/['"`=><]/.test(m[0])) continue;
      found.add(m[0]);
    }
  }

  return [...found];
}

function printCategoryReport(title, items, strictFailure) {
  const tag = strictFailure ? ' [STRICT FAIL]' : '';
  console.log(`\n## ${title}: ${items.length}건${tag}`);
  if (items.length === 0) return;

  const countsByFile = new Map();
  for (const item of items) {
    countsByFile.set(item.file, (countsByFile.get(item.file) || 0) + 1);
  }
  const topFiles = [...countsByFile.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10);
  console.log('상위 파일 (최대 10개):');
  for (const [file, count] of topFiles) {
    console.log(`  - ${file}: ${count}건`);
  }

  console.log('대표 위치 (최대 15건):');
  for (const item of items.slice(0, 15)) {
    const snippet = item.snippet.length > 100 ? `${item.snippet.slice(0, 97)}...` : item.snippet;
    console.log(`  - ${item.file}:${item.line} [${item.tokens.join(', ')}] ${snippet}`);
  }
}

const files = collectFiles(srcRoot).sort((a, b) => a.localeCompare(b));
const results = {
  forbiddenCopy: [],
  parenLabel: [],
  tinyFont: [],
  standaloneLightHex: [],
  multiColumn: [],
  aiProse: [],
};

for (const filePath of files) {
  const ext = path.extname(filePath);
  const relPath = path.relative(repoRoot, filePath).replaceAll('\\', '/');
  const raw = fs.readFileSync(filePath, 'utf8');
  const cleaned = stripCommentsAndNoise(raw, ext);
  const cleanedLines = cleaned.split(/\r?\n/);
  const rawLines = raw.split(/\r?\n/);

  const cssDarkLines = ext === '.css' ? buildCssDarkLineSet(cleanedLines) : new Set();
  const darkPaletteLines = ext === '.css' ? new Set() : buildDarkPaletteLineSet(cleanedLines);

  for (let idx = 0; idx < cleanedLines.length; idx += 1) {
    const line = cleanedLines[idx];
    const snippet = (rawLines[idx] ?? line).trim();

    if (UI_COPY_EXTS.has(ext) && line.trim()) {
      const words = findForbiddenCopyMatches(line);
      if (words.length > 0) {
        results.forbiddenCopy.push({ file: relPath, line: idx + 1, tokens: words, snippet });
      }
      const parens = findParenLabelMatches(line);
      if (parens.length > 0) {
        results.parenLabel.push({ file: relPath, line: idx + 1, tokens: parens, snippet });
      }
      const aiProseHits = findAiProseMatches(line);
      if (aiProseHits.length > 0) {
        results.aiProse.push({ file: relPath, line: idx + 1, tokens: aiProseHits, snippet });
      }
    }

    const tinyTokens = new Set();
    for (const pattern of TINY_FONT_PATTERNS) {
      pattern.lastIndex = 0;
      let m;
      while ((m = pattern.exec(line)) !== null) {
        tinyTokens.add(m[0]);
      }
    }
    if (tinyTokens.size > 0) {
      results.tinyFont.push({ file: relPath, line: idx + 1, tokens: [...tinyTokens], snippet });
    }

    HEX_F8FAFC_REGEX.lastIndex = 0;
    if (HEX_F8FAFC_REGEX.test(line) && !isSafeF8fafcLine(cleanedLines, idx, ext, cssDarkLines, darkPaletteLines)) {
      results.standaloneLightHex.push({ file: relPath, line: idx + 1, tokens: ['#F8FAFC'], snippet });
    }

    const colTokens = new Set();
    MULTI_COLUMN_REGEX.lastIndex = 0;
    let colMatch;
    while ((colMatch = MULTI_COLUMN_REGEX.exec(line)) !== null) {
      colTokens.add(colMatch[0]);
    }
    if (colTokens.size > 0) {
      results.multiColumn.push({ file: relPath, line: idx + 1, tokens: [...colTokens], snippet });
    }
  }
}

console.log(`=== RONA UI Design Guard (${isStrict ? 'strict' : 'report'}) ===`);
console.log(`스캔 경로: ${path.relative(process.cwd(), srcRoot) || 'src'} (대상 파일 ${files.length}개)`);
console.log(
  `요약: UI 금지어=${results.forbiddenCopy.length} | 괄호 라벨=${results.parenLabel.length} | 초소형 폰트=${results.tinyFont.length} | #F8FAFC 단독=${results.standaloneLightHex.length} | columns-[2-9]=${results.multiColumn.length} | AI 문체=${results.aiProse.length}`
);

printCategoryReport('1. UI 금지어 (.tsx/.jsx)', results.forbiddenCopy, isStrict && results.forbiddenCopy.length > 0);
printCategoryReport('2. 괄호 라벨 (.tsx/.jsx)', results.parenLabel, isStrict && results.parenLabel.length > 0);
printCategoryReport('3. 초소형 폰트', results.tinyFont, isStrict && results.tinyFont.length > 0);
printCategoryReport(
  '4. #F8FAFC 단독 하드코딩',
  results.standaloneLightHex,
  isStrict && results.standaloneLightHex.length > 0
);
printCategoryReport('5. 세로 채우기 columns-[2-9]', results.multiColumn, isStrict && results.multiColumn.length > 0);
printCategoryReport('6. AI 문체 · 번역투 · 과장 수식어 (.tsx/.jsx)', results.aiProse, isStrict && results.aiProse.length > 0);

const strictFailures = [];
if (results.forbiddenCopy.length > 0) strictFailures.push(`UI 금지어(${results.forbiddenCopy.length})`);
if (results.parenLabel.length > 0) strictFailures.push(`괄호 라벨(${results.parenLabel.length})`);
if (results.tinyFont.length > 0) strictFailures.push(`초소형 폰트(${results.tinyFont.length})`);
if (results.standaloneLightHex.length > 0) strictFailures.push(`#F8FAFC 단독(${results.standaloneLightHex.length})`);
if (results.multiColumn.length > 0) strictFailures.push(`columns-[2-9](${results.multiColumn.length})`);
if (results.aiProse.length > 0) strictFailures.push(`AI 문체(${results.aiProse.length})`);

if (isStrict) {
  if (strictFailures.length > 0) {
    console.error(`\n[STRICT FAIL] 해결 필요한 위반 항목: ${strictFailures.join(', ')}`);
    process.exitCode = 1;
  } else {
    console.log('\n[STRICT PASS] 금지어 · 괄호 라벨 · 초소형 폰트 · columns-[2-9] · #F8FAFC 단독 하드코딩 · AI 문체 0건');
  }
}
