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
  requestedPort?: number;
  portConflict?: boolean;
  portConflictMessage?: string;
  lastStartupError?: string;
  httpReachable?: boolean;
  httpPingLatencyMs?: number;
  httpPingError?: string;
  diagnosticLogs?: string[];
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
    sdCliReady?: boolean;
    llamaServer: string;
    sdServer: string;
    sdCli?: string;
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
  getDiagnosticLogs?: () => Promise<string[]>;
  restartServer?: () => Promise<DesktopServerInfo>;
  onServerRestarted?: (listener: (info: DesktopServerInfo) => void) => () => void;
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

let desktopLoopbackBinding: { baseUrl: string; authToken: string } | null = null;

export function setDesktopLoopbackServerBinding(baseUrl: string, authToken?: string): void {
  const cleanBase = (baseUrl || '').trim().replace(/\/+$/, '');
  if (!cleanBase) return;
  desktopLoopbackBinding = {
    baseUrl: cleanBase,
    authToken: typeof authToken === 'string' ? authToken.trim() : desktopLoopbackBinding?.authToken || '',
  };
}

export function getDesktopLoopbackServerBinding(): { baseUrl: string; authToken: string } | null {
  return desktopLoopbackBinding;
}

export function clearDesktopLoopbackServerBindingForTest(): void {
  desktopLoopbackBinding = null;
}

export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && Boolean(window.ronaDesktop?.isDesktop);
}

export function getDesktopBridge(): RonaDesktopBridge | null {
  if (!isDesktopApp()) return null;
  return window.ronaDesktop ?? null;
}
