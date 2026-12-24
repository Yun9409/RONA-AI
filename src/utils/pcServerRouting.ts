import {
  cancelLocalLlmIdleUnload,
  ensureLocalLlmLoaded as coreEnsureLocalLlmLoaded,
  getActiveLlamaRuntimeInfo,
  isMmprojModelFile,
  isOnDeviceLocalImageBackend as coreIsOnDeviceLocalImageBackend,
  reloadLocalLlmWithLifecycle as coreReloadLocalLlmWithLifecycle,
  resolveLocalExecutionModelLabel as coreResolveLocalExecutionModelLabel,
  resolveMmprojPathForModel,
  runWithAuxiliaryRouting as coreRunWithAuxiliaryRouting,
  runWithImageBackendLifecycle as coreRunWithImageBackendLifecycle,
  runWithLocalLlmLifecycle as coreRunWithLocalLlmLifecycle,
  scheduleLocalLlmIdleUnload,
  sendLocalLlmChat as coreSendLocalLlmChat,
  sendVisionLlmPrompt as coreSendVisionLlmPrompt,
  syncActiveLlamaRuntimeFromStatus,
  syncActiveLiteRtRuntimeFromStatus,
} from '@rona/core-ai';
import {
  cancelSdStudioGeneration as coreCancelSdStudioGeneration,
  generateStudioImage as coreGenerateStudioImage,
  isExcludedImageModelPath,
  resolveSdStudioSettings,
  testImageBackendConnection as coreTestImageBackendConnection,
  type GenerateImageParams,
  type GenerateImageResult,
  type ImageBackendProbeResult,
} from '@rona/core-image-hub';
import type { EngineSettings, ImageBackendMode, LocalModel } from '../types/studio';
import { isDesktopApp } from './desktopBridgeAdapter';
import {
  clampHiresFixDenoise,
  resolveHiresFixSteps,
  resolveHiresFixTargetDimensions,
} from './galleryRemixHelpers';
import {
  buildStartLlamaParams,
  getLocalLlmAuthPort,
  isNativeAndroidApp,
  KoraOnDevice,
  setLocalLlmAuthToken,
  type StartLlamaResult,
} from './nativeBridge';
import {
  cancelMobileNodeWork,
  chatViaMobileNode,
  fetchMobileNodeStatus,
  generateAuxiliaryViaPcServer,
  generateSdViaMobileNode,
} from './mobileNodeClient';
import {
  buildServerLlmSettings,
  cancelActivePcServerImageJob,
  generatePcServerImage,
  isPcServerImage,
  isPcServerLlm,
  testPcServerConnection,
} from './pcServerClient';

/**
 * Server 모드(PC 서버) 및 RONA Desktop 양방향 타깃 라우팅 계층입니다.
 * 모바일 Android 온디바이스 실행 경로는 변경하지 않습니다.
 */

type Rest<F extends (...args: never[]) => unknown> = F extends (first: never, ...rest: infer R) => unknown ? R : never;

let lastDesktopServerSettings: Pick<EngineSettings, 'pcServerBaseUrl' | 'pcServerAccessToken'> | null = null;
let activeExternalBmoeRoute: { baseUrl: string; apiKey: string } | null = null;
let activeEmbeddedLocalRoute: {
  baseUrl: string;
  port: number;
  engineKind: 'llama' | 'bmoe' | 'bmoe_external' | '';
  modelName: string;
} | null = null;

function parsePortFromUrl(rawUrl?: string): number | undefined {
  if (!rawUrl) return undefined;
  try {
    const p = Number(new URL(rawUrl).port);
    return Number.isFinite(p) && p > 0 ? Math.trunc(p) : undefined;
  } catch {
    return undefined;
  }
}

function normalizePathForCompare(p?: string): string {
  return (p || '').trim().replace(/\\/g, '/').replace(/\/+/g, '/');
}

function buildEngineRoutingSignature(settings: EngineSettings): string {
  return [
    settings.localLlmEngine || 'llama.cpp',
    (settings.bmoeServerUrl || 'http://127.0.0.1:8765').trim(),
    settings.bmoeCacheMb ?? 0,
    settings.bmoePrefillDevice || 'auto',
    settings.bmoeThreads ?? 0,
    settings.bmoeDenseWeights || 'anon',
    settings.bmoeDropColdExperts ?? 0,
    Boolean(settings.llamaSpecMtpEnabled),
    (settings.llamaSpecMtpModelPath || '').trim(),
    settings.llamaSpecMtpDraftMax ?? 2,
  ].join('|');
}

function resolveNativeLocalLlmSettings(settings: EngineSettings): EngineSettings {
  if (settings.activeLlmRuntime !== 'llama_native' || !isNativeAndroidApp()) {
    return settings;
  }
  if (settings.localLlmEngine === 'bmoe' && activeExternalBmoeRoute?.baseUrl) {
    return {
      ...settings,
      activeLlmRuntime: 'api',
      pcServerLlmActive: false,
      llmBaseUrl: activeExternalBmoeRoute.baseUrl,
      llmAccessToken: activeExternalBmoeRoute.apiKey || settings.bmoeApiKey || '',
      llmModelName:
        activeEmbeddedLocalRoute?.modelName ||
        getActiveLlamaRuntimeInfo()?.modelName ||
        settings.llmModelName ||
        'local',
    };
  }
  const boundBaseUrl = activeEmbeddedLocalRoute?.baseUrl || '';
  const boundPort = activeEmbeddedLocalRoute?.port || getLocalLlmAuthPort() || 8080;
  const needExplicitLoopbackRoute =
    settings.localLlmEngine === 'bmoe' ||
    activeEmbeddedLocalRoute?.engineKind === 'bmoe' ||
    boundPort !== 8080;
  if (needExplicitLoopbackRoute) {
    const targetUrl = boundBaseUrl || `http://127.0.0.1:${boundPort}/v1`;
    const modelLabel =
      (activeEmbeddedLocalRoute?.modelName || getActiveLlamaRuntimeInfo()?.modelName || '')
        .replace(/\.gguf$/i, '')
        .trim() ||
      settings.llmModelName ||
      'local';
    return {
      ...settings,
      activeLlmRuntime: 'api',
      pcServerLlmActive: false,
      llmBaseUrl: targetUrl,
      llmAccessToken: '',
      llmModelName: modelLabel,
    };
  }
  return settings;
}

async function ensureActiveLocalRouteSynced(settings: EngineSettings): Promise<void> {
  if (settings.activeLlmRuntime !== 'llama_native' || !isNativeAndroidApp()) return;
  if (activeExternalBmoeRoute?.baseUrl || activeEmbeddedLocalRoute?.baseUrl) return;
  const st = await KoraOnDevice.getEngineStatus({ light: true }).catch(() => null);
  if (!st || !st.llamaRunning) return;
  const rawUrl = (st.bmoeExternalActive && st.bmoeBaseUrl) || st.llamaBaseUrl || st.bmoeBaseUrl || '';
  const port = parsePortFromUrl(rawUrl) || 8080;
  setLocalLlmAuthToken(st.localApiToken, port);
  syncActiveLlamaRuntimeFromStatus(st);
  if (st.bmoeExternalActive && st.bmoeBaseUrl) {
    activeExternalBmoeRoute = {
      baseUrl: st.bmoeBaseUrl,
      apiKey: (settings.bmoeApiKey || '').trim(),
    };
  }
  if (rawUrl) {
    activeEmbeddedLocalRoute = {
      baseUrl: rawUrl,
      port,
      engineKind: st.llamaEngineKind || (st.bmoeRunning ? 'bmoe' : 'llama'),
      modelName: st.llamaLoadedModel || '',
    };
  }
}

function isDesktopMobileLlm(settings: Pick<EngineSettings, 'desktopLlmTarget'>): boolean {
  return isDesktopApp() && settings.desktopLlmTarget === 'mobile_node';
}

function isDesktopMobileImage(settings: Pick<EngineSettings, 'desktopImageTarget'>): boolean {
  return isDesktopApp() && settings.desktopImageTarget === 'mobile_node';
}

// ───────────── LLM ─────────────

export async function sendLocalLlmChat(
  settings: EngineSettings,
  ...rest: Rest<typeof coreSendLocalLlmChat>
): ReturnType<typeof coreSendLocalLlmChat> {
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
  if (!isPcServerLlm(settings)) {
    await ensureActiveLocalRouteSynced(settings);
  }
  const routed = isPcServerLlm(settings)
    ? buildServerLlmSettings(settings)
    : resolveNativeLocalLlmSettings(settings);
  return coreSendLocalLlmChat(routed, ...rest);
}

export async function sendVisionLlmPrompt(
  settings: EngineSettings,
  ...rest: Rest<typeof coreSendVisionLlmPrompt>
): ReturnType<typeof coreSendVisionLlmPrompt> {
  if (!isPcServerLlm(settings)) {
    await ensureActiveLocalRouteSynced(settings);
  }
  const routed = isPcServerLlm(settings)
    ? buildServerLlmSettings(settings)
    : resolveNativeLocalLlmSettings(settings);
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

let lastAppliedEngineSignature = '';
let bmoeBootInFlight: Promise<void> | null = null;

function resolveTargetGgufModel(settings: EngineSettings, models: LocalModel[]): LocalModel | null {
  const ggufModels = models.filter(
    (m) =>
      m.category === 'llm' &&
      Boolean(m.filePath) &&
      !isExcludedImageModelPath(m.filePath) &&
      !isMmprojModelFile(m.fileName) &&
      ((m.format || '').toUpperCase() === 'GGUF' || /\.gguf$/i.test(m.fileName))
  );
  return (
    ggufModels.find((m) => m.id === settings.activeLocalModelId) ||
    ggufModels[0] ||
    null
  );
}

function pickLatestBmoeBootLine(recentLogs?: string, planSummary?: string): string {
  const lines = (recentLogs || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (line.length > 0) {
      return line.length > 96 ? `${line.slice(0, 93)}...` : line;
    }
  }
  const summary = (planSummary || '').trim();
  if (summary) {
    return summary.length > 96 ? `${summary.slice(0, 93)}...` : summary;
  }
  return '';
}

async function ensureBmoeLoadedWithLiveStatus(
  settings: EngineSettings,
  models: LocalModel[],
  onStatus?: (msg: string) => void,
  options?: {
    requireVision?: boolean;
    explicitMmprojModelId?: string;
    isAuxiliary?: boolean;
  }
): Promise<void> {
  if (bmoeBootInFlight) {
    await bmoeBootInFlight;
  }
  const target = resolveTargetGgufModel(settings, models);
  if (!target?.filePath) {
    throw new Error(
      '선택된 로컬 GGUF 모델 파일이 없습니다. [설정 → 모델 · API]에서 .gguf 모델을 선택해 주세요.'
    );
  }
  const desiredMmprojPath = resolveMmprojPathForModel(settings, models, target, options);
  if (options?.requireVision && !desiredMmprojPath) {
    throw new Error(
      '비전(이미지) 인식에 필요한 프로젝터(mmproj-*.gguf) 파일이 없습니다. [설정 → 모델 · API]에서 mmproj .gguf 파일을 추가해 주세요.'
    );
  }
  const engineSig = buildEngineRoutingSignature(settings);
  const st = await KoraOnDevice.getEngineStatus({ light: true }).catch(() => null);
  const bmoeRunningNow = Boolean(
    st?.bmoeRunning ||
      (st?.llamaRunning &&
        (st.llamaEngineKind === 'bmoe' || st.llamaEngineKind === 'bmoe_external'))
  );
  const sameModel =
    Boolean(st?.bmoeExternalActive) ||
    (Boolean(st?.llamaLoadedPath) &&
      normalizePathForCompare(st?.llamaLoadedPath) === normalizePathForCompare(target.filePath));
  const mmprojOk = !desiredMmprojPath || normalizePathForCompare(st?.llamaLoadedMmprojPath) === normalizePathForCompare(desiredMmprojPath);
  const sigUnchanged = !lastAppliedEngineSignature || lastAppliedEngineSignature === engineSig;

  if (bmoeRunningNow && sameModel && mmprojOk && sigUnchanged && st) {
    const baseUrl = (st.bmoeExternalActive && st.bmoeBaseUrl) || st.bmoeBaseUrl || st.llamaBaseUrl || 'http://127.0.0.1:8080/v1';
    const boundPort = parsePortFromUrl(baseUrl) || 8080;
    setLocalLlmAuthToken(st.localApiToken, boundPort);
    syncActiveLlamaRuntimeFromStatus(st);
    activeExternalBmoeRoute =
      st.bmoeExternalActive && st.bmoeBaseUrl
        ? { baseUrl: st.bmoeBaseUrl, apiKey: (settings.bmoeApiKey || '').trim() }
        : null;
    activeEmbeddedLocalRoute = {
      baseUrl,
      port: boundPort,
      engineKind: st.llamaEngineKind || 'bmoe',
      modelName: st.llamaLoadedModel || target.fileName,
    };
    lastAppliedEngineSignature = engineSig;
    return;
  }

  const runBoot = (async () => {
    activeExternalBmoeRoute = null;
    activeEmbeddedLocalRoute = null;
    if (st?.llamaRunning || st?.liteRtLoaded || st?.sdRunning || st?.aiCoreLoaded) {
      onStatus?.('기존 로컬 엔진 메모리 해제 중...');
      try {
        await KoraOnDevice.unloadAllLocalEngines();
      } catch {
        if (st?.llamaRunning) await KoraOnDevice.stopLlamaServer().catch(() => {});
        if (st?.liteRtLoaded) await KoraOnDevice.unloadLiteRtModel().catch(() => {});
      }
    }

    onStatus?.(`BigMoeOnEdge 로드 중: ${target.fileName}`);
    let pollTimer: number | null = null;
    if (onStatus && typeof window !== 'undefined' && typeof KoraOnDevice.getBmoeDiagnostics === 'function') {
      let lastEmitted = '';
      pollTimer = window.setInterval(() => {
        void KoraOnDevice.getBmoeDiagnostics?.({ modelPath: target.filePath })
          .then((diag) => {
            const line = pickLatestBmoeBootLine(diag?.recentLogs, diag?.planSummary);
            if (line && line !== lastEmitted) {
              lastEmitted = line;
              onStatus(`BigMoeOnEdge · ${line}`);
            }
          })
          .catch(() => undefined);
      }, 650);
    }

    try {
      const startRes = await KoraOnDevice.startLlamaServer(
        buildStartLlamaParams(target.filePath!, settings, {
          mmprojPath: desiredMmprojPath,
        })
      );
      const boundPort = startRes?.port || parsePortFromUrl(startRes?.baseUrl) || 8080;
      const baseUrl = startRes?.baseUrl || `http://127.0.0.1:${boundPort}/v1`;
      setLocalLlmAuthToken(startRes?.localApiToken, boundPort);
      activeEmbeddedLocalRoute = {
        baseUrl,
        port: boundPort,
        engineKind: startRes?.engineKind || 'bmoe',
        modelName: startRes?.modelName || target.fileName,
      };
      activeExternalBmoeRoute = null;
      lastAppliedEngineSignature = engineSig;
      const fresh = await KoraOnDevice.getEngineStatus({ light: true }).catch(() => null);
      if (fresh) {
        syncActiveLiteRtRuntimeFromStatus(fresh);
        syncActiveLlamaRuntimeFromStatus(fresh);
        if (fresh.bmoeExternalActive && fresh.bmoeBaseUrl) {
          activeExternalBmoeRoute = {
            baseUrl: fresh.bmoeBaseUrl,
            apiKey: (settings.bmoeApiKey || '').trim(),
          };
        }
      }
    } finally {
      if (pollTimer !== null && typeof window !== 'undefined') {
        window.clearInterval(pollTimer);
      }
    }
  })();

  bmoeBootInFlight = runBoot;
  try {
    await runBoot;
  } finally {
    if (bmoeBootInFlight === runBoot) {
      bmoeBootInFlight = null;
    }
  }
}

export async function ensureLocalLlmLoaded(
  settings: EngineSettings,
  ...rest: Rest<typeof coreEnsureLocalLlmLoaded>
): Promise<void> {
  if (isPcServerLlm(settings) || isDesktopMobileLlm(settings)) return;
  if (
    isNativeAndroidApp() &&
    settings.activeLlmRuntime === 'llama_native' &&
    settings.localLlmEngine === 'bmoe'
  ) {
    const [models, onStatus, options] = rest;
    await ensureBmoeLoadedWithLiveStatus(settings, models, onStatus, options);
    return;
  }

  const engineSig = buildEngineRoutingSignature(settings);
  if (lastAppliedEngineSignature && lastAppliedEngineSignature !== engineSig) {
    activeExternalBmoeRoute = null;
    activeEmbeddedLocalRoute = null;
    await KoraOnDevice.stopLlamaServer().catch(() => {});
  }
  await coreEnsureLocalLlmLoaded(settings, ...rest);
  lastAppliedEngineSignature = engineSig;
  if (isNativeAndroidApp() && settings.activeLlmRuntime === 'llama_native') {
    const st = await KoraOnDevice.getEngineStatus({ light: true }).catch(() => null);
    if (st?.llamaRunning) {
      const rawUrl = (st.bmoeExternalActive && st.bmoeBaseUrl) || st.llamaBaseUrl || 'http://127.0.0.1:8080/v1';
      const port = parsePortFromUrl(rawUrl) || 8080;
      setLocalLlmAuthToken(st.localApiToken, port);
      activeEmbeddedLocalRoute = {
        baseUrl: rawUrl,
        port,
        engineKind: st.llamaEngineKind || 'llama',
        modelName: st.llamaLoadedModel || '',
      };
    } else {
      activeEmbeddedLocalRoute = null;
    }
    activeExternalBmoeRoute = null;
  } else {
    activeExternalBmoeRoute = null;
    activeEmbeddedLocalRoute = null;
  }
}

export async function reloadLocalLlmWithLifecycle(
  settings: EngineSettings,
  models: LocalModel[],
  targetModel: LocalModel
): ReturnType<typeof coreReloadLocalLlmWithLifecycle> {
  activeExternalBmoeRoute = null;
  activeEmbeddedLocalRoute = null;
  const result = await coreReloadLocalLlmWithLifecycle(settings, models, targetModel);
  lastAppliedEngineSignature = buildEngineRoutingSignature(settings);
  if (result.engine === 'llama') {
    const res = result.res as StartLlamaResult;
    const boundPort = res?.port || parsePortFromUrl(res?.baseUrl) || 8080;
    const baseUrl = res?.baseUrl || `http://127.0.0.1:${boundPort}/v1`;
    setLocalLlmAuthToken(res?.localApiToken, boundPort);
    activeEmbeddedLocalRoute = {
      baseUrl,
      port: boundPort,
      engineKind: res?.engineKind || (settings.localLlmEngine === 'bmoe' ? 'bmoe' : 'llama'),
      modelName: res?.modelName || targetModel.fileName,
    };
  }
  return result;
}

export async function runWithLocalLlmLifecycle<T>(
  settings: EngineSettings,
  models: Parameters<typeof coreRunWithLocalLlmLifecycle>[1],
  task: () => Promise<T>,
  options?: Parameters<typeof coreRunWithLocalLlmLifecycle>[3]
): Promise<T> {
  if (isPcServerLlm(settings) || isDesktopMobileLlm(settings)) return task();
  if (
    isNativeAndroidApp() &&
    settings.activeLlmRuntime === 'llama_native' &&
    settings.localLlmEngine === 'bmoe'
  ) {
    cancelLocalLlmIdleUnload();
    try {
      await ensureBmoeLoadedWithLiveStatus(settings, models, options?.onStatus, {
        requireVision: options?.requireVision,
        explicitMmprojModelId: options?.explicitMmprojModelId,
      });
      return await task();
    } finally {
      const idleSec =
        typeof settings.llmIdleUnloadSec === 'number' ? settings.llmIdleUnloadSec : 60;
      scheduleLocalLlmIdleUnload(idleSec);
    }
  }
  return coreRunWithLocalLlmLifecycle(settings, models, task, options);
}

export const runWithAuxiliaryRouting: typeof coreRunWithAuxiliaryRouting = (options) => {
  const base = options.baseSettings as EngineSettings;
  if (isDesktopApp() && base.pcServerBaseUrl) {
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
  if (!isPcServerLlm(base)) return coreRunWithAuxiliaryRouting(options);
  // Server 모드에서는 보조 작업도 항상 같은 서버 모델(main)로 실행합니다.
  const prev = base.auxiliaryModelRouting;
  return coreRunWithAuxiliaryRouting({
    ...options,
    baseSettings: {
      ...base,
      auxiliaryModelRouting: {
        autoRamGuard: false,
        ramThresholdGB: 3.5,
        auxIdleUnloadSec: 0,
        allowAiCoreCoexistWhenRamHigh: true,
        ...(prev || {}),
        ltm: { engine: 'main' },
        scenePrompt: { engine: 'main' },
        utility: { engine: 'main' },
      },
    },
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

export function prepareLocalSdExecutionSettings(settings: EngineSettings): EngineSettings {
  if (settings.imageBackend !== 'sd') return settings;
  const studio = resolveSdStudioSettings(settings.sdStudio);
  const hiresEnabled = studio.hiresFix?.enabled === 'on';
  const nextHiresFix = hiresEnabled
    ? (() => {
        const targetDims = resolveHiresFixTargetDimensions(
          settings.imgWidth,
          settings.imgHeight,
          studio.hiresFix?.scale
        );
        return {
          ...studio.hiresFix,
          enabled: 'on' as const,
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
      };
  return {
    ...settings,
    sdStudio: {
      ...studio,
      // Prevent @rona/core-image-hub resolveEffectiveSdSettingsForModel from clobbering
      // explicit per-call imgWidth/imgHeight/imgSteps/imgSeed/hiresFix/autoUpscale overrides.
      sdPerModelSettings: {},
      hiresFix: nextHiresFix,
    },
  };
}

export function generateStudioImage(settings: EngineSettings, params: GenerateImageParams): Promise<GenerateImageResult> {
  if (isDesktopMobileImage(settings)) {
    lastDesktopServerSettings = {
      pcServerBaseUrl: settings.pcServerBaseUrl,
      pcServerAccessToken: settings.pcServerAccessToken,
    };
    return generateSdViaMobileNode(settings, params);
  }
  if (isPcServerImage(settings)) return generatePcServerImage(settings, params);
  return coreGenerateStudioImage(prepareLocalSdExecutionSettings(settings), params);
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
