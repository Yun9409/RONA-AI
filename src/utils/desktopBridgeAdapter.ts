import type { EngineSettings } from '../types/studio';
import {
  getDesktopBridge,
  getDesktopLoopbackServerBinding,
  isDesktopApp,
  setDesktopLoopbackServerBinding,
  type DesktopServerInfo,
} from './desktopEnv.ts';
import { getDesktopKoraOnDeviceMethod } from './desktopNativeShim.ts';

export {
  getDesktopBridge,
  getDesktopLoopbackServerBinding,
  isDesktopApp,
  setDesktopLoopbackServerBinding,
  type DesktopHttpFetchRequest,
  type DesktopHttpFetchResponse,
  type DesktopPickDirectoryOptions,
  type DesktopPickDirectoryResult,
  type DesktopPickedFileEntry,
  type DesktopPickFileFilter,
  type DesktopPickFileOptions,
  type DesktopPickFileResult,
  type DesktopServerInfo,
  type DesktopSettings,
  type DesktopUpdateCheckResult,
  type DesktopUpdateInstallResult,
  type DesktopUpdateProgress,
  type DesktopWindowBounds,
  type RonaDesktopBridge,
} from './desktopEnv.ts';
export { getDesktopKoraOnDeviceMethod };

interface BundledDesktopModuleCatalog {
  schemaVersion: number;
  syncedAt?: string;
  modules: Array<{
    id: string;
    name: string;
    version: string;
    slot?: string;
    zipPath: string;
  }>;
}

let desktopBootstrapStarted = false;
let desktopRestartUnsub: (() => void) | null = null;

export async function restartDesktopLocalServer(
  updateSettings?: (patch: Partial<EngineSettings>) => void
): Promise<{ ok: boolean; info?: DesktopServerInfo; error?: string }> {
  const bridge = getDesktopBridge();
  if (!bridge) {
    return { ok: false, error: '데스크톱 환경에서만 로컬 엔진을 재시작할 수 있습니다.' };
  }
  try {
    const info = bridge.restartServer
      ? await bridge.restartServer()
      : await bridge.getServerInfo();
    if (!info?.ok || !info.baseUrl) {
      return { ok: false, error: '로컬 엔진 상태를 확인하지 못했습니다.' };
    }
    setDesktopLoopbackServerBinding(info.baseUrl, info.authToken || '');
    updateSettings?.({
      pcServerEnabled: true,
      pcServerBaseUrl: info.baseUrl,
      ...(info.authToken ? { pcServerAccessToken: info.authToken } : {}),
    });
    return { ok: true, info };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function syncDesktopBundledMiniApps(): Promise<void> {
  try {
    const res = await fetch('/desktop-modules/catalog.json', { cache: 'no-store' });
    if (!res.ok) return;
    const catalog = (await res.json()) as BundledDesktopModuleCatalog;
    if (!catalog || !Array.isArray(catalog.modules) || catalog.modules.length === 0) return;

    const {
      compareSemver,
      getInstalledRonaModules,
      installRonaModuleFromZipBytes,
      isRonaModuleUserRemoved,
    } = await import('../sdk/ronaExtensionStore');
    const installed = getInstalledRonaModules();

    for (const mod of catalog.modules) {
      if (!mod?.id || !mod?.zipPath) continue;
      // 사용자가 [제거]한 번들 모듈은 재시작·업데이트 시 절대 자동 재설치하지 않습니다.
      if (isRonaModuleUserRemoved(mod.id)) {
        continue;
      }
      const existing = installed.find((m) => m.moduleId === mod.id);
      if (existing && compareSemver(existing.activeVersion, mod.version) >= 0) {
        continue;
      }
      try {
        const zipRes = await fetch(mod.zipPath, { cache: 'no-store' });
        if (!zipRes.ok) continue;
        const zipBytes = new Uint8Array(await zipRes.arrayBuffer());
        await installRonaModuleFromZipBytes(zipBytes, `${mod.id}.zip`, {
          preserveUserRemoved: true,
        });
      } catch (err) {
        console.warn(`[RONA Desktop] 번들 미니앱(${mod.id}) 설치 건너뜀:`, err);
      }
    }
  } catch (err) {
    console.warn('[RONA Desktop] 미니앱 카탈로그 동기화 건너뜀:', err);
  }
}

/**
 * RONA Desktop(Electron) 부팅 시 내장 CUDA PC 서버 자동 연결 및 4대 미니앱 번들을 동기화합니다.
 */
export async function bootstrapDesktopApp(
  getCurrentSettings: () => EngineSettings,
  updateSettings: (patch: Partial<EngineSettings>) => void
): Promise<void> {
  const bridge = getDesktopBridge();
  if (!bridge || desktopBootstrapStarted) return;
  desktopBootstrapStarted = true;

  void syncDesktopBundledMiniApps();

  if (!desktopRestartUnsub && bridge.onServerRestarted) {
    desktopRestartUnsub = bridge.onServerRestarted((nextInfo) => {
      if (!nextInfo?.ok || !nextInfo.baseUrl) return;
      setDesktopLoopbackServerBinding(nextInfo.baseUrl, nextInfo.authToken || '');
      updateSettings({
        pcServerEnabled: true,
        pcServerBaseUrl: nextInfo.baseUrl,
        ...(nextInfo.authToken ? { pcServerAccessToken: nextInfo.authToken } : {}),
      });
    });
  }

  try {
    const info = await bridge.getServerInfo();
    if (!info?.ok || !info.baseUrl) return;
    setDesktopLoopbackServerBinding(info.baseUrl, info.authToken || '');
    const current = getCurrentSettings();

    const llmModels = info.models.items.filter((m) => m.category === 'llm');
    const sdModels = info.models.items.filter(
      (m) => m.category === 'checkpoints' || m.category === 'diffusion_models'
    );

    const hasExistingBackendChoice = Boolean(
      current.pcServerBaseUrl ||
        typeof current.pcServerImageActive === 'boolean' ||
        typeof current.pcServerLlmActive === 'boolean' ||
        (typeof window !== 'undefined' && Boolean(window.localStorage.getItem('kora_studio_settings_fast_v1')))
    );

    // PC 데스크톱은 기존 LAN IP 등이 저장되어 있어도 항상 루프백(127.0.0.1:<port>)과 현재 토큰으로 강제 바인딩합니다.
    const isLegacyExternalCloudUrl = Boolean(
      current.activeLlmRuntime === 'api' &&
        current.llmBaseUrl?.trim() &&
        !/^https?:\/\/(?:localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/i.test(
          current.llmBaseUrl.trim()
        )
    );
    const shouldRecoverDesktopLlm =
      hasExistingBackendChoice &&
      current.desktopLlmTarget !== 'cloud_api' &&
      current.desktopLlmTarget !== 'mobile_node' &&
      !isLegacyExternalCloudUrl &&
      (current.activeLlmRuntime === 'llama_native' || current.pcServerLlmActive !== true);
    const shouldRecoverDesktopImage =
      hasExistingBackendChoice &&
      current.desktopImageTarget !== 'mobile_node' &&
      current.imageBackend === 'sd';

    const patch: Partial<EngineSettings> = {
      pcServerEnabled: true,
      pcServerBaseUrl: info.baseUrl,
      ...(info.authToken ? { pcServerAccessToken: info.authToken } : {}),
      ...(!hasExistingBackendChoice
        ? {
            pcServerLlmActive: true,
            pcServerImageActive: true,
            activeLlmRuntime: 'api' as const,
            desktopLlmTarget: 'pc_cuda' as const,
            imageBackend: 'custom_api' as const,
          }
        : {
            ...(shouldRecoverDesktopLlm
              ? {
                  pcServerLlmActive: true,
                  activeLlmRuntime: 'api' as const,
                  desktopLlmTarget: 'pc_cuda' as const,
                }
              : {}),
            ...(shouldRecoverDesktopImage
              ? {
                  pcServerImageActive: true,
                  imageBackend: 'custom_api' as const,
                }
              : {}),
          }),
    };

    if (!current.pcServerLlmModelId && llmModels.length > 0) {
      patch.pcServerLlmModelId = llmModels[0].id;
      patch.pcServerLlmModelLabel = llmModels[0].displayName;
    }
    if (!current.pcServerSdModelId && sdModels.length > 0) {
      patch.pcServerSdModelId = sdModels[0].id;
      patch.pcServerSdModelLabel = sdModels[0].displayName;
    }

    if (Object.keys(patch).length > 0) {
      updateSettings(patch);
    }
  } catch (err) {
    console.warn('[RONA Desktop] 내장 PC 서버 자동 연결 실패:', err);
  }
}

// ───────────── PC 음성(STT / TTS) 로컬 우선 + Web Speech API 폴백 ─────────────

let activeDesktopAudioEl: HTMLAudioElement | null = null;

export function desktopStopSpeakText(): void {
  if (activeDesktopAudioEl) {
    try {
      activeDesktopAudioEl.pause();
      activeDesktopAudioEl.src = '';
    } catch {}
    activeDesktopAudioEl = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  }
}

export async function desktopSpeakText(
  settings: Pick<EngineSettings, 'pcServerBaseUrl' | 'pcServerAccessToken'>,
  text: string,
  opts: { voice?: string; rate?: number; lang?: string } = {}
): Promise<{ ok: boolean; provider: 'local_tts' | 'browser_fallback' }> {
  const clean = text.trim();
  if (!clean) return { ok: false, provider: 'browser_fallback' };
  desktopStopSpeakText();

  if (settings.pcServerBaseUrl) {
    try {
      const { synthesizeSpeechViaPcServer } = await import('./mobileNodeClient');
      const res = await synthesizeSpeechViaPcServer(settings, {
        text: clean,
        voice: opts.voice,
        rate: opts.rate,
      });
      if (res.ok && res.audioBase64 && res.fallback !== 'browser') {
        const audio = new Audio(`data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`);
        activeDesktopAudioEl = audio;
        await audio.play();
        return { ok: true, provider: 'local_tts' };
      }
    } catch {
      /* 브라우저 폴백으로 진행 */
    }
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    const utter = new SpeechSynthesisUtterance(clean);
    if (opts.lang) utter.lang = opts.lang;
    window.speechSynthesis.speak(utter);
    return { ok: true, provider: 'browser_fallback' };
  }
  return { ok: false, provider: 'browser_fallback' };
}

export async function desktopTranscribeAudio(
  settings: Pick<EngineSettings, 'pcServerBaseUrl' | 'pcServerAccessToken'>,
  opts: { audioBase64?: string; mimeType?: string; language?: string } = {}
): Promise<{ ok: boolean; text: string; provider: 'whisper_local' | 'browser_fallback'; message?: string }> {
  if (settings.pcServerBaseUrl && opts.audioBase64) {
    try {
      const { transcribeAudioViaPcServer } = await import('./mobileNodeClient');
      const res = await transcribeAudioViaPcServer(settings, {
        audioBase64: opts.audioBase64,
        mimeType: opts.mimeType,
        language: opts.language,
      });
      if (res.ok && res.fallback !== 'browser' && typeof res.text === 'string') {
        return { ok: true, text: res.text, provider: 'whisper_local' };
      }
    } catch {
      /* 브라우저 폴백 */
    }
  }

  type SpeechRecCtor = new () => {
    lang: string;
    interimResults: boolean;
    maxAlternatives: number;
    onresult: ((e: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
    onerror: ((e: { error?: string }) => void) | null;
    onend: (() => void) | null;
    start: () => void;
  };
  const win = typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>) : null;
  const SpeechRec = (win?.SpeechRecognition || win?.webkitSpeechRecognition) as SpeechRecCtor | undefined;
  if (!SpeechRec) {
    return {
      ok: false,
      text: '',
      provider: 'browser_fallback',
      message: '로컬 Whisper 및 브라우저 음성 인식을 사용할 수 없습니다.',
    };
  }
  return new Promise((resolve) => {
    const rec = new SpeechRec();
    rec.lang = opts.language || 'ko-KR';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    let settled = false;
    rec.onresult = (ev) => {
      if (settled) return;
      settled = true;
      const transcript = ev.results?.[0]?.[0]?.transcript || '';
      resolve({ ok: Boolean(transcript), text: transcript, provider: 'browser_fallback' });
    };
    rec.onerror = (ev) => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, text: '', provider: 'browser_fallback', message: ev.error || '음성 인식 오류' });
    };
    rec.onend = () => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, text: '', provider: 'browser_fallback', message: '인식된 음성이 없습니다.' });
    };
    try {
      rec.start();
    } catch (err) {
      settled = true;
      resolve({
        ok: false,
        text: '',
        provider: 'browser_fallback',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
