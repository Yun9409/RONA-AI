import { CapacitorHttp, type HttpOptions, type HttpResponse } from '@capacitor/core';
import { isNativeAndroidApp } from './nativeBridge';

export const PROMPTS_CHAT_MCP_URL = 'https://prompts.chat/api/mcp';
export const PROMPTS_CHAT_API_PROMPTS_URL = 'https://prompts.chat/api/prompts';
export const PROMPTS_CHAT_CSV_URLS = [
  'https://raw.githubusercontent.com/f/prompts.chat/main/prompts.csv',
  'https://prompts.chat/prompts.csv',
] as const;
export const PROMPTS_CHAT_TIMEOUT_MS = 12_000;
export const PROMPTS_CHAT_CSV_TTL_MS = 15 * 60 * 1000;
export const PROMPTS_CHAT_CSV_FALLBACK_NOTICE =
  '실시간 목록 연결이 지연되어 공개 프롬프트 대체 목록을 표시하고 있습니다.';
export const PROMPTS_CHAT_BOT_LIMITATION_NOTICE =
  '핵심 지침은 로나 에이전트로 바로 사용할 수 있으며, 정기 스케줄과 외부 이벤트 자동 실행은 수동 대화 방식으로 동작합니다.';

export type PromptsChatKind = 'prompt' | 'skill' | 'bot';
export type PromptsChatSort = 'popular' | 'newest';
export type PromptsChatSource = 'mcp' | 'csv_fallback';

export interface PromptsChatVariableSpec {
  name: string;
  rawToken: string;
  syntax: 'mustache' | 'dollar' | 'bracket';
  defaultValue?: string;
}

export interface PromptsChatListItem {
  id: string;
  slug?: string;
  kind: PromptsChatKind;
  title: string;
  description: string;
  preview?: string;
  author?: string;
  category?: string;
  tags: string[];
  votes?: number;
  fileNames?: string[];
  fileCount?: number;
  platforms?: string[];
  link?: string;
  createdAt?: string;
  source: PromptsChatSource;
}

export interface PromptsChatSkillFile {
  filename: string;
  content: string;
}

export interface PromptsChatBotRoutine {
  name: string;
  type: 'schedule' | 'event' | 'other';
  trigger: string;
  triggerLabel: string;
  prompt: string;
}

export interface PromptsChatConvertedAgentDraft {
  name: string;
  icon: string;
  description: string;
  systemPrompt: string;
  limitationNotice: string;
  routineChecklist: PromptsChatBotRoutine[];
}

export interface PromptsChatDetailItem extends PromptsChatListItem {
  content: string;
  variables: PromptsChatVariableSpec[];
  files?: PromptsChatSkillFile[];
  mergedSkillMarkdown?: string;
  routines?: PromptsChatBotRoutine[];
  convertedAgentDraft?: PromptsChatConvertedAgentDraft;
  limitationNotice?: string;
}

export interface PromptsChatSearchParams {
  kind: PromptsChatKind;
  query?: string;
  limit?: number;
  cursor?: string;
  category?: string;
  tag?: string;
  sort?: PromptsChatSort;
}

export interface PromptsChatSearchResult {
  ok: boolean;
  kind: PromptsChatKind;
  query: string;
  sort?: PromptsChatSort;
  items: PromptsChatListItem[];
  total?: number;
  nextCursor?: string;
  source: PromptsChatSource;
  fallbackUsed: boolean;
  fallbackNotice?: string;
  error?: string;
}

export interface PromptsChatDetailParams {
  kind: PromptsChatKind;
  id: string;
  slug?: string;
  variables?: Record<string, string>;
}

export interface PromptsChatDetailResult {
  ok: boolean;
  kind: PromptsChatKind;
  item?: PromptsChatDetailItem;
  source: PromptsChatSource;
  fallbackUsed: boolean;
  error?: string;
}

export interface PromptsChatClientDeps {
  fetchImpl?: typeof fetch;
  capacitorRequest?: (options: HttpOptions) => Promise<HttpResponse>;
  isNativeAndroid?: boolean;
  now?: () => number;
  timeoutMs?: number;
  mcpUrl?: string;
  promptsApiUrl?: string;
  csvUrls?: readonly string[];
}

interface CsvPromptRecord {
  id: string;
  title: string;
  prompt: string;
  forDevs: boolean;
  type: string;
  contributor: string;
}

interface CsvCacheEntry {
  fetchedAt: number;
  records: CsvPromptRecord[];
}

let csvCache: CsvCacheEntry | null = null;
let rpcIdSeq = 1;

export function clearPromptsChatCsvCache(): void {
  csvCache = null;
}

function readHeaderCaseInsensitive(
  headers: Record<string, string> | Headers | undefined,
  name: string
): string {
  if (!headers) return '';
  if (typeof (headers as Headers).get === 'function') {
    return (headers as Headers).get(name) || '';
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers as Record<string, string>)) {
    if (k.toLowerCase() === lower) return String(v || '');
  }
  return '';
}

async function performHttpRequest(
  opts: {
    url: string;
    method: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
  },
  deps?: PromptsChatClientDeps
): Promise<{ status: number; contentType: string; data: unknown }> {
  const timeoutMs =
    typeof deps?.timeoutMs === 'number' && Number.isFinite(deps.timeoutMs) && deps.timeoutMs > 0
      ? deps.timeoutMs
      : PROMPTS_CHAT_TIMEOUT_MS;
  const isAndroid = deps?.isNativeAndroid ?? isNativeAndroidApp();

  if (isAndroid) {
    const capReq = deps?.capacitorRequest ?? ((req: HttpOptions) => CapacitorHttp.request(req));
    const res = await capReq({
      url: opts.url,
      method: opts.method,
      headers: opts.headers,
      ...(opts.body !== undefined ? { data: opts.body } : {}),
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
      responseType: 'text',
    });
    return {
      status: Number(res.status) || 0,
      contentType: readHeaderCaseInsensitive(res.headers, 'content-type'),
      data: res.data,
    };
  }

  const fetchImpl = deps?.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('네트워크 요청을 실행할 수 없는 환경입니다.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetchImpl(opts.url, {
      method: opts.method,
      headers: opts.headers,
      ...(opts.body !== undefined ? { body: opts.body } : {}),
      signal: controller.signal,
    });
    const contentType = readHeaderCaseInsensitive(response.headers, 'content-type');
    const text = await response.text();
    return {
      status: response.status,
      contentType,
      data: text,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('요청 시간이 초과되었습니다.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function tryParseJson(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function extractRpcEnvelopesFromSse(rawText: string): Array<Record<string, unknown>> {
  const envelopes: Array<Record<string, unknown>> = [];
  const normalized = rawText.replace(/\r\n/g, '\n');
  const blocks = normalized.split(/\n{2,}/);

  for (const block of blocks) {
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(':')) continue;
      if (trimmed.startsWith('data:')) {
        dataLines.push(trimmed.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) continue;
    const joined = dataLines.join('\n').trim();
    if (!joined || joined === '[DONE]') continue;
    const parsed = tryParseJson(joined);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      envelopes.push(parsed as Record<string, unknown>);
    }
  }

  return envelopes;
}

/**
 * Safely parses JSON-RPC 2.0 responses returned as `application/json`, pre-parsed objects
 * (CapacitorHttp), or `text/event-stream` (SSE).
 */
export function parsePromptsChatMcpResponse(
  rawBody: unknown,
  contentType = ''
): Record<string, unknown> {
  let envelope: Record<string, unknown> | null = null;

  if (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)) {
    envelope = rawBody as Record<string, unknown>;
  } else {
    const text = typeof rawBody === 'string' ? rawBody : String(rawBody ?? '');
    const isSse =
      /text\/event-stream/i.test(contentType) ||
      /^\s*(?:event:|data:|:)/m.test(text);

    if (isSse) {
      const envelopes = extractRpcEnvelopesFromSse(text);
      for (let i = envelopes.length - 1; i >= 0; i -= 1) {
        if ('result' in envelopes[i] || 'error' in envelopes[i]) {
          envelope = envelopes[i];
          break;
        }
      }
      if (!envelope && envelopes.length > 0) {
        envelope = envelopes[envelopes.length - 1];
      }
    }

    if (!envelope) {
      const parsed = tryParseJson(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        envelope = parsed as Record<string, unknown>;
      } else if (!isSse && text.includes('data:')) {
        const fallbackSse = extractRpcEnvelopesFromSse(text);
        envelope =
          fallbackSse.find((item) => 'result' in item || 'error' in item) ||
          fallbackSse[fallbackSse.length - 1] ||
          null;
      }
    }
  }

  if (!envelope) {
    throw new Error('prompts.chat 응답 형식을 해석할 수 없습니다.');
  }

  const rpcErr = envelope.error as { message?: string; code?: number } | undefined;
  if (rpcErr) {
    throw new Error(rpcErr.message || `MCP 오류가 발생했습니다 (${rpcErr.code ?? 'unknown'}).`);
  }

  const result = envelope.result;
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new Error('prompts.chat 응답에 결과가 포함되어 있지 않습니다.');
  }

  const resObj = result as Record<string, unknown>;
  if (resObj.isError === true) {
    const errText = extractMcpContentText(resObj) || '요청을 처리하지 못했습니다.';
    throw new Error(errText);
  }

  return resObj;
}

function extractMcpContentText(resultObj: Record<string, unknown>): string {
  const content = resultObj.content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const item of content) {
    if (
      item &&
      typeof item === 'object' &&
      (item as { type?: unknown }).type === 'text' &&
      typeof (item as { text?: unknown }).text === 'string'
    ) {
      parts.push((item as { text: string }).text);
    }
  }
  return parts.join('\n').trim();
}

export function extractMcpToolPayload(resultObj: Record<string, unknown>): Record<string, unknown> {
  if (
    resultObj.structuredContent &&
    typeof resultObj.structuredContent === 'object' &&
    !Array.isArray(resultObj.structuredContent)
  ) {
    return resultObj.structuredContent as Record<string, unknown>;
  }
  const text = extractMcpContentText(resultObj);
  if (text) {
    const parsed = tryParseJson(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { text };
  }
  return resultObj;
}

export async function callPromptsChatMcpRpc(
  method: string,
  params: Record<string, unknown>,
  deps?: PromptsChatClientDeps
): Promise<Record<string, unknown>> {
  const url = deps?.mcpUrl || PROMPTS_CHAT_MCP_URL;
  const id = rpcIdSeq++;
  const response = await performHttpRequest(
    {
      url,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id,
        method,
        params,
      }),
    },
    deps
  );

  if (response.status < 200 || response.status >= 300) {
    throw new Error(`prompts.chat 서버 응답 오류 (HTTP ${response.status})`);
  }

  return parsePromptsChatMcpResponse(response.data, response.contentType);
}

/**
 * RFC-4180 compliant CSV parser supporting quoted fields, escaped quotes (`""`), and embedded newlines.
 */
export function parsePromptsChatCsv(csvText: string): CsvPromptRecord[] {
  const clean = (csvText || '').replace(/^\uFEFF/, '');
  if (!clean.trim()) return [];

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const actIdx = headers.indexOf('act');
  const promptIdx = headers.indexOf('prompt');
  const forDevsIdx = headers.indexOf('for_devs');
  const typeIdx = headers.indexOf('type');
  const contributorIdx = headers.indexOf('contributor');
  if (actIdx < 0 || promptIdx < 0) return [];

  const records: CsvPromptRecord[] = [];
  for (let r = 1; r < rows.length; r += 1) {
    const cols = rows[r];
    const title = (cols[actIdx] || '').trim();
    const prompt = (cols[promptIdx] || '').trim();
    if (!title || !prompt) continue;
    const slug = title
      .toLowerCase()
      .replace(/[^a-z0-9가-힣]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    records.push({
      id: `csv:${r}:${slug || 'prompt'}`,
      title,
      prompt,
      forDevs: forDevsIdx >= 0 ? /^true$/i.test((cols[forDevsIdx] || '').trim()) : false,
      type: typeIdx >= 0 ? (cols[typeIdx] || '').trim() || 'TEXT' : 'TEXT',
      contributor: contributorIdx >= 0 ? (cols[contributorIdx] || '').trim() : '',
    });
  }

  return records;
}

async function loadCsvPromptRecords(deps?: PromptsChatClientDeps): Promise<CsvPromptRecord[]> {
  const nowFn = deps?.now ?? Date.now;
  const nowMs = nowFn();
  if (csvCache && nowMs - csvCache.fetchedAt < PROMPTS_CHAT_CSV_TTL_MS && csvCache.records.length > 0) {
    return csvCache.records;
  }

  const urls = deps?.csvUrls ?? PROMPTS_CHAT_CSV_URLS;
  let lastError: unknown = null;

  for (const url of urls) {
    try {
      const res = await performHttpRequest(
        {
          url,
          method: 'GET',
          headers: { Accept: 'text/csv, text/plain, */*' },
        },
        deps
      );
      if (res.status < 200 || res.status >= 300) {
        lastError = new Error(`CSV 응답 오류 (HTTP ${res.status})`);
        continue;
      }
      const csvText = typeof res.data === 'string' ? res.data : String(res.data ?? '');
      const parsed = parsePromptsChatCsv(csvText);
      if (parsed.length > 0) {
        csvCache = { fetchedAt: nowMs, records: parsed };
        return parsed;
      }
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('대체 프롬프트 CSV 목록을 불러오지 못했습니다.');
}

function normalizeTagStrings(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const tags: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      tags.push(item.trim());
    } else if (item && typeof item === 'object') {
      const obj = item as {
        name?: unknown;
        slug?: unknown;
        tag?: { name?: unknown; slug?: unknown };
      };
      const name = String(obj.name || obj.slug || obj.tag?.name || obj.tag?.slug || '').trim();
      if (name) tags.push(name);
    }
  }
  return Array.from(new Set(tags));
}

function extractVoteCount(rec: Record<string, unknown>): number | undefined {
  const candidates: unknown[] = [
    rec.votes,
    rec.voteCount,
    rec.upvotes,
    rec._count && typeof rec._count === 'object'
      ? (rec._count as { votes?: unknown }).votes
      : undefined,
  ];
  for (const val of candidates) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
  }
  return undefined;
}

function parseCreatedAtMs(raw?: string): number {
  if (!raw || typeof raw !== 'string') return 0;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : 0;
}

export function sortPromptsChatItems(
  items: PromptsChatListItem[],
  sort: PromptsChatSort = 'popular'
): PromptsChatListItem[] {
  const copy = [...items];
  if (sort === 'newest') {
    copy.sort((a, b) => parseCreatedAtMs(b.createdAt) - parseCreatedAtMs(a.createdAt));
    return copy;
  }
  copy.sort((a, b) => {
    const voteDiff = (b.votes ?? 0) - (a.votes ?? 0);
    if (voteDiff !== 0) return voteDiff;
    return parseCreatedAtMs(b.createdAt) - parseCreatedAtMs(a.createdAt);
  });
  return copy;
}

async function searchPromptsChatViaRestPopular(
  kind: 'prompt' | 'skill',
  params: {
    query: string;
    limit: number;
    cursor?: string;
    category?: string;
    tag?: string;
    sort: PromptsChatSort;
  },
  deps?: PromptsChatClientDeps
): Promise<PromptsChatSearchResult | null> {
  const baseUrl = deps?.promptsApiUrl || PROMPTS_CHAT_API_PROMPTS_URL;
  const pageMatch = params.cursor?.match(/^page:(\d+)$/);
  const page = pageMatch ? Math.max(1, Number.parseInt(pageMatch[1], 10)) : 1;
  const searchParams = new URLSearchParams();
  searchParams.set('sort', params.sort === 'popular' ? 'upvotes' : 'newest');
  searchParams.set('perPage', String(params.limit));
  searchParams.set('page', String(page));
  if (kind === 'skill') {
    searchParams.set('type', 'SKILL');
  }
  if (params.query) {
    searchParams.set('q', params.query);
  }
  if (params.category) {
    searchParams.set('category', params.category);
  }
  if (params.tag) {
    searchParams.set('tag', params.tag);
  }

  const res = await performHttpRequest(
    {
      url: `${baseUrl}?${searchParams.toString()}`,
      method: 'GET',
      headers: { Accept: 'application/json' },
    },
    deps
  );
  if (res.status < 200 || res.status >= 300) return null;

  const parsed =
    res.data && typeof res.data === 'object' && !Array.isArray(res.data)
      ? (res.data as Record<string, unknown>)
      : typeof res.data === 'string'
        ? (tryParseJson(res.data) as Record<string, unknown> | null)
        : null;
  if (!parsed || !Array.isArray(parsed.prompts)) return null;

  const mapped: PromptsChatListItem[] = parsed.prompts
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
    .filter((rec) => {
      if (kind === 'prompt' && String(rec.type || '').toUpperCase() === 'SKILL') {
        return false;
      }
      return true;
    })
    .map((rec) => {
      const id = String(rec.id || rec.slug || '').trim();
      const title = String(rec.title || rec.name || rec.slug || id).trim();
      const desc = String(rec.description || '').trim();
      const preview = String(rec.contentPreview || rec.content || '').trim();
      const fileNames = Array.isArray(rec.fileNames)
        ? rec.fileNames.map((f) => String(f)).filter(Boolean)
        : [];
      return {
        id,
        slug: typeof rec.slug === 'string' ? rec.slug : undefined,
        kind,
        title,
        description: desc || (preview ? makeShortPreview(preview, 140) : ''),
        preview: preview ? makeShortPreview(preview, 220) : undefined,
        author: normalizeAuthorString(rec.author),
        category:
          normalizeCategoryString(rec.category) || (kind === 'skill' ? 'Agent Skill' : undefined),
        tags: normalizeTagStrings(rec.tags),
        votes: extractVoteCount(rec),
        ...(kind === 'skill'
          ? {
              fileNames,
              fileCount: typeof rec.fileCount === 'number' ? rec.fileCount : fileNames.length,
            }
          : {}),
        link: typeof rec.link === 'string' ? rec.link : undefined,
        createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : undefined,
        source: 'mcp' as const,
      };
    })
    .filter((item) => Boolean(item.id));

  if (mapped.length === 0) return null;

  const sorted = sortPromptsChatItems(mapped, params.sort).slice(0, params.limit);
  const totalPages = typeof parsed.totalPages === 'number' ? parsed.totalPages : 1;
  const total = typeof parsed.total === 'number' ? parsed.total : sorted.length;

  return {
    ok: true,
    kind,
    query: params.query,
    sort: params.sort,
    items: sorted,
    total,
    nextCursor: page < totalPages ? `page:${page + 1}` : undefined,
    source: 'mcp',
    fallbackUsed: false,
  };
}

function normalizeCategoryString(raw: unknown): string | undefined {
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (raw && typeof raw === 'object') {
    const name = String((raw as { name?: unknown; slug?: unknown }).name || (raw as { slug?: unknown }).slug || '').trim();
    if (name) return name;
  }
  return undefined;
}

function normalizeAuthorString(raw: unknown): string | undefined {
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (raw && typeof raw === 'object') {
    const obj = raw as { name?: unknown; username?: unknown };
    const name = String(obj.name || obj.username || '').trim();
    if (name) return name;
  }
  return undefined;
}

function makeShortPreview(text: string, maxLen = 180): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function parseVariableNameAndDefault(rawInner: string): { name: string; defaultValue?: string } {
  const trimmed = rawInner.trim();
  const sepIdx = trimmed.search(/[:|]/);
  if (sepIdx > 0) {
    const name = trimmed.slice(0, sepIdx).trim();
    const defaultValue = trimmed.slice(sepIdx + 1).trim();
    return {
      name,
      ...(defaultValue ? { defaultValue } : {}),
    };
  }
  return { name: trimmed };
}

function isLikelyTemplateVariableName(name: string, syntax: 'mustache' | 'dollar' | 'bracket'): boolean {
  if (!name || name.length > 48) return false;
  if (/[\n\r<>]/.test(name)) return false;
  if (/^https?:\/\//i.test(name)) return false;
  if (syntax === 'bracket') {
    if (/^[xX\s]$/.test(name) || /^\d+$/.test(name)) return false;
    if (/^[\d.,\s%-]+$/.test(name)) return false;
  }
  return true;
}

/**
 * Detects `{{var}}`, `${var}`, and `[var]` placeholders in prompt content in order of appearance.
 * Ignores Markdown links `[text](url)`, checkboxes `[x]`/`[ ]`, and numeric citations `[1]`.
 */
export function detectPromptTemplateVariables(content: string): PromptsChatVariableSpec[] {
  if (!content) return [];
  const found: PromptsChatVariableSpec[] = [];
  const seen = new Set<string>();
  const re =
    /\{\{([^{}\n]{1,80})\}\}|\$\{([^{}\n]{1,80})\}|(?<!!)\[([^[\]\n]{1,60})\](?!\s*[([])/g;

  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    const syntax: PromptsChatVariableSpec['syntax'] =
      m[1] !== undefined ? 'mustache' : m[2] !== undefined ? 'dollar' : 'bracket';
    const rawInner = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    const { name, defaultValue } = parseVariableNameAndDefault(rawInner);
    if (!isLikelyTemplateVariableName(name, syntax)) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    found.push({
      name,
      rawToken: m[0],
      syntax,
      ...(defaultValue ? { defaultValue } : {}),
    });
  }

  return found;
}

/**
 * Replaces detected `{{var}}`, `${var}`, and `[var]` variables with user-provided values.
 * Unfilled variables stay as the original template placeholder when `keepUnfilled` is true (default).
 */
export function applyPromptTemplateVariables(
  content: string,
  values: Record<string, string>,
  opts?: { keepUnfilled?: boolean }
): string {
  if (!content) return '';
  const keepUnfilled = opts?.keepUnfilled !== false;
  const re =
    /\{\{([^{}\n]{1,80})\}\}|\$\{([^{}\n]{1,80})\}|(?<!!)\[([^[\]\n]{1,60})\](?!\s*[([])/g;

  return content.replace(re, (fullMatch, m1?: string, m2?: string, m3?: string) => {
    const syntax: PromptsChatVariableSpec['syntax'] =
      m1 !== undefined ? 'mustache' : m2 !== undefined ? 'dollar' : 'bracket';
    const rawInner = (m1 ?? m2 ?? m3 ?? '').trim();
    const { name, defaultValue } = parseVariableNameAndDefault(rawInner);
    if (!isLikelyTemplateVariableName(name, syntax)) return fullMatch;
    const provided = typeof values[name] === 'string' ? values[name].trim() : '';
    if (provided) return provided;
    if (!keepUnfilled && defaultValue) return defaultValue;
    return fullMatch;
  });
}

function guessFenceLang(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  switch (ext) {
    case 'json':
      return 'json';
    case 'yaml':
    case 'yml':
      return 'yaml';
    case 'py':
      return 'python';
    case 'ts':
    case 'tsx':
      return 'ts';
    case 'js':
    case 'mjs':
    case 'cjs':
      return 'js';
    case 'sh':
    case 'bash':
      return 'bash';
    case 'sql':
      return 'sql';
    default:
      return '';
  }
}

function escapeYamlQuoted(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ').trim();
}

/**
 * Merges `SKILL.md` and accompanying reference files from a prompts.chat skill into a single
 * clean Markdown document compatible with `parseSkillMarkdown` / `window.rona.agents.saveSkill`.
 */
export function mergePromptsChatSkillMarkdown(input: {
  title: string;
  description?: string;
  content?: string;
  files?: PromptsChatSkillFile[];
}): string {
  const files = Array.isArray(input.files) ? input.files : [];
  const mainFile = files.find((f) => /^skill\.md$/i.test(f.filename.trim()));
  const extraFiles = files.filter((f) => f !== mainFile && f.content.trim().length > 0);

  let primary = (mainFile?.content || input.content || '').replace(/\r\n/g, '\n').trim();
  const safeTitle = (input.title || '가져온 스킬').trim();
  const safeDesc = (input.description || '').trim();

  if (!primary.startsWith('---')) {
    const fmLines = ['---', `name: "${escapeYamlQuoted(safeTitle)}"`];
    if (safeDesc) {
      fmLines.push(`description: "${escapeYamlQuoted(safeDesc)}"`);
    }
    fmLines.push('---', '');
    primary = `${fmLines.join('\n')}${primary || `# ${safeTitle}\n\n${safeDesc}`}`.trim();
  }

  if (extraFiles.length === 0) {
    return primary;
  }

  const MAX_FILE_CHARS = 5000;
  const MAX_TOTAL_EXTRA_CHARS = 16000;
  let usedExtraChars = 0;
  const extraSections: string[] = [];

  for (const file of extraFiles) {
    if (usedExtraChars >= MAX_TOTAL_EXTRA_CHARS) break;
    const filename = file.filename.trim();
    const rawContent = file.content.replace(/\r\n/g, '\n').trim();
    if (!rawContent) continue;
    const remaining = Math.min(MAX_FILE_CHARS, MAX_TOTAL_EXTRA_CHARS - usedExtraChars);
    const clipped =
      rawContent.length > remaining
        ? `${rawContent.slice(0, remaining).trimEnd()}\n...`
        : rawContent;
    usedExtraChars += clipped.length;

    const isMd = /\.(md|markdown|txt)$/i.test(filename);
    if (isMd) {
      extraSections.push(`### ${filename}\n\n${clipped}`);
    } else {
      const lang = guessFenceLang(filename);
      extraSections.push(`### ${filename}\n\n\`\`\`${lang}\n${clipped}\n\`\`\``);
    }
  }

  if (extraSections.length === 0) {
    return primary;
  }

  return `${primary}\n\n## 부속 참고 문서\n\n${extraSections.join('\n\n')}`;
}

function mapBotIconToEmoji(rawIcon?: string): string {
  const key = (rawIcon || '').trim().toLowerCase();
  if (!key) return '🤖';
  if (/shield|lock|guard|sec/.test(key)) return '🧭';
  if (/code|terminal|wrench|tool|bug|cpu/.test(key)) return '🛠️';
  if (/book|doc|file|note|study|research/.test(key)) return '📚';
  if (/spark|star|magic|wand/.test(key)) return '✨';
  if (/brain|mind|think|ai/.test(key)) return '🧠';
  if (/art|paint|palette|design|image/.test(key)) return '🎨';
  if (/zap|bolt|fast|perf/.test(key)) return '⚡';
  if (/drama|theater|story|pen/.test(key)) return '🎭';
  return '🤖';
}

function normalizeBotRoutines(raw: unknown): PromptsChatBotRoutine[] {
  if (!Array.isArray(raw)) return [];
  const routines: PromptsChatBotRoutine[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = String(rec.name || rec.title || '').trim();
    const prompt = String(rec.prompt || rec.instructions || rec.description || '').trim();
    const trigger = String(rec.trigger || '').trim();
    const triggerLabel = String(rec.triggerLabel || rec.schedule || trigger || '').trim();
    const rawType = String(rec.type || '').trim().toLowerCase();
    const type: PromptsChatBotRoutine['type'] =
      rawType === 'schedule' || rawType === 'cron'
        ? 'schedule'
        : rawType === 'event' || rawType === 'trigger'
          ? 'event'
          : 'other';
    if (!name && !prompt) continue;
    routines.push({
      name: name || (type === 'schedule' ? '정기 작업' : '이벤트 작업'),
      type,
      trigger,
      triggerLabel,
      prompt,
    });
  }
  return routines;
}

/**
 * Converts a prompts.chat bot detail payload into a RONA custom agent draft:
 * - `Instructions` -> `systemPrompt`
 * - summary -> `description`
 * - scheduled routines & event triggers -> structured reference task checklist inside `systemPrompt`
 */
export function convertPromptsChatBotToAgentDraft(bot: {
  name?: string;
  title?: string;
  icon?: string;
  description?: string;
  instructions?: string;
  routines?: unknown;
}): PromptsChatConvertedAgentDraft {
  const name = String(bot.name || bot.title || '가져온 봇 에이전트').trim();
  const description = String(bot.description || '').trim();
  const coreInstructions = String(bot.instructions || '').replace(/\r\n/g, '\n').trim();
  const routineChecklist = normalizeBotRoutines(bot.routines);

  const sections: string[] = [];
  if (coreInstructions) {
    sections.push(coreInstructions);
  } else if (description) {
    sections.push(description);
  }

  if (routineChecklist.length > 0) {
    const checklistLines = routineChecklist.map((rt) => {
      const kindLabel =
        rt.type === 'schedule'
          ? '정기 루틴'
          : rt.type === 'event'
            ? '이벤트 트리거'
            : '참고 작업';
      const meta = rt.triggerLabel ? `${kindLabel} · ${rt.triggerLabel}` : kindLabel;
      const body = rt.prompt ? `\n  ${rt.prompt}` : '';
      return `- [ ] ${rt.name} — ${meta}${body}`;
    });
    sections.push(
      [
        '## 참고 작업 체크리스트',
        '아래 정기 루틴과 이벤트 항목은 수동 대화 요청 시 참고해 수행하세요.',
        ...checklistLines,
      ].join('\n')
    );
  }

  return {
    name,
    icon: mapBotIconToEmoji(bot.icon),
    description,
    systemPrompt: sections.join('\n\n'),
    limitationNotice: PROMPTS_CHAT_BOT_LIMITATION_NOTICE,
    routineChecklist,
  };
}

export async function listPromptsChatPromptsViaMcp(
  cursor?: string,
  deps?: PromptsChatClientDeps
): Promise<{ items: PromptsChatListItem[]; nextCursor?: string }> {
  const res = await callPromptsChatMcpRpc(
    'prompts/list',
    cursor ? { cursor } : {},
    deps
  );
  const rawPrompts = Array.isArray(res.prompts) ? res.prompts : [];
  const items: PromptsChatListItem[] = [];
  for (const entry of rawPrompts) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const name = String(rec.name || '').trim();
    const title = String(rec.title || name || '').trim();
    if (!name && !title) continue;
    const desc = String(rec.description || '').trim();
    items.push({
      id: name || title,
      slug: name || undefined,
      kind: 'prompt',
      title,
      description: desc,
      preview: desc ? makeShortPreview(desc) : undefined,
      tags: [],
      source: 'mcp',
    });
  }
  const nextCursor = typeof res.nextCursor === 'string' && res.nextCursor ? res.nextCursor : undefined;
  return { items, nextCursor };
}

export async function searchPromptsChat(
  params: PromptsChatSearchParams,
  deps?: PromptsChatClientDeps
): Promise<PromptsChatSearchResult> {
  const kind: PromptsChatKind =
    params.kind === 'skill' || params.kind === 'bot' ? params.kind : 'prompt';
  const query = String(params.query || '').trim();
  const sort: PromptsChatSort = params.sort === 'newest' ? 'newest' : 'popular';
  const apiSort = sort === 'popular' ? 'upvotes' : 'newest';
  const limit = Math.min(30, Math.max(1, Number(params.limit) || 18));
  const cursor = typeof params.cursor === 'string' && params.cursor.trim() ? params.cursor.trim() : undefined;
  const hasCustomTransport = Boolean(deps?.fetchImpl || deps?.capacitorRequest);
  const preferRestPopular =
    sort === 'popular' &&
    (Boolean(deps?.promptsApiUrl) || !hasCustomTransport || Boolean(cursor?.startsWith('page:')));
  const mcpCandidateLimit =
    sort === 'popular' && !query && !cursor ? Math.min(50, Math.max(limit * 2, 36)) : limit;

  if (kind === 'prompt') {
    if (preferRestPopular) {
      try {
        const restResult = await searchPromptsChatViaRestPopular(
          'prompt',
          {
            query,
            limit,
            cursor,
            category: params.category,
            tag: params.tag,
            sort,
          },
          deps
        );
        if (restResult) {
          return restResult;
        }
      } catch {
        // Fall back to MCP and CSV seamlessly
      }
    }

    try {
      const args: Record<string, unknown> = {
        query,
        limit: mcpCandidateLimit,
        sort: apiSort,
        ...(cursor && !cursor.startsWith('page:') ? { cursor } : {}),
        ...(params.category ? { category: params.category } : {}),
        ...(params.tag ? { tag: params.tag } : {}),
      };
      const rpcRes = await callPromptsChatMcpRpc(
        'tools/call',
        { name: 'search_prompts', arguments: args },
        deps
      );
      const payload = extractMcpToolPayload(rpcRes);
      const rawList = Array.isArray(payload.prompts) ? payload.prompts : [];
      const items: PromptsChatListItem[] = sortPromptsChatItems(
        rawList
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          .map((rec) => {
            const id = String(rec.id || rec.slug || '').trim();
            const title = String(rec.title || rec.name || rec.slug || id).trim();
            const desc = String(rec.description || '').trim();
            const preview = String(rec.contentPreview || rec.content || '').trim();
            return {
              id,
              slug: typeof rec.slug === 'string' ? rec.slug : undefined,
              kind: 'prompt' as const,
              title,
              description: desc || (preview ? makeShortPreview(preview, 140) : ''),
              preview: preview ? makeShortPreview(preview, 220) : undefined,
              author: normalizeAuthorString(rec.author),
              category: normalizeCategoryString(rec.category),
              tags: normalizeTagStrings(rec.tags),
              votes: extractVoteCount(rec),
              link: typeof rec.link === 'string' ? rec.link : undefined,
              createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : undefined,
              source: 'mcp' as const,
            };
          })
          .filter((item) => Boolean(item.id)),
        sort
      ).slice(0, limit);

      if (items.length === 0 && !query && !cursor) {
        const listed = await listPromptsChatPromptsViaMcp(undefined, deps);
        if (listed.items.length > 0) {
          return {
            ok: true,
            kind,
            query,
            sort,
            items: sortPromptsChatItems(listed.items, sort).slice(0, limit),
            nextCursor: listed.nextCursor,
            source: 'mcp',
            fallbackUsed: false,
          };
        }
      }

      return {
        ok: true,
        kind,
        query,
        sort,
        items,
        total: typeof payload.total === 'number' ? payload.total : typeof payload.count === 'number' ? payload.count : items.length,
        nextCursor: typeof payload.nextCursor === 'string' && payload.nextCursor ? payload.nextCursor : undefined,
        source: 'mcp',
        fallbackUsed: false,
      };
    } catch (mcpErr) {
      // Fallback 1: prompts/list if query is empty
      if (!query && !cursor) {
        try {
          const listed = await listPromptsChatPromptsViaMcp(undefined, deps);
          if (listed.items.length > 0) {
            return {
              ok: true,
              kind,
              query,
              sort,
              items: sortPromptsChatItems(listed.items, sort).slice(0, limit),
              nextCursor: listed.nextCursor,
              source: 'mcp',
              fallbackUsed: false,
            };
          }
        } catch {
          // Continue to CSV fallback
        }
      }

      // Fallback 2: public prompts.csv (15-min TTL cache)
      try {
        const records = await loadCsvPromptRecords(deps);
        const needle = query.toLowerCase();
        const filtered = needle
          ? records.filter((rec) =>
              `${rec.title} ${rec.prompt} ${rec.type} ${rec.contributor}`.toLowerCase().includes(needle)
            )
          : records;
        const offset = cursor && /^\d+$/.test(cursor) ? Number.parseInt(cursor, 10) : 0;
        const slice = filtered.slice(offset, offset + limit);
        const nextOffset = offset + slice.length;
        const items: PromptsChatListItem[] = slice.map((rec) => ({
          id: rec.id,
          kind: 'prompt',
          title: rec.title,
          description: makeShortPreview(rec.prompt, 140),
          preview: makeShortPreview(rec.prompt, 220),
          author: rec.contributor || undefined,
          category: rec.forDevs ? '개발' : '일반',
          tags: [rec.type, ...(rec.forDevs ? ['Developer'] : [])].filter(Boolean),
          source: 'csv_fallback',
        }));

        return {
          ok: true,
          kind,
          query,
          sort,
          items,
          total: filtered.length,
          nextCursor: nextOffset < filtered.length ? String(nextOffset) : undefined,
          source: 'csv_fallback',
          fallbackUsed: true,
          fallbackNotice: PROMPTS_CHAT_CSV_FALLBACK_NOTICE,
        };
      } catch {
        const errMsg = mcpErr instanceof Error ? mcpErr.message : 'prompts.chat 프롬프트를 불러오지 못했습니다.';
        return {
          ok: false,
          kind,
          query,
          sort,
          items: [],
          source: 'mcp',
          fallbackUsed: false,
          error: errMsg,
        };
      }
    }
  }

  if (kind === 'skill') {
    if (preferRestPopular) {
      try {
        const restResult = await searchPromptsChatViaRestPopular(
          'skill',
          {
            query,
            limit,
            cursor,
            category: params.category,
            tag: params.tag,
            sort,
          },
          deps
        );
        if (restResult) {
          return restResult;
        }
      } catch {
        // Fall back to MCP seamlessly
      }
    }

    try {
      const args: Record<string, unknown> = {
        query,
        limit: mcpCandidateLimit,
        sort: apiSort,
        ...(cursor && !cursor.startsWith('page:') ? { cursor } : {}),
        ...(params.category ? { category: params.category } : {}),
        ...(params.tag ? { tag: params.tag } : {}),
      };
      const rpcRes = await callPromptsChatMcpRpc(
        'tools/call',
        { name: 'search_skills', arguments: args },
        deps
      );
      const payload = extractMcpToolPayload(rpcRes);
      const rawList = Array.isArray(payload.skills) ? payload.skills : [];
      const items: PromptsChatListItem[] = sortPromptsChatItems(
        rawList
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          .map((rec) => {
            const id = String(rec.id || rec.slug || '').trim();
            const title = String(rec.title || rec.name || rec.slug || id).trim();
            const fileNames = Array.isArray(rec.fileNames)
              ? rec.fileNames.map((f) => String(f)).filter(Boolean)
              : [];
            return {
              id,
              slug: typeof rec.slug === 'string' ? rec.slug : undefined,
              kind: 'skill' as const,
              title,
              description: String(rec.description || '').trim(),
              author: normalizeAuthorString(rec.author),
              category: normalizeCategoryString(rec.category) || 'Agent Skill',
              tags: normalizeTagStrings(rec.tags),
              votes: extractVoteCount(rec),
              fileNames,
              fileCount: typeof rec.fileCount === 'number' ? rec.fileCount : fileNames.length,
              link: typeof rec.link === 'string' ? rec.link : undefined,
              createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : undefined,
              source: 'mcp' as const,
            };
          })
          .filter((item) => Boolean(item.id)),
        sort
      ).slice(0, limit);

      return {
        ok: true,
        kind,
        query,
        sort,
        items,
        total: typeof payload.total === 'number' ? payload.total : typeof payload.count === 'number' ? payload.count : items.length,
        nextCursor: typeof payload.nextCursor === 'string' && payload.nextCursor ? payload.nextCursor : undefined,
        source: 'mcp',
        fallbackUsed: false,
      };
    } catch (err) {
      return {
        ok: false,
        kind,
        query,
        sort,
        items: [],
        source: 'mcp',
        fallbackUsed: false,
        error: err instanceof Error ? err.message : '에이전트 스킬 목록을 불러오지 못했습니다.',
      };
    }
  }

  // kind === 'bot'
  try {
    const args: Record<string, unknown> = {
      ...(query ? { query } : {}),
      limit: mcpCandidateLimit,
      ...(cursor ? { cursor } : {}),
      ...(params.category ? { category: params.category } : {}),
      sort: apiSort,
    };
    const rpcRes = await callPromptsChatMcpRpc(
      'tools/call',
      { name: 'search_bots', arguments: args },
      deps
    );
    const payload = extractMcpToolPayload(rpcRes);
    const rawList = Array.isArray(payload.bots) ? payload.bots : [];
    const items: PromptsChatListItem[] = sortPromptsChatItems(
      rawList
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .map((rec) => {
          const id = String(rec.id || rec.slug || '').trim();
          const title = String(rec.name || rec.title || rec.slug || id).trim();
          const platforms = Array.isArray(rec.platformNames)
            ? rec.platformNames.map((p) => String(p)).filter(Boolean)
            : Array.isArray(rec.platforms)
              ? rec.platforms.map((p) => String(p)).filter(Boolean)
              : [];
          return {
            id,
            slug: typeof rec.slug === 'string' ? rec.slug : undefined,
            kind: 'bot' as const,
            title,
            description: String(rec.description || '').trim(),
            author: normalizeAuthorString(rec.author),
            category: normalizeCategoryString(rec.category),
            tags: normalizeTagStrings(rec.tags),
            votes: extractVoteCount(rec),
            platforms,
            link: typeof rec.link === 'string' ? rec.link : undefined,
            createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : undefined,
            source: 'mcp' as const,
          };
        })
        .filter((item) => Boolean(item.id)),
      sort
    ).slice(0, limit);

    return {
      ok: true,
      kind,
      query,
      sort,
      items,
      total: typeof payload.total === 'number' ? payload.total : typeof payload.count === 'number' ? payload.count : items.length,
      nextCursor: typeof payload.nextCursor === 'string' && payload.nextCursor ? payload.nextCursor : undefined,
      source: 'mcp',
      fallbackUsed: false,
    };
  } catch (err) {
    return {
      ok: false,
      kind,
      query,
      sort,
      items: [],
      source: 'mcp',
      fallbackUsed: false,
      error: err instanceof Error ? err.message : '봇 목록을 불러오지 못했습니다.',
    };
  }
}

export async function getPromptsChatDetail(
  params: PromptsChatDetailParams,
  deps?: PromptsChatClientDeps
): Promise<PromptsChatDetailResult> {
  const kind: PromptsChatKind =
    params.kind === 'skill' || params.kind === 'bot' ? params.kind : 'prompt';
  const id = String(params.id || '').trim();
  const slug = typeof params.slug === 'string' ? params.slug.trim() : '';

  if (!id && !slug) {
    return {
      ok: false,
      kind,
      source: 'mcp',
      fallbackUsed: false,
      error: '조회할 항목 식별자가 비어 있습니다.',
    };
  }

  if (kind === 'prompt' && id.startsWith('csv:')) {
    try {
      const records = await loadCsvPromptRecords(deps);
      const found = records.find((rec) => rec.id === id);
      if (!found) {
        return {
          ok: false,
          kind,
          source: 'csv_fallback',
          fallbackUsed: true,
          error: '선택한 대체 프롬프트를 찾지 못했습니다.',
        };
      }
      const variables = detectPromptTemplateVariables(found.prompt);
      return {
        ok: true,
        kind,
        source: 'csv_fallback',
        fallbackUsed: true,
        item: {
          id: found.id,
          kind: 'prompt',
          title: found.title,
          description: makeShortPreview(found.prompt, 140),
          content: found.prompt,
          author: found.contributor || undefined,
          category: found.forDevs ? '개발' : '일반',
          tags: [found.type, ...(found.forDevs ? ['Developer'] : [])].filter(Boolean),
          variables,
          source: 'csv_fallback',
        },
      };
    } catch (err) {
      return {
        ok: false,
        kind,
        source: 'csv_fallback',
        fallbackUsed: true,
        error: err instanceof Error ? err.message : '대체 프롬프트 상세 정보를 불러오지 못했습니다.',
      };
    }
  }

  if (kind === 'prompt') {
    try {
      const args: Record<string, unknown> = {
        id: id || slug,
        ...(params.variables && Object.keys(params.variables).length > 0
          ? { variables: params.variables }
          : {}),
      };
      const rpcRes = await callPromptsChatMcpRpc(
        'tools/call',
        { name: 'get_prompt', arguments: args },
        deps
      );
      const rec = extractMcpToolPayload(rpcRes);
      const content = String(rec.content || rec.prompt || rec.text || '').trim();
      const title = String(rec.title || rec.name || slug || id).trim();
      const description = String(rec.description || '').trim() || makeShortPreview(content, 140);
      const variables = detectPromptTemplateVariables(content);

      return {
        ok: true,
        kind,
        source: 'mcp',
        fallbackUsed: false,
        item: {
          id: String(rec.id || id || slug),
          slug: typeof rec.slug === 'string' ? rec.slug : slug || undefined,
          kind: 'prompt',
          title,
          description,
          content,
          author: normalizeAuthorString(rec.author),
          category: normalizeCategoryString(rec.category),
          tags: normalizeTagStrings(rec.tags),
          votes: typeof rec.votes === 'number' ? rec.votes : undefined,
          link: typeof rec.link === 'string' ? rec.link : undefined,
          createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : undefined,
          variables,
          source: 'mcp',
        },
      };
    } catch (err) {
      return {
        ok: false,
        kind,
        source: 'mcp',
        fallbackUsed: false,
        error: err instanceof Error ? err.message : '프롬프트 상세 내용을 불러오지 못했습니다.',
      };
    }
  }

  if (kind === 'skill') {
    try {
      const rpcRes = await callPromptsChatMcpRpc(
        'tools/call',
        { name: 'get_skill', arguments: { id: id || slug } },
        deps
      );
      const rec = extractMcpToolPayload(rpcRes);
      const rawFiles = Array.isArray(rec.files) ? rec.files : [];
      const files: PromptsChatSkillFile[] = rawFiles
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
        .map((f) => ({
          filename: String(f.filename || f.name || f.path || 'SKILL.md').trim(),
          content: String(f.content || ''),
        }))
        .filter((f) => Boolean(f.filename));

      const title = String(rec.title || rec.name || slug || id).trim();
      const description = String(rec.description || '').trim();
      const rawContent = String(rec.content || '').trim();
      const mergedSkillMarkdown = mergePromptsChatSkillMarkdown({
        title,
        description,
        content: rawContent,
        files,
      });

      return {
        ok: true,
        kind,
        source: 'mcp',
        fallbackUsed: false,
        item: {
          id: String(rec.id || id || slug),
          slug: typeof rec.slug === 'string' ? rec.slug : slug || undefined,
          kind: 'skill',
          title,
          description,
          content: mergedSkillMarkdown,
          mergedSkillMarkdown,
          files,
          fileNames: files.map((f) => f.filename),
          fileCount: files.length,
          author: normalizeAuthorString(rec.author),
          category: normalizeCategoryString(rec.category) || 'Agent Skill',
          tags: normalizeTagStrings(rec.tags),
          votes: typeof rec.votes === 'number' ? rec.votes : undefined,
          link: typeof rec.link === 'string' ? rec.link : undefined,
          createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : undefined,
          variables: [],
          source: 'mcp',
        },
      };
    } catch (err) {
      return {
        ok: false,
        kind,
        source: 'mcp',
        fallbackUsed: false,
        error: err instanceof Error ? err.message : '스킬 상세 내용을 불러오지 못했습니다.',
      };
    }
  }

  // kind === 'bot'
  try {
    const args: Record<string, unknown> = id ? { id } : { slug };
    const rpcRes = await callPromptsChatMcpRpc(
      'tools/call',
      { name: 'get_bot', arguments: args },
      deps
    );
    const rec = extractMcpToolPayload(rpcRes);
    const converted = convertPromptsChatBotToAgentDraft({
      name: typeof rec.name === 'string' ? rec.name : undefined,
      title: typeof rec.title === 'string' ? rec.title : undefined,
      icon: typeof rec.icon === 'string' ? rec.icon : undefined,
      description: typeof rec.description === 'string' ? rec.description : undefined,
      instructions: typeof rec.instructions === 'string' ? rec.instructions : undefined,
      routines: rec.routines,
    });
    const platforms = Array.isArray(rec.platformNames)
      ? rec.platformNames.map((p) => String(p)).filter(Boolean)
      : Array.isArray(rec.platforms)
        ? rec.platforms.map((p) => String(p)).filter(Boolean)
        : [];

    return {
      ok: true,
      kind,
      source: 'mcp',
      fallbackUsed: false,
      item: {
        id: String(rec.id || id || slug),
        slug: typeof rec.slug === 'string' ? rec.slug : slug || undefined,
        kind: 'bot',
        title: converted.name,
        description: converted.description,
        content: converted.systemPrompt,
        routines: converted.routineChecklist,
        convertedAgentDraft: converted,
        limitationNotice: converted.limitationNotice,
        platforms,
        author: normalizeAuthorString(rec.author),
        category: normalizeCategoryString(rec.category),
        tags: normalizeTagStrings(rec.tags),
        votes: typeof rec.votes === 'number' ? rec.votes : undefined,
        link:
          typeof rec.link === 'string'
            ? rec.link
            : rec.urls && typeof rec.urls === 'object' && typeof (rec.urls as { web?: unknown }).web === 'string'
              ? String((rec.urls as { web: string }).web)
              : undefined,
        createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : undefined,
        variables: [],
        source: 'mcp',
      },
    };
  } catch (err) {
    return {
      ok: false,
      kind,
      source: 'mcp',
      fallbackUsed: false,
      error: err instanceof Error ? err.message : '봇 상세 내용을 불러오지 못했습니다.',
    };
  }
}
