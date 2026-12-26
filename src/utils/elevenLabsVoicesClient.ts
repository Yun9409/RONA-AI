import {
  normalizeElevenLabsVoiceList,
  type ElevenLabsAccountVoiceItem,
} from '@rona/core-ai';

export interface FetchElevenLabsVoicesResult {
  ok: boolean;
  voices: ElevenLabsAccountVoiceItem[];
  totalCount: number;
  cached: boolean;
  error?: string;
}

interface CacheEntry {
  fetchedAt: number;
  voices: ElevenLabsAccountVoiceItem[];
  totalCount: number;
}

const CACHE_TTL_MS = 60_000;
const MAX_V2_PAGES = 20;
const voicesCache = new Map<string, CacheEntry>();

export function clearElevenLabsVoicesCache(): void {
  voicesCache.clear();
}

function formatElevenLabsAuthOrHttpError(status: number, rawBody: string): string {
  let detail = '';
  try {
    const parsed = JSON.parse(rawBody) as {
      detail?: string | { message?: string; status?: string };
      message?: string;
    };
    if (typeof parsed.detail === 'string') {
      detail = parsed.detail;
    } else if (parsed.detail && typeof parsed.detail === 'object') {
      detail = parsed.detail.message || parsed.detail.status || '';
    } else if (typeof parsed.message === 'string') {
      detail = parsed.message;
    }
  } catch {
    detail = rawBody.trim().slice(0, 140);
  }

  if (status === 401) {
    return 'ElevenLabs API 키 인증에 실패했습니다. 키가 올바른지 또는 만료되지 않았는지 확인해 주세요.';
  }
  if (status === 403) {
    return '현재 ElevenLabs API 키에 보이스 목록 조회 권한이 없습니다. 키 권한 설정을 확인해 주세요.';
  }
  if (status === 429) {
    return 'ElevenLabs 요청 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.';
  }
  return detail
    ? `ElevenLabs 보이스 목록 조회 실패 (HTTP ${status}): ${detail}`
    : `ElevenLabs 보이스 목록을 불러오지 못했습니다 (HTTP ${status}).`;
}

async function fetchViaV2Voices(
  apiKey: string
): Promise<{ voices: unknown[]; totalCount: number }> {
  const collected: unknown[] = [];
  let nextPageToken = '';
  let totalCount = 0;

  for (let page = 0; page < MAX_V2_PAGES; page += 1) {
    const qs = new URLSearchParams({
      page_size: '100',
      include_total_count: 'true',
    });
    if (nextPageToken) {
      qs.set('next_page_token', nextPageToken);
    }
    const res = await fetch(`https://api.elevenlabs.io/v2/voices?${qs.toString()}`, {
      method: 'GET',
      headers: {
        'xi-api-key': apiKey,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const err = new Error(formatElevenLabsAuthOrHttpError(res.status, body)) as Error & {
        httpStatus?: number;
      };
      err.httpStatus = res.status;
      throw err;
    }
    const data = (await res.json()) as {
      voices?: unknown[];
      has_more?: boolean;
      next_page_token?: string | null;
      total_count?: number;
    };
    if (Array.isArray(data.voices)) {
      collected.push(...data.voices);
    }
    if (typeof data.total_count === 'number' && Number.isFinite(data.total_count)) {
      totalCount = Math.max(totalCount, data.total_count);
    }
    if (!data.has_more || !data.next_page_token) {
      break;
    }
    nextPageToken = String(data.next_page_token);
  }

  return { voices: collected, totalCount: totalCount || collected.length };
}

async function fetchViaV1Voices(
  apiKey: string
): Promise<{ voices: unknown[]; totalCount: number }> {
  const res = await fetch('https://api.elevenlabs.io/v1/voices?show_legacy=true', {
    method: 'GET',
    headers: {
      'xi-api-key': apiKey,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(formatElevenLabsAuthOrHttpError(res.status, body));
  }
  const data = (await res.json()) as { voices?: unknown[] };
  const list = Array.isArray(data.voices) ? data.voices : [];
  return { voices: list, totalCount: list.length };
}

export async function fetchElevenLabsAccountVoices(
  apiKey: string,
  opts: { forceRefresh?: boolean } = {}
): Promise<FetchElevenLabsVoicesResult> {
  const cleanKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!cleanKey) {
    return {
      ok: false,
      voices: [],
      totalCount: 0,
      cached: false,
      error: 'ElevenLabs API 키를 먼저 입력해 주세요.',
    };
  }

  const now = Date.now();
  if (!opts.forceRefresh) {
    const hit = voicesCache.get(cleanKey);
    if (hit && now - hit.fetchedAt < CACHE_TTL_MS) {
      return {
        ok: true,
        voices: hit.voices,
        totalCount: hit.totalCount,
        cached: true,
      };
    }
  }

  try {
    let rawResult: { voices: unknown[]; totalCount: number };
    try {
      rawResult = await fetchViaV2Voices(cleanKey);
    } catch (v2Err) {
      const status = (v2Err as { httpStatus?: number })?.httpStatus;
      if (status === 401 || status === 403) {
        throw v2Err;
      }
      // /v2/voices 미지원·일시 오류 시 /v1/voices?show_legacy=true 자동 폴백
      rawResult = await fetchViaV1Voices(cleanKey);
    }

    const normalized = normalizeElevenLabsVoiceList(rawResult.voices);
    const totalCount = Math.max(rawResult.totalCount || 0, normalized.length);
    voicesCache.set(cleanKey, {
      fetchedAt: Date.now(),
      voices: normalized,
      totalCount,
    });
    return {
      ok: true,
      voices: normalized,
      totalCount,
      cached: false,
    };
  } catch (err) {
    return {
      ok: false,
      voices: [],
      totalCount: 0,
      cached: false,
      error: err instanceof Error ? err.message : 'ElevenLabs 보이스 목록을 불러오지 못했습니다.',
    };
  }
}
