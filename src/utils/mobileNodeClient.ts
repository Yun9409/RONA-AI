import {
  extractThinkingAndContent,
  getNativeWebViewFetch,
  sanitizeBearerToken,
  type LlmChatMessage,
  type LlmChatResult,
  type LlmStreamUpdate,
} from '@rona/core-ai';
import type { GenerateImageParams, GenerateImageResult } from '@rona/core-image-hub';
import type { EngineSettings } from '../types/studio';
import { getDesktopLoopbackServerBinding, isDesktopApp } from './desktopEnv';
import {
  persistableImageDataUrlFromUrl,
  resolvePcServerBase,
} from './pcServerClient.ts';

export interface MobileNodePingInfo {
  ok: boolean;
  reachable: boolean;
  latencyMs: number;
  baseUrl: string;
  deviceName?: string;
  soc?: string;
  port?: number;
  tokenRequired?: boolean;
  batteryPercent?: number;
  thermalStatus?: number;
  capabilities?: {
    llm: boolean;
    sd: boolean;
    upscale: boolean;
    aiCore: boolean;
  };
  running?: {
    llm: boolean;
    sd: boolean;
  };
  error?: string;
}

export interface MobileNodeConfigSummary {
  enabled: boolean;
  baseUrl: string;
  label: string;
  preferMobileAiCore: boolean;
  hasToken: boolean;
}

export interface MobileNodeStatusResponse {
  ok: boolean;
  config: MobileNodeConfigSummary;
  ping: MobileNodePingInfo;
  auxiliary?: {
    mode: 'local_cuda' | 'mobile_node' | 'same_as_main';
    modelId: string;
  };
}

export interface MobileNodeModelItem {
  id: string;
  name: string;
  category: string;
  path?: string;
  sizeBytes: number;
}

export interface MobileNodeModelsResponse {
  ok: boolean;
  models: MobileNodeModelItem[];
  activeLlm?: string;
  activeSd?: string;
  sdBackend?: string;
}

export interface PcAudioEngineProbeStatus {
  available: boolean;
  binaryPath: string;
  modelPath: string;
  reason?: string;
}

export interface PcAudioStatusResponse {
  ok: boolean;
  stt: {
    provider: string;
    configuredProvider?: string;
    available: boolean;
    binaryPath: string;
    modelPath: string;
    sileroVadPath?: string;
    fallback: 'browser' | null;
    message: string;
  };
  tts: {
    provider: string;
    configuredProvider?: string;
    available: boolean;
    engine: string;
    binaryPath: string;
    modelPath?: string;
    voice: string;
    fallback: 'browser' | null;
    message: string;
  };
  engines?: {
    stt: Record<string, PcAudioEngineProbeStatus>;
    tts: Record<string, PcAudioEngineProbeStatus>;
  };
  recommendedStt?: string;
  recommendedTts?: string;
  voiceBankCount?: number;
  zonosServerRunning?: boolean;
  voxcpm2?: {
    installed?: boolean;
    runtimeInstalled?: boolean;
    sampleRate?: number;
    active?: boolean;
    fastCache?: boolean;
    promptCacheSlots?: number;
    memSaver?: boolean;
  };
}

export interface PcAudioCatalogArtifact {
  id: string;
  name: string;
  category: 'runtime' | 'stt' | 'tts' | 'vad';
  recommended: boolean;
  hiddenInUi?: boolean;
  uiScope?: 'main' | 'voice_create' | 'runtime';
  description: string;
  sizeHint: string;
  sizeBytes?: number;
  installed: boolean;
  targetPath: string;
}

export interface PcAudioInstallStatus {
  running: boolean;
  artifactId: string;
  artifactName: string;
  queue: string[];
  completed: string[];
  percent: number;
  message: string;
  error: string | null;
  cancelled: boolean;
  finishedAt: number | null;
}

export interface PcVoiceBankEntry {
  id: string;
  name: string;
  characterId?: string;
  source: 'upload' | 'elevenlabs_pull' | 'recorded' | 'other';
  sourceFileName?: string;
  elevenLabsVoiceId?: string;
  elevenLabsHistoryItemId?: string;
  promptText: string;
  language: string;
  sampleRate: number;
  durationSec: number;
  wavFile: string;
  savedFilePath?: string;
  hasEmbedding: boolean;
  peaks?: number[];
  createdAt: number;
  updatedAt: number;
}

type PcConnSettings = Pick<EngineSettings, 'pcServerBaseUrl' | 'pcServerAccessToken'>;

const inFlightGetRequests = new Map<string, Promise<unknown>>();

function deduplicatedServerGet<T>(
  settings: PcConnSettings,
  path: string,
  opts: { timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<T> {
  const base = resolvePcServerBase(settings);
  const key = `${base}${path}`;
  let shared = inFlightGetRequests.get(key) as Promise<T> | undefined;
  if (!shared) {
    shared = serverJson<T>(settings, path, {
      method: 'GET',
      timeoutMs: opts.timeoutMs,
    }).finally(() => {
      if (inFlightGetRequests.get(key) === shared) {
        inFlightGetRequests.delete(key);
      }
    });
    inFlightGetRequests.set(key, shared);
  }
  const outer = opts.signal;
  if (!outer) return shared;
  if (outer.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    outer.addEventListener('abort', onAbort, { once: true });
    shared!.then(
      (val) => {
        outer.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        outer.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

async function serverFetch(
  settings: PcConnSettings,
  path: string,
  init: RequestInit & { timeoutMs?: number } = {}
): Promise<Response> {
  const base = resolvePcServerBase(settings);
  if (!base) throw new Error('PC 서버 주소가 설정되어 있지 않습니다.');
  const doFetch: typeof fetch = getNativeWebViewFetch() || fetch;
  const headers = new Headers(init.headers || {});
  const desktopBinding = isDesktopApp() ? getDesktopLoopbackServerBinding() : null;
  const token = sanitizeBearerToken(desktopBinding?.authToken || settings.pcServerAccessToken);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 30_000);
  const outer = init.signal;
  const onOuterAbort = () => ctrl.abort();
  if (outer) {
    if (outer.aborted) ctrl.abort();
    else outer.addEventListener('abort', onOuterAbort, { once: true });
  }
  try {
    return await doFetch(`${base}${path}`, { ...init, headers, signal: ctrl.signal });
  } catch (err) {
    if (outer?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (ctrl.signal.aborted) throw new Error('PC 서버 응답 시간이 초과되었습니다.');
    throw err;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onOuterAbort);
  }
}

async function serverJson<T>(
  settings: PcConnSettings,
  path: string,
  init: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  const res = await serverFetch(settings, path, init);
  const text = await res.text();
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    const errObj = parsed?.error && typeof parsed.error === 'object' ? (parsed.error as Record<string, unknown>) : null;
    const msg =
      (typeof errObj?.message === 'string' && errObj.message) ||
      (typeof parsed?.message === 'string' && parsed.message) ||
      (res.status === 401 || res.status === 403
        ? '서버 인증 토큰을 확인해 주세요.'
        : res.status >= 500
          ? '서버 처리 중 오류가 발생했습니다.'
          : '요청을 처리하지 못했습니다.');
    const err = new Error(msg) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return (parsed ?? {}) as T;
}

export function fetchMobileNodeStatus(
  settings: PcConnSettings,
  signal?: AbortSignal
): Promise<MobileNodeStatusResponse> {
  return deduplicatedServerGet<MobileNodeStatusResponse>(settings, '/api/mobile-node/status', {
    timeoutMs: 8000,
    signal,
  });
}

export function saveMobileNodeConfig(
  settings: PcConnSettings,
  payload: {
    enabled?: boolean;
    baseUrl?: string;
    token?: string;
    label?: string;
    preferMobileAiCore?: boolean;
    auxiliary?: { mode?: 'local_cuda' | 'mobile_node' | 'same_as_main'; modelId?: string };
    audio?: Record<string, unknown>;
  }
): Promise<MobileNodeStatusResponse> {
  return serverJson<MobileNodeStatusResponse>(settings, '/api/mobile-node/config', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 10_000,
  });
}

export function fetchMobileNodeModels(settings: PcConnSettings): Promise<MobileNodeModelsResponse> {
  return serverJson<MobileNodeModelsResponse>(settings, '/api/mobile-node/models', { timeoutMs: 12_000 });
}

export async function cancelMobileNodeWork(settings: PcConnSettings): Promise<void> {
  await serverJson<unknown>(settings, '/api/mobile-node/cancel', {
    method: 'POST',
    body: '{}',
    timeoutMs: 8000,
  }).catch(() => undefined);
}

export async function chatViaMobileNode(
  settings: EngineSettings,
  systemInstruction: string,
  messages: LlmChatMessage[],
  signal?: AbortSignal,
  onStream?: (update: LlmStreamUpdate) => void
): Promise<LlmChatResult> {
  const payloadMessages: Array<{ role: string; content: string }> = [];
  if (systemInstruction.trim()) {
    payloadMessages.push({ role: 'system', content: systemInstruction });
  }
  for (const m of messages) {
    payloadMessages.push({ role: m.role, content: m.content });
  }
  const stream = typeof onStream === 'function';
  const res = await serverFetch(settings, '/api/mobile-node/llm/chat', {
    method: 'POST',
    body: JSON.stringify({
      messages: payloadMessages,
      stream,
      temperature: settings.temperature,
      top_p: settings.topP,
      top_k: settings.topK,
      max_tokens: settings.maxTokens,
      ...(settings.mobileNodeLlmModelId ? { model: settings.mobileNodeLlmModelId } : {}),
    }),
    signal,
    timeoutMs: 300_000,
  });

  if (!res.ok) {
    const errText = await res.text();
    let msg =
      res.status === 401 || res.status === 403
        ? '모바일 노드 인증에 실패했습니다.'
        : res.status >= 500
          ? '모바일 LLM 처리 중 오류가 발생했습니다.'
          : '모바일 LLM 요청에 실패했습니다.';
    try {
      const j = JSON.parse(errText) as { error?: { message?: string } };
      if (j?.error?.message) msg = j.error.message;
    } catch {}
    throw new Error(msg);
  }

  if (stream && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let accText = '';
    let accThinking = '';
    let modelName = settings.mobileNodeLlmModelId || '모바일 노드';

    const processSseLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) return;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      try {
        const parsed = JSON.parse(payload) as {
          model?: string;
          choices?: Array<{ delta?: { content?: string; reasoning_content?: string } }>;
        };
        if (parsed.model) modelName = parsed.model;
        const delta = parsed.choices?.[0]?.delta;
        if (delta?.content) accText += delta.content;
        if (delta?.reasoning_content) accThinking += delta.reasoning_content;
        if (delta?.content || delta?.reasoning_content) {
          onStream(extractThinkingAndContent(accText, accThinking));
        }
      } catch {
        /* 조각 파싱 무시 */
      }
    };

    const onStreamAbort = () => {
      void reader.cancel().catch(() => undefined);
    };
    if (signal) {
      if (signal.aborted) {
        onStreamAbort();
        throw new DOMException('Aborted', 'AbortError');
      }
      signal.addEventListener('abort', onStreamAbort, { once: true });
    }

    try {
      for (;;) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const rawLine of lines) {
          processSseLine(rawLine);
        }
      }
      buf += decoder.decode();
      if (buf.trim()) {
        for (const rawLine of buf.split('\n')) {
          processSseLine(rawLine);
        }
      }
    } catch (err) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      throw err;
    } finally {
      signal?.removeEventListener('abort', onStreamAbort);
      try {
        reader.releaseLock();
      } catch {
        /* ignore */
      }
    }
    const finalParsed = extractThinkingAndContent(accText, accThinking);
    return {
      text: finalParsed.content,
      thinking: finalParsed.thinking || undefined,
      model: modelName,
    };
  }

  const data = (await res.json()) as {
    model?: string;
    choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
  };
  const msg = data.choices?.[0]?.message;
  const parsed = extractThinkingAndContent(msg?.content || '', msg?.reasoning_content || '');
  return {
    text: parsed.content,
    thinking: parsed.thinking || undefined,
    model: data.model || settings.mobileNodeLlmModelId || '모바일 노드',
  };
}

export async function generateAuxiliaryViaPcServer(
  settings: EngineSettings,
  systemInstruction: string,
  messages: LlmChatMessage[],
  signal?: AbortSignal
): Promise<LlmChatResult> {
  const res = await serverJson<{
    ok: boolean;
    text?: string;
    thinking?: string;
    model?: string;
    provider?: string;
  }>(settings, '/api/auxiliary/generate', {
    method: 'POST',
    body: JSON.stringify({
      mode: settings.desktopAuxTarget || 'local_cuda',
      systemInstruction,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      temperature: settings.temperature,
      max_tokens: settings.maxTokens,
    }),
    signal,
    timeoutMs: 120_000,
  });
  return {
    text: res.text || '',
    thinking: res.thinking || undefined,
    model: res.model || (res.provider === 'mobile_aicore' ? '모바일 AI Core' : 'PC 보조 LLM'),
  };
}

export async function generateSdViaMobileNode(
  settings: EngineSettings,
  params: GenerateImageParams
): Promise<GenerateImageResult> {
  const startedAt = Date.now();
  params.onProgress?.({
    phase: '모바일 노드(Hexagon · 온디바이스) 이미지 생성 요청 중...',
    percent: 15,
    alive: true,
    accelerator: '모바일 노드',
  });
  const res = await serverJson<{
    ok: boolean;
    dataUrl?: string;
    b64_json?: string;
    mimeType?: string;
    backend?: string;
    model?: string;
    seed?: number;
    width?: number;
    height?: number;
  }>(settings, '/api/mobile-node/sd/generate', {
    method: 'POST',
    body: JSON.stringify({
      prompt: params.prompt,
      negative_prompt: params.negativePrompt ?? settings.imgNegativePrompt,
      width: settings.imgWidth,
      height: settings.imgHeight,
      steps: settings.imgSteps,
      cfg_scale: settings.imgCfgScale,
      seed: settings.imgSeed,
      sampler: settings.imgSampler && settings.imgSampler !== 'default' ? settings.imgSampler : undefined,
      scheduler: settings.imgScheduler && settings.imgScheduler !== 'default' ? settings.imgScheduler : undefined,
      init_image: params.initImageDataUrl || undefined,
      denoising_strength: params.initImageDataUrl ? settings.imgDenoisingStrength : undefined,
    }),
    signal: params.signal,
    timeoutMs: 300_000,
  });
  const dataUrl = res.dataUrl || (res.b64_json ? `data:image/png;base64,${res.b64_json}` : '');
  if (!dataUrl) throw new Error('모바일 노드에서 이미지 데이터를 받지 못했습니다.');
  const elapsed = Date.now() - startedAt;
  return {
    dataUrl,
    seed: typeof res.seed === 'number' ? res.seed : -1,
    model: res.model || '모바일 SD',
    backend: 'custom_api',
    timingSummary: `총 ${(elapsed / 1000).toFixed(1)}초 (모바일 노드${res.backend ? ` · ${res.backend}` : ''})`,
    width: res.width || settings.imgWidth,
    height: res.height || settings.imgHeight,
    mimeType: res.mimeType || 'image/png',
  };
}

export async function upscaleImageViaDesktopTarget(
  settings: EngineSettings,
  req: { image: string; upscalerModel?: string; scale?: number; tileSize?: number; signal?: AbortSignal }
): Promise<{ ok: boolean; dataUrl: string; width?: number; height?: number; model?: string }> {
  let imagePayload = typeof req.image === 'string' ? req.image.trim() : '';
  if (imagePayload.startsWith('blob:')) {
    imagePayload = (await persistableImageDataUrlFromUrl(imagePayload)).trim();
  }
  if (
    !imagePayload ||
    /^blob:/i.test(imagePayload) ||
    /^https?:\/\//i.test(imagePayload)
  ) {
    throw new Error(
      '업스케일할 이미지를 데이터 형식으로 변환하지 못했습니다. 원본 이미지를 다시 생성한 뒤 시도해 주세요.'
    );
  }
  const endpoint =
    settings.desktopImageTarget === 'mobile_node' ? '/api/mobile-node/sd/upscale' : '/api/sd/upscale';
  const res = await serverJson<{
    ok: boolean;
    dataUrl?: string;
    b64_json?: string;
    width?: number;
    height?: number;
    model?: string;
  }>(settings, endpoint, {
    method: 'POST',
    body: JSON.stringify({
      image: imagePayload,
      upscaler_model: req.upscalerModel,
      upscale_factor: req.scale ?? 2,
      tile_size: req.tileSize ?? 128,
    }),
    signal: req.signal,
    timeoutMs: 300_000,
  });
  const dataUrl = res.dataUrl || (res.b64_json ? `data:image/png;base64,${res.b64_json}` : '');
  if (!dataUrl) throw new Error('업스케일 결과 이미지를 받지 못했습니다.');
  return { ok: true, dataUrl, width: res.width, height: res.height, model: res.model };
}

export function fetchPcAudioStatus(
  settings: PcConnSettings,
  signal?: AbortSignal
): Promise<PcAudioStatusResponse> {
  return deduplicatedServerGet<PcAudioStatusResponse>(settings, '/api/audio/status', {
    timeoutMs: 8000,
    signal,
  });
}

export function fetchPcAudioCatalog(settings: PcConnSettings): Promise<{
  ok: boolean;
  artifacts: PcAudioCatalogArtifact[];
  installStatus: PcAudioInstallStatus;
}> {
  return serverJson(settings, '/api/audio/catalog', { timeoutMs: 10_000 });
}

export function startPcAudioInstall(
  settings: PcConnSettings,
  ids: string[]
): Promise<{ accepted: boolean; status: PcAudioInstallStatus; error?: string }> {
  return serverJson(settings, '/api/audio/install', {
    method: 'POST',
    body: JSON.stringify({ ids }),
    timeoutMs: 15_000,
  });
}

export function fetchPcAudioInstallStatus(
  settings: PcConnSettings,
  signal?: AbortSignal
): Promise<{ ok: boolean } & PcAudioInstallStatus> {
  return deduplicatedServerGet<{ ok: boolean } & PcAudioInstallStatus>(
    settings,
    '/api/audio/install/status',
    { timeoutMs: 8000, signal }
  );
}

export function cancelPcAudioInstall(
  settings: PcConnSettings
): Promise<{ ok: boolean } & PcAudioInstallStatus> {
  return serverJson(settings, '/api/audio/install/cancel', {
    method: 'POST',
    body: '{}',
    timeoutMs: 8000,
  });
}

export type PcAudioArtifactItem = PcAudioCatalogArtifact;

export async function uninstallPcAudioArtifact(
  settings: PcConnSettings,
  artifactId: string,
  signal?: AbortSignal
): Promise<{
  ok: boolean;
  id?: string;
  deleted?: boolean;
  freedBytes?: number;
  removedPaths?: string[];
  stoppedProcess?: boolean;
  message?: string;
  error?: string;
  status?: PcAudioStatusResponse;
  catalog?: { ok: boolean; artifacts: PcAudioCatalogArtifact[]; installStatus: PcAudioInstallStatus };
}> {
  const deletePath = `/api/audio/models/${encodeURIComponent(artifactId)}`;
  const isAbortErr = (e: unknown): boolean =>
    (e instanceof DOMException && e.name === 'AbortError') ||
    (typeof e === 'object' && e !== null && (e as { name?: string }).name === 'AbortError');
  const getHttpStatus = (e: unknown): number | undefined => {
    const s = (e as { status?: unknown } | null)?.status;
    return typeof s === 'number' && Number.isFinite(s) ? s : undefined;
  };
  const isRetryableTransientStatus = (status: number | undefined): boolean =>
    status === 409 || status === 423 || (typeof status === 'number' && status >= 500 && status <= 504);

  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await serverJson(settings, deletePath, {
        method: 'DELETE',
        timeoutMs: 15_000,
        ...(signal ? { signal } : {}),
      });
    } catch (err) {
      if (isAbortErr(err) || signal?.aborted) {
        throw err;
      }
      const status = getHttpStatus(err);
      // Only fall back to legacy POST endpoint when DELETE itself is disallowed (HTTP 405).
      if (status === 405) {
        return serverJson(settings, '/api/audio/uninstall', {
          method: 'POST',
          body: JSON.stringify({ id: artifactId }),
          timeoutMs: 15_000,
          ...(signal ? { signal } : {}),
        });
      }
      // Never blindly retry auth/client errors (400/401/403/404) or network/connection-refused failures.
      if (!isRetryableTransientStatus(status) || attempt >= maxAttempts) {
        throw err;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 400));
    }
  }
  throw new Error('PC 음성 모델 삭제에 실패했습니다.');
}

export function updatePcAudioConfig(
  settings: PcConnSettings,
  audioPatch: Record<string, unknown>
): Promise<{ ok: boolean; status: PcAudioStatusResponse }> {
  return serverJson(settings, '/api/audio/config', {
    method: 'PUT',
    body: JSON.stringify(audioPatch),
    timeoutMs: 10_000,
  });
}

export interface PcVoiceBankTombstone {
  id: string;
  deletedAt: number;
  name?: string;
  elevenLabsVoiceId?: string;
}

export function fetchPcVoiceBank(
  settings: PcConnSettings
): Promise<{
  ok: boolean;
  voices: PcVoiceBankEntry[];
  deletedVoices?: PcVoiceBankTombstone[];
  folderPath?: string;
}> {
  return serverJson(settings, '/api/audio/voices', { timeoutMs: 10_000 });
}

export function importPcVoiceBankEntry(
  settings: PcConnSettings,
  payload: {
    id?: string;
    name: string;
    audioBase64: string;
    mimeType?: string;
    fileName?: string;
    pcmSampleRate?: number;
    trimStartSec?: number;
    trimEndSec?: number;
    characterId?: string;
    promptText?: string;
    language?: string;
    elevenLabsVoiceId?: string;
    elevenLabsHistoryItemId?: string;
    respectTombstones?: boolean;
    updatedAt?: number;
  },
  signal?: AbortSignal
): Promise<{ ok: boolean; voice?: PcVoiceBankEntry; tombstoned?: boolean; deletedAt?: number }> {
  return serverJson(settings, '/api/audio/voices/import', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 90_000,
    ...(signal ? { signal } : {}),
  });
}

export function updatePcVoiceBankEntry(
  settings: PcConnSettings,
  id: string,
  patch: { name?: string; promptText?: string; characterId?: string; language?: string }
): Promise<{ ok: boolean; voice: PcVoiceBankEntry }> {
  return serverJson(settings, `/api/audio/voices/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
    timeoutMs: 10_000,
  });
}

export function deletePcVoiceBankEntry(
  settings: PcConnSettings,
  id: string
): Promise<{ ok: boolean; id: string }> {
  return serverJson(settings, `/api/audio/voices/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    timeoutMs: 10_000,
  });
}

export function renamePcVoiceBankEntry(
  settings: PcConnSettings,
  id: string,
  name: string
): Promise<{ ok: boolean; voice?: PcVoiceBankEntry; id?: string; name?: string }> {
  return serverJson(settings, `/api/audio/voices/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
    timeoutMs: 10_000,
  });
}

export function getPcVoiceBankAudioUrl(settings: PcConnSettings, id: string): string {
  const base = resolvePcServerBase(settings);
  if (!base) return '';
  return `${base}/api/audio/voices/${encodeURIComponent(id)}/audio`;
}

export async function fetchPcVoiceBankAudioBase64(
  settings: PcConnSettings,
  id: string,
  signal?: AbortSignal
): Promise<{ base64: string; mimeType: string } | null> {
  const base = resolvePcServerBase(settings);
  if (!base) return null;
  const res = await serverFetch(settings, `/api/audio/voices/${encodeURIComponent(id)}/audio`, {
    method: 'GET',
    timeoutMs: 30_000,
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  let base64: string;
  if (typeof Buffer !== 'undefined') {
    base64 = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  } else {
    const chunks: string[] = [];
    const chunkSize = 8192;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
      let part = '';
      for (let j = 0; j < slice.length; j += 1) {
        part += String.fromCharCode(slice[j]);
      }
      chunks.push(part);
    }
    base64 = btoa(chunks.join(''));
  }
  const mimeType = (res.headers.get('content-type') || 'audio/wav').split(';')[0].trim() || 'audio/wav';
  return { base64, mimeType };
}

export function openPcVoicesFolder(
  settings: PcConnSettings
): Promise<{ ok: boolean; folderPath?: string; error?: string }> {
  return serverJson<{ ok: boolean; folderPath?: string; error?: string }>(
    settings,
    '/api/audio/voices/open-folder',
    { method: 'POST', body: JSON.stringify({}), timeoutMs: 10_000 }
  );
}

export function pullElevenLabsVoiceToPcServer(
  settings: PcConnSettings,
  payload: {
    apiKey: string;
    historyItemId?: string;
    voiceId?: string;
    sampleId?: string;
    name?: string;
    promptText?: string;
    characterId?: string;
    trimStartSec?: number;
    trimEndSec?: number;
    language?: string;
  },
  signal?: AbortSignal
): Promise<{ ok: boolean; voice: PcVoiceBankEntry }> {
  return serverJson(settings, '/api/audio/elevenlabs/pull', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 90_000,
    ...(signal ? { signal } : {}),
  });
}

export function transcribeAudioViaPcServer(
  settings: PcConnSettings,
  req: { audioBase64: string; mimeType?: string; language?: string; provider?: string }
): Promise<{ ok: boolean; provider: string; text?: string; fallback?: 'browser'; message?: string }> {
  return serverJson(settings, '/api/audio/stt', {
    method: 'POST',
    body: JSON.stringify(req),
    timeoutMs: 90_000,
  });
}

export function synthesizeSpeechViaPcServer(
  settings: PcConnSettings,
  req: {
    text: string;
    voice?: string;
    voiceId?: string;
    referenceAudioBase64?: string;
    promptText?: string;
    provider?: string;
    rate?: number;
    speed?: number;
    pitch?: number;
    speakerId?: number;
    steps?: number;
    readNarration?: boolean;
    language?: string;
    emotion?: string;
    emotionIntensity?: number;
    prosodyPause?: boolean;
    customSpeaker?: string;
    customInstruction?: string;
  },
  signal?: AbortSignal
): Promise<{
  ok: boolean;
  provider: string;
  engine?: string;
  audioBase64?: string;
  mimeType?: string;
  fallback?: 'browser';
  message?: string;
  chunksSynthesized?: number;
}> {
  return serverJson(settings, '/api/audio/tts', {
    method: 'POST',
    body: JSON.stringify(req),
    timeoutMs: 180_000,
    ...(signal ? { signal } : {}),
  });
}

export function designVoiceViaPcServer(
  settings: PcConnSettings,
  req: {
    description: string;
    text: string;
    speed?: number;
    pitch?: number;
    language?: string;
    provider?: string;
  },
  signal?: AbortSignal
): Promise<{
  ok: boolean;
  audioBase64?: string;
  mimeType?: string;
  durationSec?: number;
  sampleRate?: number;
  engine?: string;
  error?: string;
  message?: string;
}> {
  return serverJson(settings, '/api/audio/voice-design', {
    method: 'POST',
    body: JSON.stringify(req),
    timeoutMs: 180_000,
    ...(signal ? { signal } : {}),
  });
}

export function synthesizeCustomVoiceViaPcServer(
  settings: PcConnSettings,
  req: {
    speaker: string;
    instruction?: string;
    text: string;
    speed?: number;
    pitch?: number;
    language?: string;
    readNarration?: boolean;
  },
  signal?: AbortSignal
): Promise<{
  ok: boolean;
  provider?: string;
  engine?: string;
  speaker?: string;
  audioBase64?: string;
  mimeType?: string;
  durationSec?: number;
  sampleRate?: number;
  chunksSynthesized?: number;
  error?: string;
  message?: string;
}> {
  return serverJson(settings, '/api/audio/custom-voice', {
    method: 'POST',
    body: JSON.stringify(req),
    timeoutMs: 180_000,
    ...(signal ? { signal } : {}),
  });
}

// ───────────── PC 서버 제로 VRAM 한국어 임베딩 & 문서 파서 API ─────────────

export interface PcEmbeddingStatusResponse {
  ok: boolean;
  enabled: boolean;
  available: boolean;
  running: boolean;
  zeroVramCpuOnly: boolean;
  nGpuLayers: number;
  port: number;
  threads: number;
  contextSize: number;
  ubatchSize: number;
  idleUnloadSec: number;
  binaryPath: string;
  activeModelId: string;
  activeModelPath: string;
  resolvedPooling: 'cls' | 'mean' | 'last';
  installedModels: Array<{
    id: string;
    filename: string;
    displayName: string;
    sizeBytes: number;
    modifiedAt: number;
    pooling: 'cls' | 'mean' | 'last';
    dimensions: number;
  }>;
  embeddingsDir: string;
  message: string;
}

export interface PcEmbeddingCatalogArtifact {
  id: string;
  name: string;
  recommended: boolean;
  rank: number;
  dimensions: number;
  contextLength: number;
  license: string;
  queryPrefixRequired: boolean;
  description: string;
  sizeHint: string;
  fileName: string;
  installed: boolean;
  targetPath: string;
}

export interface PcEmbeddingInstallStatus {
  running: boolean;
  artifactId: string;
  artifactName: string;
  queue: string[];
  completed: string[];
  percent: number;
  message: string;
  error: string | null;
  cancelled: boolean;
  finishedAt: number | null;
}

export interface PcEmbeddingResponse {
  object: 'list';
  data: Array<{
    object: 'embedding';
    index: number;
    embedding: number[];
  }>;
  model: string;
  usage: {
    prompt_tokens: number;
    total_tokens: number;
  };
}

export interface PcParsedDocumentChunk {
  index: number;
  title: string;
  content: string;
  pageStart: number;
  pageEnd: number;
  charCount: number;
}

export interface PcParsedDocumentResponse {
  ok: boolean;
  fileName: string;
  format: 'pdf' | 'txt' | 'md';
  pageCount: number;
  totalChars: number;
  removedRepeatedLines: number;
  scannedOrEmpty?: boolean;
  warning?: string;
  chunks: PcParsedDocumentChunk[];
}

export function fetchPcEmbeddingStatus(
  settings: PcConnSettings,
  signal?: AbortSignal
): Promise<PcEmbeddingStatusResponse> {
  return deduplicatedServerGet<PcEmbeddingStatusResponse>(settings, '/api/embeddings/status', {
    timeoutMs: 8000,
    signal,
  });
}

export function fetchPcEmbeddingCatalog(
  settings: PcConnSettings,
  signal?: AbortSignal
): Promise<{
  ok: boolean;
  artifacts: PcEmbeddingCatalogArtifact[];
  installStatus: PcEmbeddingInstallStatus;
  embeddingsDir: string;
}> {
  return serverJson(settings, '/api/embeddings/catalog', {
    timeoutMs: 10_000,
    signal,
  });
}

export function installPcEmbeddingArtifact(
  settings: PcConnSettings,
  ids: string[]
): Promise<{ accepted: boolean; status: PcEmbeddingInstallStatus; error?: string }> {
  return serverJson(settings, '/api/embeddings/install', {
    method: 'POST',
    body: JSON.stringify({ ids }),
    timeoutMs: 15_000,
  });
}

export function fetchPcEmbeddingInstallStatus(
  settings: PcConnSettings
): Promise<{ ok: boolean } & PcEmbeddingInstallStatus> {
  return serverJson(settings, '/api/embeddings/install/status', {
    timeoutMs: 8000,
  });
}

export function cancelPcEmbeddingInstall(
  settings: PcConnSettings
): Promise<{ ok: boolean } & PcEmbeddingInstallStatus> {
  return serverJson(settings, '/api/embeddings/install/cancel', {
    method: 'POST',
    body: '{}',
    timeoutMs: 8000,
  });
}

export function unloadPcEmbeddingServer(
  settings: PcConnSettings
): Promise<{ ok: boolean; running: boolean }> {
  return serverJson(settings, '/api/embeddings/unload', {
    method: 'POST',
    body: '{}',
    timeoutMs: 10_000,
  });
}

export function requestPcEmbeddings(
  settings: PcConnSettings,
  payload: {
    input: string | string[];
    model?: string;
    inputRole?: 'query' | 'document';
    signal?: AbortSignal;
  }
): Promise<PcEmbeddingResponse> {
  const body: Record<string, unknown> = {
    input: payload.input,
  };
  if (payload.model) body.model = payload.model;
  if (payload.inputRole) body.input_role = payload.inputRole;
  return serverJson<PcEmbeddingResponse>(settings, '/v1/embeddings', {
    method: 'POST',
    body: JSON.stringify(body),
    timeoutMs: 90_000,
    signal: payload.signal,
  });
}

export function parseDocumentViaPcServer(
  settings: PcConnSettings,
  payload: {
    fileName: string;
    mimeType?: string;
    contentBase64?: string;
    text?: string;
    chunkChars?: number;
    overlapChars?: number;
    signal?: AbortSignal;
  }
): Promise<PcParsedDocumentResponse> {
  return serverJson<PcParsedDocumentResponse>(settings, '/api/rag/parse-document', {
    method: 'POST',
    body: JSON.stringify({
      fileName: payload.fileName,
      mimeType: payload.mimeType,
      contentBase64: payload.contentBase64,
      text: payload.text,
      chunkChars: payload.chunkChars,
      overlapChars: payload.overlapChars,
    }),
    timeoutMs: 45_000,
    signal: payload.signal,
  });
}
