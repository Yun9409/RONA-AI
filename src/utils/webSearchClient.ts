import { CapacitorHttp, type HttpOptions, type HttpResponse } from '@capacitor/core';
import { sanitizeBearerToken } from '@rona/core-ai';
import type { EngineSettings } from '../types/studio';
import { isDesktopApp } from './desktopEnv';
import { isNativeAndroidApp } from './nativeBridge';
import {
  hasPcServerConfigured,
  isPcServerLlm,
  resolvePcServerBase,
} from './pcServerClient';
import { isExternalCloudApiLlm } from './pcServerRouting';

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  source: string;
}

export interface WebSearchToolResponse {
  ok: true;
  query: string;
  results: WebSearchResultItem[];
}

export interface WebReadToolResponse {
  ok: true;
  url: string;
  title: string;
  content: string;
  truncated: boolean;
}

export interface WebSearchClientDeps {
  fetchImpl?: typeof fetch;
  capacitorRequest?: (options: HttpOptions) => Promise<HttpResponse>;
  isNativeAndroid?: boolean;
  isDesktop?: boolean;
}

const DEFAULT_BROWSER_UA =
  'Mozilla/5.0 (Linux; Android 15; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const SEARCH_TIMEOUT_MS = 10_000;
const READ_TIMEOUT_MS = 12_000;

function isBlockedIpv4(a: number, b: number, c: number, d: number): boolean {
  if (![a, b, c, d].every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function parseIpv4Literal(host: string): [number, number, number, number] | null {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const nums = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (nums.some((n) => n < 0 || n > 255)) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

function isBlockedIpv6Literal(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase().trim();
  if (!clean.includes(':')) return false;
  if (clean === '::' || clean === '::1' || clean === '0:0:0:0:0:0:0:1' || clean === '0:0:0:0:0:0:0:0') {
    return true;
  }
  if (clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb') || clean.startsWith('ff')) {
    return true;
  }
  const mappedV4 = clean.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (mappedV4) {
    const v4 = parseIpv4Literal(mappedV4[1]);
    return v4 ? isBlockedIpv4(v4[0], v4[1], v4[2], v4[3]) : true;
  }
  const mappedHex = clean.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isBlockedIpv4((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
  }
  const compatV4 = clean.match(/^::(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (compatV4) {
    const v4 = parseIpv4Literal(compatV4[1]);
    return v4 ? isBlockedIpv4(v4[0], v4[1], v4[2], v4[3]) : true;
  }
  return false;
}

export function isBlockedWebToolUrl(rawUrl: string): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return true;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return true;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
  const host = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase().trim();
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    host.endsWith('.lan')
  ) {
    return true;
  }
  const v4 = parseIpv4Literal(host);
  if (v4) return isBlockedIpv4(v4[0], v4[1], v4[2], v4[3]);
  if (host.includes(':')) return isBlockedIpv6Literal(host);
  return false;
}

/**
 * PC 서버 웹 도구 프록시 사용 여부 판별.
 * 외부 클라우드 API 단독 활성 시 로컬 PC 서버 주소를 절대 호출하지 않습니다.
 */
export function shouldUsePcServerForWebTools(
  settings: EngineSettings,
  opts?: { isDesktop?: boolean }
): boolean {
  if (isExternalCloudApiLlm(settings)) {
    return false;
  }
  if (isPcServerLlm(settings)) {
    return hasPcServerConfigured(settings);
  }
  const desktop = opts?.isDesktop ?? isDesktopApp();
  return desktop && !isExternalCloudApiLlm(settings) && hasPcServerConfigured(settings);
}

function decodeHtmlEntities(input: string): string {
  const named: Record<string, string> = {
    nbsp: ' ',
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    '#39': "'",
    mdash: '—',
    ndash: '–',
    hellip: '…',
    middot: '·',
  };
  return (input || '').replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity: string) => {
    const low = entity.toLowerCase();
    if (low in named) return named[low];
    if (low.startsWith('#x')) {
      const cp = parseInt(low.slice(2), 16);
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        try {
          return String.fromCodePoint(cp);
        } catch {
          return full;
        }
      }
    } else if (low.startsWith('#')) {
      const cp = parseInt(low.slice(1), 10);
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        try {
          return String.fromCodePoint(cp);
        } catch {
          return full;
        }
      }
    }
    return full;
  });
}

function stripTagsInline(raw: string): string {
  return decodeHtmlEntities((raw || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function unwrapDdgHref(rawHref: string): string | null {
  const href = decodeHtmlEntities(String(rawHref || '').trim());
  if (!href) return null;
  if (/ad_provider=/i.test(href) || /(?:^|\/)y\.js(?:\?|$)/i.test(href)) return null;

  let candidate = href;
  if (candidate.startsWith('//')) candidate = `https:${candidate}`;
  else if (candidate.startsWith('/')) candidate = `https://duckduckgo.com${candidate}`;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'duckduckgo.com' || host.endsWith('.duckduckgo.com')) {
    if (parsed.pathname.includes('/y.js') || parsed.searchParams.has('ad_provider')) return null;
    const uddg = parsed.searchParams.get('uddg');
    if (!uddg) return null;
    let target = uddg.trim();
    try {
      const decoded = decodeURIComponent(target);
      if (/^https?:\/\//i.test(decoded)) target = decoded;
    } catch {
      /* keep current */
    }
    try {
      parsed = new URL(target);
    } catch {
      return null;
    }
  }

  if (isBlockedWebToolUrl(parsed.toString())) return null;
  return parsed.toString();
}

function parseDdgHtmlClient(html: string, maxResults: number, source = 'duckduckgo'): WebSearchResultItem[] {
  const results: WebSearchResultItem[] = [];
  const seen = new Set<string>();
  const src = String(html || '');
  if (!src.trim()) return [];

  const pushItem = (rawHref: string, titleHtml: string, snippetHtml: string, srcTag: string) => {
    if (results.length >= maxResults) return;
    const url = unwrapDdgHref(rawHref);
    if (!url || seen.has(url)) return;
    const title = stripTagsInline(titleHtml);
    if (!title) return;
    seen.add(url);
    results.push({ title, url, snippet: stripTagsInline(snippetHtml), source: srcTag });
  };

  const reMain = /<a\b([^>]*\bclass\s*=\s*["'][^"']*\bresult__a\b[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi;
  const matches: Array<{ index: number; attrs: string; titleHtml: string; endIndex: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = reMain.exec(src)) !== null) {
    matches.push({ index: m.index, attrs: m[1] || '', titleHtml: m[2] || '', endIndex: m.index + m[0].length });
  }
  for (let i = 0; i < matches.length && results.length < maxResults; i += 1) {
    const cur = matches[i];
    const prevClose = src.lastIndexOf('</div>', cur.index);
    const prevChunk = src.slice(Math.max(prevClose >= 0 ? prevClose + 6 : 0, cur.index - 260), cur.index);
    if (/\bresult--ad\b|\bbadge--ad\b/i.test(prevChunk)) continue;
    const hrefMatch = cur.attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawHref = hrefMatch ? hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? '' : '';
    const nextBoundary = i + 1 < matches.length ? matches[i + 1].index : Math.min(src.length, cur.endIndex + 2500);
    const tail = src.slice(cur.endIndex, nextBoundary);
    if (/\bbadge--ad\b/i.test(tail.slice(0, 600))) continue;
    const snipMatch = tail.match(
      /<(?:a|div|span)\b[^>]*\bclass\s*=\s*["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div|span)>/i
    );
    pushItem(rawHref, cur.titleHtml, snipMatch ? snipMatch[1] : '', source);
  }
  if (results.length > 0) return results;

  const reLite = /<a\b([^>]*\bclass\s*=\s*["'][^"']*\bresult-link\b[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi;
  const liteMatches: Array<{ index: number; attrs: string; titleHtml: string; endIndex: number }> = [];
  while ((m = reLite.exec(src)) !== null) {
    liteMatches.push({ index: m.index, attrs: m[1] || '', titleHtml: m[2] || '', endIndex: m.index + m[0].length });
  }
  for (let i = 0; i < liteMatches.length && results.length < maxResults; i += 1) {
    const cur = liteMatches[i];
    const hrefMatch = cur.attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawHref = hrefMatch ? hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? '' : '';
    const nextBoundary = i + 1 < liteMatches.length ? liteMatches[i + 1].index : Math.min(src.length, cur.endIndex + 2000);
    const tail = src.slice(cur.endIndex, nextBoundary);
    const snipMatch = tail.match(/<td\b[^>]*\bclass\s*=\s*["'][^"']*\bresult-snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/td>/i);
    pushItem(rawHref, cur.titleHtml, snipMatch ? snipMatch[1] : '', 'duckduckgo-lite');
  }
  return results;
}

function extractReadableHtml(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTagsInline(titleMatch[1]) : '';
  let cleaned = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|nav|footer|header|aside|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(script|style|noscript|svg|nav|footer|header|aside|iframe)\b[^>]*\/\s*>/gi, ' ')
    .replace(/<\/?(?:p|br|li|h[1-6]|tr|div|section|article|blockquote|pre|dt|dd)\b[^>]*>/gi, '\n');

  cleaned = decodeHtmlEntities(cleaned.replace(/<[^>]+>/g, ' '));
  const lines = cleaned
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
    .filter((line) => line.length > 0);
  return { title, text: lines.join('\n') };
}

function createAbortWithTimeout(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('요청 시간이 초과되었습니다.')), timeoutMs);
  const onAbort = () => ctrl.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) onAbort();
    else externalSignal.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: ctrl.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
    },
  };
}

function buildPcServerHeaders(settings: EngineSettings): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = sanitizeBearerToken(settings.pcServerAccessToken || '');
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function queryWikipediaClient(
  query: string,
  maxResults: number,
  signal: AbortSignal,
  mode: {
    nativeAndroid: boolean;
    fetchImpl: typeof fetch;
    capReq: (opts: HttpOptions) => Promise<HttpResponse>;
  }
): Promise<WebSearchResultItem[]> {
  const langs: Array<'ko' | 'en'> = /[가-힣]/.test(query) ? ['ko', 'en'] : ['en', 'ko'];
  const settled = await Promise.allSettled(
    langs.map(async (lang) => {
      const apiUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&format=json&utf8=1&origin=*&srlimit=${maxResults}&srsearch=${encodeURIComponent(query)}`;
      let data: { query?: { search?: Array<{ title?: string; snippet?: string }> } } | null = null;
      if (mode.nativeAndroid) {
        const res = await mode.capReq({
          url: apiUrl,
          method: 'GET',
          headers: { 'User-Agent': 'RONA-WebSearch/1.0', Accept: 'application/json' },
          connectTimeout: SEARCH_TIMEOUT_MS,
          readTimeout: SEARCH_TIMEOUT_MS,
        });
        if (res.status < 200 || res.status >= 300) return [];
        data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
      } else {
        const res = await mode.fetchImpl(apiUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal,
        });
        if (!res.ok) return [];
        data = (await res.json()) as { query?: { search?: Array<{ title?: string; snippet?: string }> } };
      }
      const items = Array.isArray(data?.query?.search) ? data.query.search : [];
      return items
        .map((item) => {
          const title = String(item?.title || '').trim();
          if (!title) return null;
          return {
            title,
            url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`,
            snippet: stripTagsInline(String(item?.snippet || '')),
            source: `wikipedia-${lang}`,
          };
        })
        .filter((x): x is WebSearchResultItem => Boolean(x));
    })
  );

  const out: WebSearchResultItem[] = [];
  const seen = new Set<string>();
  for (const r of settled) {
    if (r.status !== 'fulfilled') continue;
    for (const item of r.value) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      out.push(item);
      if (out.length >= maxResults) return out;
    }
  }
  return out;
}

export async function searchWebForAutonomousTool(
  settings: EngineSettings,
  query: string,
  signal?: AbortSignal,
  maxResults = 5,
  deps?: WebSearchClientDeps
): Promise<WebSearchToolResponse> {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    return { ok: true, query: '', results: [] };
  }
  const limit = Math.max(1, Math.min(8, Math.trunc(Number(maxResults) || 5)));
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const capReq = deps?.capacitorRequest ?? ((opts: HttpOptions) => CapacitorHttp.request(opts));
  const nativeAndroid = deps?.isNativeAndroid ?? isNativeAndroidApp();

  // 1) PC 서버 경로 (외부 클라우드 API 활성 시 절대 미호출)
  if (shouldUsePcServerForWebTools(settings, { isDesktop: deps?.isDesktop })) {
    const base = resolvePcServerBase(settings);
    const { signal: effSignal, cleanup } = createAbortWithTimeout(SEARCH_TIMEOUT_MS + 2000, signal);
    try {
      const res = await fetchImpl(`${base}/api/tools/web-search`, {
        method: 'POST',
        headers: buildPcServerHeaders(settings),
        body: JSON.stringify({ query: cleanQuery, maxResults: limit }),
        signal: effSignal,
      });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const errObj = json.error as Record<string, unknown> | undefined;
        const msg =
          (typeof errObj?.message === 'string' && errObj.message) ||
          (typeof json.message === 'string' && json.message) ||
          '웹 검색 요청에 실패했습니다.';
        throw new Error(msg);
      }
      const rawResults = Array.isArray(json.results) ? (json.results as WebSearchResultItem[]) : [];
      return {
        ok: true,
        query: cleanQuery,
        results: rawResults.filter((r) => r?.url && !isBlockedWebToolUrl(r.url)).slice(0, limit),
      };
    } finally {
      cleanup();
    }
  }

  // 2) Android 네이티브 단독 경로 (CapacitorHttp: DuckDuckGo HTML/Lite + Wikipedia 폴백)
  const { signal: effSignal, cleanup } = createAbortWithTimeout(SEARCH_TIMEOUT_MS, signal);
  try {
    if (nativeAndroid) {
      const headers = {
        'User-Agent': DEFAULT_BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
      };
      for (const endpoint of [
        { url: `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleanQuery)}`, tag: 'duckduckgo' },
        { url: `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(cleanQuery)}`, tag: 'duckduckgo-lite' },
      ]) {
        if (effSignal.aborted) break;
        try {
          const res = await capReq({
            url: endpoint.url,
            method: 'GET',
            headers,
            connectTimeout: SEARCH_TIMEOUT_MS,
            readTimeout: SEARCH_TIMEOUT_MS,
            responseType: 'text',
          });
          if (res.status >= 200 && res.status < 300) {
            const html = typeof res.data === 'string' ? res.data : String(res.data || '');
            const low = html.toLowerCase();
            if (!low.includes('anomaly-modal') && !low.includes('challenge-form')) {
              const parsed = parseDdgHtmlClient(html, limit, endpoint.tag);
              if (parsed.length > 0) {
                return { ok: true, query: cleanQuery, results: parsed };
              }
            }
          }
        } catch {
          /* 다음 폴백 시도 */
        }
      }
    }

    // Wikipedia 폴백 (Android 단독 폴백 및 브라우저/외부 클라우드 API 경로 공용)
    if (!effSignal.aborted) {
      const wiki = await queryWikipediaClient(cleanQuery, limit, effSignal, {
        nativeAndroid,
        fetchImpl,
        capReq,
      });
      return { ok: true, query: cleanQuery, results: wiki.slice(0, limit) };
    }
    return { ok: true, query: cleanQuery, results: [] };
  } finally {
    cleanup();
  }
}

export async function readWebpageForAutonomousTool(
  settings: EngineSettings,
  url: string,
  signal?: AbortSignal,
  maxChars = 6000,
  deps?: WebSearchClientDeps
): Promise<WebReadToolResponse> {
  const targetUrl = String(url || '').trim();
  if (isBlockedWebToolUrl(targetUrl)) {
    throw new Error('보안 정책에 따라 내부 또는 사설 네트워크 주소는 열람할 수 없습니다.');
  }
  const limitChars = Math.max(500, Math.min(16_000, Math.trunc(Number(maxChars) || 6000)));
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const capReq = deps?.capacitorRequest ?? ((opts: HttpOptions) => CapacitorHttp.request(opts));
  const nativeAndroid = deps?.isNativeAndroid ?? isNativeAndroidApp();

  // 1) PC 서버 경로 (외부 클라우드 API 활성 시 절대 미호출)
  if (shouldUsePcServerForWebTools(settings, { isDesktop: deps?.isDesktop })) {
    const base = resolvePcServerBase(settings);
    const { signal: effSignal, cleanup } = createAbortWithTimeout(READ_TIMEOUT_MS + 2000, signal);
    try {
      const res = await fetchImpl(`${base}/api/tools/web-read`, {
        method: 'POST',
        headers: buildPcServerHeaders(settings),
        body: JSON.stringify({ url: targetUrl, maxChars: limitChars }),
        signal: effSignal,
      });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const errObj = json.error as Record<string, unknown> | undefined;
        const msg =
          (typeof errObj?.message === 'string' && errObj.message) ||
          (typeof json.message === 'string' && json.message) ||
          '웹페이지 본문을 읽지 못했습니다.';
        throw new Error(msg);
      }
      return {
        ok: true,
        url: typeof json.url === 'string' ? json.url : targetUrl,
        title: typeof json.title === 'string' ? json.title : '',
        content: typeof json.content === 'string' ? json.content : '',
        truncated: Boolean(json.truncated),
      };
    } finally {
      cleanup();
    }
  }

  // 2) Android 네이티브 CapacitorHttp 단독 열람 (사설 · 루프백 SSRF 차단 적용)
  if (nativeAndroid) {
    const res = await capReq({
      url: targetUrl,
      method: 'GET',
      headers: {
        'User-Agent': DEFAULT_BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,text/plain,text/markdown,application/json;q=0.9',
        'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
      },
      connectTimeout: READ_TIMEOUT_MS,
      readTimeout: READ_TIMEOUT_MS,
      responseType: 'text',
    });
    if (res.url && isBlockedWebToolUrl(res.url)) {
      throw new Error('리다이렉트된 주소가 보안 정책에 의해 차단되었습니다.');
    }
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`웹페이지 요청이 실패했습니다 · 상태 코드 ${res.status}`);
    }
    const headersLower = Object.fromEntries(
      Object.entries(res.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v || '')])
    );
    const mime = (headersLower['content-type'] || 'text/html').split(';')[0].trim().toLowerCase();
    const rawText = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '');
    const clippedRaw = rawText.length > 2_000_000 ? rawText.slice(0, 2_000_000) : rawText;
    const isHtml = mime === 'text/html' || mime === 'application/xhtml+xml';
    const extracted = isHtml
      ? extractReadableHtml(clippedRaw)
      : { title: '', text: clippedRaw.replace(/\r\n?/g, '\n').trim() };
    const truncated = rawText.length > 2_000_000 || extracted.text.length > limitChars;
    return {
      ok: true,
      url: res.url || targetUrl,
      title: extracted.title,
      content: extracted.text.length > limitChars ? extracted.text.slice(0, limitChars).trimEnd() : extracted.text,
      truncated,
    };
  }

  // 3) 웹 브라우저 · 외부 클라우드 API 단독 열람 폴백
  const { signal: effSignal, cleanup } = createAbortWithTimeout(READ_TIMEOUT_MS, signal);
  try {
    const res = await fetchImpl(targetUrl, {
      method: 'GET',
      headers: { Accept: 'text/html,text/plain,application/json;q=0.9' },
      signal: effSignal,
    });
    if (res.url && isBlockedWebToolUrl(res.url)) {
      throw new Error('리다이렉트된 주소가 보안 정책에 의해 차단되었습니다.');
    }
    if (!res.ok) {
      throw new Error(`웹페이지 요청이 실패했습니다 · 상태 코드 ${res.status}`);
    }
    const rawText = await res.text();
    const mime = (res.headers.get('content-type') || 'text/html').split(';')[0].trim().toLowerCase();
    const extracted =
      mime === 'text/html' || mime === 'application/xhtml+xml'
        ? extractReadableHtml(rawText)
        : { title: '', text: rawText.replace(/\r\n?/g, '\n').trim() };
    const truncated = extracted.text.length > limitChars;
    return {
      ok: true,
      url: res.url || targetUrl,
      title: extracted.title,
      content: extracted.text.length > limitChars ? extracted.text.slice(0, limitChars).trimEnd() : extracted.text,
      truncated,
    };
  } finally {
    cleanup();
  }
}
