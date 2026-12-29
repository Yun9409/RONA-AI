import { Inflate, Unzlib } from 'fflate';
import type { EngineSettings } from '../types/studio';
import { parseDocumentViaPcServer } from './mobileNodeClient';
import { canUsePcEmbeddingServer } from './unifiedEmbeddingRouter';
import {
  clearKnowledgeDocuments,
  removeKnowledgeDocument,
  upsertKnowledgeDocuments,
  type KnowledgeDocumentScope,
} from './unifiedRagEngine';

export const MAX_PDF_INFLATE_BYTES = 32 * 1024 * 1024;
export const DEFAULT_DOC_CHUNK_CHARS = 420;
export const DEFAULT_DOC_OVERLAP_CHARS = 60;
export const KNOWLEDGE_DOCS_CHANGED_EVENT = 'rona-knowledge-docs-changed';

export interface KoreanDocChunk {
  index: number;
  title: string;
  content: string;
  pageStart: number;
  pageEnd: number;
  charCount: number;
}

export interface StoredKnowledgeDocument {
  docId: string;
  docTitle: string;
  fileName: string;
  format: 'pdf' | 'txt' | 'md';
  scope: KnowledgeDocumentScope;
  targetId?: string;
  pageCount: number;
  totalChars: number;
  removedRepeatedLines: number;
  chunks: KoreanDocChunk[];
  createdAt: number;
  updatedAt: number;
}

export interface ParsedClientDocument {
  ok: boolean;
  fileName: string;
  format: 'pdf' | 'txt' | 'md';
  pageCount: number;
  totalChars: number;
  removedRepeatedLines: number;
  scannedOrEmpty?: boolean;
  warning?: string;
  chunks: KoreanDocChunk[];
  parsedBy: 'pc_server' | 'client_local';
}

// ───────────────────── 텍스트 디코딩 & NFC 자모 정규화 ─────────────────────

function normalizeTextNfc(raw: string): string {
  return raw
    .replace(/\uFEFF/g, '')
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .normalize('NFC');
}

export function decodeKoreanBytes(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return '';
  if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return normalizeTextNfc(new TextDecoder('utf-8').decode(bytes.subarray(3)));
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return normalizeTextNfc(new TextDecoder('utf-16le').decode(bytes.subarray(2)));
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return normalizeTextNfc(new TextDecoder('utf-16be').decode(bytes.subarray(2)));
  }
  try {
    return normalizeTextNfc(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    try {
      return normalizeTextNfc(new TextDecoder('euc-kr', { fatal: false }).decode(bytes));
    } catch {
      return normalizeTextNfc(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
    }
  }
}

// ───────────────────── 클라이언트 무설치 PDF 파서 (fflate) ─────────────────────

function bytesToLatin1(bytes: Uint8Array): string {
  let out = '';
  const step = 32768;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + step));
    out += String.fromCharCode(...slice);
  }
  return out;
}

function inflateWithBombGuard(raw: Uint8Array, maxBytes: number): Uint8Array {
  const runStream = (Ctor: typeof Unzlib | typeof Inflate, data: Uint8Array): Uint8Array => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    let bombExceeded = false;
    const inflator = new Ctor((chunk) => {
      total += chunk.byteLength;
      if (total > maxBytes) {
        bombExceeded = true;
        throw new Error('PDF_INFLATE_BOMB_LIMIT');
      }
      chunks.push(chunk);
    });
    inflator.push(data, true);
    if (bombExceeded) {
      throw new Error('PDF_INFLATE_BOMB_LIMIT');
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return merged;
  };

  let trimmedEnd = raw.length;
  while (trimmedEnd > 0 && (raw[trimmedEnd - 1] === 0x0a || raw[trimmedEnd - 1] === 0x0d)) {
    trimmedEnd -= 1;
  }
  const candidates = trimmedEnd !== raw.length ? [raw, raw.subarray(0, trimmedEnd)] : [raw];
  let lastErr: unknown = null;
  for (const cand of candidates) {
    for (const Ctor of [Unzlib, Inflate] as const) {
      try {
        return runStream(Ctor, cand);
      } catch (err) {
        if (err instanceof Error && err.message === 'PDF_INFLATE_BOMB_LIMIT') {
          throw new Error('PDF 압축 해제 크기가 안전 한도 32MB를 초과했습니다.');
        }
        lastErr = err;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('FlateDecode 스트림 해제에 실패했습니다.');
}

interface ToUnicodeCMap {
  byLen: Map<number, Map<string, string>>;
  lengthsDesc: number[];
}

function createCMap(): ToUnicodeCMap {
  return { byLen: new Map(), lengthsDesc: [] };
}

function addCMapEntry(cmap: ToUnicodeCMap, srcHexRaw: string, value: string): void {
  const key = srcHexRaw.replace(/\s+/g, '').toUpperCase();
  if (!key || key.length % 2 !== 0 || !value) return;
  let bucket = cmap.byLen.get(key.length);
  if (!bucket) {
    bucket = new Map();
    cmap.byLen.set(key.length, bucket);
    cmap.lengthsDesc = [...cmap.byLen.keys()].sort((a, b) => b - a);
  }
  bucket.set(key, value);
}

function hexToBytes(hexRaw: string): Uint8Array {
  const clean = hexRaw.replace(/\s+/g, '');
  const padded = clean.length % 2 === 0 ? clean : `${clean}0`;
  const out = new Uint8Array(padded.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function bytesToHexUpper(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}

function decodeUtf16BeHex(hexRaw: string): string {
  const raw = hexToBytes(hexRaw);
  if (raw.length === 0) return '';
  if (raw.length === 1) return String.fromCharCode(raw[0]);
  const start = raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff ? 2 : 0;
  const slice = raw.subarray(start);
  const evenLen = slice.length - (slice.length % 2);
  if (evenLen <= 0) return '';
  return new TextDecoder('utf-16be').decode(slice.subarray(0, evenLen));
}

function parseToUnicodeCMap(cmapText: string): ToUnicodeCMap {
  const cmap = createCMap();
  for (const m of cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const p of m[1].matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>/g)) {
      const dst = decodeUtf16BeHex(p[2]);
      if (dst) addCMapEntry(cmap, p[1], dst);
    }
  }
  for (const m of cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const r of m[1].matchAll(
      /<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*(?:\[([\s\S]*?)\]|<([0-9A-Fa-f\s]+)>)/g
    )) {
      const startHex = r[1].replace(/\s+/g, '').toUpperCase();
      const endHex = r[2].replace(/\s+/g, '').toUpperCase();
      const startCode = parseInt(startHex, 16);
      const endCode = parseInt(endHex, 16);
      if (!Number.isFinite(startCode) || !Number.isFinite(endCode) || endCode < startCode) continue;
      const count = Math.min(endCode - startCode + 1, 65536);
      if (r[3] !== undefined) {
        const arrItems = [...r[3].matchAll(/<([0-9A-Fa-f\s]+)>/g)];
        for (let i = 0; i < Math.min(count, arrItems.length); i++) {
          const srcKey = (startCode + i).toString(16).toUpperCase().padStart(startHex.length, '0');
          const dst = decodeUtf16BeHex(arrItems[i][1]);
          if (dst) addCMapEntry(cmap, srcKey, dst);
        }
      } else if (r[4] !== undefined) {
        const baseClean = r[4].replace(/\s+/g, '').toUpperCase();
        const baseVal = parseInt(baseClean, 16);
        for (let i = 0; i < count; i++) {
          const srcKey = (startCode + i).toString(16).toUpperCase().padStart(startHex.length, '0');
          const dstHex = (baseVal + i).toString(16).toUpperCase().padStart(baseClean.length, '0');
          const dst = decodeUtf16BeHex(dstHex);
          if (dst) addCMapEntry(cmap, srcKey, dst);
        }
      }
    }
  }
  return cmap;
}

function mergeCMaps(list: ToUnicodeCMap[]): ToUnicodeCMap {
  const merged = createCMap();
  for (const cm of list) {
    for (const [, bucket] of cm.byLen) {
      for (const [k, v] of bucket) addCMapEntry(merged, k, v);
    }
  }
  return merged;
}

function decodeHexWithCMap(hexClean: string, cmap: ToUnicodeCMap): { text: string; hitRatio: number } {
  if (!hexClean || cmap.lengthsDesc.length === 0) return { text: '', hitRatio: 0 };
  const upper = hexClean.toUpperCase();
  let pos = 0;
  let hits = 0;
  let total = 0;
  let out = '';
  while (pos < upper.length) {
    let matched = false;
    for (const len of cmap.lengthsDesc) {
      if (pos + len > upper.length) continue;
      const mapped = cmap.byLen.get(len)?.get(upper.slice(pos, pos + len));
      if (mapped !== undefined) {
        out += mapped;
        pos += len;
        hits += 1;
        total += 1;
        matched = true;
        break;
      }
    }
    if (!matched) {
      const step = Math.min(2, upper.length - pos);
      const b = parseInt(upper.slice(pos, pos + step), 16);
      if (Number.isFinite(b) && b >= 0x20 && b <= 0x7e) out += String.fromCharCode(b);
      pos += step;
      total += 1;
    }
  }
  return { text: out, hitRatio: total > 0 ? hits / total : 0 };
}

function looksLikeUtf16BeHex(hexClean: string): boolean {
  if (hexClean.length < 4 || hexClean.length % 4 !== 0) return false;
  let hits = 0;
  const units = hexClean.length / 4;
  for (let i = 0; i < hexClean.length; i += 4) {
    const code = parseInt(hexClean.slice(i, i + 4), 16);
    if (
      (code >= 0x0020 && code <= 0x007e) ||
      code === 0x000a ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0x1100 && code <= 0x11ff) ||
      (code >= 0x3130 && code <= 0x318f) ||
      (code >= 0x4e00 && code <= 0x9fff)
    ) {
      hits += 1;
    }
  }
  return hits / units >= 0.7;
}

function decodePdfHex(hexRaw: string, primary?: ToUnicodeCMap, fallback?: ToUnicodeCMap): string {
  const clean = hexRaw.replace(/\s+/g, '');
  if (!clean) return '';
  if (clean.toUpperCase().startsWith('FEFF')) return decodeUtf16BeHex(clean);
  if (primary && primary.lengthsDesc.length > 0) {
    const r = decodeHexWithCMap(clean, primary);
    if (r.hitRatio >= 0.45) return r.text;
  }
  if (fallback && fallback.lengthsDesc.length > 0) {
    const r = decodeHexWithCMap(clean, fallback);
    if (r.hitRatio >= 0.45) return r.text;
  }
  if (looksLikeUtf16BeHex(clean)) return decodeUtf16BeHex(clean);
  const bytes = hexToBytes(clean);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return bytesToLatin1(bytes);
  }
}

function unescapePdfLiteral(raw: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code !== 0x5c) {
      out.push(code & 0xff);
      continue;
    }
    i += 1;
    if (i >= raw.length) break;
    const next = raw[i];
    if (next === 'n') out.push(0x0a);
    else if (next === 'r') out.push(0x0d);
    else if (next === 't') out.push(0x09);
    else if (next === 'b') out.push(0x08);
    else if (next === 'f') out.push(0x0c);
    else if (next === '(' || next === ')' || next === '\\') out.push(next.charCodeAt(0));
    else if (next === '\r') {
      if (raw[i + 1] === '\n') i += 1;
    } else if (next === '\n') {
      /* line continuation */
    } else if (next >= '0' && next <= '7') {
      let oct = next;
      if (i + 1 < raw.length && raw[i + 1] >= '0' && raw[i + 1] <= '7') oct += raw[++i];
      if (i + 1 < raw.length && raw[i + 1] >= '0' && raw[i + 1] <= '7') oct += raw[++i];
      out.push(parseInt(oct, 8) & 0xff);
    } else {
      out.push(next.charCodeAt(0) & 0xff);
    }
  }
  return new Uint8Array(out);
}

function decodePdfLiteral(raw: string, primary?: ToUnicodeCMap, fallback?: ToUnicodeCMap): string {
  const bytes = unescapePdfLiteral(raw);
  if (bytes.length === 0) return '';
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return decodeUtf16BeHex(bytesToHexUpper(bytes));
  }
  const hex = bytesToHexUpper(bytes);
  if (primary && primary.lengthsDesc.length > 0) {
    const r = decodeHexWithCMap(hex, primary);
    if (r.hitRatio >= 0.5) return r.text;
  }
  if (fallback && fallback.lengthsDesc.length > 0) {
    const r = decodeHexWithCMap(hex, fallback);
    if (r.hitRatio >= 0.5) return r.text;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return bytesToLatin1(bytes);
  }
}

type PdfToken =
  | { kind: 'literal'; value: string }
  | { kind: 'hex'; value: string }
  | { kind: 'name'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'array'; items: PdfToken[] }
  | { kind: 'op'; value: string };

function tokenizeContentStream(src: string): PdfToken[] {
  const tokens: PdfToken[] = [];
  const len = src.length;
  let i = 0;

  const skipWs = () => {
    while (i < len) {
      const c = src[i];
      if (c === '%') {
        while (i < len && src[i] !== '\n' && src[i] !== '\r') i += 1;
      } else if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\0') {
        i += 1;
      } else break;
    }
  };

  const readOne = (): PdfToken | null => {
    skipWs();
    if (i >= len) return null;
    const c = src[i];
    if (c === '(') {
      i += 1;
      let depth = 1;
      let out = '';
      while (i < len && depth > 0) {
        const ch = src[i];
        if (ch === '\\' && i + 1 < len) {
          out += ch + src[i + 1];
          i += 2;
          continue;
        }
        if (ch === '(') depth += 1;
        else if (ch === ')') {
          depth -= 1;
          if (depth === 0) {
            i += 1;
            break;
          }
        }
        out += ch;
        i += 1;
      }
      return { kind: 'literal', value: out };
    }
    if (c === '<' && src[i + 1] === '<') {
      i += 2;
      let depth = 1;
      while (i < len && depth > 0) {
        if (src[i] === '<' && src[i + 1] === '<') {
          depth += 1;
          i += 2;
        } else if (src[i] === '>' && src[i + 1] === '>') {
          depth -= 1;
          i += 2;
        } else i += 1;
      }
      return { kind: 'op', value: '<<>>' };
    }
    if (c === '<') {
      i += 1;
      const start = i;
      while (i < len && src[i] !== '>') i += 1;
      const hex = src.slice(start, i);
      if (i < len && src[i] === '>') i += 1;
      return { kind: 'hex', value: hex };
    }
    if (c === '[') {
      i += 1;
      const items: PdfToken[] = [];
      while (i < len) {
        skipWs();
        if (i >= len) break;
        if (src[i] === ']') {
          i += 1;
          break;
        }
        const item = readOne();
        if (!item) break;
        items.push(item);
      }
      return { kind: 'array', items };
    }
    if (c === '/') {
      i += 1;
      const start = i;
      while (i < len && !/[\s()<>[\]{}/%]/.test(src[i])) i += 1;
      return { kind: 'name', value: src.slice(start, i) };
    }
    if (c === "'" || c === '"') {
      i += 1;
      return { kind: 'op', value: c };
    }
    const start = i;
    while (i < len && !/[\s()<>[\]{}/%"]/.test(src[i])) {
      if (src[i] === "'") break;
      i += 1;
    }
    const word = src.slice(start, i);
    if (!word) {
      i += 1;
      return null;
    }
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) return { kind: 'number', value: Number(word) };
    return { kind: 'op', value: word };
  };

  while (i < len) {
    const tok = readOne();
    if (!tok) break;
    tokens.push(tok);
  }
  return tokens;
}

function extractStreamText(
  streamText: string,
  fontCMapByName: Map<string, ToUnicodeCMap>,
  globalCMap: ToUnicodeCMap
): string {
  if (!streamText.includes('BT') && !streamText.includes('Tj') && !streamText.includes('TJ')) {
    return '';
  }
  const tokens = tokenizeContentStream(streamText);
  const operands: PdfToken[] = [];
  let inText = false;
  let currentFont = '';
  let lastY: number | null = null;
  let out = '';

  const nl = () => {
    if (out.length > 0 && !out.endsWith('\n')) out += '\n';
  };
  const decodeTok = (tok: PdfToken): string => {
    const primary = currentFont ? fontCMapByName.get(currentFont) : undefined;
    if (tok.kind === 'hex') return decodePdfHex(tok.value, primary, globalCMap);
    if (tok.kind === 'literal') return decodePdfLiteral(tok.value, primary, globalCMap);
    return '';
  };

  for (const tok of tokens) {
    if (tok.kind !== 'op') {
      operands.push(tok);
      continue;
    }
    const op = tok.value;
    if (op === 'BT') {
      inText = true;
      lastY = null;
      operands.length = 0;
      continue;
    }
    if (op === 'ET') {
      if (inText) nl();
      inText = false;
      operands.length = 0;
      continue;
    }
    if (op === 'Tf') {
      const f = operands.length >= 2 ? operands[operands.length - 2] : undefined;
      if (f?.kind === 'name') currentFont = f.value;
      operands.length = 0;
      continue;
    }
    if (!inText) {
      operands.length = 0;
      continue;
    }
    if (op === 'Td' || op === 'TD') {
      const ty = operands[operands.length - 1];
      if (ty?.kind === 'number' && Math.abs(ty.value) > 0.5) nl();
    } else if (op === 'Tm') {
      const y = operands[operands.length - 1];
      if (y?.kind === 'number') {
        if (lastY !== null && Math.abs(y.value - lastY) > 1.5) nl();
        lastY = y.value;
      }
    } else if (op === 'T*') {
      nl();
    } else if (op === 'Tj') {
      const s = operands[operands.length - 1];
      if (s) out += decodeTok(s);
    } else if (op === "'" || op === '"') {
      nl();
      const s = operands[operands.length - 1];
      if (s) out += decodeTok(s);
    } else if (op === 'TJ') {
      const arr = operands[operands.length - 1];
      if (arr?.kind === 'array') {
        for (const item of arr.items) {
          if (item.kind === 'hex' || item.kind === 'literal') out += decodeTok(item);
          else if (item.kind === 'number' && item.value < -180 && out.length > 0 && !/\s$/.test(out)) {
            out += ' ';
          }
        }
      }
    }
    operands.length = 0;
  }

  return out
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .normalize('NFC')
    .trim();
}

function extractOuterDict(text: string): string {
  const start = text.indexOf('<<');
  if (start < 0) return '';
  let depth = 0;
  for (let i = start; i < text.length - 1; i++) {
    if (text[i] === '<' && text[i + 1] === '<') {
      depth += 1;
      i += 1;
    } else if (text[i] === '>' && text[i + 1] === '>') {
      depth -= 1;
      i += 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return text.slice(start);
}

export function extractTextFromPdfBytesClient(pdfBytes: Uint8Array): {
  ok: boolean;
  pages: string[];
  pageCount: number;
  scannedOrEmpty?: boolean;
  warning?: string;
} {
  if (!pdfBytes || pdfBytes.byteLength < 8) {
    return {
      ok: false,
      pages: [],
      pageCount: 0,
      scannedOrEmpty: true,
      warning: '유효하지 않거나 비어 있는 PDF 파일입니다.',
    };
  }

  const latin1 = bytesToLatin1(pdfBytes);
  const objects = new Map<number, { id: number; dict: string; decoded?: Uint8Array }>();
  const ordered: Array<{ id: number; dict: string; decoded?: Uint8Array }> = [];
  let remainingBudget = MAX_PDF_INFLATE_BYTES;

  const objRe = /(?:^|[\r\n\s])(\d+)\s+\d+\s+obj\b/g;
  let match: RegExpExecArray | null;
  while ((match = objRe.exec(latin1)) !== null) {
    const id = Number(match[1]);
    const bodyStart = match.index + match[0].length;
    const endObjIdx = latin1.indexOf('endobj', bodyStart);
    if (endObjIdx < 0) break;

    const body = latin1.slice(bodyStart, endObjIdx);
    const streamKwIdx = body.indexOf('stream');
    let dict = '';
    let decoded: Uint8Array | undefined;

    if (streamKwIdx >= 0) {
      dict = extractOuterDict(body.slice(0, streamKwIdx));
      let dataOffset = streamKwIdx + 'stream'.length;
      if (body[dataOffset] === '\r' && body[dataOffset + 1] === '\n') dataOffset += 2;
      else if (body[dataOffset] === '\n' || body[dataOffset] === '\r') dataOffset += 1;
      const endStreamIdx = body.lastIndexOf('endstream');
      if (endStreamIdx > dataOffset) {
        let absStart = bodyStart + dataOffset;
        let absEnd = bodyStart + endStreamIdx;
        if (absEnd > absStart && pdfBytes[absEnd - 1] === 0x0a) absEnd -= 1;
        if (absEnd > absStart && pdfBytes[absEnd - 1] === 0x0d) absEnd -= 1;
        const raw = pdfBytes.subarray(absStart, absEnd);

        const isIgnored =
          /\/Subtype\s*\/Image\b|\/Length1\b|\/Subtype\s*\/(?:Type1C|CIDFontType0C|OpenType)\b|\/Type\s*\/Metadata\b/i.test(
            dict
          );
        const isFlate = /\/FlateDecode\b|\/Fl\b/.test(dict);
        if (!isIgnored) {
          if (isFlate) {
            if (remainingBudget <= 0) {
              throw new Error('PDF 압축 해제 크기가 안전 한도 32MB를 초과했습니다.');
            }
            try {
              const out = inflateWithBombGuard(raw, remainingBudget);
              remainingBudget -= out.byteLength;
              decoded = out;
            } catch (err) {
              if (err instanceof Error && err.message.includes('안전 한도')) throw err;
              decoded = undefined;
            }
          } else {
            decoded = raw;
          }
        }
      }
    } else {
      dict = extractOuterDict(body);
    }

    const entry = { id, dict, decoded };
    objects.set(id, entry);
    ordered.push(entry);
    objRe.lastIndex = endObjIdx + 'endobj'.length;
  }

  const cmapByObjId = new Map<number, ToUnicodeCMap>();
  const cmapIds = new Set<number>();
  for (const obj of ordered) {
    if (!obj.decoded) continue;
    const text = bytesToLatin1(obj.decoded);
    if (text.includes('begincmap') || text.includes('beginbfchar') || text.includes('beginbfrange')) {
      const parsed = parseToUnicodeCMap(text);
      if (parsed.lengthsDesc.length > 0) {
        cmapByObjId.set(obj.id, parsed);
        cmapIds.add(obj.id);
      }
    }
  }
  const globalCMap = mergeCMaps([...cmapByObjId.values()]);

  const fontObjToCMap = new Map<number, ToUnicodeCMap>();
  for (const obj of ordered) {
    const m = obj.dict.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
    if (m) {
      const cm = cmapByObjId.get(Number(m[1]));
      if (cm) fontObjToCMap.set(obj.id, cm);
    }
  }
  const fontCMapByName = new Map<string, ToUnicodeCMap>();
  for (const obj of ordered) {
    for (const fm of obj.dict.matchAll(/\/([A-Za-z0-9_+-]+)\s+(\d+)\s+\d+\s+R/g)) {
      const cm = fontObjToCMap.get(Number(fm[2]));
      if (cm) fontCMapByName.set(fm[1], cm);
    }
  }

  const pages: string[] = [];
  for (const obj of ordered) {
    if (!/\/Type\s*\/Page\b/.test(obj.dict) || /\/Type\s*\/Pages\b/.test(obj.dict)) continue;
    const cids: number[] = [];
    const single = obj.dict.match(/\/Contents\s+(\d+)\s+\d+\s+R/);
    if (single) cids.push(Number(single[1]));
    else {
      const arr = obj.dict.match(/\/Contents\s*\[([\s\S]*?)\]/);
      if (arr) {
        for (const r of arr[1].matchAll(/(\d+)\s+\d+\s+R/g)) cids.push(Number(r[1]));
      }
    }
    if (cids.length === 0) continue;
    const parts: string[] = [];
    for (const cid of cids) {
      const st = objects.get(cid);
      if (!st?.decoded || cmapIds.has(cid)) continue;
      const t = extractStreamText(bytesToLatin1(st.decoded), fontCMapByName, globalCMap);
      if (t) parts.push(t);
    }
    pages.push(parts.join('\n').trim());
  }

  if (pages.length === 0 || pages.every((p) => p.length === 0)) {
    pages.length = 0;
    for (const obj of ordered) {
      if (!obj.decoded || cmapIds.has(obj.id)) continue;
      const text = bytesToLatin1(obj.decoded);
      if (!text.includes('BT')) continue;
      const t = extractStreamText(text, fontCMapByName, globalCMap);
      if (t) pages.push(t);
    }
  }

  const meaningful = pages.join('').replace(/\s+/g, '').length;
  if (meaningful < 4) {
    return {
      ok: false,
      pages: [],
      pageCount: pages.length,
      scannedOrEmpty: true,
      warning:
        '텍스트 레이어가 없는 스캔 이미지 PDF이거나 텍스트를 추출할 수 없습니다. 텍스트가 포함된 PDF, TXT 또는 MD 파일을 사용해 주세요.',
    };
  }
  return { ok: true, pages, pageCount: pages.length };
}

// ───────────────────── 반복 머리글·바닥글 제거 및 한국어 문장 경계 청킹 ─────────────────────

function headerSig(line: string): string {
  return line.normalize('NFC').trim().replace(/\d+/g, '#').replace(/\s+/g, ' ').toLowerCase();
}

export function stripRepeatedHeadersFooters(pages: string[]): { pages: string[]; removedCount: number } {
  if (pages.length < 3) {
    return { pages: pages.map((p) => p.normalize('NFC').trim()), removedCount: 0 };
  }
  const pageLines = pages.map((p) =>
    p.normalize('NFC').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  );
  const nonEmpty = pageLines.filter((l) => l.length > 0).length;
  if (nonEmpty < 3) return { pages: pages.map((p) => p.normalize('NFC').trim()), removedCount: 0 };

  const topMap = new Map<string, number>();
  const botMap = new Map<string, number>();
  for (const lines of pageLines) {
    if (lines.length === 0) continue;
    if (lines[0].length <= 120) {
      const s = headerSig(lines[0]);
      topMap.set(s, (topMap.get(s) ?? 0) + 1);
    }
    if (lines.length >= 2 && lines[lines.length - 1].length <= 120) {
      const s = headerSig(lines[lines.length - 1]);
      botMap.set(s, (botMap.get(s) ?? 0) + 1);
    }
  }

  const threshold = Math.ceil(nonEmpty * 0.6);
  const repTop = new Set([...topMap.entries()].filter(([, c]) => c >= threshold).map(([s]) => s));
  const repBot = new Set([...botMap.entries()].filter(([, c]) => c >= threshold).map(([s]) => s));

  let removedCount = 0;
  const cleaned = pageLines.map((lines) => {
    const arr = [...lines];
    if (arr.length > 1 && arr[0].length <= 120 && repTop.has(headerSig(arr[0]))) {
      arr.shift();
      removedCount += 1;
    }
    if (arr.length > 1 && arr[arr.length - 1].length <= 120 && repBot.has(headerSig(arr[arr.length - 1]))) {
      arr.pop();
      removedCount += 1;
    }
    return arr.join('\n').trim();
  });
  return { pages: cleaned, removedCount };
}

function splitSentences(text: string): string[] {
  const clean = text.normalize('NFC').trim();
  if (!clean) return [];
  const parts = clean.split(/(?<=[.!?。！？])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  return parts.length > 0 ? parts : [clean];
}

function overlapTail(text: string, overlapChars: number): string {
  if (overlapChars <= 0 || text.length <= overlapChars) return text;
  const slice = text.slice(text.length - overlapChars);
  const sp = slice.indexOf(' ');
  if (sp > 0 && sp < Math.floor(overlapChars * 0.45)) return slice.slice(sp + 1).trim();
  return slice.trim();
}

export function chunkKoreanPages(
  pages: string[],
  defaultTitle: string,
  chunkChars = DEFAULT_DOC_CHUNK_CHARS,
  overlapChars = DEFAULT_DOC_OVERLAP_CHARS
): KoreanDocChunk[] {
  const maxC = Math.max(120, Math.min(2000, Math.round(chunkChars)));
  const ovC = Math.max(0, Math.min(Math.floor(maxC / 2), Math.round(overlapChars)));

  let currentTitle = defaultTitle.normalize('NFC').trim();
  const segs: Array<{ title: string; text: string; page: number; isHeadingStart?: boolean }> = [];

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const pageNum = pIdx + 1;
    const lines = pages[pIdx].normalize('NFC').split(/\r?\n/);
    let para: string[] = [];
    const flush = (isHeadingStart = false) => {
      const joined = para.join('\n').trim();
      para = [];
      if (!joined) return;
      for (const s of splitSentences(joined)) {
        segs.push({ title: currentTitle, text: s, page: pageNum, isHeadingStart });
        isHeadingStart = false;
      }
    };
    for (const rawLine of lines) {
      const line = rawLine.trim();
      const hm = line.match(/^(#{1,3})\s+(.+)$/);
      if (hm) {
        flush();
        currentTitle = hm[2].trim();
        segs.push({ title: currentTitle, text: `${hm[1]} ${currentTitle}`, page: pageNum, isHeadingStart: true });
        continue;
      }
      if (!line) {
        flush();
        continue;
      }
      para.push(line);
    }
    flush();
  }

  if (segs.length === 0) return [];
  const chunks: KoreanDocChunk[] = [];
  let buf = '';
  let title = segs[0].title;
  let pStart = segs[0].page;
  let pEnd = segs[0].page;

  const emit = () => {
    const content = buf.normalize('NFC').trim();
    if (!content) return;
    chunks.push({
      index: chunks.length,
      title,
      content,
      pageStart: pStart,
      pageEnd: pEnd,
      charCount: content.length,
    });
  };

  for (const seg of segs) {
    if (seg.isHeadingStart && buf.length >= Math.floor(maxC * 0.45)) {
      emit();
      buf = seg.text;
      title = seg.title;
      pStart = seg.page;
      pEnd = seg.page;
      continue;
    }
    if (seg.text.length > maxC) {
      if (buf.trim()) {
        emit();
        buf = '';
      }
      let cursor = 0;
      while (cursor < seg.text.length) {
        let end = Math.min(seg.text.length, cursor + maxC);
        if (end < seg.text.length) {
          const w = seg.text.slice(cursor, end);
          const bp = Math.max(w.lastIndexOf('. '), w.lastIndexOf('다.'), w.lastIndexOf('요.'), w.lastIndexOf(' '));
          if (bp > Math.floor(maxC * 0.55)) end = cursor + bp + 1;
        }
        const piece = seg.text.slice(cursor, end).normalize('NFC').trim();
        if (piece) {
          chunks.push({
            index: chunks.length,
            title: seg.title,
            content: piece,
            pageStart: seg.page,
            pageEnd: seg.page,
            charCount: piece.length,
          });
        }
        if (end >= seg.text.length) break;
        cursor = Math.max(cursor + 1, end - ovC);
      }
      title = seg.title;
      pStart = seg.page;
      pEnd = seg.page;
      continue;
    }
    const cand = buf ? `${buf}\n${seg.text}` : seg.text;
    if (cand.length <= maxC) {
      if (!buf) {
        title = seg.title;
        pStart = seg.page;
      }
      buf = cand;
      pEnd = seg.page;
    } else {
      const prev = buf;
      emit();
      const ov = overlapTail(prev, ovC);
      title = seg.title || title;
      pStart = seg.page;
      pEnd = seg.page;
      buf = ov && ov.length + seg.text.length + 1 <= maxC ? `${ov}\n${seg.text}` : seg.text;
    }
  }
  if (buf.trim()) emit();
  return chunks;
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  const step = 32768;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + step)));
  }
  return btoa(bin);
}

function detectFormat(fileName: string, mimeType?: string): 'pdf' | 'txt' | 'md' {
  const fn = (fileName || '').toLowerCase();
  const mt = (mimeType || '').toLowerCase();
  if (fn.endsWith('.pdf') || mt.includes('pdf')) return 'pdf';
  if (fn.endsWith('.md') || fn.endsWith('.markdown') || mt.includes('markdown')) return 'md';
  return 'txt';
}

/**
 * 한국어 .pdf / .txt / .md 문서를 파싱·청킹합니다.
 * - PC 서버가 연결되어 있고 외부 클라우드 API가 아닌 경우 PC 서버 /api/rag/parse-document 우선 시도
 * - 외부 클라우드 API 활성 시에는 절대 PC 서버를 호출하지 않고 클라이언트 로컬 파서로만 처리
 */
export async function parseKoreanDocumentClientOrServer(params: {
  fileName: string;
  mimeType?: string;
  bytes?: Uint8Array;
  text?: string;
  settings?: EngineSettings | null;
  chunkChars?: number;
  overlapChars?: number;
  signal?: AbortSignal;
}): Promise<ParsedClientDocument> {
  const fileName = (params.fileName || 'document.txt').normalize('NFC').trim();
  const format = detectFormat(fileName, params.mimeType);
  const chunkChars = params.chunkChars ?? DEFAULT_DOC_CHUNK_CHARS;
  const overlapChars = params.overlapChars ?? DEFAULT_DOC_OVERLAP_CHARS;

  // 외부 클라우드 API 격리 준수: canUsePcEmbeddingServer는 isExternalCloudApiLlm === true일 때 항상 false
  if (params.settings && canUsePcEmbeddingServer(params.settings)) {
    try {
      const pcRes = await parseDocumentViaPcServer(params.settings, {
        fileName,
        mimeType: params.mimeType,
        contentBase64: params.bytes ? uint8ToBase64(params.bytes) : undefined,
        text: params.bytes ? undefined : params.text,
        chunkChars,
        overlapChars,
        signal: params.signal,
      });
      if (pcRes?.ok && Array.isArray(pcRes.chunks) && pcRes.chunks.length > 0) {
        return {
          ok: true,
          fileName: pcRes.fileName || fileName,
          format: pcRes.format || format,
          pageCount: pcRes.pageCount || 1,
          totalChars: pcRes.totalChars || 0,
          removedRepeatedLines: pcRes.removedRepeatedLines || 0,
          chunks: pcRes.chunks.map((c) => ({
            ...c,
            title: String(c.title || '').normalize('NFC'),
            content: String(c.content || '').normalize('NFC'),
          })),
          parsedBy: 'pc_server',
        };
      }
      if (pcRes?.scannedOrEmpty) {
        return {
          ok: false,
          fileName,
          format,
          pageCount: pcRes.pageCount || 0,
          totalChars: 0,
          removedRepeatedLines: 0,
          scannedOrEmpty: true,
          warning: pcRes.warning || '문서에서 텍스트를 추출하지 못했습니다.',
          chunks: [],
          parsedBy: 'pc_server',
        };
      }
    } catch {
      /* PC 서버 오프라인·오류 시 로컬 fflate 파서로 안전 폴백 */
    }
  }

  const defaultTitle = fileName.replace(/\.(pdf|txt|md|markdown)$/i, '').normalize('NFC');
  let rawPages: string[] = [];

  if (format === 'pdf') {
    if (!params.bytes || params.bytes.byteLength === 0) {
      return {
        ok: false,
        fileName,
        format,
        pageCount: 0,
        totalChars: 0,
        removedRepeatedLines: 0,
        scannedOrEmpty: true,
        warning: 'PDF 파일 데이터가 비어 있습니다.',
        chunks: [],
        parsedBy: 'client_local',
      };
    }
    const extracted = extractTextFromPdfBytesClient(params.bytes);
    if (!extracted.ok) {
      return {
        ok: false,
        fileName,
        format,
        pageCount: extracted.pageCount,
        totalChars: 0,
        removedRepeatedLines: 0,
        scannedOrEmpty: extracted.scannedOrEmpty,
        warning: extracted.warning,
        chunks: [],
        parsedBy: 'client_local',
      };
    }
    rawPages = extracted.pages;
  } else {
    const decoded = params.bytes
      ? decodeKoreanBytes(params.bytes)
      : normalizeTextNfc(params.text || '');
    if (!decoded.trim()) {
      return {
        ok: false,
        fileName,
        format,
        pageCount: 0,
        totalChars: 0,
        removedRepeatedLines: 0,
        scannedOrEmpty: true,
        warning: '문서 본문이 비어 있습니다.',
        chunks: [],
        parsedBy: 'client_local',
      };
    }
    rawPages = decoded.includes('\f') ? decoded.split('\f') : [decoded];
  }

  const { pages: cleanedPages, removedCount } = stripRepeatedHeadersFooters(rawPages);
  const chunks = chunkKoreanPages(cleanedPages, defaultTitle, chunkChars, overlapChars);
  const totalChars = cleanedPages.reduce((sum, p) => sum + p.length, 0);

  return {
    ok: chunks.length > 0,
    fileName,
    format,
    pageCount: cleanedPages.length,
    totalChars,
    removedRepeatedLines: removedCount,
    chunks,
    ...(chunks.length === 0
      ? { scannedOrEmpty: true, warning: '추출 가능한 문서 텍스트가 없습니다.' }
      : {}),
    parsedBy: 'client_local',
  };
}

// ───────────────────── IndexedDB 영구 지식 문서 저장소 (rona_knowledge_docs_v1) ─────────────────────

const KNOWLEDGE_DOCS_DB = 'rona_knowledge_docs_v1';
const KNOWLEDGE_DOCS_STORE = 'documents';

const memoryDocStore = new Map<string, StoredKnowledgeDocument>();
let docsDbPromise: Promise<IDBDatabase | null> | null = null;
let docsHydrated = false;

function openKnowledgeDocsDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (docsDbPromise) return docsDbPromise;
  const openPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(KNOWLEDGE_DOCS_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(KNOWLEDGE_DOCS_STORE)) {
          db.createObjectStore(KNOWLEDGE_DOCS_STORE, { keyPath: 'docId' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          if (docsDbPromise === openPromise) docsDbPromise = null;
        };
        db.onversionchange = () => {
          db.close();
          if (docsDbPromise === openPromise) docsDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        if (docsDbPromise === openPromise) docsDbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        if (docsDbPromise === openPromise) docsDbPromise = null;
        resolve(null);
      };
    } catch {
      if (docsDbPromise === openPromise) docsDbPromise = null;
      resolve(null);
    }
  });
  docsDbPromise = openPromise;
  return openPromise;
}

function emitDocsChanged(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent(KNOWLEDGE_DOCS_CHANGED_EVENT));
    } catch {
      /* ignore */
    }
  }
}

function indexDocsInRag(docs: StoredKnowledgeDocument[]): void {
  if (docs.length === 0) return;
  upsertKnowledgeDocuments(
    docs.map((d) => ({
      docId: d.docId,
      docTitle: d.docTitle,
      scope: d.scope,
      targetId: d.targetId,
      chunks: d.chunks,
      updatedAt: d.updatedAt,
    }))
  );
}

export async function loadAllKnowledgeDocuments(): Promise<StoredKnowledgeDocument[]> {
  const db = await openKnowledgeDocsDb();
  let docs: StoredKnowledgeDocument[] = [];
  if (db) {
    docs = await new Promise<StoredKnowledgeDocument[]>((resolve) => {
      try {
        const tx = db.transaction(KNOWLEDGE_DOCS_STORE, 'readonly');
        const req = tx.objectStore(KNOWLEDGE_DOCS_STORE).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    memoryDocStore.clear();
    for (const d of docs) memoryDocStore.set(d.docId, d);
  } else {
    docs = Array.from(memoryDocStore.values());
  }
  docs.sort((a, b) => b.updatedAt - a.updatedAt);
  indexDocsInRag(docs);
  docsHydrated = true;
  return docs;
}

export async function hydrateKnowledgeDocumentsToRag(): Promise<StoredKnowledgeDocument[]> {
  if (docsHydrated && memoryDocStore.size > 0) {
    const docs = Array.from(memoryDocStore.values());
    indexDocsInRag(docs);
    return docs;
  }
  return loadAllKnowledgeDocuments();
}

export async function listKnowledgeDocuments(filter?: {
  scope?: KnowledgeDocumentScope;
  targetId?: string;
}): Promise<StoredKnowledgeDocument[]> {
  const all = await loadAllKnowledgeDocuments();
  if (!filter?.scope) return all;
  return all.filter((d) => {
    if (d.scope !== filter.scope) return false;
    if (filter.scope === 'global') return true;
    return !filter.targetId || d.targetId === filter.targetId;
  });
}

export async function saveKnowledgeDocument(doc: StoredKnowledgeDocument): Promise<StoredKnowledgeDocument> {
  memoryDocStore.set(doc.docId, doc);
  const db = await openKnowledgeDocsDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(KNOWLEDGE_DOCS_STORE, 'readwrite');
        tx.objectStore(KNOWLEDGE_DOCS_STORE).put(doc);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  indexDocsInRag([doc]);
  emitDocsChanged();
  return doc;
}

export async function deleteKnowledgeDocument(docId: string): Promise<void> {
  memoryDocStore.delete(docId);
  const db = await openKnowledgeDocsDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(KNOWLEDGE_DOCS_STORE, 'readwrite');
        tx.objectStore(KNOWLEDGE_DOCS_STORE).delete(docId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  removeKnowledgeDocument(docId);
  emitDocsChanged();
}

export async function clearAllStoredKnowledgeDocuments(): Promise<void> {
  memoryDocStore.clear();
  docsHydrated = false;
  const db = await openKnowledgeDocsDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(KNOWLEDGE_DOCS_STORE, 'readwrite');
        tx.objectStore(KNOWLEDGE_DOCS_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  clearKnowledgeDocuments();
  emitDocsChanged();
}

export async function ingestKnowledgeDocument(params: {
  fileName: string;
  mimeType?: string;
  bytes?: Uint8Array;
  text?: string;
  docTitle?: string;
  scope: KnowledgeDocumentScope;
  targetId?: string;
  settings?: EngineSettings | null;
  chunkChars?: number;
  overlapChars?: number;
  signal?: AbortSignal;
}): Promise<{ ok: true; document: StoredKnowledgeDocument; parsedBy: 'pc_server' | 'client_local' } | { ok: false; warning: string; scannedOrEmpty?: boolean }> {
  const parsed = await parseKoreanDocumentClientOrServer({
    fileName: params.fileName,
    mimeType: params.mimeType,
    bytes: params.bytes,
    text: params.text,
    settings: params.settings,
    chunkChars: params.chunkChars,
    overlapChars: params.overlapChars,
    signal: params.signal,
  });

  if (!parsed.ok || parsed.chunks.length === 0) {
    return {
      ok: false,
      warning: parsed.warning || '문서에서 텍스트를 추출하지 못했습니다.',
      scannedOrEmpty: parsed.scannedOrEmpty,
    };
  }

  const now = Date.now();
  const cleanFileName = parsed.fileName.normalize('NFC');
  const docTitle = (
    params.docTitle?.trim() || cleanFileName.replace(/\.(pdf|txt|md|markdown)$/i, '')
  ).normalize('NFC');
  const docId = `kdoc-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  const stored: StoredKnowledgeDocument = {
    docId,
    docTitle,
    fileName: cleanFileName,
    format: parsed.format,
    scope: params.scope,
    targetId: params.scope === 'global' ? undefined : params.targetId,
    pageCount: parsed.pageCount,
    totalChars: parsed.totalChars,
    removedRepeatedLines: parsed.removedRepeatedLines,
    chunks: parsed.chunks,
    createdAt: now,
    updatedAt: now,
  };

  await saveKnowledgeDocument(stored);
  return { ok: true, document: stored, parsedBy: parsed.parsedBy };
}
