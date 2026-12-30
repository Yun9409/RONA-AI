import { getNativeWebViewFetch, isLocalOrLanUrl, normalizeUrl, sanitizeBearerToken } from '@rona/core-ai';
import {
  buildActiveSdPayloadExtensions,
  captureImageGenerationSnapshot,
  resolveSdStudioSettings,
  sanitizeSdCppPromptAttention,
  type GenerateImageParams,
  type GenerateImageResult,
} from '@rona/core-image-hub';
import type {
  RonaServerModelsCatalog,
  RonaServerStatusSnapshot,
  RonaVideoGenerateRequest,
  RonaVideoGenerateResponse,
  RonaVideoProgress,
} from '../sdk/ronaSdkTypes';
import type { ActiveLlmRuntime, EngineSettings, ImageBackendMode, LocalModel } from '../types/studio';
import { getDesktopLoopbackServerBinding, isDesktopApp } from './desktopEnv.ts';

// ───────────── 서버 프리셋 타입 (rona-pc-server 의 /api/presets 와 1:1) ─────────────

export type PcKvCacheType =
  | 'f32'
  | 'f16'
  | 'bf16'
  | 'q8_0'
  | 'q4_0'
  | 'q4_1'
  | 'q5_0'
  | 'q5_1'
  | 'iq4_nl'
  | 'f8_e4m3';

export type PcServerLlmEngineMode = 'auto' | 'llama' | 'bmoe';
export type PcServerActiveLlmEngineKind = 'llama' | 'bmoe';
export type PcServerLlmEngineKind = PcServerLlmEngineMode;

export interface PcServerLlmPreset {
  llm_engine?: PcServerLlmEngineMode;
  bmoe_cache_mb?: number;
  bmoe_cache_ceil_mb?: number;
  bmoe_prefill_device?: 'auto' | 'cpu' | 'gpu';
  bmoe_auto_plan?: boolean;
  bmoe_row_stream?: boolean;
  bmoe_ctx_checkpoints?: number;
  fit: 'on' | 'off';
  fit_ctx: number;
  n_gpu_layers: 'auto' | number;
  cpu_moe: boolean;
  n_cpu_moe: number;
  moe_cache_mb?: number;
  override_tensor: string[];
  kv_offload: boolean;
  load_mode: 'mmap' | 'no-mmap' | 'mlock';
  lazy_mode?: 'auto' | 'on' | 'off';
  split_mode: 'none' | 'layer' | 'row' | 'tensor';
  main_gpu: number;
  flash_attn: 'auto' | 'on' | 'off';
  cache_type_k: PcKvCacheType;
  cache_type_v: PcKvCacheType;
  swa_full: boolean;
  ctx_size: number;
  batch_size: number;
  ubatch_size: number;
  parallel: number;
  threads: number;
  threads_batch: number;
  prio: number;
  speculative_mode: 'none' | 'draft-mtp' | 'draft-model';
  draft_model_id: string;
  spec_draft_n_max: number;
  spec_draft_p_min: number;
  specMtpEnabled?: boolean;
  specMtpModelPath?: string;
  specMtpDraftMax?: number;
  jinja: boolean;
  enable_thinking: 'auto' | 'on' | 'off';
  temperature: number;
  top_p: number;
  top_k: number;
  min_p: number;
  repeat_penalty: number;
  presence_penalty: number;
  frequency_penalty: number;
  seed: number;
  max_tokens: number;
  extra_args: string;
}

export type PcServerSdLoraApplyMode = 'auto' | 'merge' | 'forward' | 'immediately' | 'at_runtime';

export interface PcServerSdPreset {
  flash_attn: boolean | string;
  flash_attn_mode?: string;
  attn_type?: string;
  offload_to_cpu: boolean;
  clip_on_cpu: boolean;
  vae_on_cpu: boolean;
  vae_tiling: boolean;
  vae_tile_size: number;
  vae_tile_overlap?: number;
  weight_type: string;
  lora_apply_mode?: PcServerSdLoraApplyMode;
  prediction?: string;
  vae_format?: string;
  rng?: string;
  tensor_type_rules?: string;
  conditioning_cache_size?: number;
  batched_cfg?: 'on' | 'off';
  tae?: string;
  tae_decode_mode?: 'preview_only' | 'fast_decode' | 'full' | 'draft_decode' | 'tae_only';
  threads: number;
  extra_args: string;
}

export interface PcServerSdEngineSettings extends PcServerSdPreset {
  sd_unload_grace_sec: number;
}

export interface PcServerLlmEngineSettings extends PcServerLlmPreset {
  llm_idle_timeout_sec: number;
}

export interface PcServerEngineSettingsResponse {
  ok: boolean;
  sdModelId: string;
  llmModelId: string;
  sd: PcServerSdEngineSettings;
  llm: PcServerLlmEngineSettings;
  sd_default: PcServerSdPreset;
  llm_default: PcServerLlmPreset;
  sd_models: Record<string, PcServerSdPreset>;
  llm_models: Record<string, PcServerLlmPreset>;
  ontologyAdviceEnabled?: boolean;
  server: {
    llm_idle_timeout_sec: number;
    sd_unload_grace_sec: number;
    ontologyAdviceEnabled?: boolean;
    llm_engine?: PcServerLlmEngineMode;
  };
  recommended?: { llm: PcServerLlmPreset; sd: PcServerSdPreset };
  cpu?: { recommendedThreads: number; recommendedThreadsBatch: number; model: string };
  engine?: {
    state: string;
    stateLabel: string;
    llmRunning: boolean;
    llmEngineKind?: PcServerActiveLlmEngineKind;
    llmEngineMode?: PcServerLlmEngineMode;
    llmActiveBackend?: string;
    llmRoutingReason?: string;
    llmModelId: string;
    llmModelName: string;
    sdRunning: boolean;
    sdModelName: string;
  };
  warnings?: string[];
  sdInvalidated?: boolean;
  llmRunning?: boolean;
  llmBusy?: boolean;
  llmReloadOnNextRequest?: boolean;
  appliedMessage?: string;
}

export interface PcServerEngineSettingsPatch {
  sdModelId?: string;
  llmModelId?: string;
  resetSdModel?: boolean;
  resetLlmModel?: boolean;
  sd?: Partial<PcServerSdEngineSettings>;
  llm?: Partial<PcServerLlmEngineSettings>;
  ontologyAdviceEnabled?: boolean;
  server?: Partial<{
    llm_idle_timeout_sec: number;
    sd_unload_grace_sec: number;
    ontologyAdviceEnabled: boolean;
    llm_engine: PcServerLlmEngineMode;
  }>;
}

export interface PcServerPresetsPayload {
  llm_default: PcServerLlmPreset;
  sd_default: PcServerSdPreset;
  llm: Record<string, PcServerLlmPreset>;
  sd: Record<string, PcServerSdPreset>;
  recommended?: { llm: PcServerLlmPreset; sd: PcServerSdPreset };
  cpu?: { recommendedThreads: number; recommendedThreadsBatch: number; model: string };
  warnings?: Record<string, string[]>;
}

export interface PcServerStatus {
  ok: boolean;
  version: string;
  state: string;
  stateLabel: string;
  gpu: {
    backend: string;
    deviceName: string;
    vramTotalMb: number;
    vramFreeMb: number;
    vramUsedMb: number;
    driverVersion: string;
    smArch: string;
  };
  cuda: { source: 'system' | 'bundled' | 'none'; path: string; version: string };
  runtime: {
    llamaReady: boolean;
    bmoeReady?: boolean;
    bmoeCudaPackReady?: boolean;
    bmoeVersion?: string;
    sdReady: boolean;
    sdCliReady?: boolean;
  };
  engine: {
    llm: {
      running: boolean;
      engineKind?: PcServerActiveLlmEngineKind;
      engineMode?: PcServerLlmEngineMode;
      activeBackend?: string;
      routingReason?: string;
      modelName: string;
      idleRemainingSec: number | null;
    };
    sd: { running: boolean; modelName: string };
  };
  models: { counts: Record<string, number> };
  settings?: {
    llmIdleTimeoutSec?: number;
    sdUnloadGraceSec?: number;
    authEnabled?: boolean;
    ontologyAdviceEnabled?: boolean;
    llmEngine?: PcServerLlmEngineMode;
  };
}

export type PcServerUpdateStage =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'ready'
  | 'applying'
  | 'error';

export interface PcServerUpdateState {
  status: PcServerUpdateStage;
  platformSupported: boolean;
  currentVersion: string;
  latestVersion: string | null;
  tagName: string | null;
  updateAvailable: boolean;
  releaseUrl: string | null;
  publishedAt: string | null;
  releaseNotes: string;
  assetName: string | null;
  assetSize: number;
  downloadUrl: string | null;
  expectedSha256: string | null;
  actualSha256: string | null;
  downloadedReady: boolean;
  progressPercent: number;
  downloadedBytes: number;
  totalBytes: number;
  message: string;
  error: string | null;
  checkedAt: string | null;
  preservedPaths?: string[];
}

export interface PcServerActiveWork {
  busy: boolean;
  llmBusy: boolean;
  sdBusy: boolean;
  state: string;
  stateLabel: string;
  activeLlmRequests: number;
  sdQueued: number;
  sdRunning: number;
  reason: string;
}

export interface PcServerUpdateResponse {
  ok: boolean;
  busy?: boolean;
  update: PcServerUpdateState;
  activeWork?: PcServerActiveWork;
  preservedPaths?: string[];
  error?: { message?: string; code?: string; type?: string };
}

export class PcServerUpdateError extends Error {
  status: number;
  code: 'AUTH' | 'BUSY' | 'NOT_SUPPORTED' | 'VERIFICATION' | 'NETWORK' | 'TIMEOUT' | 'UNKNOWN';
  activeWork?: PcServerActiveWork;

  constructor(
    message: string,
    opts: {
      status?: number;
      code?: PcServerUpdateError['code'];
      activeWork?: PcServerActiveWork;
    } = {}
  ) {
    super(message);
    this.name = 'PcServerUpdateError';
    this.status = opts.status ?? 0;
    this.code = opts.code ?? 'UNKNOWN';
    this.activeWork = opts.activeWork;
  }
}

export interface PcServerProbeResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  models?: string[];
  status?: PcServerStatus;
}

type PcSettings = Pick<
  EngineSettings,
  'pcServerBaseUrl' | 'pcServerAccessToken' | 'pcServerEnabled' | 'pcServerSyncOnly'
>;

export type MobileServerIntegrationMode = 'off' | 'sync_only' | 'full';

export const PC_SERVER_STAGE_LABELS = ['LLM 종료 중', '이미지 모델 로드 중', '생성 중', '메모리 정리 중'] as const;

export const PC_SERVER_WARNING_EVENT = 'kora:pc-server-warning';
export const PC_SERVER_CTX_UPDATED_EVENT = 'kora:pc-server-ctx-updated';
export const PC_SERVER_ENGINE_SETTINGS_UPDATED_EVENT = 'kora:pc-server-engine-settings-updated';
const PC_SERVER_CTX_HINTS_STORAGE_KEY = 'kora_pc_server_ctx_hints_v1';

const SAGE_ATTN_TOKEN_RE = /(?:^|[=,])sage(?:\d+(?:\+\+)?)?(?=$|,)/i;

export type PcServerSdAttnMode = 'sage' | 'sage2' | 'sage2++' | 'int8' | 'off';

export const PC_SERVER_SD_ATTN_OPTIONS: ReadonlyArray<{
  value: PcServerSdAttnMode;
  label: string;
  shortLabel: string;
}> = [
  { value: 'sage', label: 'SageAttention · sage', shortLabel: 'sage' },
  { value: 'sage2', label: 'SageAttention 2 · sage2', shortLabel: 'sage2' },
  { value: 'sage2++', label: 'SageAttention 2++ · sage2++', shortLabel: 'sage2++' },
  { value: 'int8', label: 'INT8 Attention · int8', shortLabel: 'int8' },
  { value: 'off', label: '사용 안 함 · off', shortLabel: 'off' },
];

export function normalizePcServerAttnMode(
  sd?: Pick<PcServerSdPreset, 'attn_type' | 'flash_attn' | 'flash_attn_mode'> | string | null
): PcServerSdAttnMode {
  if (typeof sd === 'string') {
    const clean = sd.trim().toLowerCase();
    if (clean === 'sage' || clean === 'sage2' || clean === 'sage2++' || clean === 'int8' || clean === 'off') {
      return clean;
    }
    if (clean === 'sage3') return 'sage2';
    return 'sage';
  }
  if (!sd) return 'sage';
  const attn = String(sd.attn_type ?? '').trim().toLowerCase();
  if (attn === 'sage' || attn === 'sage2' || attn === 'sage2++' || attn === 'int8' || attn === 'off') {
    return attn;
  }
  if (attn === 'sage3') return 'sage2';
  if (
    sd.flash_attn === false ||
    sd.flash_attn === 'off' ||
    sd.flash_attn === 'false' ||
    sd.flash_attn === '0'
  ) {
    return 'off';
  }
  const flashMode = String(sd.flash_attn_mode ?? '').trim().toLowerCase();
  if (flashMode === 'off') return 'off';
  if (flashMode === 'sage' || flashMode === 'sage2' || flashMode === 'sage2++' || flashMode === 'int8') {
    return flashMode;
  }
  return 'sage';
}

export function buildPcServerAttnModePatch(
  mode: PcServerSdAttnMode | string
): Pick<PcServerSdPreset, 'attn_type' | 'flash_attn' | 'flash_attn_mode'> {
  const normalized = normalizePcServerAttnMode(mode);
  return {
    attn_type: normalized,
    flash_attn: normalized !== 'off',
    flash_attn_mode: '',
  };
}

export function isPcServerSageAttentionEnabled(
  sd?: Pick<PcServerSdPreset, 'attn_type' | 'flash_attn' | 'flash_attn_mode'> | null
): boolean {
  if (!sd) return true;
  const attn = String(sd.attn_type ?? '').trim().toLowerCase();
  if (attn) return SAGE_ATTN_TOKEN_RE.test(attn);
  if (
    sd.flash_attn === false ||
    sd.flash_attn === 'off' ||
    sd.flash_attn === 'false' ||
    sd.flash_attn === '0'
  ) {
    return false;
  }
  const flashMode = String(sd.flash_attn_mode ?? '').trim();
  if (flashMode) return SAGE_ATTN_TOKEN_RE.test(flashMode);
  return true;
}

export function buildSageAttentionTogglePatch(
  enabled: boolean
): Pick<PcServerSdPreset, 'attn_type' | 'flash_attn' | 'flash_attn_mode'> {
  return buildPcServerAttnModePatch(enabled ? 'sage' : 'off');
}

export interface PcServerWarningEventDetail {
  id: string;
  warnings: string[];
  message: string;
  createdAt: string;
}

function emitPcServerWarningToast(warnings: string[]): void {
  const cleaned = warnings.map((w) => String(w || '').trim()).filter(Boolean);
  if (cleaned.length === 0 || typeof window === 'undefined') return;
  const detail: PcServerWarningEventDetail = {
    id: `pc-warn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    warnings: cleaned,
    message: cleaned.join(' · '),
    createdAt: new Date().toISOString(),
  };
  window.dispatchEvent(new CustomEvent<PcServerWarningEventDetail>(PC_SERVER_WARNING_EVENT, { detail }));
}

// ───────────── Server 모드 표현 (core 패키지와 타입 호환을 유지하기 위해 플래그로 표현) ─────────────

export function isPcServerFeatureEnabled(
  settings: Pick<EngineSettings, 'pcServerEnabled'>
): boolean {
  return isDesktopApp() ? true : settings.pcServerEnabled !== false;
}

export function isPcServerSyncOnlyMode(
  settings: Pick<EngineSettings, 'pcServerEnabled' | 'pcServerSyncOnly'>
): boolean {
  return !isDesktopApp() && settings.pcServerEnabled === false && settings.pcServerSyncOnly === true;
}

export function isPcServerSyncEnabled(
  settings: Pick<EngineSettings, 'pcServerEnabled' | 'pcServerSyncOnly'>
): boolean {
  return isDesktopApp()
    ? true
    : settings.pcServerEnabled !== false || settings.pcServerSyncOnly === true;
}

export function getMobileServerIntegrationMode(
  settings: Pick<EngineSettings, 'pcServerEnabled' | 'pcServerSyncOnly'>
): MobileServerIntegrationMode {
  if (isDesktopApp() || settings.pcServerEnabled !== false) return 'full';
  return settings.pcServerSyncOnly === true ? 'sync_only' : 'off';
}

export function buildMobileServerIntegrationPatch(
  mode: MobileServerIntegrationMode
): Pick<EngineSettings, 'pcServerEnabled' | 'pcServerSyncOnly'> {
  if (mode === 'full') {
    return { pcServerEnabled: true, pcServerSyncOnly: false };
  }
  if (mode === 'sync_only') {
    return { pcServerEnabled: false, pcServerSyncOnly: true };
  }
  return { pcServerEnabled: false, pcServerSyncOnly: false };
}

export function isPcServerLlm(
  s: Pick<EngineSettings, 'pcServerLlmActive' | 'pcServerEnabled'> &
    Partial<Pick<EngineSettings, 'desktopLlmTarget' | 'activeLlmRuntime' | 'llmBaseUrl'>>
): boolean {
  if (!isPcServerFeatureEnabled(s)) return false;
  if (s.pcServerLlmActive === true) return true;
  if (
    isDesktopApp() &&
    s.desktopLlmTarget !== 'cloud_api' &&
    s.desktopLlmTarget !== 'mobile_node'
  ) {
    if (
      s.activeLlmRuntime === 'api' &&
      Boolean(s.llmBaseUrl?.trim()) &&
      !isLocalOrLanUrl(s.llmBaseUrl!.trim())
    ) {
      return false;
    }
    return true;
  }
  return false;
}

export function isPcServerImage(
  s: Pick<EngineSettings, 'pcServerImageActive' | 'pcServerEnabled'> &
    Partial<Pick<EngineSettings, 'imageBackend'>>
): boolean {
  if (!isPcServerFeatureEnabled(s)) return false;
  if (s.pcServerImageActive === true) return true;
  if (isDesktopApp() && s.imageBackend === 'sd') return true;
  return false;
}

export function getEffectiveLlmRuntime(
  s: Pick<EngineSettings, 'activeLlmRuntime' | 'pcServerLlmActive' | 'pcServerEnabled'>
): ActiveLlmRuntime | 'server' {
  return isPcServerLlm(s) ? 'server' : s.activeLlmRuntime;
}

export function getEffectiveImageBackend(
  s: Pick<EngineSettings, 'imageBackend' | 'pcServerImageActive' | 'pcServerEnabled'>
): ImageBackendMode | 'server' {
  if (isPcServerImage(s)) return 'server';
  if (!isPcServerFeatureEnabled(s) && s.pcServerImageActive === true && s.imageBackend === 'custom_api') {
    return 'sd';
  }
  return s.imageBackend;
}

/**
 * runtime / backend 를 바꾸는 패치는 Server 모드를 자동으로 해제하고,
 * Server 를 켜는 패치는 core 호환 값('api' / 'custom_api')으로 맞춥니다.
 */
export function normalizePcServerSettingsPatch<T extends Partial<EngineSettings>>(patch: T): T {
  const out: Partial<EngineSettings> = { ...patch };
  if (out.pcServerLlmActive === true) {
    out.activeLlmRuntime = 'api';
    out.desktopLlmTarget = 'pc_cuda';
  } else if (out.activeLlmRuntime === 'api' && out.desktopLlmTarget === undefined) {
    out.pcServerLlmActive = false;
    out.desktopLlmTarget = 'cloud_api';
  } else if (out.activeLlmRuntime !== undefined && out.pcServerLlmActive === undefined) {
    out.pcServerLlmActive = false;
  }
  if (out.pcServerImageActive === true) {
    out.imageBackend = 'custom_api';
  } else if (out.imageBackend !== undefined && out.pcServerImageActive === undefined) {
    out.pcServerImageActive = false;
  }
  return out as T;
}

/**
 * When PC server integration is disabled (`pcServerEnabled === false`), falls back from
 * PC-server-bound LLM settings (`pcServerLlmActive === true`) to an available on-device runtime
 * (`litert_native` -> `llama_native` -> `aicore`). Never alters regular external API settings.
 */
export function resolveOfflineFallbackLlmSettings(
  settings: Pick<
    EngineSettings,
    | 'activeLlmRuntime'
    | 'activeLocalModelId'
    | 'llmBaseUrl'
    | 'pcServerBaseUrl'
    | 'pcServerEnabled'
    | 'pcServerLlmActive'
  >,
  models: ReadonlyArray<Pick<LocalModel, 'id' | 'category' | 'format' | 'fileName' | 'filePath'>>
): Partial<EngineSettings> {
  if (isDesktopApp() || settings.pcServerEnabled !== false) {
    return {};
  }

  if (settings.pcServerLlmActive !== true) {
    return {};
  }

  const realLlmModels = (models || []).filter(
    (m) =>
      m &&
      m.category === 'llm' &&
      Boolean(m.filePath) &&
      !/mmproj/i.test(m.fileName || '')
  );

  const liteRtModels = realLlmModels.filter(
    (m) => m.format === 'LITERT' || /\.(litertlm|task)$/i.test(m.fileName || '')
  );
  if (liteRtModels.length > 0) {
    const picked =
      liteRtModels.find((m) => m.id === settings.activeLocalModelId) || liteRtModels[0];
    return {
      pcServerLlmActive: false,
      activeLlmRuntime: 'litert_native',
      activeLocalModelId: picked.id,
    };
  }

  const ggufModels = realLlmModels.filter(
    (m) => m.format === 'GGUF' || /\.gguf$/i.test(m.fileName || '')
  );
  if (ggufModels.length > 0) {
    const picked =
      ggufModels.find((m) => m.id === settings.activeLocalModelId) || ggufModels[0];
    return {
      pcServerLlmActive: false,
      activeLlmRuntime: 'llama_native',
      activeLocalModelId: picked.id,
    };
  }

  return {
    pcServerLlmActive: false,
    activeLlmRuntime: 'aicore',
  };
}

// ───────────── 연결 ─────────────

export function resolvePcServerBase(settings: Pick<EngineSettings, 'pcServerBaseUrl'>): string {
  if (isDesktopApp()) {
    const binding = getDesktopLoopbackServerBinding();
    if (binding?.baseUrl) {
      return normalizeUrl(binding.baseUrl)
        .replace(/\/+$/, '')
        .replace(/\/(v1|api)$/i, '');
    }
    const rawDesktop = (settings.pcServerBaseUrl || '').trim();
    if (!rawDesktop || /^https?:\/\/(127\.0\.0\.1|localhost):8081(\/|$)/i.test(rawDesktop)) {
      return 'http://127.0.0.1:8787';
    }
    return normalizeUrl(rawDesktop)
      .replace(/\/+$/, '')
      .replace(/\/(v1|api)$/i, '');
  }
  const raw = (settings.pcServerBaseUrl || '').trim();
  if (!raw) return '';
  return normalizeUrl(raw)
    .replace(/\/+$/, '')
    .replace(/\/(v1|api)$/i, '');
}

export function hasPcServerConfigured(
  settings: Pick<EngineSettings, 'pcServerBaseUrl' | 'pcServerEnabled'>
): boolean {
  return isPcServerFeatureEnabled(settings) && Boolean(resolvePcServerBase(settings));
}

export function hasPcServerSyncConfigured(
  settings: Pick<EngineSettings, 'pcServerBaseUrl' | 'pcServerEnabled' | 'pcServerSyncOnly'>
): boolean {
  return isPcServerSyncEnabled(settings) && Boolean(resolvePcServerBase(settings));
}

function createAbortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

class PcServerConnectionError extends Error {
  readonly kind: 'timeout' | 'network';

  constructor(kind: 'timeout' | 'network', message: string) {
    super(message);
    this.name = 'PcServerConnectionError';
    this.kind = kind;
  }
}

async function pcFetch(
  settings: PcSettings,
  path: string,
  init: RequestInit & { timeoutMs?: number; allowSyncOnly?: boolean } = {}
): Promise<Response> {
  const allowed = init.allowSyncOnly
    ? isPcServerSyncEnabled(settings)
    : isPcServerFeatureEnabled(settings);
  if (!allowed) {
    throw new Error('서버 연동이 꺼져 있습니다.');
  }
  const base = resolvePcServerBase(settings);
  if (!base) throw new Error('PC 서버 주소를 먼저 입력해 주세요.');
  const nativeFetch = getNativeWebViewFetch();
  const doFetch: typeof fetch = nativeFetch || fetch;
  const headers = new Headers(init.headers || {});
  const desktopBinding = isDesktopApp() ? getDesktopLoopbackServerBinding() : null;
  const token = sanitizeBearerToken(desktopBinding?.authToken || settings.pcServerAccessToken);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const ctrl = new AbortController();
  const resolvedTimeoutMs = init.timeoutMs === undefined ? 30000 : init.timeoutMs;
  const hasTimeout =
    typeof resolvedTimeoutMs === 'number' && Number.isFinite(resolvedTimeoutMs) && resolvedTimeoutMs > 0;
  const timer = hasTimeout ? setTimeout(() => ctrl.abort(), resolvedTimeoutMs) : null;
  const outer = init.signal;
  const onOuterAbort = () => ctrl.abort();
  if (outer) {
    if (outer.aborted) ctrl.abort();
    else outer.addEventListener('abort', onOuterAbort, { once: true });
  }
  try {
    return await doFetch(`${base}${path}`, { ...init, headers, signal: ctrl.signal });
  } catch (err) {
    if (outer?.aborted) throw createAbortError();
    if (isDesktopApp()) {
      if (ctrl.signal.aborted) {
        throw new PcServerConnectionError(
          'timeout',
          '로컬 엔진 응답이 지연되고 있습니다. 잠시 후 다시 시도하거나 로컬 엔진 재시작을 눌러 주세요.'
        );
      }
      throw new PcServerConnectionError(
        'network',
        '로컬 엔진에 연결하지 못했습니다. 로컬 엔진 재시작 버튼으로 복구할 수 있습니다.'
      );
    }
    if (ctrl.signal.aborted) {
      throw new PcServerConnectionError(
        'timeout',
        'PC 서버 응답 시간이 초과되었습니다(서버 처리 지연 또는 방화벽·네트워크 지연). 잠시 후 다시 시도해 주세요.'
      );
    }
    throw new PcServerConnectionError(
      'network',
      'PC 서버에 연결할 수 없습니다(네트워크 단절 또는 서버 미실행). 서버 실행 여부와 주소·포트를 확인해 주세요.'
    );
  } finally {
    if (timer !== null) clearTimeout(timer);
    outer?.removeEventListener('abort', onOuterAbort);
  }
}

async function readError(res: Response): Promise<string> {
  if (res.status === 401) return 'PC 서버 인증에 실패했습니다. API 토큰을 확인해 주세요.';
  if (res.status === 404) return 'PC 서버가 이 설정 API를 지원하지 않습니다. PC 서버를 최신 버전으로 업데이트해 주세요.';
  try {
    const data = (await res.json()) as { error?: { message?: string } };
    if (data?.error?.message) return data.error.message;
  } catch {
    /* 본문 없음 */
  }
  if (res.status >= 500) {
    return 'PC 서버 내부 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
  }
  return 'PC 서버 요청에 실패했습니다. 서버 상태를 확인해 주세요.';
}

async function pcJson<T>(
  settings: PcSettings,
  path: string,
  init: RequestInit & { timeoutMs?: number; allowSyncOnly?: boolean } = {}
): Promise<T> {
  const res = await pcFetch(settings, path, init);
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as T;
}

export interface PcServerConfigPayload {
  host: string;
  port: number;
  auth_enabled: boolean;
  auth_token: string;
  auth_token_custom?: boolean;
  server_password?: string;
  allow_localhost_without_auth: boolean;
  llm_idle_timeout_sec: number;
  sd_unload_grace_sec: number;
  ontologyAdviceEnabled?: boolean;
  comfyui_models_root: string;
  llm_dirs: string[];
  checkpoint_dirs: string[];
  diffusion_dirs: string[];
  lora_dirs: string[];
  vae_dirs: string[];
  text_encoder_dirs: string[];
  draft_mtp_dirs: string[];
  upscaler_dirs?: string[];
  outputs_dir: string;
  runtime_dir: string;
  llama_binary_path: string;
  sd_binary_path: string;
}

export interface PcServerConfigUpdateResponse {
  config: PcServerConfigPayload;
  restartRequired: boolean;
  models?: Record<string, number>;
}

export interface PcServerRuntimeResponse {
  runtime: {
    backend: string;
    runtimeDir: string;
    cuda: {
      source: 'system' | 'bundled' | 'none';
      path: string;
      version: string;
      dlls: string[];
      notes: string[];
    };
    llamaServerPath: string;
    bmoeServerPath?: string;
    bmoeCliPath?: string;
    bmoeCudaPackReady?: boolean;
    bmoeVersion?: string;
    sdServerPath: string;
    sdCliPath?: string;
    notes: string[];
  };
  install: {
    running: boolean;
    step: string;
    percent: number;
    message: string;
    error: string | null;
    finishedAt: number | null;
  };
}

export interface PcServerPreloadResult {
  ok: boolean;
  alreadyReady?: boolean;
  skipped?: string;
  state?: string;
  modelId?: string;
  engineKind?: PcServerActiveLlmEngineKind;
}

/** 채팅방 진입 시 PC 서버에 활성 LLM 백그라운드 프리로드를 요청합니다 (구버전 404 및 오류는 조용히 무시). */
export async function preloadPcServerLlm(
  settings: PcSettings & Partial<Pick<EngineSettings, 'pcServerLlmModelId'>>,
  signal?: AbortSignal
): Promise<PcServerPreloadResult> {
  if (!isPcServerFeatureEnabled(settings)) {
    return { ok: false, skipped: 'disabled' };
  }
  if (!hasPcServerConfigured(settings)) {
    return { ok: false, skipped: 'unconfigured' };
  }
  try {
    const model = (settings.pcServerLlmModelId || '').trim() || undefined;
    const res = await pcFetch(settings, '/api/llm/preload', {
      method: 'POST',
      body: JSON.stringify(model ? { model } : {}),
      signal,
      timeoutMs: 8000,
    });
    if (res.status === 404) {
      return { ok: false, skipped: 'unsupported' };
    }
    if (!res.ok) {
      return { ok: false, skipped: `http_${res.status}` };
    }
    const data = (await res.json().catch(() => null)) as PcServerPreloadResult | null;
    return data && typeof data === 'object' ? data : { ok: true };
  } catch {
    return { ok: false, skipped: 'network_or_timeout' };
  }
}

const inFlightPcGetRequests = new Map<string, Promise<unknown>>();

function deduplicatedPcGet<T>(
  settings: PcSettings,
  path: string,
  opts: { timeoutMs?: number; signal?: AbortSignal; allowSyncOnly?: boolean } = {}
): Promise<T> {
  const base = resolvePcServerBase(settings);
  const key = `${base}${path}${opts.allowSyncOnly ? ':sync' : ''}`;
  let shared = inFlightPcGetRequests.get(key) as Promise<T> | undefined;
  if (!shared) {
    shared = pcJson<T>(settings, path, {
      method: 'GET',
      timeoutMs: opts.timeoutMs,
      allowSyncOnly: opts.allowSyncOnly,
    }).finally(() => {
      if (inFlightPcGetRequests.get(key) === shared) {
        inFlightPcGetRequests.delete(key);
      }
    });
    inFlightPcGetRequests.set(key, shared);
  }
  const outer = opts.signal;
  if (!outer) return shared;
  if (outer.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(createAbortError());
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

export function fetchPcServerStatus(
  settings: PcSettings,
  signalOrOpts?: AbortSignal | { signal?: AbortSignal; timeoutMs?: number; allowSyncOnly?: boolean }
): Promise<PcServerStatus> {
  const opts =
    signalOrOpts && typeof AbortSignal !== 'undefined' && signalOrOpts instanceof AbortSignal
      ? { signal: signalOrOpts }
      : (signalOrOpts as { signal?: AbortSignal; timeoutMs?: number; allowSyncOnly?: boolean } | undefined) || {};
  return deduplicatedPcGet<PcServerStatus>(settings, '/api/status', {
    signal: opts.signal,
    timeoutMs: opts.timeoutMs ?? 12000,
    allowSyncOnly: opts.allowSyncOnly ?? isPcServerSyncOnlyMode(settings),
  });
}

export function fetchPcServerConfig(settings: PcSettings, signal?: AbortSignal): Promise<PcServerConfigPayload> {
  return pcJson<PcServerConfigPayload>(settings, '/api/config', { signal });
}

export function updatePcServerConfig(
  settings: PcSettings,
  patch: Partial<PcServerConfigPayload>
): Promise<PcServerConfigUpdateResponse> {
  return pcJson<PcServerConfigUpdateResponse>(settings, '/api/config', {
    method: 'PUT',
    body: JSON.stringify(patch),
    timeoutMs: 30000,
  });
}

export function fetchPcServerRuntime(settings: PcSettings, signal?: AbortSignal): Promise<PcServerRuntimeResponse> {
  return deduplicatedPcGet<PcServerRuntimeResponse>(settings, '/api/runtime', { signal });
}

export function ensurePcServerRuntime(
  settings: PcSettings,
  force = false,
  target?: 'all' | 'bmoe'
): Promise<{ ok: boolean; install: PcServerRuntimeResponse['install'] }> {
  return pcJson<{ ok: boolean; install: PcServerRuntimeResponse['install'] }>(
    settings,
    target === 'bmoe' ? '/api/runtime/ensure-bmoe' : '/api/runtime/ensure',
    {
      method: 'POST',
      body: JSON.stringify({ force, ...(target ? { target } : {}) }),
      timeoutMs: 30000,
    }
  );
}

export async function fetchPcServerModels(settings: PcSettings, rescan = false): Promise<RonaServerModelsCatalog> {
  const catalog = rescan
    ? await pcJson<RonaServerModelsCatalog>(settings, '/api/models/rescan', {
        method: 'POST',
        body: '{}',
        timeoutMs: 60000,
      })
    : await deduplicatedPcGet<RonaServerModelsCatalog>(settings, '/api/models');
  if (rescan || !getPcServerCtxHint(settings)) {
    void syncPcServerCtxHints(settings, { force: rescan }).catch(() => undefined);
  }
  return catalog;
}

export async function fetchPcServerPresets(settings: PcSettings): Promise<PcServerPresetsPayload> {
  const presets = await pcJson<PcServerPresetsPayload>(settings, '/api/presets');
  rememberCtxHints(presets, resolvePcServerBase(settings));
  return presets;
}

export function savePcServerPresets(
  settings: PcSettings,
  body: Partial<Pick<PcServerPresetsPayload, 'llm_default' | 'sd_default'>> & {
    llm?: Record<string, PcServerLlmPreset | null>;
    sd?: Record<string, PcServerSdPreset | null>;
  }
): Promise<PcServerPresetsPayload> {
  const base = resolvePcServerBase(settings);
  const out = pcJson<PcServerPresetsPayload>(settings, '/api/presets', { method: 'PUT', body: JSON.stringify(body) });
  void out.then((p) => rememberCtxHints(p, base)).catch(() => undefined);
  return out;
}

function rememberEngineCtxHints(
  p: Pick<PcServerEngineSettingsResponse, 'llm_default' | 'llm_models'>,
  baseUrl?: string
) {
  const entries: Record<string, number> = {};
  if (p.llm_default?.ctx_size > 0) entries.__default__ = p.llm_default.ctx_size;
  for (const [id, preset] of Object.entries(p.llm_models || {})) {
    if (preset?.ctx_size > 0) entries[id] = preset.ctx_size;
  }
  storeCtxHintsBatch(entries, baseUrl);
}

/** PC 서버의 SD·LLM 엔진 설정 전체를 조회합니다. 구버전 서버에서는 기존 프리셋·설정 경로로 자동 폴백합니다. */
export async function fetchPcServerEngineSettings(
  settings: PcSettings,
  opts: { sdModelId?: string; llmModelId?: string; signal?: AbortSignal } = {}
): Promise<PcServerEngineSettingsResponse> {
  const params = new URLSearchParams();
  if (opts.sdModelId) params.set('sdModel', opts.sdModelId);
  if (opts.llmModelId) params.set('llmModel', opts.llmModelId);
  const qs = params.toString() ? `?${params.toString()}` : '';
  const res = await pcFetch(settings, `/api/engine/settings${qs}`, { signal: opts.signal });
  if (res.status === 404) {
    const [pre, cfg] = await Promise.all([
      fetchPcServerPresets(settings),
      pcJson<{ llm_idle_timeout_sec?: number; sd_unload_grace_sec?: number }>(settings, '/api/config', {
        signal: opts.signal,
      }).catch(() => ({ llm_idle_timeout_sec: 300, sd_unload_grace_sec: 0 })),
    ]);
    const idleSec = typeof cfg.llm_idle_timeout_sec === 'number' ? cfg.llm_idle_timeout_sec : 300;
    const graceSec = typeof cfg.sd_unload_grace_sec === 'number' ? cfg.sd_unload_grace_sec : 0;
    const sdModelId = opts.sdModelId || '';
    const llmModelId = opts.llmModelId || '';
    const sdBase = (sdModelId && pre.sd[sdModelId]) || pre.sd_default;
    const llmBase = (llmModelId && pre.llm[llmModelId]) || pre.llm_default;
    const fallback: PcServerEngineSettingsResponse = {
      ok: true,
      sdModelId,
      llmModelId,
      sd: { ...sdBase, sd_unload_grace_sec: graceSec },
      llm: { ...llmBase, llm_idle_timeout_sec: idleSec },
      sd_default: pre.sd_default,
      llm_default: pre.llm_default,
      sd_models: pre.sd,
      llm_models: pre.llm,
      server: { llm_idle_timeout_sec: idleSec, sd_unload_grace_sec: graceSec },
      recommended: pre.recommended,
      cpu: pre.cpu,
    };
    rememberEngineCtxHints(fallback, resolvePcServerBase(settings));
    return fallback;
  }
  if (!res.ok) throw new Error(await readError(res));
  const data = (await res.json()) as PcServerEngineSettingsResponse;
  rememberEngineCtxHints(data, resolvePcServerBase(settings));
  return data;
}

/** PC 서버의 SD·LLM 엔진 설정을 부분 업데이트해 PC의 config.json에 즉시 저장합니다. */
export async function updatePcServerEngineSettings(
  settings: PcSettings,
  patch: PcServerEngineSettingsPatch
): Promise<PcServerEngineSettingsResponse> {
  const data = await pcJson<PcServerEngineSettingsResponse>(settings, '/api/engine/settings', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  rememberEngineCtxHints(data, resolvePcServerBase(settings));
  if (
    typeof window !== 'undefined' &&
    typeof window.dispatchEvent === 'function' &&
    typeof CustomEvent === 'function'
  ) {
    window.dispatchEvent(
      new CustomEvent<PcServerEngineSettingsResponse>(PC_SERVER_ENGINE_SETTINGS_UPDATED_EVENT, {
        detail: data,
      })
    );
  }
  return data;
}

export interface PcServerBmoeResetPlanResponse {
  ok: boolean;
  clearedPaths: string[];
  stoppedRunningBmoe: boolean;
  dataDir: string;
}

export interface PcServerEngineLogsResponse {
  ok: boolean;
  state: string;
  stateLabel: string;
  running: boolean;
  engineKind: PcServerActiveLlmEngineKind;
  engineMode: PcServerLlmEngineMode;
  activeBackend: string;
  routingReason: string;
  modelName: string;
  pid: number;
  lines: string[];
}

export function resetPcServerBmoePlan(settings: PcSettings): Promise<PcServerBmoeResetPlanResponse> {
  return pcJson<PcServerBmoeResetPlanResponse>(settings, '/api/engine/bmoe/reset-plan', {
    method: 'POST',
    body: '{}',
    timeoutMs: 30000,
  });
}

export function fetchPcServerEngineLogs(
  settings: PcSettings,
  limit = 120,
  signal?: AbortSignal
): Promise<PcServerEngineLogsResponse> {
  const safeLimit = Math.min(400, Math.max(10, Math.round(limit || 120)));
  return pcJson<PcServerEngineLogsResponse>(settings, `/api/engine/logs?limit=${safeLimit}`, { signal });
}

export async function unloadPcServerEngine(settings: PcSettings): Promise<void> {
  await pcJson<unknown>(settings, '/api/engine/unload', { method: 'POST', body: '{}', timeoutMs: 30000 });
}

export function toServerStatusSnapshot(
  settings: PcSettings,
  status: PcServerStatus | null,
  error?: string
): RonaServerStatusSnapshot {
  const baseUrl = resolvePcServerBase(settings);
  if (!status) {
    return { ok: false, reachable: false, baseUrl, state: 'IDLE', stateLabel: '연결 안 됨', error };
  }
  return {
    ok: true,
    reachable: true,
    baseUrl,
    version: status.version,
    state: status.state,
    stateLabel: status.stateLabel,
    gpu: {
      backend: status.gpu.backend,
      deviceName: status.gpu.deviceName,
      vramTotalMb: status.gpu.vramTotalMb,
      vramFreeMb: status.gpu.vramFreeMb,
    },
    cuda: status.cuda,
    models: { counts: status.models.counts },
    engine: {
      llmRunning: status.engine.llm.running,
      sdRunning: status.engine.sd.running,
      llmModelName: status.engine.llm.modelName,
    },
    ...(typeof status.settings?.ontologyAdviceEnabled === 'boolean'
      ? { ontologyAdviceEnabled: status.settings.ontologyAdviceEnabled }
      : {}),
  };
}

export async function getPcServerStatusSnapshot(settings: PcSettings): Promise<RonaServerStatusSnapshot> {
  try {
    return toServerStatusSnapshot(settings, await fetchPcServerStatus(settings));
  } catch (err) {
    return toServerStatusSnapshot(settings, null, err instanceof Error ? err.message : String(err));
  }
}

export function describePcServerStatus(status: PcServerStatus): string {
  const g = status.gpu;
  const cudaText =
    status.cuda.source === 'system'
      ? `시스템 CUDA ${status.cuda.version}`
      : status.cuda.source === 'bundled'
        ? '번들 CUDA'
        : g.backend === 'cuda'
          ? 'CUDA 런타임 없음'
          : g.backend.toUpperCase();
  const vram = g.vramTotalMb > 0 ? `VRAM ${Math.round(g.vramFreeMb / 102.4) / 10}/${Math.round(g.vramTotalMb / 102.4) / 10}GB` : 'VRAM 정보 없음';
  const c = status.models.counts;
  const imageCount = (c.checkpoints || 0) + (c.diffusion_models || 0);
  return `${g.deviceName} · ${cudaText} · ${vram} · LLM ${c.llm || 0}개 · 이미지 ${imageCount}개 · ${status.stateLabel}`;
}

export async function testPcServerConnection(
  settings: PcSettings,
  opts: { statusTimeoutMs?: number; pingTimeoutMs?: number } = {}
): Promise<PcServerProbeResult> {
  const t0 = performance.now();
  const statusTimeoutMs = opts.statusTimeoutMs ?? 10000;
  const pingTimeoutMs = opts.pingTimeoutMs ?? 3500;
  const syncOnly = isPcServerSyncOnlyMode(settings);
  try {
    const status = await fetchPcServerStatus(settings, {
      timeoutMs: statusTimeoutMs,
      allowSyncOnly: syncOnly,
    });
    if (syncOnly) {
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - t0),
        message: 'PC 서버 동기화 채널에 정상 연결되었습니다.',
        models: [],
        status,
      };
    }
    const [catalog] = await Promise.all([
      fetchPcServerModels(settings).catch(() => null),
      syncPcServerCtxHints(settings, { force: true }).catch(() => undefined),
    ]);
    const names = (catalog?.models || [])
      .filter((m) => m.category === 'checkpoints' || m.category === 'diffusion_models')
      .map((m) => m.displayName);
    return {
      ok: true,
      latencyMs: Math.round(performance.now() - t0),
      message: describePcServerStatus(status),
      models: names,
      status,
    };
  } catch (err) {
    if (err instanceof PcServerConnectionError && err.kind === 'timeout') {
      try {
        const pingRes = await pcFetch(settings, '/api/ping', {
          timeoutMs: pingTimeoutMs,
          allowSyncOnly: syncOnly,
        });
        if (pingRes.ok) {
          return {
            ok: false,
            latencyMs: Math.round(performance.now() - t0),
            message:
              'PC 서버에는 연결되었지만 상태 응답이 지연되고 있습니다. 모델 로딩이나 이미지 생성이 끝난 뒤 다시 시도해 주세요.',
          };
        }
      } catch {
        // Fall through to timeout message below
      }
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - t0),
        message:
          'PC 서버 응답 시간이 초과되었습니다(네트워크 지연 또는 방화벽 차단). PC 서버 실행 상태와 같은 Wi-Fi·Tailscale 연결을 확인해 주세요.',
      };
    }
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - t0),
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

// ───────────── LLM (OpenAI 호환 경로로 위임) ─────────────

const ctxHints = new Map<string, number>();
const ctxHintsByBase = new Map<string, Map<string, number>>();
const ctxSyncInFlight = new Map<string, Promise<number | undefined>>();
const ctxSyncedBaseAt = new Map<string, number>();
let ctxHintsHydrated = false;

function readPersistedCtxHints(): Record<string, Record<string, number>> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(PC_SERVER_CTX_HINTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, Record<string, number>> = {};
    for (const [baseKey, mapVal] of Object.entries(parsed as Record<string, unknown>)) {
      if (!mapVal || typeof mapVal !== 'object' || Array.isArray(mapVal)) continue;
      const cleanMap: Record<string, number> = {};
      for (const [modelKey, ctxVal] of Object.entries(mapVal as Record<string, unknown>)) {
        if (typeof ctxVal === 'number' && Number.isFinite(ctxVal) && ctxVal > 0) {
          cleanMap[modelKey] = Math.round(ctxVal);
        }
      }
      if (Object.keys(cleanMap).length > 0) out[baseKey] = cleanMap;
    }
    return out;
  } catch {
    return {};
  }
}

function hydrateCtxHintsFromStorage(): void {
  if (ctxHintsHydrated) return;
  ctxHintsHydrated = true;
  const persisted = readPersistedCtxHints();
  for (const [baseKey, entries] of Object.entries(persisted)) {
    if (baseKey === '__global__') {
      for (const [modelKey, ctxVal] of Object.entries(entries)) {
        if (!ctxHints.has(modelKey)) ctxHints.set(modelKey, ctxVal);
      }
      continue;
    }
    let map = ctxHintsByBase.get(baseKey);
    if (!map) {
      map = new Map<string, number>();
      ctxHintsByBase.set(baseKey, map);
    }
    for (const [modelKey, ctxVal] of Object.entries(entries)) {
      if (!map.has(modelKey)) map.set(modelKey, ctxVal);
    }
  }
}

function persistCtxHintsToStorage(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const snapshot: Record<string, Record<string, number>> = {};
    if (ctxHints.size > 0) {
      snapshot.__global__ = Object.fromEntries(ctxHints.entries());
    }
    for (const [baseKey, map] of ctxHintsByBase.entries()) {
      if (map.size > 0) {
        snapshot[baseKey] = Object.fromEntries(map.entries());
      }
    }
    localStorage.setItem(PC_SERVER_CTX_HINTS_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    /* 저장 공간 제한 무시 */
  }
}

function emitCtxHintsUpdated(baseUrl?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(PC_SERVER_CTX_UPDATED_EVENT, { detail: { baseUrl: baseUrl || '' } })
  );
}

function storeCtxHintsBatch(entries: Record<string, number>, baseUrl?: string): void {
  hydrateCtxHintsFromStorage();
  const cleanBase = (baseUrl || '').trim();
  let changed = false;
  if (cleanBase) {
    let map = ctxHintsByBase.get(cleanBase);
    if (!map) {
      map = new Map<string, number>();
      ctxHintsByBase.set(cleanBase, map);
    }
    for (const [key, val] of Object.entries(entries)) {
      const rounded = Math.round(val);
      if (rounded > 0 && map.get(key) !== rounded) {
        map.set(key, rounded);
        changed = true;
      }
    }
  }
  for (const [key, val] of Object.entries(entries)) {
    const rounded = Math.round(val);
    if (rounded > 0 && ctxHints.get(key) !== rounded) {
      ctxHints.set(key, rounded);
      changed = true;
    }
  }
  if (changed) {
    persistCtxHintsToStorage();
    emitCtxHintsUpdated(cleanBase);
  }
}

function rememberCtxHints(p: PcServerPresetsPayload, baseUrl?: string) {
  const entries: Record<string, number> = {};
  if (p.llm_default?.ctx_size > 0) entries.__default__ = p.llm_default.ctx_size;
  for (const [id, preset] of Object.entries(p.llm || {})) {
    if (preset?.ctx_size > 0) entries[id] = preset.ctx_size;
  }
  storeCtxHintsBatch(entries, baseUrl);
}

export function setPcServerCtxHint(modelId: string, ctx: number, baseUrl?: string) {
  if (!Number.isFinite(ctx) || ctx <= 0) return;
  storeCtxHintsBatch({ [modelId || '__default__']: ctx }, baseUrl);
}

export function getPcServerCtxHint(
  settings: Pick<EngineSettings, 'pcServerBaseUrl'> & Partial<Pick<EngineSettings, 'pcServerLlmModelId'>>
): number | undefined {
  hydrateCtxHintsFromStorage();
  const base = resolvePcServerBase(settings);
  const modelId = settings.pcServerLlmModelId || '';
  if (base) {
    const baseMap = ctxHintsByBase.get(base);
    if (baseMap) {
      const hit = (modelId ? baseMap.get(modelId) : undefined) ?? baseMap.get('__default__');
      if (hit && hit > 0) return hit;
    }
  }
  const fallback = (modelId ? ctxHints.get(modelId) : undefined) ?? ctxHints.get('__default__');
  return fallback && fallback > 0 ? fallback : undefined;
}

/** PC 서버의 실제 LLM `ctx_size`를 조회해 메모리·localStorage에 동기화합니다. */
export async function syncPcServerCtxHints(
  settings: PcSettings & Partial<Pick<EngineSettings, 'pcServerLlmModelId'>>,
  opts: { force?: boolean; llmModelId?: string; signal?: AbortSignal } = {}
): Promise<number | undefined> {
  if (!isPcServerFeatureEnabled(settings)) return undefined;
  const base = resolvePcServerBase(settings);
  if (!base) return undefined;
  hydrateCtxHintsFromStorage();
  const now = Date.now();
  const lastAt = ctxSyncedBaseAt.get(base) || 0;
  const cached = getPcServerCtxHint(settings);
  if (!opts.force && cached && now - lastAt < 30000) {
    return cached;
  }
  const existing = ctxSyncInFlight.get(base);
  if (existing) return existing;

  const task = fetchPcServerEngineSettings(settings, {
    llmModelId: opts.llmModelId ?? settings.pcServerLlmModelId,
    signal: opts.signal,
  })
    .then(() => {
      ctxSyncedBaseAt.set(base, Date.now());
      return getPcServerCtxHint(settings);
    })
    .finally(() => {
      if (ctxSyncInFlight.get(base) === task) {
        ctxSyncInFlight.delete(base);
      }
    });
  ctxSyncInFlight.set(base, task);
  return task;
}

/** 테스트 전용: 메모리 캐시만 비워 앱 재시작 상태를 재현하거나(localStorage 유지), 필요 시 저장소까지 비웁니다. */
export function resetPcServerCtxHintCacheForTest(clearStorage = false): void {
  ctxHints.clear();
  ctxHintsByBase.clear();
  ctxSyncInFlight.clear();
  ctxSyncedBaseAt.clear();
  ctxHintsHydrated = false;
  if (clearStorage && typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(PC_SERVER_CTX_HINTS_STORAGE_KEY);
    } catch {
      /* 무시 */
    }
  }
}

const LLAMA_INT32_MAX = 2147483647;

function sanitizeNonNegativeIntForServer(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return Math.min(LLAMA_INT32_MAX, Math.round(value));
}

/**
 * Server 모드의 채팅은 서버의 OpenAI 호환 API(`/v1`)로 보냅니다.
 * 온디바이스 엔진은 전혀 건드리지 않습니다.
 */
export function buildServerLlmSettings(settings: EngineSettings): EngineSettings {
  const base = resolvePcServerBase(settings);
  const modelId = settings.pcServerLlmModelId || '';
  const hint = getPcServerCtxHint(settings);
  // 최신 llama-server는 repeat_last_n / dry_penalty_last_n 등에 음수(-1 등)를 거부(400)하므로
  // 음수 센티넬은 undefined로 비워 JSON 요청 본문에서 제외합니다.
  const safeRepeatRange = sanitizeNonNegativeIntForServer(settings.repeatPenaltyRange);
  const safeDryPenaltyLastN = sanitizeNonNegativeIntForServer(settings.dryPenaltyLastN);
  const safeDryAllowedLength = sanitizeNonNegativeIntForServer(settings.dryAllowedLength);
  return {
    ...settings,
    activeLlmRuntime: 'api',
    llmBaseUrl: `${base}/v1`,
    llmAccessToken: getDesktopLoopbackServerBinding()?.authToken || settings.pcServerAccessToken || '',
    llmModelName: modelId,
    llmExtraHeadersJson: '',
    repeatPenaltyRange: safeRepeatRange as unknown as number,
    dryPenaltyLastN: safeDryPenaltyLastN as unknown as number,
    dryAllowedLength: safeDryAllowedLength as unknown as number,
    ...(hint && hint > 0 ? { contextSize: hint } : {}),
  };
}

// ───────────── 이미지 생성 ─────────────

interface PcSdJob {
  id: string;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  stage: string;
  stageLabel: string;
  phase: string;
  percent: number;
  step: number;
  totalSteps: number;
  elapsedMs: number;
  stageElapsedMs?: number;
  stageTeMs?: number;
  stageDitMs?: number;
  stageHiresMs?: number;
  stageVaeMs?: number;
  stageUpscaleMs?: number;
  previewDataUrl?: string | null;
  previewStep?: number;
  error: string | null;
  seed: number;
  width: number;
  height: number;
  model: string;
  outputFile: string | null;
  warnings?: string[];
}

let activeImageAbort: AbortController | null = null;

export function cancelActivePcServerImageJob(): void {
  activeImageAbort?.abort();
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export const MAX_TRACKED_PC_IMAGE_OBJECT_URLS_MOBILE = 16;
export const MAX_TRACKED_PC_IMAGE_OBJECT_URLS_DESKTOP = 32;
const pcServerImageObjectUrls = new Map<string, { blob: Blob; mimeType: string }>();
const boundPcImageCleanupWindows = new WeakSet<object>();

export function isMobilePcImageCacheEnv(): boolean {
  if (isDesktopApp()) return false;
  if (typeof window !== 'undefined') {
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (typeof cap?.isNativePlatform === 'function' && cap.isNativePlatform()) {
      return true;
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string') {
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) {
      return true;
    }
  }
  return false;
}

export function getMaxTrackedPcImageObjectUrls(): number {
  return isMobilePcImageCacheEnv()
    ? MAX_TRACKED_PC_IMAGE_OBJECT_URLS_MOBILE
    : MAX_TRACKED_PC_IMAGE_OBJECT_URLS_DESKTOP;
}

function collectActiveDomBlobUrls(): Set<string> {
  const active = new Set<string>();
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') {
    return active;
  }
  try {
    const nodes = document.querySelectorAll(
      'img[src^="blob:"], video[src^="blob:"], source[src^="blob:"]'
    );
    for (let i = 0; i < nodes.length; i += 1) {
      const el = nodes[i] as unknown as {
        getAttribute?: (name: string) => string | null;
        src?: string;
        currentSrc?: string;
      } | null;
      if (!el) continue;
      const attrSrc = typeof el.getAttribute === 'function' ? el.getAttribute('src') : '';
      if (typeof attrSrc === 'string' && attrSrc.startsWith('blob:')) active.add(attrSrc);
      if (typeof el.src === 'string' && el.src.startsWith('blob:')) active.add(el.src);
      if (typeof el.currentSrc === 'string' && el.currentSrc.startsWith('blob:')) active.add(el.currentSrc);
    }
  } catch {
    /* ignore DOM query error */
  }
  return active;
}

export function cleanupUnreferencedPcServerObjectUrls(): number {
  if (pcServerImageObjectUrls.size === 0) return 0;
  const activeDomUrls = collectActiveDomBlobUrls();
  let revokedCount = 0;
  for (const url of Array.from(pcServerImageObjectUrls.keys())) {
    if (activeDomUrls.has(url)) continue;
    pcServerImageObjectUrls.delete(url);
    revokedCount += 1;
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* ignore revoke error */
      }
    }
  }
  return revokedCount;
}

export function ensurePcServerImageMemoryCleanupListener(): void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  if (boundPcImageCleanupWindows.has(window)) return;
  boundPcImageCleanupWindows.add(window);
  window.addEventListener('kora:memory-cleanup', () => {
    cleanupUnreferencedPcServerObjectUrls();
  });
}

ensurePcServerImageMemoryCleanupListener();

export function createTrackedPcServerObjectUrl(blob: Blob, mimeType = 'image/png'): string {
  const safeMime = (mimeType || blob.type || 'image/png').trim() || 'image/png';
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return '';
  }
  ensurePcServerImageMemoryCleanupListener();
  const url = URL.createObjectURL(blob);
  pcServerImageObjectUrls.set(url, { blob, mimeType: safeMime });
  const maxTracked = getMaxTrackedPcImageObjectUrls();
  if (pcServerImageObjectUrls.size > maxTracked) {
    const activeDomUrls = collectActiveDomBlobUrls();
    for (const candidate of Array.from(pcServerImageObjectUrls.keys())) {
      if (pcServerImageObjectUrls.size <= maxTracked) break;
      if (candidate === url || activeDomUrls.has(candidate)) continue;
      pcServerImageObjectUrls.delete(candidate);
      try {
        URL.revokeObjectURL(candidate);
      } catch {
        /* ignore revoke error */
      }
    }
    while (pcServerImageObjectUrls.size > maxTracked) {
      const oldest = pcServerImageObjectUrls.keys().next().value;
      if (!oldest) break;
      pcServerImageObjectUrls.delete(oldest);
      try {
        URL.revokeObjectURL(oldest);
      } catch {
        /* ignore revoke error */
      }
    }
  }
  return url;
}

export function isTrackedPcServerObjectUrl(url?: string | null): boolean {
  return typeof url === 'string' && pcServerImageObjectUrls.has(url);
}

export function revokePcServerObjectUrl(url?: string | null): boolean {
  if (typeof url !== 'string' || !url.startsWith('blob:')) return false;
  const hadTracked = pcServerImageObjectUrls.delete(url);
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(url);
      return true;
    } catch {
      return hadTracked;
    }
  }
  return hadTracked;
}

export function getTrackedPcServerObjectUrlCount(): number {
  return pcServerImageObjectUrls.size;
}

export async function persistableImageDataUrlFromUrl(url: string): Promise<string> {
  const trimmed = typeof url === 'string' ? url.trim() : '';
  if (!trimmed || !trimmed.startsWith('blob:')) return trimmed;
  const tracked = pcServerImageObjectUrls.get(trimmed);
  if (tracked) {
    const buf = await tracked.blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    return `data:${tracked.mimeType};base64,${bytesToBase64(bytes)}`;
  }
  if (typeof fetch === 'function') {
    const res = await fetch(trimmed);
    if (res.ok) {
      const blob = await res.blob();
      const mimeType = (blob.type || 'image/png').trim() || 'image/png';
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return `data:${mimeType};base64,${bytesToBase64(bytes)}`;
    }
  }
  return trimmed;
}

function joinPrompt(prefix: string, text: string): string {
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const stage of [String(prefix || ''), String(text || '')]) {
    if (!stage.trim()) continue;
    for (const rawPart of stage.split(',')) {
      const cleaned = rawPart.trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      tokens.push(cleaned);
    }
  }
  return tokens.join(', ');
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface PcServerLoraRequestItem {
  id?: string;
  path?: string;
  name?: string;
  weight: number;
  enabled: true;
}

export function buildPcServerLoraPayload(
  activeLoras?: EngineSettings['activeLoras']
): PcServerLoraRequestItem[] {
  return (activeLoras || [])
    .filter((l) => {
      if (!l || l.enabled === false) return false;
      const w = Number(l.weight);
      return Number.isFinite(w) && w !== 0;
    })
    .map((l) => {
      const rawPath = (l.filePath || '').trim();
      const rawId = (l.id || '').trim();
      const serverCatalogId =
        rawId.startsWith('loras:') && rawId.length > 'loras:'.length ? rawId : '';
      const ref = serverCatalogId || rawPath;
      return {
        ...(ref ? { id: ref, path: ref } : {}),
        name: l.name,
        weight: Number(l.weight),
        enabled: true as const,
      };
    });
}

const SSE_IDLE_READ_TIMEOUT_MS = 60000;

function computeAdaptiveSdPollMs(job: PcSdJob | null, pollIter: number): number {
  if (
    job &&
    (job.percent >= 85 ||
      (job.totalSteps > 0 && job.step >= job.totalSteps - 1) ||
      job.stage === 'vae' ||
      job.stage === 'saving' ||
      job.stage === 'upscale' ||
      job.stage === 'postprocess')
  ) {
    return 250;
  }
  if (!job || pollIter < 4 || job.status === 'queued' || job.percent < 15) {
    return 250;
  }
  return 400;
}

async function consumePcSdJobSse(
  settings: PcSettings,
  jobId: string,
  signal: AbortSignal,
  onJobUpdate: (nextJob: PcSdJob) => void
): Promise<PcSdJob | null> {
  if (signal.aborted) throw createAbortError();
  let res: Response;
  try {
    res = await pcFetch(settings, `/api/sd/jobs/${encodeURIComponent(jobId)}/events`, {
      method: 'GET',
      headers: { Accept: 'text/event-stream' },
      timeoutMs: 12000,
      signal,
    });
  } catch (err) {
    if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw createAbortError();
    }
    return null;
  }

  if (!res.ok) {
    try {
      await res.body?.cancel?.();
    } catch {
      /* ignore cancel error */
    }
    return null;
  }

  const ct = (res.headers?.get?.('content-type') || '').toLowerCase();
  if (ct && (ct.includes('text/html') || ct.includes('application/json'))) {
    try {
      await res.body?.cancel?.();
    } catch {
      /* ignore cancel error */
    }
    return null;
  }

  if (!res.body || typeof res.body.getReader !== 'function') {
    return null;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let readerClosed = false;
  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  if (signal.aborted) {
    void reader.cancel().catch(() => undefined);
    throw createAbortError();
  }
  signal.addEventListener('abort', onAbort, { once: true });

  let lineBuffer = '';
  let currentEvent = '';
  let dataLines: string[] = [];
  let terminalJob: PcSdJob | null = null;

  const dispatchBufferedEvent = (): PcSdJob | null => {
    if (dataLines.length === 0) {
      currentEvent = '';
      return null;
    }
    const evName = currentEvent;
    const payload = dataLines.join('\n').trim();
    currentEvent = '';
    dataLines = [];
    if (!payload) return null;
    if (evName && evName !== 'job' && evName !== 'message') return null;
    try {
      const parsed = JSON.parse(payload) as PcSdJob | null;
      if (!parsed || typeof parsed !== 'object' || typeof parsed.status !== 'string') {
        return null;
      }
      onJobUpdate(parsed);
      if (parsed.status === 'done' || parsed.status === 'error' || parsed.status === 'cancelled') {
        return parsed;
      }
    } catch {
      /* ignore malformed SSE JSON frame */
    }
    return null;
  };

  const processLine = (rawLine: string): PcSdJob | null => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line === '') {
      return dispatchBufferedEvent();
    }
    if (line.startsWith(':')) {
      return null;
    }
    if (line.startsWith('event:')) {
      currentEvent = line.slice(6).trim();
      return null;
    }
    if (line.startsWith('data:')) {
      const rawVal = line.slice(5);
      dataLines.push(rawVal.startsWith(' ') ? rawVal.slice(1) : rawVal);
    }
    return null;
  };

  const readChunkWithIdleTimeout = async (): Promise<ReadableStreamReadResult<Uint8Array> | null> => {
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let timedOut = false;
    try {
      const readPromise = reader.read();
      const timeoutPromise = new Promise<null>((resolve) => {
        idleTimer = setTimeout(() => {
          timedOut = true;
          void reader.cancel().catch(() => undefined);
          resolve(null);
        }, SSE_IDLE_READ_TIMEOUT_MS);
      });
      const out = await Promise.race([readPromise, timeoutPromise]);
      if (timedOut) {
        readPromise.catch(() => undefined);
        return null;
      }
      return out;
    } finally {
      if (idleTimer !== null) clearTimeout(idleTimer);
    }
  };

  try {
    for (;;) {
      if (signal.aborted) throw createAbortError();
      const chunk = await readChunkWithIdleTimeout();
      if (!chunk) {
        // Stream stalled silently; fall back to adaptive HTTP polling
        return null;
      }
      if (chunk.done) {
        readerClosed = true;
        break;
      }
      if (chunk.value && chunk.value.byteLength > 0) {
        lineBuffer += decoder.decode(chunk.value, { stream: true });
        let nlIdx = lineBuffer.indexOf('\n');
        while (nlIdx !== -1) {
          const line = lineBuffer.slice(0, nlIdx);
          lineBuffer = lineBuffer.slice(nlIdx + 1);
          const doneJob = processLine(line);
          if (doneJob) {
            terminalJob = doneJob;
            return terminalJob;
          }
          nlIdx = lineBuffer.indexOf('\n');
        }
      }
    }

    lineBuffer += decoder.decode();
    if (lineBuffer.length > 0) {
      for (const tailLine of lineBuffer.split('\n')) {
        const doneJob = processLine(tailLine);
        if (doneJob) {
          terminalJob = doneJob;
          return terminalJob;
        }
      }
    }
    const flushed = dispatchBufferedEvent();
    if (flushed) {
      terminalJob = flushed;
      return terminalJob;
    }
    return null;
  } catch (err) {
    if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw createAbortError();
    }
    return null;
  } finally {
    signal.removeEventListener('abort', onAbort);
    if (!readerClosed) {
      void reader.cancel().catch(() => undefined);
    }
    try {
      reader.releaseLock();
    } catch {
      /* ignore lock release error */
    }
  }
}

export async function generatePcServerImage(
  settings: EngineSettings,
  params: GenerateImageParams
): Promise<GenerateImageResult> {
  if (!params.prompt.trim()) throw new Error('생성할 이미지 프롬프트를 입력해 주세요.');
  const ctrl = new AbortController();
  activeImageAbort = ctrl;
  const outer = params.signal;
  const onOuterAbort = () => ctrl.abort();
  if (outer) {
    if (outer.aborted) ctrl.abort();
    else outer.addEventListener('abort', onOuterAbort, { once: true });
  }
  const startedAt = Date.now();
  const sd = resolveSdStudioSettings(settings.sdStudio);
  const pcUpscaler = (settings.pcServerSdUpscalerModel || sd.hiresFix?.upscalerModel || '').trim();
  const effectiveSettingsForExt: EngineSettings = {
    ...settings,
    sdStudio: {
      ...sd,
      hiresFix: {
        ...sd.hiresFix,
        ...(pcUpscaler ? { upscalerModel: pcUpscaler } : {}),
      },
    },
  };
  const entrySnapshot = captureImageGenerationSnapshot(effectiveSettingsForExt, params);
  const sdExtensions = buildActiveSdPayloadExtensions(effectiveSettingsForExt, {
    controlNetImageDataUrl: params.sdControlNetImageDataUrl,
    ipAdapterImageDataUrl: params.sdIpAdapterImageDataUrl,
  });
  const loras = buildPcServerLoraPayload(settings.activeLoras);
  const resolvedFlowShift =
    typeof sd.advancedSampling?.flowShift === 'number' && Number.isFinite(sd.advancedSampling.flowShift)
      ? sd.advancedSampling.flowShift
      : typeof sdExtensions.topLevel.flow_shift === 'number' &&
          Number.isFinite(sdExtensions.topLevel.flow_shift)
        ? sdExtensions.topLevel.flow_shift
        : undefined;
  const resolvedCustomSigmas =
    sd.advancedSampling?.customSigmas?.trim() ||
    (sdExtensions.topLevel.custom_sigmas !== undefined ? sdExtensions.topLevel.custom_sigmas : undefined);
  const body = {
    prompt: sanitizeSdCppPromptAttention(joinPrompt(settings.imgPromptPrefix, params.prompt)),
    negative_prompt: sanitizeSdCppPromptAttention(params.negativePrompt ?? settings.imgNegativePrompt),
    width: settings.imgWidth,
    height: settings.imgHeight,
    steps: settings.imgSteps,
    cfg_scale: settings.imgCfgScale,
    seed: settings.imgSeed,
    sampler: settings.imgSampler && settings.imgSampler !== 'default' ? settings.imgSampler : undefined,
    scheduler: settings.imgScheduler && settings.imgScheduler !== 'default' ? settings.imgScheduler : undefined,
    clip_skip: (sd.generationOptions?.clipSkip ?? 0) > 0 ? sd.generationOptions?.clipSkip : undefined,
    flow_shift: resolvedFlowShift,
    timestep_shift:
      typeof sd.advancedSampling?.timestepShift === 'number' && Number.isFinite(sd.advancedSampling.timestepShift)
        ? sd.advancedSampling.timestepShift
        : undefined,
    custom_sigmas: resolvedCustomSigmas,
    eta:
      typeof sd.advancedSampling?.eta === 'number' && Number.isFinite(sd.advancedSampling.eta)
        ? sd.advancedSampling.eta
        : undefined,
    distilled_guidance:
      typeof settings.imgDistilledCfg === 'number' && Number.isFinite(settings.imgDistilledCfg)
        ? settings.imgDistilledCfg
        : undefined,
    model: settings.pcServerSdModelId || undefined,
    vae: settings.pcServerSdVaeId || undefined,
    clip_l: settings.pcServerSdClipLId || undefined,
    clip_g: settings.pcServerSdClipGId || undefined,
    t5xxl: settings.pcServerSdT5xxlId || undefined,
    llm_encoder: settings.pcServerSdLlmEncoderId || undefined,
    loras,
    init_image: params.initImageDataUrl || undefined,
    denoising_strength: params.initImageDataUrl ? settings.imgDenoisingStrength : undefined,
    ...(sdExtensions.topLevel.enable_hr !== undefined
      ? { enable_hr: sdExtensions.topLevel.enable_hr }
      : {}),
    ...(sdExtensions.sdcppExt ? { sdcpp_ext: sdExtensions.sdcppExt } : {}),
  };
  let jobId = '';
  try {
    const started = await pcJson<{ id: string }>(settings, '/api/sd/generate', {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: 0,
      signal: ctrl.signal,
    });
    jobId = started.id;
    let job: PcSdJob | null = null;
    let lastJobPercent = 0;
    let lastPreviewStep = -1;
    let lastPreviewDataUrl: string | undefined;

    const applyJobUpdate = (nextJob: PcSdJob) => {
      job = nextJob;
      if (typeof nextJob.percent === 'number' && Number.isFinite(nextJob.percent)) {
        lastJobPercent = nextJob.percent;
      }
      if (nextJob.previewDataUrl && typeof nextJob.previewStep === 'number' && nextJob.previewStep >= 0) {
        lastPreviewStep = nextJob.previewStep;
        lastPreviewDataUrl = nextJob.previewDataUrl;
      } else if (nextJob.previewDataUrl) {
        lastPreviewDataUrl = nextJob.previewDataUrl;
      }
      params.onProgress?.({
        phase: nextJob.phase || nextJob.stageLabel,
        step: nextJob.step,
        totalSteps: nextJob.totalSteps,
        percent: nextJob.percent,
        ...(lastPreviewDataUrl ? { previewDataUrl: lastPreviewDataUrl } : {}),
        stage: nextJob.stage,
        stageElapsedMs: typeof nextJob.stageElapsedMs === 'number' ? nextJob.stageElapsedMs : undefined,
        ...(typeof nextJob.stageTeMs === 'number' ? { stageTeMs: nextJob.stageTeMs } : {}),
        ...(typeof nextJob.stageDitMs === 'number' ? { stageDitMs: nextJob.stageDitMs } : {}),
        ...(typeof nextJob.stageHiresMs === 'number' ? { stageHiresMs: nextJob.stageHiresMs } : {}),
        ...(typeof nextJob.stageVaeMs === 'number' ? { stageVaeMs: nextJob.stageVaeMs } : {}),
        ...(typeof nextJob.stageUpscaleMs === 'number' ? { stageUpscaleMs: nextJob.stageUpscaleMs } : {}),
        alive: nextJob.status === 'running',
        accelerator: 'PC GPU 서버',
        ...(Array.isArray(nextJob.warnings) && nextJob.warnings.length > 0
          ? { fallbackReason: nextJob.warnings.join(' / ') }
          : {}),
      } as Parameters<NonNullable<GenerateImageParams['onProgress']>>[0]);
    };

    const handleTerminalJob = (doneJob: PcSdJob): boolean => {
      if (doneJob.status === 'done') {
        if (Array.isArray(doneJob.warnings) && doneJob.warnings.length > 0) {
          console.warn('[RONA PC Server] 이미지 생성 경고:', doneJob.warnings);
          emitPcServerWarningToast(doneJob.warnings);
        }
        return true;
      }
      if (doneJob.status === 'cancelled') throw createAbortError();
      if (doneJob.status === 'error') throw new Error(doneJob.error || '이미지 생성에 실패했습니다.');
      return false;
    };

    let finished = false;
    const sseTerminal = await consumePcSdJobSse(settings, jobId, ctrl.signal, applyJobUpdate);
    if (sseTerminal) {
      finished = handleTerminalJob(sseTerminal);
    }

    if (!finished) {
      const MAX_POLL_RETRIES = 20;
      let pollRetryCount = 0;
      let pollIter = 0;
      for (;;) {
        if (ctrl.signal.aborted) throw createAbortError();
        const qs = lastPreviewStep >= 0 ? `?lastPreviewStep=${lastPreviewStep}` : '';
        let polledJob: PcSdJob;
        try {
          polledJob = await pcJson<PcSdJob>(settings, `/api/sd/jobs/${encodeURIComponent(jobId)}${qs}`, {
            timeoutMs: 25000,
            signal: ctrl.signal,
          });
          pollRetryCount = 0;
        } catch (pollErr) {
          if (ctrl.signal.aborted || (pollErr instanceof Error && pollErr.name === 'AbortError')) {
            throw createAbortError();
          }
          const msg = pollErr instanceof Error ? pollErr.message : String(pollErr);
          const nonRetryable = /인증에 실패|API 토큰|404|지원하지 않|찾을 수 없/i.test(msg);
          pollRetryCount += 1;
          if (nonRetryable || pollRetryCount > MAX_POLL_RETRIES) {
            throw pollErr;
          }
          const backoffMs = Math.min(5000, Math.round(600 * Math.pow(1.6, pollRetryCount - 1)));
          params.onProgress?.({
            phase: `연결 지연 · 상태 재확인 중 (${pollRetryCount}/${MAX_POLL_RETRIES})`,
            percent: lastJobPercent,
            ...(lastPreviewDataUrl ? { previewDataUrl: lastPreviewDataUrl } : {}),
            alive: true,
            accelerator: 'PC GPU 서버',
          } as Parameters<NonNullable<GenerateImageParams['onProgress']>>[0]);
          await sleep(backoffMs);
          continue;
        }
        applyJobUpdate(polledJob);
        if (handleTerminalJob(polledJob)) {
          break;
        }
        const waitMs = computeAdaptiveSdPollMs(polledJob, pollIter);
        pollIter += 1;
        await sleep(waitMs);
      }
    }
    if (!job) {
      throw new Error('이미지 생성 상태를 확인할 수 없습니다.');
    }
    const finalJob: PcSdJob = job;
    let res: Response | null = null;
    for (let dlTry = 1; dlTry <= 3; dlTry += 1) {
      if (ctrl.signal.aborted) throw createAbortError();
      try {
        res = await pcFetch(settings, `/api/sd/jobs/${encodeURIComponent(jobId)}/image`, {
          timeoutMs: 0,
          signal: ctrl.signal,
        });
        if (res.ok || res.status < 500) break;
      } catch (dlErr) {
        if (ctrl.signal.aborted || dlTry >= 3) throw dlErr;
      }
      if (dlTry < 3) await sleep(800 * dlTry);
    }
    if (!res || !res.ok) throw new Error(res ? await readError(res) : '결과 이미지를 내려받지 못했습니다.');
    const rawCt = (res.headers?.get?.('content-type') || 'image/png').split(';')[0].trim();
    const mimeType = rawCt.startsWith('image/') ? rawCt : 'image/png';
    const bytes = new Uint8Array(await res.arrayBuffer());
    const objectUrl =
      typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? createTrackedPcServerObjectUrl(new Blob([bytes], { type: mimeType }), mimeType)
        : '';
    const dataUrl = objectUrl || `data:${mimeType};base64,${bytesToBase64(bytes)}`;
    const elapsed = finalJob.elapsedMs || Date.now() - startedAt;
    const resolvedModel = finalJob.model || settings.pcServerSdModelLabel || 'PC 서버';
    return {
      dataUrl,
      seed: finalJob.seed,
      model: resolvedModel,
      backend: 'custom_api',
      timingSummary: `총 ${(elapsed / 1000).toFixed(1)}초 · PC 서버`,
      width: finalJob.width,
      height: finalJob.height,
      fileSize: bytes.length,
      mimeType,
      generationSnapshot: Object.freeze({
        ...entrySnapshot,
        seed: finalJob.seed,
        model: resolvedModel,
        backend: 'custom_api',
        width: finalJob.width || entrySnapshot.width,
        height: finalJob.height || entrySnapshot.height,
      }),
    };
  } catch (err) {
    if (jobId && ctrl.signal.aborted) {
      void pcFetch(settings, `/api/sd/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST', body: '{}', timeoutMs: 8000 }).catch(
        () => undefined
      );
      throw createAbortError();
    }
    throw err;
  } finally {
    outer?.removeEventListener('abort', onOuterAbort);
    if (activeImageAbort === ctrl) activeImageAbort = null;
  }
}

// ───────────── 원격 PC 서버 업데이트 ─────────────

function classifyUpdateError(
  status: number,
  body: PcServerUpdateResponse | { error?: { message?: string; code?: string } } | null,
  fallbackMessage: string
): PcServerUpdateError {
  const msg = body?.error?.message || fallbackMessage;
  if (status === 401 || status === 403) {
    return new PcServerUpdateError('PC 서버 인증에 실패했습니다. 설정에서 토큰을 확인한 뒤 다시 시도해 주세요.', {
      status,
      code: 'AUTH',
    });
  }
  if (status === 409 || body?.error?.code === 'ENGINE_BUSY' || (body && 'busy' in body && body.busy)) {
    const activeWork = body && 'activeWork' in body ? body.activeWork : undefined;
    return new PcServerUpdateError(
      msg || '현재 PC 서버에서 작업이 진행 중입니다. 작업이 끝난 뒤 다시 시도해 주세요.',
      { status: 409, code: 'BUSY', activeWork }
    );
  }
  if (status === 404) {
    return new PcServerUpdateError('현재 연결된 PC 서버는 원격 업데이트 기능을 지원하지 않습니다. PC에서 최신 버전으로 먼저 갱신해 주세요.', {
      status,
      code: 'NOT_SUPPORTED',
    });
  }
  if (/sha256|무결성|체크섬/i.test(msg)) {
    return new PcServerUpdateError(msg, { status, code: 'VERIFICATION' });
  }
  return new PcServerUpdateError(msg, { status, code: 'UNKNOWN' });
}

async function pcUpdateJson(
  settings: PcSettings,
  path: string,
  init: RequestInit & { timeoutMs?: number } = {}
): Promise<PcServerUpdateResponse> {
  let res: Response;
  try {
    res = await pcFetch(settings, path, init);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    const msg = err instanceof Error ? err.message : 'PC 서버에 연결하지 못했습니다.';
    const isTimeout = /시간이 초과|timeout/i.test(msg);
    throw new PcServerUpdateError(msg, { code: isTimeout ? 'TIMEOUT' : 'NETWORK' });
  }
  let parsed: PcServerUpdateResponse | null = null;
  try {
    parsed = (await res.json()) as PcServerUpdateResponse;
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    throw classifyUpdateError(res.status, parsed, 'PC 서버 업데이트 요청에 실패했습니다. 잠시 후 다시 시도해 주세요.');
  }
  if (!parsed || !parsed.update) {
    throw new PcServerUpdateError('PC 서버의 업데이트 응답 형식을 읽지 못했습니다.', { status: res.status });
  }
  return parsed;
}

export function fetchPcServerUpdateStatus(
  settings: PcSettings,
  signal?: AbortSignal
): Promise<PcServerUpdateResponse> {
  return pcUpdateJson(settings, '/api/update/status', { signal, timeoutMs: 12000 });
}

export function checkPcServerUpdate(
  settings: PcSettings,
  signal?: AbortSignal
): Promise<PcServerUpdateResponse> {
  return pcUpdateJson(settings, '/api/update/check', {
    method: 'POST',
    body: '{}',
    signal,
    timeoutMs: 25000,
  });
}

export function startPcServerRemoteUpdate(
  settings: PcSettings,
  opts: { autoApply?: boolean; signal?: AbortSignal } = {}
): Promise<PcServerUpdateResponse> {
  return pcUpdateJson(settings, '/api/update/download', {
    method: 'POST',
    body: JSON.stringify({ autoApply: opts.autoApply !== false }),
    signal: opts.signal,
    timeoutMs: 25000,
  });
}

export function applyPcServerRemoteUpdate(
  settings: PcSettings,
  signal?: AbortSignal
): Promise<PcServerUpdateResponse> {
  return pcUpdateJson(settings, '/api/update/apply', {
    method: 'POST',
    body: '{}',
    signal,
    timeoutMs: 20000,
  });
}

export async function waitForPcServerReconnect(
  settings: PcSettings,
  opts: {
    previousVersion?: string;
    targetVersion?: string | null;
    timeoutMs?: number;
    intervalMs?: number;
    signal?: AbortSignal;
    onTick?: (elapsedMs: number) => void;
  } = {}
): Promise<{ status: PcServerStatus; versionChanged: boolean }> {
  const timeoutMs = opts.timeoutMs ?? 120000;
  const intervalMs = opts.intervalMs ?? 2000;
  const startedAt = Date.now();
  let sawDisconnect = false;

  for (;;) {
    if (opts.signal?.aborted) throw createAbortError();
    const elapsed = Date.now() - startedAt;
    opts.onTick?.(elapsed);
    if (elapsed > timeoutMs) {
      throw new PcServerUpdateError(
        'PC 서버가 재시작된 뒤 다시 연결되지 않았습니다. PC에서 서버 실행 상태를 확인한 뒤 다시 시도해 주세요.',
        { code: 'TIMEOUT' }
      );
    }
    try {
      const status = await fetchPcServerStatus(settings, opts.signal);
      const versionChanged = Boolean(
        (opts.targetVersion && status.version === opts.targetVersion) ||
          (opts.previousVersion && status.version && status.version !== opts.previousVersion)
      );
      if (versionChanged || (sawDisconnect && elapsed >= 3000)) {
        return { status, versionChanged };
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      sawDisconnect = true;
    }
    await sleep(intervalMs);
  }
}

// ───────────── 영상 생성 (PC 서버 /api/video/*) ─────────────

export interface PcServerVideoModelInfo {
  id: string;
  name: string;
  modelKey: string;
  ready: boolean;
  missingComponents: string[];
  vaeId?: string;
  t5xxlId?: string;
  llmEncoderId?: string;
  highNoiseId?: string;
}

export interface PcServerVideoModelsResponse {
  ok: boolean;
  ready: boolean;
  runtimeReady: boolean;
  models: PcServerVideoModelInfo[];
  detectedModels: string[];
  missingComponents: string[];
  message: string;
}

export async function fetchPcServerVideoModels(
  settings: PcSettings,
  signal?: AbortSignal
): Promise<PcServerVideoModelsResponse | null> {
  const res = await pcFetch(settings, '/api/video/models', { signal, timeoutMs: 10000 });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as PcServerVideoModelsResponse;
}

let activePcVideoAbort: AbortController | null = null;
let activePcVideoJobCtx: { settings: PcSettings; jobId: string } | null = null;

export async function cancelActivePcServerVideoJob(): Promise<void> {
  const ctx = activePcVideoJobCtx;
  activePcVideoAbort?.abort();
  if (ctx?.jobId) {
    try {
      await pcFetch(ctx.settings, `/api/video/jobs/${encodeURIComponent(ctx.jobId)}/cancel`, {
        method: 'POST',
        body: '{}',
        timeoutMs: 8000,
      });
    } catch {
      // Ignore cancel cleanup errors
    }
  }
}

export async function generatePcServerVideo(
  settings: PcSettings,
  req: RonaVideoGenerateRequest,
  onProgress?: (p: RonaVideoProgress) => void
): Promise<RonaVideoGenerateResponse> {
  const startedAt = Date.now();
  if (!isPcServerFeatureEnabled(settings)) {
    return {
      ok: false,
      ready: false,
      status: 'not_connected',
      mode: 'server',
      message: '서버 연동이 꺼져 있습니다.',
    };
  }
  const base = resolvePcServerBase(settings);
  if (!base) {
    return {
      ok: false,
      ready: false,
      status: 'not_connected',
      mode: 'server',
      message: 'PC 서버에 연결되어 있지 않습니다. 설정에서 PC 서버 주소를 확인해 주세요.',
    };
  }

  const ctrl = new AbortController();
  activePcVideoAbort = ctrl;
  const onOuterAbort = () => ctrl.abort();
  if (req.signal?.aborted) ctrl.abort();
  else req.signal?.addEventListener('abort', onOuterAbort, { once: true });

  const emit = (phase: string, percent?: number, extra?: Partial<RonaVideoProgress>) => {
    try {
      onProgress?.({ phase, percent, elapsedMs: Date.now() - startedAt, ...extra });
    } catch {
      // Ignore listener errors
    }
  };

  try {
    emit('PC 서버에 영상 생성 요청 전송 중…', 4, { stage: 'queued' });
    const startRes = await pcFetch(settings, '/api/video/generate', {
      method: 'POST',
      body: JSON.stringify({
        inputMode: req.inputMode,
        prompt: req.prompt,
        negativePrompt: req.negativePrompt,
        modelPreset: req.modelPreset,
        width: req.width,
        height: req.height,
        durationSec: req.durationSec,
        fps: req.fps,
        steps: req.steps,
        cfgScale: req.cfgScale,
        seed: req.seed,
        ...(req.inputMode === 'i2v' && req.initImageDataUrl
          ? { initImageDataUrl: req.initImageDataUrl }
          : {}),
      }),
      signal: ctrl.signal,
      timeoutMs: 30000,
    });

    if (startRes.status === 404) {
      return {
        ok: false,
        ready: false,
        status: 'preparing',
        mode: 'server',
        message: '연결된 PC 서버가 영상 생성 API를 아직 지원하지 않습니다. PC 서버를 최신 버전으로 업데이트해 주세요.',
      };
    }
    if (startRes.status === 409) {
      const msg = await readError(startRes);
      return {
        ok: false,
        ready: true,
        status: 'error',
        mode: 'server',
        message: msg || 'PC 서버에서 다른 작업이 실행 중입니다. 완료 후 다시 시도해 주세요.',
      };
    }
    if (!startRes.ok) {
      const msg = await readError(startRes);
      return {
        ok: false,
        ready: false,
        status: startRes.status === 400 || startRes.status === 422 ? 'model_missing' : 'error',
        mode: 'server',
        message: msg,
      };
    }

    const started = (await startRes.json()) as { id?: string; job?: { id?: string } };
    const jobId = (started.id || started.job?.id || '').trim();
    if (!jobId) {
      throw new Error('PC 서버로부터 영상 작업 ID를 받지 못했습니다.');
    }
    activePcVideoJobCtx = { settings, jobId };

    for (;;) {
      if (ctrl.signal.aborted) {
        await cancelActivePcServerVideoJob();
        return {
          ok: false,
          ready: true,
          status: 'cancelled',
          mode: 'server',
          message: 'PC 서버 영상 생성을 중단했습니다.',
        };
      }

      const job = await pcJson<{
        id: string;
        status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
        stage?: string;
        stageLabel?: string;
        phase?: string;
        percent?: number;
        step?: number;
        totalSteps?: number;
        error?: string | null;
        seed?: number;
        width?: number;
        height?: number;
        fps?: number;
        frameCount?: number;
        durationSec?: number;
        model?: string;
        outputFile?: string | null;
        outputUrl?: string | null;
        mimeType?: string | null;
        elapsedMs?: number;
      }>(settings, `/api/video/jobs/${encodeURIComponent(jobId)}`, {
        signal: ctrl.signal,
        timeoutMs: 15000,
      });

      emit(job.phase || job.stageLabel || 'PC 서버 영상 생성 중…', job.percent, {
        step: job.step,
        totalSteps: job.totalSteps,
        stage: job.stage,
      });

      if (job.status === 'done') {
        const token = sanitizeBearerToken(settings.pcServerAccessToken);
        const relUrl = job.outputUrl || `/api/video/jobs/${encodeURIComponent(jobId)}/file`;
        const fullBase = relUrl.startsWith('http') ? relUrl : `${base}${relUrl.startsWith('/') ? '' : '/'}${relUrl}`;
        const videoUrl = token
          ? `${fullBase}${fullBase.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`
          : fullBase;
        const elapsedMs = job.elapsedMs || Date.now() - startedAt;
        return {
          ok: true,
          ready: true,
          status: 'done',
          mode: 'server',
          message: `PC 서버 영상 생성이 완료되었습니다 (${job.width || req.width}×${job.height || req.height}, ${(elapsedMs / 1000).toFixed(1)}초).`,
          videoUrl,
          mimeType: job.mimeType || 'video/webm',
          width: job.width || req.width,
          height: job.height || req.height,
          fps: job.fps || req.fps,
          frameCount: job.frameCount,
          durationSec: job.durationSec,
          fileName: job.outputFile || undefined,
          seed: job.seed,
          model: job.model,
          elapsedMs,
        };
      }
      if (job.status === 'cancelled') {
        return {
          ok: false,
          ready: true,
          status: 'cancelled',
          mode: 'server',
          message: 'PC 서버 영상 생성을 중단했습니다.',
        };
      }
      if (job.status === 'error') {
        return {
          ok: false,
          ready: true,
          status: 'error',
          mode: 'server',
          message: job.error || 'PC 서버 영상 생성에 실패했습니다.',
          elapsedMs: job.elapsedMs || Date.now() - startedAt,
        };
      }

      await sleep(600);
    }
  } catch (err) {
    const isAbort =
      ctrl.signal.aborted || (err instanceof DOMException && err.name === 'AbortError');
    if (isAbort) {
      await cancelActivePcServerVideoJob().catch(() => undefined);
      return {
        ok: false,
        ready: true,
        status: 'cancelled',
        mode: 'server',
        message: 'PC 서버 영상 생성을 중단했습니다.',
      };
    }
    return {
      ok: false,
      ready: true,
      status: 'error',
      mode: 'server',
      message: err instanceof Error ? err.message : 'PC 서버 영상 생성 중 오류가 발생했습니다.',
      elapsedMs: Date.now() - startedAt,
    };
  } finally {
    req.signal?.removeEventListener('abort', onOuterAbort);
    if (activePcVideoAbort === ctrl) {
      activePcVideoAbort = null;
      activePcVideoJobCtx = null;
    }
  }
}

// ───────────── 체크포인트 GGUF 양자화 및 PC 모델 허브 다운로드 (/api/sd/convert*, /api/models/download*) ─────────────

export type PcSdConvertWeightType = 'q8_0' | 'q6_K' | 'q4_K_M' | 'q4_0';

export type PcSdConvertStage =
  | 'queued'
  | 'inspecting'
  | 'unloading'
  | 'dequantizing'
  | 'quantizing'
  | 'verifying'
  | 'rescanning'
  | 'done'
  | 'error'
  | 'cancelled';

export interface PcSdConvertGradeOption {
  id: PcSdConvertWeightType;
  label: string;
  shortDesc: string;
  sizeHint: string;
  recommended?: boolean;
  mobileShared?: boolean;
}

export const PC_SD_CONVERT_GRADE_OPTIONS: readonly PcSdConvertGradeOption[] = [
  {
    id: 'q8_0',
    label: 'Q8_0',
    shortDesc: '고화질 권장',
    sizeHint: '약 5~6GB',
    recommended: true,
  },
  {
    id: 'q6_K',
    label: 'Q6_K',
    shortDesc: '화질·용량 균형',
    sizeHint: '약 4.5GB',
  },
  {
    id: 'q4_K_M',
    label: 'Q4_K_M',
    shortDesc: '저VRAM 멀티태스킹',
    sizeHint: '약 3~3.5GB',
  },
  {
    id: 'q4_0',
    label: 'Q4_0',
    shortDesc: '저VRAM · 모바일 공용',
    sizeHint: '약 3~3.5GB',
    mobileShared: true,
  },
];

export interface PcSdConvertJob {
  id: string;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  stage: PcSdConvertStage;
  stageLabel: string;
  percent: number;
  message: string;
  sourceModelId: string;
  sourceDisplayName: string;
  sourceFileName: string;
  sourceCategory: string;
  weightType: string;
  cliType: string;
  deleteSource: boolean;
  usedInt8Preprocess: boolean;
  detectedInt8Formats: string[];
  outputModelId: string;
  outputDisplayName: string;
  outputFileName: string;
  outputRelativePath: string;
  outputSizeBytes: number;
  reusedExisting: boolean;
  sourceDeleted: boolean;
  freedSourceBytes: number;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  elapsedMs: number;
  error: string | null;
  logTail: string;
}

export interface PcSdConvertStatusResponse {
  ok: boolean;
  sdCliReady: boolean;
  busy: boolean;
  active: PcSdConvertJob | null;
  latest: PcSdConvertJob | null;
  job: PcSdConvertJob | null;
}

export interface PcSdConvertStartRequest {
  modelId?: string;
  modelRef?: string;
  weightType?: PcSdConvertWeightType | string;
  deleteSource?: boolean;
  overwrite?: boolean;
  tensorTypeRules?: string;
  threads?: number;
}

export function startPcServerSdConvert(
  settings: PcSettings,
  req: PcSdConvertStartRequest
): Promise<{ ok: boolean; id: string; job: PcSdConvertJob }> {
  return pcJson<{ ok: boolean; id: string; job: PcSdConvertJob }>(settings, '/api/sd/convert', {
    method: 'POST',
    body: JSON.stringify(req),
    timeoutMs: 30000,
  });
}

export function fetchPcServerSdConvertStatus(
  settings: PcSettings,
  jobId?: string,
  signal?: AbortSignal
): Promise<PcSdConvertStatusResponse> {
  const qs = jobId ? `?id=${encodeURIComponent(jobId)}` : '';
  return pcJson<PcSdConvertStatusResponse>(settings, `/api/sd/convert/status${qs}`, {
    signal,
    timeoutMs: 12000,
  });
}

export function cancelPcServerSdConvert(
  settings: PcSettings,
  jobId?: string
): Promise<{ ok: boolean; cancelled: boolean; job: PcSdConvertJob | null }> {
  return pcJson<{ ok: boolean; cancelled: boolean; job: PcSdConvertJob | null }>(
    settings,
    '/api/sd/convert/cancel',
    {
      method: 'POST',
      body: JSON.stringify(jobId ? { id: jobId } : {}),
      timeoutMs: 15000,
    }
  );
}

export interface PcModelDownloadJob {
  id: string;
  status: 'queued' | 'downloading' | 'converting' | 'done' | 'error' | 'cancelled';
  fileName: string;
  displayName: string;
  category: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  speedBytesPerSec: number;
  savedModelId: string;
  savedRelativePath: string;
  savedSizeBytes: number;
  autoConvertGguf: boolean;
  convertWeightType: string;
  deleteSourceAfterConvert: boolean;
  convertJobId: string;
  convertError: string | null;
  message: string;
  error: string | null;
  httpStatus?: number;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface PcModelDownloadStatusResponse {
  ok: boolean;
  busy: boolean;
  active: PcModelDownloadJob | null;
  latest: PcModelDownloadJob | null;
  convert: PcSdConvertJob | null;
  sdCliReady: boolean;
}

export interface PcModelDownloadStartRequest {
  url: string;
  fileName: string;
  displayName?: string;
  category?: string;
  authToken?: string;
  authProvider?: 'huggingface' | 'civitai' | '';
  autoConvertGguf?: boolean;
  convertWeightType?: PcSdConvertWeightType | string;
  deleteSourceAfterConvert?: boolean;
}

export function startPcServerModelDownload(
  settings: PcSettings,
  req: PcModelDownloadStartRequest
): Promise<{ ok: boolean; job: PcModelDownloadJob }> {
  return pcJson<{ ok: boolean; job: PcModelDownloadJob }>(settings, '/api/models/download', {
    method: 'POST',
    body: JSON.stringify(req),
    timeoutMs: 30000,
  });
}

export function fetchPcServerModelDownloadStatus(
  settings: PcSettings,
  signal?: AbortSignal
): Promise<PcModelDownloadStatusResponse> {
  return pcJson<PcModelDownloadStatusResponse>(settings, '/api/models/download/status', {
    signal,
    timeoutMs: 12000,
  });
}

export function cancelPcServerModelDownload(
  settings: PcSettings
): Promise<{ ok: boolean; cancelled: boolean; job: PcModelDownloadJob | null }> {
  return pcJson<{ ok: boolean; cancelled: boolean; job: PcModelDownloadJob | null }>(
    settings,
    '/api/models/download/cancel',
    {
      method: 'POST',
      body: '{}',
      timeoutMs: 15000,
    }
  );
}
