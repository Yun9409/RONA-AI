import '../adapters/bootstrapImageHub';
import {
  isGatedAccessErrorMessage,
  verifyCivitaiApiKey as coreVerifyCivitaiApiKey,
  verifyHuggingFaceToken as coreVerifyHuggingFaceToken,
  type HubTokenVerificationResult,
} from '@rona/core-image-hub';
import { getDesktopBridge } from './desktopBridgeAdapter';

export * from '@rona/core-image-hub';
export * from './videoModelCatalog';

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
    error: res.error || (res.ok ? undefined : (res.text || res.statusText || `HTTP ${res.status}`).slice(0, 260)),
  };
}

export async function verifyHuggingFaceToken(
  hfToken: string
): Promise<HubTokenVerificationResult> {
  const clean = (hfToken || '').trim().replace(/^Bearer\s+/i, '').trim();
  if (!clean) {
    return { ok: false, message: '검증할 HuggingFace Access Token을 입력해 주세요.' };
  }
  const bridge = getDesktopBridge();
  if (!bridge?.httpFetch) {
    return coreVerifyHuggingFaceToken(clean);
  }
  try {
    const res = await desktopIpcFetchJson('https://huggingface.co/api/whoami-v2', clean, 12000);
    if (!res) return coreVerifyHuggingFaceToken(clean);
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
        message: `HuggingFace 토큰 검증 실패: ${res.error || `HTTP ${res.status}`}`,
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
        message: `Civitai 키 검증 실패: ${res.error || `HTTP ${res.status}`}`,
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
