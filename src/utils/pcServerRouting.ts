import {
  ensureLocalLlmLoaded as coreEnsureLocalLlmLoaded,
  isOnDeviceLocalImageBackend as coreIsOnDeviceLocalImageBackend,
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
import type { EngineSettings, ImageBackendMode } from '../types/studio';
import { isDesktopApp } from './desktopBridgeAdapter';
import {
  clampHiresFixDenoise,
  resolveHiresFixSteps,
  resolveHiresFixTargetDimensions,
} from './galleryRemixHelpers';
import { KoraOnDevice } from './nativeBridge';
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

function resolveExternalBmoeSettings(settings: EngineSettings): EngineSettings {
  if (
    settings.activeLlmRuntime === 'llama_native' &&
    settings.localLlmEngine === 'bmoe' &&
    activeExternalBmoeRoute?.baseUrl
  ) {
    return {
      ...settings,
      activeLlmRuntime: 'api',
      pcServerLlmActive: false,
      llmBaseUrl: activeExternalBmoeRoute.baseUrl,
      llmAccessToken: activeExternalBmoeRoute.apiKey || settings.bmoeApiKey || '',
      llmModelName: settings.llmModelName || 'local',
    };
  }
  return settings;
}

function isDesktopMobileLlm(settings: Pick<EngineSettings, 'desktopLlmTarget'>): boolean {
  return isDesktopApp() && settings.desktopLlmTarget === 'mobile_node';
}

function isDesktopMobileImage(settings: Pick<EngineSettings, 'desktopImageTarget'>): boolean {
  return isDesktopApp() && settings.desktopImageTarget === 'mobile_node';
}

// ───────────── LLM ─────────────

export function sendLocalLlmChat(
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
  const routed = isPcServerLlm(settings)
    ? buildServerLlmSettings(settings)
    : resolveExternalBmoeSettings(settings);
  return coreSendLocalLlmChat(routed, ...rest);
}

export function sendVisionLlmPrompt(
  settings: EngineSettings,
  ...rest: Rest<typeof coreSendVisionLlmPrompt>
): ReturnType<typeof coreSendVisionLlmPrompt> {
  const routed = isPcServerLlm(settings)
    ? buildServerLlmSettings(settings)
    : resolveExternalBmoeSettings(settings);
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

export async function ensureLocalLlmLoaded(
  settings: EngineSettings,
  ...rest: Rest<typeof coreEnsureLocalLlmLoaded>
): Promise<void> {
  if (isPcServerLlm(settings) || isDesktopMobileLlm(settings)) return;
  const engineSig = [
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
  if (lastAppliedEngineSignature && lastAppliedEngineSignature !== engineSig) {
    activeExternalBmoeRoute = null;
    await KoraOnDevice.stopLlamaServer().catch(() => {});
  }
  await coreEnsureLocalLlmLoaded(settings, ...rest);
  lastAppliedEngineSignature = engineSig;
  if (settings.activeLlmRuntime === 'llama_native' && settings.localLlmEngine === 'bmoe') {
    const st = await KoraOnDevice.getEngineStatus({ light: true }).catch(() => null);
    if (st?.bmoeExternalActive && st.bmoeBaseUrl) {
      activeExternalBmoeRoute = {
        baseUrl: st.bmoeBaseUrl,
        apiKey: (settings.bmoeApiKey || '').trim(),
      };
    } else {
      activeExternalBmoeRoute = null;
    }
  } else {
    activeExternalBmoeRoute = null;
  }
}

export function runWithLocalLlmLifecycle<T>(
  settings: EngineSettings,
  models: Parameters<typeof coreRunWithLocalLlmLifecycle>[1],
  task: () => Promise<T>,
  options?: Parameters<typeof coreRunWithLocalLlmLifecycle>[3]
): Promise<T> {
  if (isPcServerLlm(settings) || isDesktopMobileLlm(settings)) return task();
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
