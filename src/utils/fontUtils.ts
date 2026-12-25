/**
 * OpenType / TrueType sfnt binary helpers for variable-font (`fvar`) detection.
 */

const SFNT_TRUETYPE = 0x00010000;
const SFNT_OTTO = 0x4f54544f; // 'OTTO'
const SFNT_TRUE = 0x74727565; // 'true'
const SFNT_TTCF = 0x74746366; // 'ttcf' (TrueType Collection)
const TAG_FVAR = 0x66766172; // 'fvar'

function inspectSfntForFvar(view: DataView, sfntOffset: number): boolean {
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
    if (view.getUint32(entryOffset, false) === TAG_FVAR) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether an OpenType/TrueType font binary declares an `fvar` variable-axis table.
 * Static fonts without `fvar` must be registered with `weight: '400'` so Chromium enables
 * synthetic bold (`font-synthesis: weight style`) for `font-weight: 700` / `<strong>`.
 */
export function hasOpenTypeFvarTable(bytes: ArrayBuffer | Uint8Array): boolean {
  const view =
    bytes instanceof Uint8Array
      ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : new DataView(bytes);
  if (view.byteLength < 12) return false;

  const magic = view.getUint32(0, false);
  if (magic === SFNT_TTCF) {
    if (view.byteLength < 16) return false;
    const numFonts = Math.min(view.getUint32(8, false), 16);
    for (let i = 0; i < numFonts; i += 1) {
      const offsetPos = 12 + i * 4;
      if (offsetPos + 4 > view.byteLength) break;
      const fontOffset = view.getUint32(offsetPos, false);
      if (inspectSfntForFvar(view, fontOffset)) return true;
    }
    return false;
  }

  return inspectSfntForFvar(view, 0);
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
