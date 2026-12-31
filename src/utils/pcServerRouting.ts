import {
  ensureLocalLlmLoaded as coreEnsureLocalLlmLoaded,
  isLocalOrLanUrl,
  isOnDeviceLocalImageBackend as coreIsOnDeviceLocalImageBackend,
  preloadLocalLlm as corePreloadLocalLlm,
  reloadLocalLlmWithLifecycle as coreReloadLocalLlmWithLifecycle,
  resolveLocalExecutionModelLabel as coreResolveLocalExecutionModelLabel,
  runWithAuxiliaryRouting as coreRunWithAuxiliaryRouting,
  runWithImageBackendLifecycle as coreRunWithImageBackendLifecycle,
  runWithLocalLlmLifecycle as coreRunWithLocalLlmLifecycle,
  sendLocalLlmChat as coreSendLocalLlmChat,
  sendVisionLlmPrompt as coreSendVisionLlmPrompt,
} from '@rona/core-ai';
import {
  cancelSdStudioGeneration as coreCancelSdStudioGeneration,
  generateStudioImage as coreGenerateStudioImage,
  resolveSdStudioSettings,
  testImageBackendConnection as coreTestImageBackendConnection,
  type GenerateImageParams,
  type GenerateImageResult,
  type ImageBackendProbeResult,
} from '@rona/core-image-hub';
import type { EngineSettings, ImageBackendMode, LocalModel, SdModelWorkState } from '../types/studio';
import { isDesktopApp } from './desktopBridgeAdapter.ts';
import { setPendingLocalSdUpscaleHint } from './nativeBridge.ts';
import {
  clampHiresFixDenoise,
  resolveHiresFixSteps,
  resolveHiresFixTargetDimensions,
} from './galleryRemixHelpers.ts';
import {
  cancelMobileNodeWork,
  chatViaMobileNode,
  fetchMobileNodeStatus,
  generateAuxiliaryViaPcServer,
  generateSdViaMobileNode,
} from './mobileNodeClient.ts';
import {
  buildServerLlmSettings,
  cancelActivePcServerImageJob,
  generatePcServerImage,
  hasPcServerConfigured,
  isPcServerImage,
  isPcServerLlm,
  preloadPcServerLlm,
  testPcServerConnection,
} from './pcServerClient.ts';

/**
 * Server 모드(PC 서버) 및 RONA Desktop 양방향 타깃 라우팅 계층입니다.
 * 모바일 Android 온디바이스 실행 경로는 변경하지 않습니다.
 */

type Rest<F extends (...args: never[]) => unknown> = F extends (first: never, ...rest: infer R) => unknown ? R : never;

let lastDesktopServerSettings: Pick<EngineSettings, 'pcServerBaseUrl' | 'pcServerAccessToken'> | null = null;

function isDesktopMobileLlm(settings: Pick<EngineSettings, 'desktopLlmTarget'>): boolean {
  return isDesktopApp() && settings.desktopLlmTarget === 'mobile_node';
}

function isDesktopMobileImage(settings: Pick<EngineSettings, 'desktopImageTarget'>): boolean {
  return isDesktopApp() && settings.desktopImageTarget === 'mobile_node';
}

export function isExternalCloudApiLlm(
  settings: Pick<
    EngineSettings,
    'activeLlmRuntime' | 'llmBaseUrl' | 'pcServerLlmActive' | 'pcServerEnabled' | 'desktopLlmTarget'
  >
): boolean {
  if (settings.activeLlmRuntime !== 'api' || isPcServerLlm(settings)) {
    return false;
  }
  if (settings.desktopLlmTarget === 'cloud_api') {
    return true;
  }
  return (
    settings.desktopLlmTarget !== 'mobile_node' &&
    Boolean(settings.llmBaseUrl?.trim()) &&
    !isLocalOrLanUrl(settings.llmBaseUrl.trim())
  );
}

/**
 * Allows Voice Studio management actions (status, catalog, model install, voice bank)
 * whenever a PC server is configured, independent of external cloud LLM routing.
 * Automatic chat STT/TTS routing isolation remains enforced in unifiedVoiceRouter.
 */
export function canAccessPcVoiceStudio(
  settings: Pick<EngineSettings, 'pcServerBaseUrl' | 'pcServerEnabled'>
): boolean {
  return hasPcServerConfigured(settings);
}

// ───────────── LLM ─────────────

export async function sendLocalLlmChat(
  settings: EngineSettings,
  ...rest: Rest<typeof coreSendLocalLlmChat>
): ReturnType<typeof coreSendLocalLlmChat> {
  if (isExternalCloudApiLlm(settings)) {
    return coreSendLocalLlmChat(settings, ...rest);
  }
  if (isDesktopApp()) {
    lastDesktopServerSettings = {
      pcServerBaseUrl: settings.pcServerBaseUrl,
      pcServerAccessToken: settings.pcServerAccessToken,
    };
    if (settings.desktopAuxiliaryRoute) {
      const [systemInstruction, messages, signal] = rest;
      return generateAuxiliaryViaPcServer(settings, systemInstruction, messages, signal);
    }
    if (isDesktopMobileLlm(settings)) {
      const [systemInstruction, messages, signal, , onStream] = rest;
      return chatViaMobileNode(settings, systemInstruction, messages, signal, onStream);
    }
  }
  const routed = isPcServerLlm(settings) ? buildServerLlmSettings(settings) : settings;
  return coreSendLocalLlmChat(routed, ...rest);
}

export async function sendVisionLlmPrompt(
  settings: EngineSettings,
  ...rest: Rest<typeof coreSendVisionLlmPrompt>
): ReturnType<typeof coreSendVisionLlmPrompt> {
  const routed = isPcServerLlm(settings) ? buildServerLlmSettings(settings) : settings;
  return coreSendVisionLlmPrompt(routed, ...rest);
}

export function resolveLocalExecutionModelLabel(
  settings: Pick<
    EngineSettings,
    | 'activeLlmRuntime'
    | 'llmModelName'
    | 'pcServerLlmActive'
    | 'pcServerLlmModelLabel'
    | 'pcServerLlmModelId'
    | 'desktopLlmTarget'
    | 'mobileNodeLlmModelId'
  >,
  serverModel?: string,
  explicitLocalName?: string
): string {
  if (isDesktopMobileLlm(settings)) {
    return (serverModel || '').trim() || (settings.mobileNodeLlmModelId || '').trim() || '모바일 노드';
  }
  if (isPcServerLlm(settings)) {
    return (
      (serverModel || '').trim() ||
      (settings.pcServerLlmModelLabel || '').trim() ||
      (settings.pcServerLlmModelId || '').trim() ||
      'PC 서버'
    );
  }
  return coreResolveLocalExecutionModelLabel(settings, serverModel, explicitLocalName);
}

export async function ensureLocalLlmLoaded(
  settings: EngineSettings,
  ...rest: Rest<typeof coreEnsureLocalLlmLoaded>
): Promise<void> {
  if (isPcServerLlm(settings) || isDesktopMobileLlm(settings)) return;
  await coreEnsureLocalLlmLoaded(settings, ...rest);
}

export async function preloadActiveLlm(
  settings: EngineSettings,
  models: LocalModel[],
  signal?: AbortSignal
): Promise<boolean> {
  if (isDesktopMobileLlm(settings)) return false;
  if (isPcServerLlm(settings)) {
    if (!hasPcServerConfigured(settings)) return false;
    const res = await preloadPcServerLlm(settings, signal);
    return Boolean(res.ok);
  }
  if (
    settings.activeLlmRuntime === 'llama_native' ||
    settings.activeLlmRuntime === 'litert_native'
  ) {
    return corePreloadLocalLlm(settings, models);
  }
  return false;
}

export async function reloadLocalLlmWithLifecycle(
  settings: EngineSettings,
  models: LocalModel[],
  targetModel: LocalModel
): ReturnType<typeof coreReloadLocalLlmWithLifecycle> {
  return coreReloadLocalLlmWithLifecycle(settings, models, targetModel);
}

export async function runWithLocalLlmLifecycle<T>(
  settings: EngineSettings,
  models: Parameters<typeof coreRunWithLocalLlmLifecycle>[1],
  task: () => Promise<T>,
  options?: Parameters<typeof coreRunWithLocalLlmLifecycle>[3]
): Promise<T> {
  if (isPcServerLlm(settings) || isDesktopMobileLlm(settings)) return task();
  return coreRunWithLocalLlmLifecycle(settings, models, task, options);
}

export function runWithAuxiliaryRouting<T>(
  options: Omit<Parameters<typeof coreRunWithAuxiliaryRouting<T>>[0], 'baseSettings' | 'task'> & {
    baseSettings: EngineSettings;
    task: (
      effectiveSettings: EngineSettings,
      signal: AbortSignal,
      meta: Parameters<Parameters<typeof coreRunWithAuxiliaryRouting<T>>[0]['task']>[2]
    ) => Promise<T>;
  }
): Promise<T> {
  const base = options.baseSettings;
  if (
    isDesktopApp() &&
    base.pcServerBaseUrl &&
    (isPcServerLlm(base) || isDesktopMobileLlm(base))
  ) {
    const auxSettings: EngineSettings = {
      ...base,
      desktopAuxiliaryRoute: true,
    };
    const label =
      base.desktopAuxTarget === 'mobile_node'
        ? '모바일 AI Core / PC CUDA'
        : base.desktopAuxTarget === 'same_as_main'
          ? 'PC 메인 LLM'
          : 'PC CUDA 보조 LLM';
    const ac = new AbortController();
    const outer = options.signal;
    const onAbort = () => ac.abort();
    if (outer) {
      if (outer.aborted) ac.abort();
      else outer.addEventListener('abort', onAbort, { once: true });
    }
    return options
      .task(auxSettings, ac.signal, {
        usedAuxModel: true,
        fallbackUsed: false,
        executionLabel: label,
      })
      .finally(() => {
        outer?.removeEventListener('abort', onAbort);
      });
  }
  const isRemoteApiMain =
    base.activeLlmRuntime === 'api' && !isPcServerLlm(base) && !isDesktopMobileLlm(base);
  if (!isPcServerLlm(base) && !isRemoteApiMain) {
    return coreRunWithAuxiliaryRouting<T>({
      ...options,
      task: (eff, sig, meta) => options.task(eff as EngineSettings, sig, meta),
    });
  }
  // Server 모드 또는 외부 원격 API 모드에서는 로컬 엔진을 깨우지 않고 현재 활성 메인 모델(main)로 실행합니다.
  const prev = base.auxiliaryModelRouting;
  const cleanedBase: EngineSettings = {
    ...base,
    desktopAuxiliaryRoute: false,
    auxiliaryModelRouting: {
      autoRamGuard: false,
      ramThresholdGB: 3.5,
      auxIdleUnloadSec: 0,
      allowAiCoreCoexistWhenRamHigh: true,
      ...prev,
      ltm: { engine: 'main' },
      scenePrompt: { engine: 'main' },
      utility: { engine: 'main' },
    },
  };
  return coreRunWithAuxiliaryRouting({
    ...options,
    baseSettings: cleanedBase,
  });
};

// ───────────── 이미지 ─────────────

export function isOnDeviceLocalImageBackend(settings: EngineSettings): boolean {
  if (isPcServerImage(settings) || isDesktopMobileImage(settings)) return false;
  return coreIsOnDeviceLocalImageBackend(settings);
}

export function runWithImageBackendLifecycle<T>(
  settings: EngineSettings,
  task: () => Promise<T>,
  options?: Parameters<typeof coreRunWithImageBackendLifecycle>[2]
): Promise<T> {
  if (isPcServerImage(settings) || isDesktopMobileImage(settings)) return task();
  return coreRunWithImageBackendLifecycle(settings, task, options);
}

const INVALID_DIFFUSION_NON_UPSCALER_RE =
  /^(?:diffusion_pytorch_model|pytorch_model|model|unet|vae|ae|taesd|clip[_-]?[lg]?|t5[_-]?xxl|lora|adapter_model)(?:[._-].*)?$/i;

export function sanitizeHiresUpscalerModelStem(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^(none|null|off|disabled|default|esrgan|model|lanczos|nearest|bilinear|bicubic|latent(\s*\(.*\))?)$/i.test(trimmed)) {
    return '';
  }
  const base = trimmed.split(/[\\/]/).pop() || '';
  const stem = base.replace(/\.(pth|safetensors|gguf|ckpt|pt|bin|sft)$/i, '').trim();
  if (!stem || /[\\/]/.test(stem) || /\.[a-z0-9]{2,12}$/i.test(stem)) return '';
  if (INVALID_DIFFUSION_NON_UPSCALER_RE.test(stem)) return '';
  return stem;
}

export interface ResolvedLanaPrefixPreset {
  prefix: string;
  negativePrefix: string;
  suffix: string;
  negative: string;
}

function splitPromptTagTokens(raw?: string | null): string[] {
  if (!raw) return [];
  return String(raw)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Deduplicating comma-tag combiner: [prefix, body, suffix].
 * Preserves order while preventing duplicate tags if caller already merged prefix.
 */
export function composePromptWithLanaPreset(
  rawPrompt: string,
  preset?: { prefix?: string; suffix?: string } | null
): string {
  const seen = new Set<string>();
  const ordered: string[] = [];
  const appendTokens = (chunk?: string) => {
    for (const tok of splitPromptTagTokens(chunk)) {
      const key = tok.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      ordered.push(tok);
    }
  };
  appendTokens(preset?.prefix);
  appendTokens(rawPrompt);
  appendTokens(preset?.suffix);
  return ordered.join(', ');
}

/**
 * Resolves the currently active Lana prefix/suffix/negative preset from EngineSettings,
 * seamlessly falling back to per-model saved state (`sdPerModelSettings`) and `imgPromptPrefixPresets`
 * so Lana direct generation, Asset Studio, and Chat scene generation always stay in sync.
 */
export function normalizeSdPerModelKey(isServer: boolean, modelId?: string | null): string {
  const clean = (modelId || '').trim();
  if (isServer) {
    if (!clean) return 'server:__default__';
    return clean.startsWith('server:') ? clean : `server:${clean}`;
  }
  if (!clean) return 'local:__default__';
  if (clean.startsWith('local:') || clean.startsWith('server:')) return clean;
  return `local:${clean}`;
}

export function resolveActiveLanaPrefixPreset(
  settings: EngineSettings
): ResolvedLanaPrefixPreset {
  const studio = resolveSdStudioSettings(settings.sdStudio);
  const perModel = studio.sdPerModelSettings || {};
  const isServer = isPcServerImage(settings);
  const candidateKeys: string[] = [];
  if (isServer) {
    if (settings.pcServerSdModelId) candidateKeys.push(normalizeSdPerModelKey(true, settings.pcServerSdModelId));
    candidateKeys.push('server:__default__');
  } else {
    if (studio.selectedModelId) {
      candidateKeys.push(normalizeSdPerModelKey(false, studio.selectedModelId));
      candidateKeys.push(studio.selectedModelId);
    }
    candidateKeys.push('local:__default__');
  }

  let matchedWork: SdModelWorkState | undefined;
  for (const key of candidateKeys) {
    if (perModel[key]) {
      matchedWork = perModel[key] as SdModelWorkState;
      break;
    }
  }

  let prefix = (settings.imgPromptPrefix || '').trim();
  if (!prefix && matchedWork?.promptPrefixText?.trim()) {
    prefix = matchedWork.promptPrefixText.trim();
  }
  if (!prefix && matchedWork?.promptPrefixId && matchedWork.promptPrefixId !== 'none') {
    const presetItem = (settings.imgPromptPrefixPresets || []).find(
      (p) => p.id === matchedWork!.promptPrefixId
    );
    if (presetItem?.prefix?.trim()) {
      prefix = presetItem.prefix.trim();
    }
  }

  let negativePrefix = (settings.imgNegativePromptPrefix || '').trim();
  if (!negativePrefix && matchedWork?.promptNegativePrefixText?.trim()) {
    negativePrefix = matchedWork.promptNegativePrefixText.trim();
  }
  if (!negativePrefix && matchedWork?.promptPrefixId && matchedWork.promptPrefixId !== 'none') {
    const presetItem = (settings.imgPromptPrefixPresets || []).find(
      (p) => p.id === matchedWork!.promptPrefixId
    );
    if (presetItem?.negativePrefix?.trim()) {
      negativePrefix = presetItem.negativePrefix.trim();
    }
  }

  const suffix = (settings.imgPromptSuffix || '').trim();
  const negative = (settings.imgNegativePrompt || '').trim();
  return { prefix, negativePrefix, suffix, negative };
}

/**
 * Applies the active Lana prefix/negativePrefix/suffix/negative preset once at the central image execution boundary
 * so EVERY backend (on-device SD, PC server, Mobile Node, Forge, ComfyUI, NovelAI, OpenRouter, custom APIs)
 * receives the identical assembled prompt without drops or double-prepending.
 */
export function applyLanaPrefixPresetToRequest(
  settings: EngineSettings,
  params: GenerateImageParams
): { settings: EngineSettings; params: GenerateImageParams } {
  const active = resolveActiveLanaPrefixPreset(settings);
  const rawPrompt = (params.prompt || '').trim();
  const hasPresetTags = Boolean(active.prefix || active.suffix);
  const shouldApplyPrefix = !params.promptOnly && hasPresetTags;
  const shouldAppendSuffixOnly = Boolean(params.promptOnly && active.suffix);

  const finalPrompt = shouldApplyPrefix
    ? composePromptWithLanaPreset(rawPrompt, active)
    : shouldAppendSuffixOnly
      ? composePromptWithLanaPreset(rawPrompt, { suffix: active.suffix })
      : rawPrompt;

  const rawNegative = (params.negativePrompt ?? '').trim() || active.negative;
  const finalNegative = active.negativePrefix
    ? composePromptWithLanaPreset(rawNegative, { prefix: active.negativePrefix })
    : rawNegative;

  return {
    settings: {
      ...settings,
      // Clear prefix/negativePrefix/suffix on the execution clone once merged so downstream sd/pc_server
      // backends never double-prepend while still sending the exact final prompt.
      imgPromptPrefix: '',
      imgNegativePromptPrefix: '',
      imgPromptSuffix: '',
      imgNegativePrompt: finalNegative,
    },
    params: {
      ...params,
      prompt: finalPrompt,
      negativePrompt: finalNegative,
      promptOnly: true,
    },
  };
}

export function prepareLocalSdExecutionSettings(settings: EngineSettings): EngineSettings {
  if (settings.imageBackend !== 'sd') return settings;
  const resolvedPreset = resolveActiveLanaPrefixPreset(settings);
  const studio = resolveSdStudioSettings(settings.sdStudio);
  const hiresEnabled = studio.hiresFix?.enabled === 'on';
  const nextHiresFix = hiresEnabled
    ? (() => {
        const targetDims = resolveHiresFixTargetDimensions(
          settings.imgWidth,
          settings.imgHeight,
          studio.hiresFix?.scale
        );
        const rawMode = (studio.hiresFix?.upscaler || '').trim();
        const cleanModelStem = sanitizeHiresUpscalerModelStem(studio.hiresFix?.upscalerModel);
        const wantsEsrgan = /^(esrgan|model)$/i.test(rawMode);
        const safeUpscaler = wantsEsrgan
          ? cleanModelStem
            ? 'esrgan'
            : 'Latent (bicubic antialiased)'
          : rawMode &&
              rawMode.toLowerCase() !== 'default' &&
              !/^(none|null|off|disabled)$/i.test(rawMode)
            ? /^(lanczos|nearest|latent(\s*\(.*\))?)$/i.test(rawMode)
              ? rawMode
              : sanitizeHiresUpscalerModelStem(rawMode) || 'Latent (bicubic antialiased)'
            : 'Latent (bicubic antialiased)';
        return {
          ...studio.hiresFix,
          enabled: 'on' as const,
          upscaler: safeUpscaler,
          upscalerModel: cleanModelStem,
          scale: targetDims.scale,
          width:
            typeof studio.hiresFix?.width === 'number' &&
            Number.isFinite(studio.hiresFix.width) &&
            studio.hiresFix.width > 0
              ? Math.round(studio.hiresFix.width)
              : targetDims.width,
          height:
            typeof studio.hiresFix?.height === 'number' &&
            Number.isFinite(studio.hiresFix.height) &&
            studio.hiresFix.height > 0
              ? Math.round(studio.hiresFix.height)
              : targetDims.height,
          denoisingStrength: clampHiresFixDenoise(studio.hiresFix?.denoisingStrength),
          steps: resolveHiresFixSteps(studio.hiresFix?.steps, settings.imgSteps),
        };
      })()
    : {
        ...studio.hiresFix,
        enabled: 'off' as const,
        upscaler: 'Latent (bicubic antialiased)',
        upscalerModel: '',
      };
  return {
    ...settings,
    imgPromptPrefix: settings.imgPromptPrefix || resolvedPreset.prefix,
    imgPromptSuffix: settings.imgPromptSuffix || resolvedPreset.suffix,
    sdStudio: {
      ...studio,
      // Prevent @rona/core-image-hub resolveEffectiveSdSettingsForModel from clobbering
      // explicit per-call imgWidth/imgHeight/imgSteps/imgSeed/hiresFix/autoUpscale overrides.
      sdPerModelSettings: {},
      generationOptions: {
        ...studio.generationOptions,
        batchCount: 1,
      },
      hiresFix: nextHiresFix,
    },
  };
}

export function generateStudioImage(settings: EngineSettings, params: GenerateImageParams): Promise<GenerateImageResult> {
  const prepared = applyLanaPrefixPresetToRequest(settings, params);
  if (isDesktopMobileImage(prepared.settings)) {
    lastDesktopServerSettings = {
      pcServerBaseUrl: prepared.settings.pcServerBaseUrl,
      pcServerAccessToken: prepared.settings.pcServerAccessToken,
    };
    return generateSdViaMobileNode(prepared.settings, prepared.params);
  }
  if (
    isPcServerImage(prepared.settings) ||
    (isDesktopApp() && prepared.settings.imageBackend === 'sd')
  ) {
    return generatePcServerImage(prepared.settings, prepared.params);
  }
  const localSettings = prepareLocalSdExecutionSettings(prepared.settings);
  const hr = localSettings.sdStudio?.hiresFix;
  const hiresFixEnabled = hr?.enabled === 'on';
  const upscaleRequested = Boolean(localSettings.sdStudio?.autoUpscale);
  const rawHiresMode = (hr?.upscaler || '').trim();
  const rawUpscalerModel = (hr?.upscalerModel || '').trim();
  const upscalerModel = upscaleRequested
    ? rawUpscalerModel
    : hiresFixEnabled
      ? (/^(esrgan|model)$/i.test(rawHiresMode) ? rawUpscalerModel : rawHiresMode)
      : '';
  setPendingLocalSdUpscaleHint({
    hiresFixEnabled,
    upscaleRequested,
    upscalerModel,
  });
  return coreGenerateStudioImage(localSettings, prepared.params).finally(() => {
    setPendingLocalSdUpscaleHint(null);
  });
}

export async function testImageBackendConnection(
  settings: EngineSettings,
  overrideBackend?: ImageBackendMode | 'server'
): Promise<ImageBackendProbeResult> {
  if (overrideBackend === undefined && isDesktopMobileImage(settings)) {
    const t0 = performance.now();
    try {
      const st = await fetchMobileNodeStatus(settings);
      return {
        ok: Boolean(st.ping?.reachable),
        latencyMs: st.ping?.latencyMs ?? Math.round(performance.now() - t0),
        message: st.ping?.reachable
          ? `${st.ping.deviceName || '모바일 노드'} 연결됨 (${st.ping.latencyMs}ms)`
          : st.ping?.error || '모바일 노드에 연결할 수 없습니다.',
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - t0),
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }
  if (overrideBackend === 'server' || (overrideBackend === undefined && isPcServerImage(settings))) {
    const res = await testPcServerConnection(settings);
    return { ok: res.ok, latencyMs: res.latencyMs, message: res.message, models: res.models };
  }
  return coreTestImageBackendConnection(settings, overrideBackend);
}

export function cancelSdStudioGeneration(): void {
  cancelActivePcServerImageJob();
  if (isDesktopApp() && lastDesktopServerSettings?.pcServerBaseUrl) {
    void cancelMobileNodeWork(lastDesktopServerSettings);
  }
  coreCancelSdStudioGeneration();
}
