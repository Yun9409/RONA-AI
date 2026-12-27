import { getDesktopBridge, type DesktopPickedFileEntry } from './desktopEnv.ts';

type DesktopSdVaultCategory = 'checkpoints' | 'loras' | 'vae' | 'encoders' | 'upscalers';

function mapServerCategoryToVaultCategory(cat: string): DesktopSdVaultCategory | null {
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

async function desktopGetEngineStatus() {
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
    hasSdCliBinary: Boolean(info.runtime.sdCliReady),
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

async function desktopGetHardwareMetrics() {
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
    primaryTempSource: 'none' as const,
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
  category?: DesktopSdVaultCategory;
  multiple?: boolean;
}) {
  const bridge = getDesktopBridge();
  if (!bridge) throw new Error('데스크톱 브릿지를 사용할 수 없습니다.');
  const category: DesktopSdVaultCategory = options?.category ?? 'checkpoints';
  const res = await bridge.pickFile({
    category,
    multiple: Boolean(options?.multiple),
    title: '로컬 모델 파일 선택',
  });
  if (res.cancelled || res.files.length === 0) {
    throw new Error('파일 선택이 취소되었습니다.');
  }
  const mapped = res.files.map((f) => ({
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
}) {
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

async function desktopListSdVaultFiles() {
  const bridge = getDesktopBridge();
  if (!bridge) return { files: [] };
  const info = await bridge.getServerInfo();
  const files: Array<{
    path: string;
    name: string;
    sizeBytes: number;
    category: DesktopSdVaultCategory;
  }> = [];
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

async function desktopPcServerJson<T>(
  pathname: string,
  init?: { method?: 'GET' | 'POST' | 'DELETE'; body?: Record<string, unknown> }
): Promise<T> {
  const bridge = getDesktopBridge();
  if (!bridge) throw new Error('데스크톱 브릿지를 사용할 수 없습니다.');
  const info = await bridge.getServerInfo();
  const base = (info.baseUrl || '').replace(/\/+$/, '');
  if (!base) throw new Error('PC 서버 주소를 확인할 수 없습니다.');

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (init?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (info.authEnabled && info.authToken) {
    headers.Authorization = `Bearer ${info.authToken}`;
  }

  const res = await fetch(`${base}${pathname}`, {
    method: init?.method || 'GET',
    headers,
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    cache: 'no-store',
  });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  }
  if (!res.ok) {
    const errMsg =
      (typeof parsed.error === 'string' && parsed.error) ||
      (typeof parsed.message === 'string' && parsed.message) ||
      `요청 실패 (${res.status})`;
    throw new Error(errMsg);
  }
  return parsed as T;
}

async function desktopGetRisuOtaStatus() {
  const st = await desktopPcServerJson<{
    installed?: boolean;
    hasOtaOverride?: boolean;
    sha?: string;
    shortSha?: string;
    commitDate?: string;
    commitMessage?: string;
    builtAt?: string;
  }>('/api/miniapps/risu/status');
  const installed = Boolean(st.hasOtaOverride ?? st.installed);
  return {
    hasOtaOverride: installed,
    sha: st.sha || '',
    shortSha: st.shortSha || '',
    commitDate: st.commitDate || '',
    commitMessage: st.commitMessage || '',
    builtAt: st.builtAt || '',
  };
}

async function desktopInstallRisuOtaFromUrl(options?: {
  manifestUrl?: string;
  currentSha?: string;
  currentBuiltAt?: string;
  force?: boolean;
}) {
  return desktopPcServerJson<{
    ok: boolean;
    updated: boolean;
    upToDate?: boolean;
    sha: string;
    shortSha: string;
    commitDate: string;
    commitMessage: string;
    builtAt: string;
    message?: string;
  }>('/api/miniapps/risu/install', {
    method: 'POST',
    body: {
      manifestUrl: options?.manifestUrl || '',
      currentSha: options?.currentSha || '',
      currentBuiltAt: options?.currentBuiltAt || '',
      force: Boolean(options?.force),
    },
  });
}

async function desktopResetRisuOta() {
  return desktopPcServerJson<{ ok: boolean; removed?: boolean; preservedSaveData?: boolean }>(
    '/api/miniapps/risu/uninstall',
    { method: 'POST', body: {} }
  );
}

async function desktopGetComponentUpdateProgress() {
  const p = await desktopPcServerJson<{
    active?: boolean;
    stage?: string;
    percent?: number;
    downloadedBytes?: number;
    totalBytes?: number;
    message?: string;
    component?: string;
  }>('/api/miniapps/risu/progress');
  return {
    active: Boolean(p.active),
    stage: p.stage || '',
    percent: typeof p.percent === 'number' ? p.percent : 0,
    downloadedBytes: typeof p.downloadedBytes === 'number' ? p.downloadedBytes : 0,
    totalBytes: typeof p.totalBytes === 'number' ? p.totalBytes : 0,
    message: p.message || '',
    component: p.component || 'risu',
  };
}

/**
 * Electron 데스크톱 환경에서만 KoraOnDevice 메서드를 PC 네이티브/CUDA 서버로 매핑합니다.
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
    case 'getRisuOtaStatus':
      return desktopGetRisuOtaStatus;
    case 'installRisuOtaFromUrl':
      return desktopInstallRisuOtaFromUrl;
    case 'resetRisuOta':
      return desktopResetRisuOta;
    case 'getComponentUpdateProgress':
      return desktopGetComponentUpdateProgress;
    default:
      return undefined;
  }
}
