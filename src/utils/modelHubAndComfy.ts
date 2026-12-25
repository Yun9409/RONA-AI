import '../adapters/bootstrapImageHub';
import {
  fetchCivitaiModelPageDetail as coreFetchCivitaiModelPageDetail,
  fetchCivitaiModelVersionDetail as coreFetchCivitaiModelVersionDetail,
  fetchHuggingFaceModelPageDetail as coreFetchHuggingFaceModelPageDetail,
  fetchHuggingFaceRepoFiles as coreFetchHuggingFaceRepoFiles,
  formatHttpStatusErrorMessage,
  isGatedAccessErrorMessage,
  isTrustedHuggingFaceAuthHost,
  rewriteHuggingFaceMirrorUrl,
  searchCivitaiModelsPage as coreSearchCivitaiModelsPage,
  searchHuggingFaceModelsPage as coreSearchHuggingFaceModelsPage,
  searchHuggingFaceVideoModelsPage as coreSearchHuggingFaceVideoModelsPage,
  syncCivitaiBaseModelsFromEnums as coreSyncCivitaiBaseModelsFromEnums,
  verifyCivitaiApiKey as coreVerifyCivitaiApiKey,
  verifyHuggingFaceToken as coreVerifyHuggingFaceToken,
  type CivitaiBaseModelFilter,
  type CivitaiCheckpointTypeFilter,
  type CivitaiLoraTagFilter,
  type CivitaiModelPageDetail,
  type CivitaiModelSearchItem,
  type CivitaiModelTypeFilter,
  type CivitaiModelVersionDetail,
  type CivitaiPeriodOption,
  type CivitaiSearchPageResult,
  type CivitaiSortOption,
  type HubTokenVerificationResult,
  type HuggingFaceModelPageDetail,
  type HuggingFaceRepoFile,
  type HuggingFaceRepoSearchItem,
  type HuggingFaceSearchFilter,
  type HuggingFaceSearchPageResult,
  type HuggingFaceSortOption,
} from '@rona/core-image-hub';
import { getDesktopBridge, type RonaDesktopBridge } from './desktopBridgeAdapter';

export * from '@rona/core-image-hub';
export * from './videoModelCatalog';

const DESKTOP_MODEL_HUB_HOSTS = ['huggingface.co', 'hf.co', 'civitai.com'] as const;

function isDesktopModelHubDirectUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return DESKTOP_MODEL_HUB_HOSTS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

function isImageProxyRequestUrl(rawUrl: string): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return false;
  if (trimmed === '/api/image/proxy' || trimmed.startsWith('/api/image/proxy?')) {
    return true;
  }
  try {
    const base = typeof window !== 'undefined' && window.location?.href ? window.location.href : 'http://localhost/';
    const parsed = new URL(trimmed, base);
    if (parsed.pathname === '/api/image/proxy') return true;
    // 구버전 normalizeUrl이 상대 경로 '/api/image/proxy'를 'https://api/image/proxy'로 변환한 경우도 방어
    if (parsed.hostname.toLowerCase() === 'api' && parsed.pathname === '/image/proxy') return true;
    return false;
  } catch {
    return false;
  }
}

function createAbortDomError(): Error {
  const err = new Error('요청이 취소되었습니다.');
  err.name = 'AbortError';
  return err;
}

function raceWithAbortSignal<T>(promise: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortDomError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(createAbortDomError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

function normalizeHeadersRecord(headers?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (headers instanceof Headers) {
    headers.forEach((v, k) => {
      out[k] = v;
    });
    return out;
  }
  if (Array.isArray(headers)) {
    for (const [k, v] of headers) {
      if (typeof k === 'string' && typeof v === 'string') out[k] = v;
    }
    return out;
  }
  for (const [k, v] of Object.entries(headers)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

function sanitizeToken(raw?: string): string {
  return String(raw || '').trim().replace(/^Bearer\s+/i, '').trim();
}

function safeResponseStatus(rawStatus: number, fallback = 502): number {
  return Number.isFinite(rawStatus) && rawStatus >= 200 && rawStatus <= 599 ? rawStatus : fallback;
}

/**
 * Electron Desktop 환경에서 `window.ronaDesktop.httpFetch` (desktop:http-fetch IPC)를
 * 표준 Fetch 인터페이스로 감싸 반환합니다.
 */
export function createDesktopIpcFetcher(bridgeOverride?: RonaDesktopBridge | null): typeof fetch | undefined {
  const bridge = bridgeOverride ?? getDesktopBridge();
  if (!bridge?.httpFetch) return undefined;
  const httpFetch = bridge.httpFetch;

  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const rawMethod = (
      init?.method ||
      (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET') ||
      'GET'
    ).toUpperCase();
    const method: 'GET' | 'HEAD' | 'POST' =
      rawMethod === 'POST' ? 'POST' : rawMethod === 'HEAD' ? 'HEAD' : 'GET';
    const headers = normalizeHeadersRecord(
      init?.headers ?? (typeof input !== 'string' && !(input instanceof URL) ? input.headers : undefined)
    );
    const body = typeof init?.body === 'string' ? init.body : undefined;
    const res = await raceWithAbortSignal(
      httpFetch({
        url: rawUrl,
        method,
        headers,
        body,
        timeoutMs: 20000,
      }),
      init?.signal
    );
    if (res.error && (!res.status || res.status === 0)) {
      throw new Error(res.error);
    }
    const respHeaders = new Headers();
    for (const [k, v] of Object.entries(res.headers || {})) {
      if (typeof v === 'string') {
        try {
          respHeaders.set(k, v);
        } catch {
          /* 잘못된 응답 헤더명 무시 */
        }
      }
    }
    if (res.contentType && !respHeaders.has('content-type')) {
      respHeaders.set('content-type', res.contentType);
    }
    const status = safeResponseStatus(res.status, res.ok ? 200 : 502);
    const bodyText = res.text ?? (res.error ? JSON.stringify({ error: res.error }) : '');
    return new Response(method === 'HEAD' ? null : bodyText, {
      status,
      statusText: res.statusText || '',
      headers: respHeaders,
    });
  }) as typeof fetch;
}

async function executeDesktopImageProxyViaIpc(
  proxyBody: {
    targetUrl?: string;
    method?: 'GET' | 'POST';
    token?: string;
    extraHeaders?: Record<string, string>;
    payload?: Record<string, unknown>;
    expectBinary?: boolean;
    timeoutMs?: number;
  },
  bridge: RonaDesktopBridge,
  signal?: AbortSignal | null
): Promise<Response> {
  const httpFetch = bridge.httpFetch;
  if (!httpFetch) {
    throw new Error('데스크톱 HTTP IPC 브릿지를 사용할 수 없습니다.');
  }
  const targetUrl = String(proxyBody.targetUrl || '').trim();
  if (!targetUrl) {
    return new Response(JSON.stringify({ error: '요청 대상 URL(targetUrl)이 필요합니다.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  const method = proxyBody.method === 'GET' ? 'GET' : 'POST';
  const headers: Record<string, string> = {
    Accept: proxyBody.expectBinary ? '*/*' : 'application/json',
    ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
  };
  if (proxyBody.extraHeaders && typeof proxyBody.extraHeaders === 'object') {
    for (const [k, v] of Object.entries(proxyBody.extraHeaders)) {
      if (typeof v === 'string') headers[k] = v;
    }
  }
  const cleanToken = sanitizeToken(proxyBody.token);
  if (cleanToken) {
    headers.Authorization = `Bearer ${cleanToken}`;
  }
  if (targetUrl.toLowerCase().includes('openrouter.ai')) {
    headers['HTTP-Referer'] = 'https://kora-studio.local';
    headers['X-Title'] = 'Kora Studio';
  }

  const out = await raceWithAbortSignal(
    httpFetch({
      url: targetUrl,
      method,
      headers,
      body: method === 'POST' && proxyBody.payload !== undefined ? JSON.stringify(proxyBody.payload) : undefined,
      expectBinary: Boolean(proxyBody.expectBinary),
      timeoutMs: proxyBody.timeoutMs ?? 30000,
    }),
    signal
  );

  if (out.error && (!out.status || out.status >= 400) && !out.text && !out.base64) {
    return new Response(JSON.stringify({ error: out.error }), {
      status: safeResponseStatus(out.status, 502),
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  if (!out.ok) {
    const preview = (out.text || out.error || out.statusText || '').slice(0, 260);
    return new Response(
      JSON.stringify({ error: formatHttpStatusErrorMessage(out.status || 502, preview) }),
      {
        status: safeResponseStatus(out.status, 502),
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }
    );
  }
  if (out.isBinary && out.base64 !== undefined) {
    return new Response(
      JSON.stringify({
        isBinary: true,
        contentType: out.contentType || 'application/octet-stream',
        base64: out.base64,
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }
    );
  }

  let parsedData: unknown = out.text ?? '';
  if (typeof out.text === 'string' && out.text.trim()) {
    try {
      parsedData = JSON.parse(out.text);
    } catch {
      parsedData = out.text;
    }
  } else {
    parsedData = {};
  }
  const linkHeader = out.headers?.link || out.headers?.Link || '';
  return new Response(
    JSON.stringify({
      isBinary: false,
      contentType: out.contentType || 'application/json',
      data: parsedData,
      ...(linkHeader ? { linkHeader } : {}),
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    }
  );
}

const DESKTOP_HUB_FETCH_PATCHED = Symbol.for('rona.desktopModelHubFetchPatched');

/**
 * Electron Desktop 환경에서는 모델 허브의 모든 `/api/image/proxy` 및 HuggingFace/Civitai
 * 외부 API 요청이 렌더러 `fetch` 대신 `window.ronaDesktop.httpFetch` (`desktop:http-fetch` IPC)를
 * 우선 사용하도록 글로벌 fetch 경계를 안전하게 연결합니다.
 */
export function ensureDesktopModelHubFetchBridge(): void {
  if (typeof globalThis.fetch !== 'function') return;
  const currentFetch = globalThis.fetch as typeof fetch & { [DESKTOP_HUB_FETCH_PATCHED]?: boolean };
  if (currentFetch[DESKTOP_HUB_FETCH_PATCHED]) return;
  const origFetch = globalThis.fetch.bind(globalThis);

  const wrappedFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const bridge = getDesktopBridge();
    if (bridge?.httpFetch) {
      const rawUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method = (
        init?.method ||
        (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET') ||
        'GET'
      ).toUpperCase();

      if (method === 'POST' && isImageProxyRequestUrl(rawUrl)) {
        let parsedBody: Record<string, unknown> | null = null;
        if (typeof init?.body === 'string') {
          try {
            const obj = JSON.parse(init.body);
            if (obj && typeof obj === 'object') parsedBody = obj as Record<string, unknown>;
          } catch {
            parsedBody = null;
          }
        }
        if (parsedBody && typeof parsedBody.targetUrl === 'string') {
          return executeDesktopImageProxyViaIpc(parsedBody as Parameters<typeof executeDesktopImageProxyViaIpc>[0], bridge, init?.signal);
        }
      }

      if ((method === 'GET' || method === 'HEAD') && isDesktopModelHubDirectUrl(rawUrl)) {
        const ipcFetcher = createDesktopIpcFetcher(bridge);
        if (ipcFetcher) {
          return ipcFetcher(input, init);
        }
      }
    }
    return origFetch(input, init);
  }) as typeof fetch & { [DESKTOP_HUB_FETCH_PATCHED]?: boolean };

  wrappedFetch[DESKTOP_HUB_FETCH_PATCHED] = true;
  globalThis.fetch = wrappedFetch;
}

ensureDesktopModelHubFetchBridge();

export async function searchHuggingFaceModelsPage(options: {
  query: string;
  hfToken?: string;
  hfMirrorBaseUrl?: string;
  limit?: number;
  filter?: HuggingFaceSearchFilter;
  sort?: HuggingFaceSortOption;
  cursor?: string | null;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
}): Promise<HuggingFaceSearchPageResult> {
  ensureDesktopModelHubFetchBridge();
  const ipcFetcher = options.fetcher ?? createDesktopIpcFetcher();
  return coreSearchHuggingFaceModelsPage({
    ...options,
    ...(ipcFetcher ? { fetcher: ipcFetcher } : {}),
  });
}

export async function searchHuggingFaceVideoModelsPage(options: {
  query: string;
  hfToken?: string;
  hfMirrorBaseUrl?: string;
  limit?: number;
  sort?: HuggingFaceSortOption;
  cursor?: string | null;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
}): Promise<HuggingFaceSearchPageResult> {
  ensureDesktopModelHubFetchBridge();
  const ipcFetcher = options.fetcher ?? createDesktopIpcFetcher();
  return coreSearchHuggingFaceVideoModelsPage({
    ...options,
    ...(ipcFetcher ? { fetcher: ipcFetcher } : {}),
  });
}

export async function searchHuggingFaceModels(
  query: string,
  hfToken?: string,
  limit = 20,
  filter: HuggingFaceSearchFilter = 'all',
  sort: HuggingFaceSortOption = 'downloads',
  hfMirrorBaseUrl?: string
): Promise<HuggingFaceRepoSearchItem[]> {
  const page = await searchHuggingFaceModelsPage({
    query,
    hfToken,
    hfMirrorBaseUrl,
    limit,
    filter,
    sort,
  });
  return page.items;
}

export async function fetchHuggingFaceRepoFiles(
  repoId: string,
  hfToken?: string,
  filter: HuggingFaceSearchFilter = 'all',
  hintTags: string[] = [],
  fetcher?: typeof fetch,
  signal?: AbortSignal,
  hfMirrorBaseUrl?: string
): Promise<HuggingFaceRepoFile[]> {
  ensureDesktopModelHubFetchBridge();
  const ipcFetcher = fetcher ?? createDesktopIpcFetcher();
  return coreFetchHuggingFaceRepoFiles(
    repoId,
    hfToken,
    filter,
    hintTags,
    ipcFetcher,
    signal,
    hfMirrorBaseUrl
  );
}

export async function fetchHuggingFaceModelPageDetail(
  repoId: string,
  hfToken?: string,
  hfMirrorBaseUrl?: string
): Promise<HuggingFaceModelPageDetail> {
  ensureDesktopModelHubFetchBridge();
  return coreFetchHuggingFaceModelPageDetail(repoId, hfToken, hfMirrorBaseUrl);
}

export async function searchCivitaiModelsPage(options: {
  query?: string;
  type?: CivitaiModelTypeFilter;
  baseModel?: CivitaiBaseModelFilter;
  sort?: CivitaiSortOption;
  period?: CivitaiPeriodOption;
  tag?: CivitaiLoraTagFilter;
  checkpointType?: CivitaiCheckpointTypeFilter;
  nsfw?: boolean;
  civitaiToken?: string;
  limit?: number;
  cursor?: string | null;
}): Promise<CivitaiSearchPageResult> {
  ensureDesktopModelHubFetchBridge();
  return coreSearchCivitaiModelsPage(options);
}

export async function searchCivitaiModels(options: {
  query?: string;
  type?: CivitaiModelTypeFilter;
  baseModel?: CivitaiBaseModelFilter;
  sort?: CivitaiSortOption;
  period?: CivitaiPeriodOption;
  tag?: CivitaiLoraTagFilter;
  checkpointType?: CivitaiCheckpointTypeFilter;
  nsfw?: boolean;
  civitaiToken?: string;
  limit?: number;
}): Promise<CivitaiModelSearchItem[]> {
  const page = await searchCivitaiModelsPage(options);
  return page.items;
}

export async function fetchCivitaiModelPageDetail(
  modelId: number,
  civitaiToken?: string
): Promise<CivitaiModelPageDetail> {
  ensureDesktopModelHubFetchBridge();
  return coreFetchCivitaiModelPageDetail(modelId, civitaiToken);
}

export async function fetchCivitaiModelVersionDetail(
  versionId: number,
  civitaiToken?: string
): Promise<CivitaiModelVersionDetail | null> {
  ensureDesktopModelHubFetchBridge();
  return coreFetchCivitaiModelVersionDetail(versionId, civitaiToken);
}

export async function syncCivitaiBaseModelsFromEnums(
  civitaiToken?: string,
  force = false
): Promise<string[]> {
  ensureDesktopModelHubFetchBridge();
  return coreSyncCivitaiBaseModelsFromEnums(civitaiToken, force);
}

async function desktopIpcFetchJson(
  url: string,
  token: string,
  timeoutMs = 12000
): Promise<{ ok: boolean; status: number; data: Record<string, unknown>; error?: string } | null> {
  const bridge = getDesktopBridge();
  if (!bridge?.httpFetch) return null;
  const res = await bridge.httpFetch({
    url,
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    timeoutMs,
  });
  let data: Record<string, unknown> = {};
  if (typeof res.text === 'string' && res.text.trim()) {
    try {
      const parsed = JSON.parse(res.text);
      if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>;
    } catch {
      /* JSON이 아닌 응답 */
    }
  }
  return {
    ok: res.ok,
    status: res.status,
    data,
    error:
      res.error ||
      (res.ok ? undefined : formatHttpStatusErrorMessage(res.status, res.text || res.statusText)),
  };
}

export async function verifyHuggingFaceToken(
  hfToken: string,
  hfMirrorBaseUrl?: string
): Promise<HubTokenVerificationResult> {
  const clean = (hfToken || '').trim().replace(/^Bearer\s+/i, '').trim();
  if (!clean) {
    return { ok: false, message: '검증할 HuggingFace Access Token을 입력해 주세요.' };
  }
  const bridge = getDesktopBridge();
  if (!bridge?.httpFetch) {
    return coreVerifyHuggingFaceToken(clean, hfMirrorBaseUrl);
  }
  const whoamiUrl = rewriteHuggingFaceMirrorUrl(
    'https://huggingface.co/api/whoami-v2',
    hfMirrorBaseUrl
  );
  if (!isTrustedHuggingFaceAuthHost(whoamiUrl, hfMirrorBaseUrl)) {
    return {
      ok: false,
      message: '신뢰할 수 없는 HuggingFace 미러 주소에는 인증 토큰을 전송할 수 없습니다.',
    };
  }
  try {
    const res = await desktopIpcFetchJson(whoamiUrl, clean, 12000);
    if (!res) return coreVerifyHuggingFaceToken(clean, hfMirrorBaseUrl);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403 || isGatedAccessErrorMessage(res.error, res.status)) {
        return {
          ok: false,
          status: res.status || 401,
          message: '유효하지 않거나 만료된 HuggingFace Access Token입니다.',
        };
      }
      return {
        ok: false,
        status: res.status,
        message: `HuggingFace 토큰 검증 실패: ${res.error || formatHttpStatusErrorMessage(res.status)}`,
      };
    }
    const data = res.data as {
      name?: string;
      fullname?: string;
      auth?: { accessToken?: { displayName?: string; role?: string } };
    };
    const username = (data.name || '').trim();
    if (!username) {
      return {
        ok: false,
        message: '토큰 응답에서 HuggingFace 계정 정보를 확인하지 못했습니다.',
      };
    }
    const role = data.auth?.accessToken?.role || data.auth?.accessToken?.displayName || '';
    return {
      ok: true,
      username,
      displayName: data.fullname || username,
      detail: role,
      message: `유효한 토큰입니다 · 계정: @${username}${role ? ` (${role})` : ''}`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `HuggingFace 토큰 검증 실패: ${msg}` };
  }
}

export async function verifyCivitaiApiKey(
  civitaiKey: string
): Promise<HubTokenVerificationResult> {
  const clean = (civitaiKey || '').trim().replace(/^Bearer\s+/i, '').trim();
  if (!clean) {
    return { ok: false, message: '검증할 Civitai API Key를 입력해 주세요.' };
  }
  const bridge = getDesktopBridge();
  if (!bridge?.httpFetch) {
    return coreVerifyCivitaiApiKey(clean);
  }
  try {
    const res = await desktopIpcFetchJson('https://civitai.com/api/v1/me', clean, 12000);
    if (!res) return coreVerifyCivitaiApiKey(clean);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403 || isGatedAccessErrorMessage(res.error, res.status)) {
        return {
          ok: false,
          status: res.status || 401,
          message: '유효하지 않거나 만료된 Civitai API Key입니다.',
        };
      }
      return {
        ok: false,
        status: res.status,
        message: `Civitai 키 검증 실패: ${res.error || formatHttpStatusErrorMessage(res.status)}`,
      };
    }
    const data = res.data as {
      id?: number;
      username?: string;
      tier?: string;
      status?: string;
    };
    const username = (data.username || (data.id ? `user#${data.id}` : '')).trim();
    if (!username) {
      return {
        ok: false,
        message: 'Civitai 계정 정보를 확인하지 못했습니다. API Key를 다시 확인해 주세요.',
      };
    }
    const detail = [data.tier, data.status].filter(Boolean).join(' · ');
    return {
      ok: true,
      username,
      detail,
      message: `유효한 API Key입니다 · 계정: @${username}${detail ? ` (${detail})` : ''}`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Civitai 키 검증 실패: ${msg}` };
  }
}
