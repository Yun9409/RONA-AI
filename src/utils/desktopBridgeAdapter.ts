import type { EngineSettings } from '../types/studio';
import type {
  DeviceHardwareMetrics,
  OnDeviceEngineStatus,
  PickedLocalFile,
  PickedSdVaultFile,
  SdVaultCategory,
  SdVaultFileEntry,
} from './nativeBridge';

export interface DesktopWindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

export interface DesktopSettings {
  closeToTray: boolean;
  releaseWindowOnTrayMinimize?: boolean;
  startMinimizedToTray: boolean;
  launchAtLogin: boolean;
  trayNoticeShown?: boolean;
  windowBounds?: DesktopWindowBounds;
}

export interface DesktopPickFileFilter {
  name: string;
  extensions: string[];
}

export interface DesktopPickFileOptions {
  title?: string;
  defaultPath?: string;
  multiple?: boolean;
  filters?: DesktopPickFileFilter[];
  category?: 'checkpoints' | 'loras' | 'vae' | 'encoders' | 'upscalers' | 'llm' | 'media' | 'any';
}

export interface DesktopPickedFileEntry {
  path: string;
  name: string;
  sizeBytes: number;
}

export interface DesktopPickFileResult {
  cancelled: boolean;
  files: DesktopPickedFileEntry[];
}

export interface DesktopPickDirectoryOptions {
  title?: string;
  defaultPath?: string;
}

export interface DesktopPickDirectoryResult {
  cancelled: boolean;
  path: string;
}

export interface DesktopServerInfo {
  ok: boolean;
  version: string;
  baseUrl: string;
  lanUrl: string;
  port: number;
  authEnabled: boolean;
  authToken: string;
  state: string;
  stateLabel: string;
  gpu: {
    backend: string;
    deviceName: string;
    vramTotalMb: number;
    vramFreeMb: number;
    vramUsedMb: number;
    driverVersion: string;
    computeCap: string;
    smArch: string;
  };
  cpu: {
    model: string;
    logicalCores: number;
    totalRamMb: number;
  };
  runtime: {
    llamaReady: boolean;
    sdReady: boolean;
    llamaServer: string;
    sdServer: string;
    cudaSource: string;
    cudaVersion: string;
  };
  engine: {
    llmRunning: boolean;
    llmModelName: string;
    sdRunning: boolean;
    sdModelName: string;
  };
  models: {
    counts: Record<string, number>;
    total: number;
    items: Array<{
      id: string;
      filename: string;
      displayName: string;
      category: string;
      relativePath: string;
      sizeBytes: number;
    }>;
  };
}

export interface DesktopUpdateCheckResult {
  ok: boolean;
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  currentBuiltAt: string;
  latestPublishedAt: string;
  assetName: string;
  assetSize: number;
  downloadUrl: string;
  expectedSha256: string;
  releaseUrl: string;
  reason?: 'version' | 'timestamp' | 'up_to_date';
  error?: string;
}

export interface DesktopUpdateProgress {
  stage: 'downloading' | 'verifying' | 'launching' | 'error';
  receivedBytes: number;
  totalBytes: number;
  percent: number;
  message: string;
}

export interface DesktopUpdateInstallResult {
  ok: boolean;
  installerPath?: string;
  error?: string;
}

export interface DesktopHttpFetchRequest {
  url: string;
  method?: 'GET' | 'HEAD' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  expectBinary?: boolean;
}

export interface DesktopHttpFetchResponse {
  ok: boolean;
  status: number;
  statusText: string;
  contentType: string;
  headers: Record<string, string>;
  text?: string;
  base64?: string;
  isBinary: boolean;
  error?: string;
}

export interface RonaDesktopBridge {
  readonly isDesktop: true;
  readonly platform: string;
  getDesktopSettings: () => Promise<DesktopSettings>;
  updateDesktopSettings: (patch: Partial<DesktopSettings>) => Promise<DesktopSettings>;
  onDesktopSettingsChanged: (listener: (settings: DesktopSettings) => void) => () => void;
  hideToTray: () => Promise<void>;
  showWindow: () => Promise<void>;
  quitApp: () => Promise<void>;
  pickFile: (options?: DesktopPickFileOptions) => Promise<DesktopPickFileResult>;
  pickDirectory: (options?: DesktopPickDirectoryOptions) => Promise<DesktopPickDirectoryResult>;
  getServerInfo: () => Promise<DesktopServerInfo>;
  rescanModels: () => Promise<DesktopServerInfo['models']>;
  copyServerAddress: () => Promise<{ ok: boolean; url: string }>;
  openExternal: (url: string) => Promise<{ ok: boolean }>;
  httpFetch?: (req: DesktopHttpFetchRequest) => Promise<DesktopHttpFetchResponse>;
  checkDesktopUpdate?: () => Promise<DesktopUpdateCheckResult>;
  downloadAndInstallUpdate?: (opts?: {
    downloadUrl?: string;
    assetName?: string;
    expectedSha256?: string;
  }) => Promise<DesktopUpdateInstallResult>;
  onDesktopUpdateProgress?: (listener: (progress: DesktopUpdateProgress) => void) => () => void;
  onWindowRestored?: (listener: () => void) => () => void;
}

declare global {
  interface Window {
    ronaDesktop?: RonaDesktopBridge;
  }
}

export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && Boolean(window.ronaDesktop?.isDesktop);
}

export function getDesktopBridge(): RonaDesktopBridge | null {
  if (!isDesktopApp()) return null;
  return window.ronaDesktop ?? null;
}

function mapServerCategoryToVaultCategory(cat: string): SdVaultCategory | null {
  switch (cat) {
    case 'checkpoints':
    case 'diffusion_models':
      return 'checkpoints';
    case 'loras':
      return 'loras';
    case 'vae':
      return 'vae';
    case 'text_encoders':
      return 'encoders';
    case 'upscalers':
      return 'upscalers';
    default:
      return null;
  }
}

async function desktopGetEngineStatus(): Promise<OnDeviceEngineStatus> {
  const bridge = getDesktopBridge();
  if (!bridge) throw new Error('데스크톱 브릿지를 사용할 수 없습니다.');
  const info = await bridge.getServerInfo();
  const totalRamGB = Math.round((info.cpu.totalRamMb / 1024) * 10) / 10;
  const backendLabel = `${info.gpu.backend.toUpperCase()} · ${info.gpu.deviceName}`;
  return {
    hasLlamaBinary: info.runtime.llamaReady,
    hasLiteRtEngine: false,
    llamaBinaryPath: info.runtime.llamaServer || '',
    nativeLibDir: '',
    hasAllFilesAccess: true,
    llamaRunning: info.engine.llmRunning,
    llamaLoadedModel: info.engine.llmModelName || '',
    llamaLoadedPath: '',
    llamaHasHexagon: false,
    llamaActiveBackend: backendLabel,
    llamaBackendKind: info.gpu.backend,
    llamaBaseUrl: info.baseUrl,
    liteRtLoaded: false,
    liteRtLoadedModel: '',
    liteRtLoadedPath: '',
    liteRtBackend: 'none',
    localApiToken: info.authToken,
    sdHasHexagon: false,
    hasSdBinary: info.runtime.sdReady,
    sdBinaryPath: info.runtime.sdServer || '',
    sdRunning: info.engine.sdRunning,
    sdLoadedModel: info.engine.sdModelName || '',
    sdBaseUrl: info.baseUrl,
    sdActiveBackend: backendLabel,
    sdStage: info.stateLabel,
    localSdApiToken: info.authToken,
    freeStorageGB: 0,
    totalStorageGB: 0,
    freeRamGB: totalRamGB,
    totalRamGB,
    cpuCores: info.cpu.logicalCores || 4,
  };
}

async function desktopGetHardwareMetrics(): Promise<DeviceHardwareMetrics> {
  const bridge = getDesktopBridge();
  if (!bridge) throw new Error('데스크톱 브릿지를 사용할 수 없습니다.');
  const info = await bridge.getServerInfo();
  const totalRamGB = Math.round((info.cpu.totalRamMb / 1024) * 10) / 10;
  const vramUsedPercent =
    info.gpu.vramTotalMb > 0 ? Math.round((info.gpu.vramUsedMb / info.gpu.vramTotalMb) * 100) : 0;
  return {
    totalRamGB,
    usedRamGB: 0,
    freeRamGB: totalRamGB,
    ramUsagePercent: vramUsedPercent,
    cpuCores: info.cpu.logicalCores || 4,
    primaryTempC: 0,
    primaryTempLabel: info.gpu.deviceName,
    primaryTempSource: 'none',
    chipTempC: 0,
    batteryTempC: 0,
    thermalStatus: 0,
    thermalHeadroom: 1,
    thermalSensors: [],
    llamaRunning: info.engine.llmRunning,
    llamaLoadedModel: info.engine.llmModelName,
    liteRtLoaded: false,
    liteRtLoadedModel: '',
  };
}

async function desktopPickSdModelFile(options?: {
  category?: SdVaultCategory;
  multiple?: boolean;
}): Promise<PickedSdVaultFile & { files?: PickedSdVaultFile[] }> {
  const bridge = getDesktopBridge();
  if (!bridge) throw new Error('데스크톱 브릿지를 사용할 수 없습니다.');
  const category: SdVaultCategory = options?.category ?? 'checkpoints';
  const res = await bridge.pickFile({
    category,
    multiple: Boolean(options?.multiple),
    title: '로컬 모델 파일 선택',
  });
  if (res.cancelled || res.files.length === 0) {
    throw new Error('파일 선택이 취소되었습니다.');
  }
  const mapped: PickedSdVaultFile[] = res.files.map((f) => ({
    path: f.path,
    name: f.name,
    sizeBytes: f.sizeBytes,
    category,
    copied: false,
    inVault: false,
  }));
  return { ...mapped[0], files: mapped };
}

async function desktopPickModelFile(options?: {
  strictModelExt?: boolean;
  ggufOnly?: boolean;
}): Promise<PickedLocalFile> {
  const bridge = getDesktopBridge();
  if (!bridge) throw new Error('데스크톱 브릿지를 사용할 수 없습니다.');
  const res = await bridge.pickFile({
    category: options?.ggufOnly ? 'llm' : 'any',
    multiple: false,
    title: '로컬 LLM 모델 파일 선택',
  });
  if (res.cancelled || res.files.length === 0) {
    throw new Error('파일 선택이 취소되었습니다.');
  }
  const f = res.files[0];
  return { path: f.path, name: f.name, sizeBytes: f.sizeBytes, copied: false };
}

async function desktopPickMediaVaultFiles(options?: {
  multiple?: boolean;
  title?: string;
}): Promise<{ cancelled: boolean; files?: DesktopPickedFileEntry[] }> {
  const bridge = getDesktopBridge();
  if (!bridge) throw new Error('데스크톱 브릿지를 사용할 수 없습니다.');
  const res = await bridge.pickFile({
    category: 'media',
    multiple: options?.multiple !== false,
    title: options?.title || '미디어 파일 선택',
  });
  return { cancelled: res.cancelled, files: res.files };
}

async function desktopListSdVaultFiles(): Promise<{ files: SdVaultFileEntry[] }> {
  const bridge = getDesktopBridge();
  if (!bridge) return { files: [] };
  const info = await bridge.getServerInfo();
  const files: SdVaultFileEntry[] = [];
  for (const item of info.models.items) {
    const category = mapServerCategoryToVaultCategory(item.category);
    if (!category) continue;
    files.push({
      path: item.id,
      name: item.displayName || item.filename,
      sizeBytes: item.sizeBytes,
      category,
    });
  }
  return { files };
}

/**
 * Electron 데스크톱 환경에서만 KoraOnDevice 메서드를 PC 네이티브/CUDA 서버로 매핑합니다.
 * 모바일 Android 환경에서는 절대 호출되지 않습니다.
 */
export function getDesktopKoraOnDeviceMethod(prop: string): ((...args: any[]) => Promise<any>) | undefined {
  switch (prop) {
    case 'getEngineStatus':
      return desktopGetEngineStatus;
    case 'getHardwareMetrics':
      return desktopGetHardwareMetrics;
    case 'pickSdModelFile':
      return desktopPickSdModelFile;
    case 'pickModelFile':
      return desktopPickModelFile;
    case 'pickMediaVaultFiles':
      return desktopPickMediaVaultFiles;
    case 'listSdVaultFiles':
      return desktopListSdVaultFiles;
    default:
      return undefined;
  }
}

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

  try {
    const info = await bridge.getServerInfo();
    if (!info?.ok || !info.baseUrl) return;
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
    const isLoopbackOrEmpty =
      !current.pcServerBaseUrl ||
      /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(current.pcServerBaseUrl.trim());

    const patch: Partial<EngineSettings> = {
      ...(isLoopbackOrEmpty ? { pcServerBaseUrl: info.baseUrl } : {}),
      ...(info.authToken && isLoopbackOrEmpty ? { pcServerAccessToken: info.authToken } : {}),
      ...(!hasExistingBackendChoice
        ? {
            pcServerLlmActive: true,
            pcServerImageActive: true,
            activeLlmRuntime: 'api' as const,
            imageBackend: 'custom_api' as const,
          }
        : {}),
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
