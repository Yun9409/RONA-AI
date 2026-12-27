/**
 * OpenType / TrueType / WOFF2 binary helpers for variable-font (`fvar` `wght` axis) detection
 * and shared loaded-font metadata between host document and sandboxed RisuMessageView iframes.
 */

const SFNT_TRUETYPE = 0x00010000;
const SFNT_OTTO = 0x4f54544f; // 'OTTO'
const SFNT_TRUE = 0x74727565; // 'true'
const SFNT_TTCF = 0x74746366; // 'ttcf' (TrueType Collection)
const SFNT_WOFF2 = 0x774f4632; // 'wOF2'
const TAG_FVAR = 0x66766172; // 'fvar'
const TAG_WGHT = 0x77676874; // 'wght'

// WOFF2 known table tags table (W3C WOFF2 spec §5, index 0..62)
const WOFF2_KNOWN_TAGS: ReadonlyArray<string> = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post',
  'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT',
  'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea',
  'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH',
  'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar',
  'bdat', 'bloc', 'bsln', 'cvar', 'fvar', 'gvar', 'feat', 'fmtx',
  'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf',
  'Silf', 'Glat', 'Gloc', 'Feat', 'Sill',
];

function readUIntBase128(view: DataView, pos: number): { value: number; nextPos: number } | null {
  let accum = 0;
  for (let i = 0; i < 5; i += 1) {
    if (pos + i >= view.byteLength) return null;
    const b = view.getUint8(pos + i);
    if (i === 0 && b === 0x80) return null;
    if (accum & 0xfe000000) return null;
    accum = (accum << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) {
      return { value: accum >>> 0, nextPos: pos + i + 1 };
    }
  }
  return null;
}

function inspectWoff2ForFvar(view: DataView): boolean {
  if (view.byteLength < 48) return false;
  const numTables = view.getUint16(12, false);
  let pos = 48;
  for (let i = 0; i < numTables; i += 1) {
    if (pos >= view.byteLength) return false;
    const flags = view.getUint8(pos);
    pos += 1;
    const tagIdx = flags & 0x3f;
    let tagStr = '';
    if (tagIdx === 63) {
      if (pos + 4 > view.byteLength) return false;
      tagStr = String.fromCharCode(
        view.getUint8(pos),
        view.getUint8(pos + 1),
        view.getUint8(pos + 2),
        view.getUint8(pos + 3)
      );
      pos += 4;
    } else {
      tagStr = WOFF2_KNOWN_TAGS[tagIdx] || '';
    }
    const origLen = readUIntBase128(view, pos);
    if (!origLen) return false;
    pos = origLen.nextPos;
    const transformVer = (flags >> 6) & 0x03;
    const isGlyfOrLoca = tagIdx === 10 || tagIdx === 11;
    const hasTransformLen = isGlyfOrLoca ? transformVer === 0 : transformVer !== 0;
    if (hasTransformLen) {
      const trLen = readUIntBase128(view, pos);
      if (!trLen) return false;
      pos = trLen.nextPos;
    }
    if (tagStr === 'fvar' && origLen.value >= 16) {
      return true;
    }
  }
  return false;
}

function inspectSfntForFvarWght(view: DataView, sfntOffset: number): boolean {
  if (sfntOffset < 0 || sfntOffset + 12 > view.byteLength) return false;
  const tag = view.getUint32(sfntOffset, false);
  if (tag !== SFNT_TRUETYPE && tag !== SFNT_OTTO && tag !== SFNT_TRUE) {
    return false;
  }
  const numTables = view.getUint16(sfntOffset + 4, false);
  const tableDirStart = sfntOffset + 12;
  const maxTables = Math.min(numTables, Math.floor((view.byteLength - tableDirStart) / 16));
  for (let i = 0; i < maxTables; i += 1) {
    const entryOffset = tableDirStart + i * 16;
    if (view.getUint32(entryOffset, false) !== TAG_FVAR) continue;

    const tableOffset = view.getUint32(entryOffset + 8, false);
    const tableLength = view.getUint32(entryOffset + 12, false);
    if (tableLength < 16 || tableOffset + tableLength > view.byteLength) {
      return false;
    }
    const axesArrayOffset = view.getUint16(tableOffset + 4, false);
    const axisCount = view.getUint16(tableOffset + 8, false);
    const axisSize = view.getUint16(tableOffset + 10, false);
    if (axisCount === 0 || axisSize < 20) return false;

    const axesStart = tableOffset + axesArrayOffset;
    const fvarEnd = tableOffset + tableLength;
    for (let a = 0; a < axisCount; a += 1) {
      const recOff = axesStart + a * axisSize;
      if (recOff + 16 > fvarEnd) break;
      const axisTag = view.getUint32(recOff, false);
      if (axisTag !== TAG_WGHT) continue;
      // Fixed 16.16 signed integer values: minValue (+4), defaultValue (+8), maxValue (+12)
      const minVal = view.getInt32(recOff + 4, false) / 65536;
      const maxVal = view.getInt32(recOff + 12, false) / 65536;
      if (maxVal > minVal && maxVal >= 600) {
        return true;
      }
    }
    return false;
  }
  return false;
}

/**
 * Checks whether an OpenType/TrueType/WOFF2 font binary exposes a real variable `wght` axis
 * capable of bold weights (max >= 600, max > min).
 * Static fonts or fonts with non-`wght` `fvar` axes must be registered with `weight: '400'`
 * so Chromium enables synthetic bold (`font-synthesis: weight style`) for `<strong>` / `700`.
 */
export function hasOpenTypeFvarTable(bytes: ArrayBuffer | Uint8Array): boolean {
  const view =
    bytes instanceof Uint8Array
      ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : new DataView(bytes);
  if (view.byteLength < 12) return false;

  const magic = view.getUint32(0, false);
  if (magic === SFNT_WOFF2) {
    return inspectWoff2ForFvar(view);
  }
  if (magic === SFNT_TTCF) {
    if (view.byteLength < 16) return false;
    const numFonts = Math.min(view.getUint32(8, false), 16);
    for (let i = 0; i < numFonts; i += 1) {
      const offsetPos = 12 + i * 4;
      if (offsetPos + 4 > view.byteLength) break;
      const fontOffset = view.getUint32(offsetPos, false);
      if (inspectSfntForFvarWght(view, fontOffset)) return true;
    }
    return false;
  }

  return inspectSfntForFvarWght(view, 0);
}

export const hasOpenTypeWghtAxis = hasOpenTypeFvarTable;

export interface KoraLoadedFontMeta {
  systemLoaded: boolean;
  systemIsVariableWght: boolean;
  systemHasBoldCompanion: boolean;
  customFontDataUrl: string;
  customFontIsVariableWght: boolean;
}

export const KORA_FONT_META_CHANGED_EVENT = 'kora:font-meta-changed';

let loadedFontMeta: KoraLoadedFontMeta = {
  systemLoaded: false,
  systemIsVariableWght: false,
  systemHasBoldCompanion: false,
  customFontDataUrl: '',
  customFontIsVariableWght: false,
};

export function getLoadedFontMeta(): KoraLoadedFontMeta {
  return loadedFontMeta;
}

export function updateLoadedFontMeta(patch: Partial<KoraLoadedFontMeta>): void {
  loadedFontMeta = { ...loadedFontMeta, ...patch };
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(KORA_FONT_META_CHANGED_EVENT, { detail: loadedFontMeta }));
  }
}

export function dataUrlToUint8Array(dataUrl: string): Uint8Array | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return null;
  const header = dataUrl.slice(0, commaIdx).toLowerCase();
  const payload = dataUrl.slice(commaIdx + 1).trim();
  if (!payload) return null;
  try {
    if (header.includes(';base64')) {
      if (typeof Buffer !== 'undefined') {
        const buf = Buffer.from(payload, 'base64');
        return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      }
      const bin = atob(payload);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        out[i] = bin.charCodeAt(i);
      }
      return out;
    }
    const decoded = decodeURIComponent(payload);
    return new TextEncoder().encode(decoded);
  } catch {
    return null;
  }
}
