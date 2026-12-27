import '../adapters/bootstrapKoreanTags';

export interface KoreanTagStorageAdapter {
  getValue<T>(key: string): Promise<T | null>;
  setValue<T>(key: string, value: T): Promise<void>;
  deleteValue(key: string): Promise<void>;
}

const IDB_KEY_BASE_CSV = 'rona_korean_tags_base_csv_v1';
const IDB_KEY_BASE_META = 'rona_korean_tags_base_meta_v1';
const IDB_KEY_CUSTOM_TAGS = 'rona_korean_tags_custom_entries_v1';
const LS_KEY_CUSTOM_TAGS_MIRROR = 'rona_korean_tags_custom_mirror_v1';
const LS_KEY_BASE_META_MIRROR = 'rona_korean_tags_base_meta_mirror_v1';
const LS_KEY_ACTIVE_PRESET = 'kora_korean_tag_preset_v1';

function createDefaultStorageAdapter(): KoreanTagStorageAdapter {
  return {
    async getValue() {
      return null;
    },
    async setValue() {},
    async deleteValue() {},
  };
}

// Hoisted `var` prevents TDZ when circular bootstrapKoreanTags configures storage before this module body runs.
var storageAdapter!: KoreanTagStorageAdapter;
if (!storageAdapter) {
  storageAdapter = createDefaultStorageAdapter();
}

export function configureKoreanTagStorage(adapter: Partial<KoreanTagStorageAdapter>): void {
  storageAdapter = { ...(storageAdapter || createDefaultStorageAdapter()), ...adapter };
}

export function configureKoreanTagBaseUrl(_baseUrl: string): void {
  // Base tag dictionary is delivered purely via rona-mod-tag-dict OTA mini-app.
}

export function getKoreanTagPresetRemoteUrl(_fileName: string): string {
  return '';
}

export type TagDictionaryPresetId = 'betterwaifu_kr' | 'danbooru_kr' | 'custom';

export interface TagDictionaryPresetInfo {
  id: Exclude<TagDictionaryPresetId, 'custom'>;
  label: string;
  shortLabel: string;
  assetUrl: string;
  fileName: string;
  approxCount: number;
}

export const TAG_DICTIONARY_PRESETS: readonly TagDictionaryPresetInfo[] = [
  {
    id: 'danbooru_kr',
    label: '한국어 태그 사전 팩',
    shortLabel: '한국어 태그 사전',
    assetUrl: '',
    fileName: 'korean-tags.csv',
    approxCount: 152801,
  },
];

export const DEFAULT_TAG_DICTIONARY_PRESET: Exclude<TagDictionaryPresetId, 'custom'> = 'danbooru_kr';
export const TAG_DICTIONARY_CHANGED_EVENT = 'kora:tag-dict-changed';
export const BUILTIN_KOREAN_DANBOORU_CSV = '';

export interface KoreanTagEntry {
  tag: string;
  rawTag: string;
  ko: string;
  category?: string;
  keywords?: string;
  description?: string;
  tagCategory?: number;
  postCount?: number;
  isCustom?: boolean;
  searchKo: string;
  searchKw?: string;
  searchEn: string;
}

export interface CustomKoreanTagRecord {
  tag: string;
  ko: string;
  category?: string;
  keywords?: string;
  description?: string;
  updatedAt?: string;
}

export interface KoreanTagDictionaryMeta {
  count: number;
  isCustom: boolean;
  fileName: string;
  presetId?: TagDictionaryPresetId;
  sourceVersion?: string;
  sizeBytes?: number;
  updatedAt?: string;
}

export interface LoadedKoreanTagDictionary {
  entries: KoreanTagEntry[];
  meta: KoreanTagDictionaryMeta;
}

interface StoredBaseMeta {
  count: number;
  sizeBytes: number;
  sourceVersion?: string;
  fileName: string;
  updatedAt: string;
  categories?: string[];
}

let parsedBaseCache: KoreanTagEntry[] | null = null;
let parsedBaseMetaCache: StoredBaseMeta | null = null;
let customTagsCache: CustomKoreanTagRecord[] | null = null;
let combinedCache: LoadedKoreanTagDictionary | null = null;
let inFlightLoad: Promise<LoadedKoreanTagDictionary> | null = null;

export function hasHangul(str: string): boolean {
  return /[가-힣ㄱ-ㅎㅏ-ㅣ\u3131-\u318E\uAC00-\uD7A3]/.test(str);
}

export function meetsAutocompleteMinLength(token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed) return false;
  return hasHangul(trimmed) ? trimmed.length >= 1 : trimmed.length >= 2;
}

function splitCsvRow(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function decodeKoreanCsvBytes(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('euc-kr').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

export interface ParsedKoreanTagRichText {
  category?: string;
  description?: string;
  keywords?: string;
}

export function parseKoreanTagRichText(
  rawKo: string,
  categoryIntern?: Map<string, string>
): ParsedKoreanTagRichText {
  const trimmed = rawKo.trim();
  if (!trimmed) return {};

  let rest = trimmed;
  let category: string | undefined;

  if (rest.startsWith('[')) {
    const closeIdx = rest.indexOf(']');
    if (closeIdx > 1) {
      const rawCat = rest.slice(1, closeIdx).trim();
      if (rawCat) {
        if (categoryIntern) {
          let interned = categoryIntern.get(rawCat);
          if (interned === undefined) {
            interned = rawCat;
            categoryIntern.set(rawCat, interned);
          }
          category = interned;
        } else {
          category = rawCat;
        }
      }
      rest = rest.slice(closeIdx + 1).trim();
    }
  }

  const kwMarker = '<키워드>';
  const kwIdx = rest.indexOf(kwMarker);
  let description: string | undefined;
  let keywords: string | undefined;

  if (kwIdx !== -1) {
    const beforeKw = rest.slice(0, kwIdx).trim();
    const afterKw = rest
      .slice(kwIdx + kwMarker.length)
      .trim()
      .replace(/\.+$/, '')
      .trim();
    if (beforeKw) description = beforeKw;
    if (afterKw) keywords = afterKw;
  } else if (rest) {
    if (category) description = rest;
    else keywords = rest;
  }

  return {
    ...(category ? { category } : {}),
    ...(description ? { description } : {}),
    ...(keywords ? { keywords } : {}),
  };
}

function isAsciiDigits(str: string): boolean {
  if (!str) return false;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 48 || code > 57) return false;
  }
  return true;
}

export function parseKoreanTagCsv(csvText: string): KoreanTagEntry[] {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/);
  const seen = new Map<string, KoreanTagEntry>();
  const categoryIntern = new Map<string, string>();

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('#')) continue;

    let rawEn = '';
    let ko = '';
    let tagCategory: number | undefined;
    let postCount: number | undefined;
    let parsedFast = false;

    if (raw.charCodeAt(0) !== 34) {
      const c1 = raw.indexOf(',');
      if (c1 > 0) {
        const c2 = raw.indexOf(',', c1 + 1);
        const c3 = c2 > c1 ? raw.indexOf(',', c2 + 1) : -1;
        if (c3 > c2) {
          const col1 = raw.slice(c1 + 1, c2).trim();
          const col2 = raw.slice(c2 + 1, c3).trim();
          if (isAsciiDigits(col1) && isAsciiDigits(col2)) {
            const col4Raw = raw.slice(c3 + 1).trim();
            if (!col4Raw.startsWith('"')) {
              rawEn = raw.slice(0, c1).trim();
              tagCategory = Number(col1);
              postCount = Number(col2);
              ko = col4Raw;
              parsedFast = true;
            } else if (
              col4Raw.length >= 2 &&
              col4Raw.endsWith('"') &&
              !col4Raw.slice(1, -1).includes('"')
            ) {
              rawEn = raw.slice(0, c1).trim();
              tagCategory = Number(col1);
              postCount = Number(col2);
              ko = col4Raw.slice(1, -1).trim();
              parsedFast = true;
            }
          }
        }
      }
    }

    if (!parsedFast) {
      const cols = splitCsvRow(raw);
      if (cols.length === 0) continue;
      if (
        i === 0 &&
        /^(tag|english|en|name|키워드|태그)$/i.test(cols[0]) &&
        cols.length >= 2 &&
        /^(ko|kr|korean|translation|meaning|한국어|번역|뜻|설명|category)$/i.test(cols[1])
      ) {
        continue;
      }
      if (cols.length === 1) {
        rawEn = cols[0];
      } else {
        const isDanbooruNumeric =
          cols.length >= 4 && /^\d+$/.test(cols[1]) && /^\d+$/.test(cols[2]);
        if (isDanbooruNumeric) {
          rawEn = cols[0];
          tagCategory = Number(cols[1]);
          postCount = Number(cols[2]);
          ko = cols.slice(3).join(', ').trim();
        } else if (hasHangul(cols[0]) && !hasHangul(cols[1])) {
          ko = cols[0];
          rawEn = cols[1];
        } else {
          rawEn = cols[0];
          ko = cols[1];
        }
      }
    }

    const rawTag = rawEn.trim();
    if (!rawTag) continue;
    const normTag = (rawTag.includes('_') ? rawTag.replace(/_/g, ' ') : rawTag)
      .replace(/\s+/g, ' ')
      .trim();
    const tag = normTag === rawTag ? rawTag : normTag;
    const key = tag.toLowerCase();
    const rawLower = rawTag.toLowerCase();
    const searchEn = rawLower === key ? key : `${key} ${rawLower}`;
    const koTrimmed = ko.trim();
    const rich = koTrimmed ? parseKoreanTagRichText(koTrimmed, categoryIntern) : {};
    const searchKw = rich.keywords ? rich.keywords.toLowerCase().replace(/\s+/g, '') : undefined;
    const hasExtraRich = Boolean(rich.description || rich.category);
    const searchKo = koTrimmed
      ? hasExtraRich
        ? `${rich.keywords || ''} ${rich.description || ''} ${rich.category || ''}`
            .toLowerCase()
            .replace(/\s+/g, '')
        : searchKw ?? koTrimmed.toLowerCase().replace(/\s+/g, '')
      : '';

    seen.set(key, {
      tag,
      rawTag,
      ko: koTrimmed,
      ...(rich.category ? { category: rich.category } : {}),
      ...(rich.keywords ? { keywords: rich.keywords } : {}),
      ...(rich.description ? { description: rich.description } : {}),
      ...(tagCategory !== undefined ? { tagCategory } : {}),
      ...(postCount !== undefined ? { postCount } : {}),
      searchKo,
      ...(searchKw ? { searchKw } : {}),
      searchEn,
    });
  }

  return Array.from(seen.values());
}

function customRecordToEntry(rec: CustomKoreanTagRecord): KoreanTagEntry {
  const rawTag = rec.tag.trim();
  const tag = rawTag.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const key = tag.toLowerCase();
  const rawLower = rawTag.toLowerCase();
  const ko = (rec.ko || '').trim();
  const kw = (rec.keywords || ko).trim();
  const desc = (rec.description || '').trim();
  const cat = (rec.category || '').trim();
  return {
    tag,
    rawTag,
    ko,
    ...(cat ? { category: cat } : {}),
    ...(kw ? { keywords: kw } : {}),
    ...(desc ? { description: desc } : {}),
    isCustom: true,
    searchEn: rawLower === key ? key : `${key} ${rawLower}`,
    searchKw: kw ? kw.toLowerCase().replace(/\s+/g, '') : undefined,
    searchKo: `${kw} ${desc} ${cat}`.toLowerCase().replace(/\s+/g, ''),
  };
}

function readCustomTagsSync(): CustomKoreanTagRecord[] {
  if (customTagsCache) return customTagsCache;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(LS_KEY_CUSTOM_TAGS_MIRROR);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          customTagsCache = parsed.filter(
            (x): x is CustomKoreanTagRecord =>
              Boolean(x && typeof x === 'object' && typeof x.tag === 'string' && x.tag.trim())
          );
          return customTagsCache;
        }
      }
    }
  } catch {
    // ignore
  }
  return [];
}

function readBaseMetaSync(): StoredBaseMeta | null {
  if (parsedBaseMetaCache) return parsedBaseMetaCache;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(LS_KEY_BASE_META_MIRROR);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredBaseMeta;
        if (parsed && typeof parsed.count === 'number') {
          parsedBaseMetaCache = parsed;
          return parsed;
        }
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function extractTopCategories(entries: KoreanTagEntry[]): string[] {
  const counts = new Map<string, number>();
  for (let i = 0; i < entries.length; i++) {
    const rawCat = entries[i].category;
    if (!rawCat) continue;
    const top = rawCat.split('>')[0]?.trim() || rawCat.trim();
    if (!top) continue;
    counts.set(top, (counts.get(top) || 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14)
    .map(([name]) => name);
}

function rebuildCombinedCache(): LoadedKoreanTagDictionary {
  const customList = readCustomTagsSync();
  const baseEntries = parsedBaseCache || [];
  const metaRec = readBaseMetaSync();

  const mergedMap = new Map<string, KoreanTagEntry>();
  for (const c of customList) {
    const entry = customRecordToEntry(c);
    mergedMap.set(entry.tag.toLowerCase(), entry);
  }
  for (let i = 0; i < baseEntries.length; i++) {
    const item = baseEntries[i];
    const key = item.tag.toLowerCase();
    if (!mergedMap.has(key)) {
      mergedMap.set(key, item);
    }
  }
  const entries = Array.from(mergedMap.values());
  const dict: LoadedKoreanTagDictionary = {
    entries,
    meta: {
      count: entries.length,
      isCustom: customList.length > 0 && baseEntries.length === 0,
      fileName: metaRec?.fileName || '',
      presetId: baseEntries.length > 0 ? 'danbooru_kr' : 'custom',
      sourceVersion: metaRec?.sourceVersion,
      sizeBytes: metaRec?.sizeBytes || 0,
      updatedAt: metaRec?.updatedAt,
    },
  };
  combinedCache = dict;
  return dict;
}

function dispatchTagDictionaryChanged(presetId: TagDictionaryPresetId = 'danbooru_kr'): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(TAG_DICTIONARY_CHANGED_EVENT, { detail: { presetId } }));
  }
}

export function getTagDictionaryPresetInfo(
  presetId: Exclude<TagDictionaryPresetId, 'custom'>
): TagDictionaryPresetInfo {
  return TAG_DICTIONARY_PRESETS.find((p) => p.id === presetId) || TAG_DICTIONARY_PRESETS[0];
}

export function hasCustomKoreanTagCsvSync(): boolean {
  const custom = readCustomTagsSync();
  const meta = readBaseMetaSync();
  return custom.length > 0 || Boolean(meta && meta.count > 0);
}

export function getActiveTagDictionaryPresetId(): TagDictionaryPresetId {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(LS_KEY_ACTIVE_PRESET);
      if (saved === 'betterwaifu_kr' || saved === 'danbooru_kr' || saved === 'custom') {
        return saved;
      }
    }
  } catch {
    // ignore
  }
  return DEFAULT_TAG_DICTIONARY_PRESET;
}

export function setActiveTagDictionaryPresetId(presetId: TagDictionaryPresetId): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LS_KEY_ACTIVE_PRESET, presetId);
    }
  } catch {
    // ignore
  }
  dispatchTagDictionaryChanged(presetId);
}

export function trimKoreanTagDictionaryCache(): void {
  parsedBaseCache = null;
  combinedCache = null;
}

if (typeof window !== 'undefined') {
  window.addEventListener('kora:engine-memory-trim', trimKoreanTagDictionaryCache);
  window.addEventListener('kora:memory-cleanup', trimKoreanTagDictionaryCache);
}

export function getCachedTagDictionaryPreset(
  _presetId: TagDictionaryPresetId
): LoadedKoreanTagDictionary | null {
  return combinedCache;
}

export async function listUserCustomTags(): Promise<CustomKoreanTagRecord[]> {
  if (customTagsCache) return [...customTagsCache];
  const fromIdb = await storageAdapter.getValue<CustomKoreanTagRecord[]>(IDB_KEY_CUSTOM_TAGS);
  if (Array.isArray(fromIdb)) {
    customTagsCache = fromIdb.filter(
      (x): x is CustomKoreanTagRecord =>
        Boolean(x && typeof x === 'object' && typeof x.tag === 'string' && x.tag.trim())
    );
    try {
      localStorage.setItem(LS_KEY_CUSTOM_TAGS_MIRROR, JSON.stringify(customTagsCache));
    } catch {}
    return [...customTagsCache];
  }
  return [...readCustomTagsSync()];
}

export async function upsertUserCustomTag(
  entry: CustomKoreanTagRecord
): Promise<{ entry: CustomKoreanTagRecord; customCount: number }> {
  const cleanTag = entry.tag.trim();
  if (!cleanTag) {
    throw new Error('태그 이름이 비어 있습니다.');
  }
  const normalized: CustomKoreanTagRecord = {
    tag: cleanTag,
    ko: (entry.ko || '').trim(),
    ...(entry.category?.trim() ? { category: entry.category.trim() } : {}),
    ...(entry.keywords?.trim() ? { keywords: entry.keywords.trim() } : {}),
    ...(entry.description?.trim() ? { description: entry.description.trim() } : {}),
    updatedAt: new Date().toISOString(),
  };
  const list = await listUserCustomTags();
  const key = cleanTag.toLowerCase().replace(/_/g, ' ');
  const next = [
    normalized,
    ...list.filter((item) => item.tag.toLowerCase().replace(/_/g, ' ') !== key),
  ];
  customTagsCache = next;
  await storageAdapter.setValue(IDB_KEY_CUSTOM_TAGS, next);
  try {
    localStorage.setItem(LS_KEY_CUSTOM_TAGS_MIRROR, JSON.stringify(next));
  } catch {}
  rebuildCombinedCache();
  dispatchTagDictionaryChanged('custom');
  return { entry: normalized, customCount: next.length };
}

export async function deleteUserCustomTag(tag: string): Promise<{ customCount: number }> {
  const key = tag.trim().toLowerCase().replace(/_/g, ' ');
  const list = await listUserCustomTags();
  const next = list.filter((item) => item.tag.toLowerCase().replace(/_/g, ' ') !== key);
  customTagsCache = next;
  await storageAdapter.setValue(IDB_KEY_CUSTOM_TAGS, next);
  try {
    localStorage.setItem(LS_KEY_CUSTOM_TAGS_MIRROR, JSON.stringify(next));
  } catch {}
  rebuildCombinedCache();
  dispatchTagDictionaryChanged('custom');
  return { customCount: next.length };
}

export async function importKoreanTagDictionaryCsv(
  csvText: string,
  opts?: { sourceVersion?: string; fileName?: string }
): Promise<{
  ok: boolean;
  count: number;
  sizeBytes: number;
  sourceVersion?: string;
  fileName: string;
}> {
  const entries = parseKoreanTagCsv(csvText);
  if (entries.length === 0) {
    throw new Error('유효한 태그 항목을 찾지 못했습니다.');
  }
  const sizeBytes = new TextEncoder().encode(csvText).byteLength;
  const fileName = (opts?.fileName || 'korean-tags.csv').trim();
  const categories = extractTopCategories(entries);
  const meta: StoredBaseMeta = {
    count: entries.length,
    sizeBytes,
    sourceVersion: opts?.sourceVersion || '1.0.0',
    fileName,
    updatedAt: new Date().toISOString(),
    categories,
  };
  await storageAdapter.setValue(IDB_KEY_BASE_CSV, csvText);
  await storageAdapter.setValue(IDB_KEY_BASE_META, meta);
  try {
    localStorage.setItem(LS_KEY_BASE_META_MIRROR, JSON.stringify(meta));
  } catch {}
  parsedBaseCache = entries;
  parsedBaseMetaCache = meta;
  await listUserCustomTags();
  rebuildCombinedCache();
  dispatchTagDictionaryChanged('danbooru_kr');
  return {
    ok: true,
    count: entries.length,
    sizeBytes,
    sourceVersion: meta.sourceVersion,
    fileName,
  };
}

export async function clearKoreanTagBaseDictionary(): Promise<{ ok: boolean; clearedCount: number }> {
  const prevCount = readBaseMetaSync()?.count || parsedBaseCache?.length || 0;
  await storageAdapter.deleteValue(IDB_KEY_BASE_CSV);
  await storageAdapter.deleteValue(IDB_KEY_BASE_META);
  try {
    localStorage.removeItem(LS_KEY_BASE_META_MIRROR);
  } catch {}
  parsedBaseCache = null;
  parsedBaseMetaCache = null;
  await listUserCustomTags();
  rebuildCombinedCache();
  dispatchTagDictionaryChanged('custom');
  return { ok: true, clearedCount: prevCount };
}

export async function getKoreanTagDictionaryStatus(): Promise<{
  installed: boolean;
  count: number;
  customCount: number;
  totalCount: number;
  sourceVersion?: string;
  fileName?: string;
  sizeBytes: number;
  updatedAt?: string;
  categories: string[];
}> {
  const [meta, customList] = await Promise.all([
    storageAdapter.getValue<StoredBaseMeta>(IDB_KEY_BASE_META).then((m) => m || readBaseMetaSync()),
    listUserCustomTags(),
  ]);
  if (meta) {
    parsedBaseMetaCache = meta;
    try {
      localStorage.setItem(LS_KEY_BASE_META_MIRROR, JSON.stringify(meta));
    } catch {}
  }
  const baseCount = meta?.count || 0;
  const customCount = customList.length;
  return {
    installed: baseCount > 0,
    count: baseCount,
    customCount,
    totalCount: baseCount + customCount,
    sourceVersion: meta?.sourceVersion,
    fileName: meta?.fileName,
    sizeBytes: meta?.sizeBytes || 0,
    updatedAt: meta?.updatedAt,
    categories: meta?.categories || [],
  };
}

export async function loadTagDictionaryPresetAsync(
  _presetId?: TagDictionaryPresetId
): Promise<LoadedKoreanTagDictionary> {
  if (combinedCache && (parsedBaseCache !== null || !readBaseMetaSync()?.count)) {
    return combinedCache;
  }
  if (inFlightLoad) return inFlightLoad;

  inFlightLoad = (async () => {
    await listUserCustomTags();
    const [storedCsv, storedMeta] = await Promise.all([
      storageAdapter.getValue<string>(IDB_KEY_BASE_CSV),
      storageAdapter.getValue<StoredBaseMeta>(IDB_KEY_BASE_META),
    ]);
    if (storedMeta) {
      parsedBaseMetaCache = storedMeta;
      try {
        localStorage.setItem(LS_KEY_BASE_META_MIRROR, JSON.stringify(storedMeta));
      } catch {}
    }
    if (typeof storedCsv === 'string' && storedCsv.trim()) {
      parsedBaseCache = parseKoreanTagCsv(storedCsv);
      if (!parsedBaseMetaCache) {
        parsedBaseMetaCache = {
          count: parsedBaseCache.length,
          sizeBytes: new TextEncoder().encode(storedCsv).byteLength,
          fileName: 'korean-tags.csv',
          updatedAt: new Date().toISOString(),
          categories: extractTopCategories(parsedBaseCache),
        };
      }
    } else {
      parsedBaseCache = [];
    }
    return rebuildCombinedCache();
  })().finally(() => {
    inFlightLoad = null;
  });

  return inFlightLoad;
}

export async function loadActiveKoreanTagDictionaryAsync(): Promise<LoadedKoreanTagDictionary> {
  return loadTagDictionaryPresetAsync(getActiveTagDictionaryPresetId());
}

export function loadActiveKoreanTagDictionary(): LoadedKoreanTagDictionary {
  if (combinedCache) return combinedCache;
  // Zero-byte instant boot: only custom tags until OTA base dictionary is hydrated from IDB
  return rebuildCombinedCache();
}

export function saveCustomKoreanTagCsv(
  csvText: string,
  fileName: string
): LoadedKoreanTagDictionary {
  const entries = parseKoreanTagCsv(csvText);
  if (entries.length === 0) {
    throw new Error('CSV에서 유효한 태그를 찾지 못했습니다.');
  }
  const sizeBytes = new TextEncoder().encode(csvText).byteLength;
  const meta: StoredBaseMeta = {
    count: entries.length,
    sizeBytes,
    sourceVersion: 'custom',
    fileName,
    updatedAt: new Date().toISOString(),
    categories: extractTopCategories(entries),
  };
  parsedBaseCache = entries;
  parsedBaseMetaCache = meta;
  void storageAdapter.setValue(IDB_KEY_BASE_CSV, csvText);
  void storageAdapter.setValue(IDB_KEY_BASE_META, meta);
  try {
    localStorage.setItem(LS_KEY_BASE_META_MIRROR, JSON.stringify(meta));
  } catch {}
  const dict = rebuildCombinedCache();
  dispatchTagDictionaryChanged('custom');
  return dict;
}

export function resetKoreanTagDictionary(): LoadedKoreanTagDictionary {
  void clearKoreanTagBaseDictionary();
  parsedBaseCache = [];
  parsedBaseMetaCache = null;
  return rebuildCombinedCache();
}

export function exportActiveKoreanTagCsv(
  entries: KoreanTagEntry[],
  maxEntries?: number
): string {
  const target =
    typeof maxEntries === 'number' && maxEntries > 0 && entries.length > maxEntries
      ? entries.slice(0, maxEntries)
      : entries;
  const lines = target.map((e) => {
    const safeTag = e.rawTag.includes(',') ? `"${e.rawTag.replace(/"/g, '""')}"` : e.rawTag;
    const safeKo = e.ko.includes(',') ? `"${e.ko.replace(/"/g, '""')}"` : e.ko;
    return safeKo ? `${safeTag},${safeKo}` : safeTag;
  });
  return '\uFEFF' + lines.join('\n');
}

export function extractActiveTagToken(
  text: string,
  cursorPos?: number
): {
  prefix: string;
  token: string;
  suffix: string;
  startIndex: number;
  endIndex: number;
} {
  const pos =
    typeof cursorPos === 'number' && Number.isFinite(cursorPos)
      ? Math.max(0, Math.min(text.length, Math.trunc(cursorPos)))
      : text.length;
  const beforeCursor = text.slice(0, pos);
  const lastComma = Math.max(beforeCursor.lastIndexOf(','), beforeCursor.lastIndexOf('\n'));
  const startIndex = lastComma + 1;

  const afterCursor = text.slice(pos);
  const nextCommaOffset = afterCursor.indexOf(',');
  const nextNlOffset = afterCursor.indexOf('\n');
  let endIndex = text.length;
  if (nextCommaOffset !== -1 && nextNlOffset !== -1) {
    endIndex = pos + Math.min(nextCommaOffset, nextNlOffset);
  } else if (nextCommaOffset !== -1) {
    endIndex = pos + nextCommaOffset;
  } else if (nextNlOffset !== -1) {
    endIndex = pos + nextNlOffset;
  }

  return {
    prefix: text.slice(0, startIndex),
    token: text.slice(startIndex, pos).trim(),
    suffix: text.slice(endIndex),
    startIndex,
    endIndex,
  };
}

export function searchKoreanTags(
  entries: KoreanTagEntry[],
  rawQuery: string,
  limit = 10
): KoreanTagEntry[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const qCompact = q.replace(/\s+/g, '');
  const qSpace = q.replace(/_/g, ' ').replace(/\s+/g, ' ');
  const queryIsKorean = hasHangul(q);

  const exactMatches: KoreanTagEntry[] = [];
  const prefixMatches: KoreanTagEntry[] = [];
  const containsMatches: KoreanTagEntry[] = [];
  const descMatches: KoreanTagEntry[] = [];

  for (let i = 0; i < entries.length; i++) {
    const item = entries[i];
    if (queryIsKorean) {
      if (!item.searchKo) continue;
      const kw = item.searchKw;
      if (kw) {
        let pos = kw.indexOf(qCompact);
        if (pos !== -1) {
          let matchedExact = false;
          let matchedPrefix = false;
          while (pos !== -1) {
            const prevCh = pos > 0 ? kw.charCodeAt(pos - 1) : 44;
            const nextIdx = pos + qCompact.length;
            const nextCh = nextIdx < kw.length ? kw.charCodeAt(nextIdx) : 44;
            const atStart = prevCh === 44 || prevCh === 47;
            const atEnd = nextCh === 44 || nextCh === 47;
            if (atStart && atEnd) {
              matchedExact = true;
              break;
            }
            if (atStart) matchedPrefix = true;
            pos = kw.indexOf(qCompact, pos + 1);
          }
          if (matchedExact) exactMatches.push(item);
          else if (matchedPrefix) prefixMatches.push(item);
          else containsMatches.push(item);
          if (exactMatches.length + prefixMatches.length >= limit * 2) break;
          continue;
        }
      }
      if (item.searchKo.includes(qCompact)) {
        descMatches.push(item);
      }
    } else {
      const en = item.searchEn;
      if (en.includes(qSpace) || en.includes(q)) {
        const enLower = item.tag.toLowerCase();
        const rawLower = item.rawTag.toLowerCase();
        if (enLower === qSpace || rawLower === q) {
          exactMatches.push(item);
        } else if (enLower.startsWith(qSpace) || rawLower.startsWith(q)) {
          prefixMatches.push(item);
        } else {
          containsMatches.push(item);
        }
      } else if (item.searchKo && item.searchKo.includes(qCompact)) {
        descMatches.push(item);
      }
      if (exactMatches.length + prefixMatches.length >= limit * 2) break;
    }
  }

  return [...exactMatches, ...prefixMatches, ...containsMatches, ...descMatches].slice(0, limit);
}

export async function searchKoreanTagsWithFilters(params: {
  query: string;
  category?: string;
  limit?: number;
}): Promise<{ items: KoreanTagEntry[]; total: number }> {
  const loaded = await loadActiveKoreanTagDictionaryAsync();
  const limit = Math.max(1, Math.min(200, Number(params.limit) || 60));
  const catFilter = (params.category || '').trim().toLowerCase();
  const pool = catFilter
    ? loaded.entries.filter((e) => (e.category || '').toLowerCase().includes(catFilter))
    : loaded.entries;
  const q = (params.query || '').trim();
  if (!q) {
    return { items: pool.slice(0, limit), total: pool.length };
  }
  const matched = searchKoreanTags(pool, q, limit);
  return { items: matched, total: matched.length };
}

export function applySelectedTagAtCursor(
  currentText: string,
  selectedTag: string,
  cursorPos?: number
): { text: string; cursorPos: number } {
  const { prefix, suffix } = extractActiveTagToken(currentText, cursorPos);
  const cleanPrefix = prefix.trimEnd();
  const lead = cleanPrefix ? `${cleanPrefix} ${selectedTag}, ` : `${selectedTag}, `;
  const nextCursorPos = lead.length;
  const cleanSuffix = suffix.replace(/^,\s*/, '').trimStart();
  const fullText = cleanSuffix ? `${lead}${cleanSuffix}` : lead;
  return { text: fullText, cursorPos: nextCursorPos };
}

export function applySelectedTagToPrompt(
  currentText: string,
  selectedTag: string,
  cursorPos?: number
): string {
  return applySelectedTagAtCursor(currentText, selectedTag, cursorPos).text;
}
