import { Capacitor, registerPlugin } from '@capacitor/core';
import { isDesktopApp } from './desktopEnv.ts';
import { getDesktopKoraOnDeviceMethod } from './desktopNativeShim.ts';
import type {
  EngineSettings,
  MlKitFeatureAvailabilityStatus,
  MlKitGenAiFeatureId,
  MlKitRewriteTone,
} from '../types/studio';

export interface ThermalSensorReading {
  name: string;
  label: string;
  category: 'chip' | 'skin' | 'battery' | 'other';
  tempC: number;
}

export interface DeviceHardwareMetrics {
  totalRamGB: number;
  usedRamGB: number;
  freeRamGB: number;
  kernelAvailGB?: number;
  amAvailGB?: number;
  reclaimableCacheGB?: number;
  ramUsagePercent: number;
  appRamMB?: number;
  lowMemory?: boolean;
  androidSdkInt?: number;
  cpuCores: number;
  primaryTempC: number;
  primaryTempLabel: string;
  primaryTempSource: 'chip' | 'skin' | 'battery' | 'other' | 'none';
  chipTempC: number;
  chipTempLabel?: string;
  batteryTempC: number;
  thermalStatus: number;
  thermalHeadroom: number;
  thermalSensors: ThermalSensorReading[];
  llamaRunning?: boolean;
  llamaLoadedModel?: string;
  liteRtLoaded?: boolean;
  liteRtLoadedModel?: string;
}

export interface CleanupMemoryResult extends DeviceHardwareMetrics {
  ok: boolean;
  freedMB: number;
  beforeUsedGB: number;
  afterUsedGB: number;
  sweptAppsCount?: number;
  osRestrictedOtherApps?: boolean;
  usedRootKill?: boolean;
  stoppedEngines: string[];
}

export interface OnDeviceEngineStatus {
  hasLlamaBinary: boolean;
  llamaSupportsNoRepack?: boolean;
  hasLiteRtEngine: boolean;
  llamaBinaryPath: string;
  nativeLibDir: string;
  hasAllFilesAccess: boolean;
  llamaRunning: boolean;
  llamaLoadedModel: string;
  llamaLoadedPath: string;
  llamaLoadedMmprojPath?: string;
  llamaLoadedDraftPath?: string;
  llamaHasVision?: boolean;
  llamaSpecNgramSupported?: boolean;
  llamaSpecNgramType?: string;
  llamaSpecNgramActive?: boolean;
  llamaSupportsMtpSpec?: boolean;
  llamaBestMtpSpecType?: string;
  llamaSpecMtpActive?: boolean;
  llamaSpecMtpType?: string;
  llamaLoadedMtpModelPath?: string;
  llamaSpecMtpDraftMax?: number;
  llamaMtpFallback?: boolean;
  llamaBestDraftModelFlag?: string;
  llamaBestDraftMaxFlag?: string;
  llamaMemoryPressureWarning?: string;
  llamaHasHexagon?: boolean;
  llamaSupportsCpuMoe?: boolean;
  llamaSupportsNCpuMoe?: boolean;
  recommendedMoeMode?: 'all_cpu' | 'partial_cpu' | 'off';
  recommendedNCpuMoe?: number;
  recommendedMoeReason?: string;
  llamaExtraArgsFallback?: boolean;
  llamaDraftFallback?: boolean;
  llamaActiveBackend?: string;
  llamaBackendKind?: string;
  llamaFallbackReason?: string;
  llamaContextSize?: number;
  llamaRequestedContextSize?: number;
  llamaThreads?: number;
  llamaThreadsBatch?: number;
  llamaBatchSize?: number;
  llamaUbatchSize?: number;
  llamaLogTail?: string;
  llamaBaseUrl: string;
  liteRtLoaded: boolean;
  liteRtLoadedModel: string;
  liteRtLoadedPath: string;
  liteRtBackend: string;
  liteRtMaxTokens?: number;
  liteRtRequestedMaxTokens?: number;
  liteRtContextFallbackApplied?: boolean;
  liteRtContextFallbackReason?: string;
  liteRtHasVision?: boolean;
  liteRtSpeculative?: boolean;
  aiCoreLoaded?: boolean;
  aiCoreModelName?: string;
  aiCoreTokenLimit?: number;
  localApiToken?: string;
  sdHasHexagon?: boolean;
  sdDetectedHtpDevices?: string[];
  effectiveHtpDevices?: string[];
  detectedCDSPCount?: number;
  physicalCdspCount?: number;
  sdHexagonArch?: number;
  hasSdBinary?: boolean;
  sdBinaryPath?: string;
  hasSdCliBinary?: boolean;
  sdCliBinaryPath?: string;
  sdRunning?: boolean;
  sdLoadedModel?: string;
  sdBaseUrl?: string;
  sdActiveBackend?: string;
  sdFallbackReason?: string;
  sdDiagSummary?: string;
  sdLoadedComponents?: string;
  sdStage?: string;
  sdLastLog?: string;
  sdExitCode?: number;
  sdCrashReason?: string;
  sdLogTail?: string;
  localSdApiToken?: string;
  freeStorageGB: number;
  totalStorageGB: number;
  freeRamGB: number;
  usedRamGB?: number;
  totalRamGB: number;
  kernelAvailGB?: number;
  amAvailGB?: number;
  reclaimableCacheGB?: number;
  ramUsagePercent?: number;
  appRamMB?: number;
  lowMemory?: boolean;
  androidSdkInt?: number;
  cpuCores: number;
  primaryTempC?: number;
  primaryTempLabel?: string;
  primaryTempSource?: 'chip' | 'skin' | 'battery' | 'other' | 'none';
  chipTempC?: number;
  chipTempLabel?: string;
  batteryTempC?: number;
  thermalStatus?: number;
  thermalHeadroom?: number;
  thermalSensors?: ThermalSensorReading[];
}

export interface ScannedLocalFile {
  path: string;
  name: string;
  sizeBytes: number;
  folder: string;
  category?: 'llm' | 'image' | 'lora' | 'vae' | 'encoder';
}

export interface PickedLocalFile {
  path: string;
  name: string;
  sizeBytes: number;
  copied?: boolean;
}

export type SdVaultCategory = 'checkpoints' | 'loras' | 'vae' | 'encoders' | 'upscalers';

export interface PickedSdVaultFile {
  path: string;
  name: string;
  sizeBytes: number;
  category: SdVaultCategory;
  copied: boolean;
  inVault?: boolean;
  safetensorsMetadataJson?: string;
  extractedTriggers?: string[];
  extractedBaseModel?: string;
}

export interface VaultJunkFileEntry {
  path: string;
  name: string;
  sizeBytes: number;
  reason: 'temp_part' | 'unconverted_original' | 'orphan';
}

export interface VaultStorageInspectionResult {
  ok: boolean;
  totalVaultBytes: number;
  llmVaultBytes: number;
  sdVaultBytes: number;
  junkTotalBytes: number;
  junkFiles: VaultJunkFileEntry[];
  llmFiles: Array<{ path: string; name: string; sizeBytes: number }>;
}

export interface SdVaultFileEntry {
  path: string;
  name: string;
  sizeBytes: number;
  category: SdVaultCategory;
  incomplete?: boolean;
  hasResumablePart?: boolean;
  partBytes?: number;
}

export interface SdVaultPartialFileEntry {
  path: string;
  name: string;
  targetName: string;
  partBytes: number;
  category: SdVaultCategory;
  hasCompletedFile?: boolean;
}

export interface StartLlamaParams {
  modelPath: string;
  port?: number;
  contextSize?: number;
  threads?: number;
  threadsBatch?: number;
  batchSize?: number;
  ubatchSize?: number;
  nGpuLayers?: number;
  kvCacheTypeK?: string;
  kvCacheTypeV?: string;
  flashAttn?: 'auto' | 'on' | 'off';
  useMmap?: boolean;
  useMlock?: boolean;
  contextShift?: boolean;
  useJinja?: boolean;
  chatTemplateMode?: string;
  customChatTemplate?: string;
  ropeFreqBase?: number;
  ropeFreqScale?: number;
  accelerator?: 'auto' | 'vulkan' | 'opencl' | 'hexagon' | 'cpu';
  moeMode?: 'auto' | 'all_cpu' | 'partial_cpu' | 'off';
  nCpuMoe?: number;
  mmprojPath?: string;
  maxMemoryMode?: boolean;
  parallelSlots?: number;
  reasoningFormat?: string;
  enableThinking?: boolean;
  vulkanSafeMode?: boolean;
  specNgramEnabled?: boolean;
  specMtpEnabled?: boolean;
  specMtpModelPath?: string;
  specMtpDraftMax?: number;
  draftModelPath?: string;
  extraArgs?: string;
}

export interface StartLlamaResult {
  ok: boolean;
  baseUrl: string;
  modelName: string;
  modelPath: string;
  port: number;
  localApiToken?: string;
  backend?: string;
  backendKind?: string;
  noRepackInjected?: boolean;
  fallbackReason?: string;
  memoryPressureWarning?: string;
  mmprojPath?: string;
  hasVision?: boolean;
  memoryRescueMode?: boolean;
  contextSize?: number;
  requestedContextSize?: number;
  threads?: number;
  threadsBatch?: number;
  batchSize?: number;
  ubatchSize?: number;
  draftModelPath?: string;
  specNgramActive?: boolean;
  specNgramType?: string;
  specNgramSupported?: boolean;
  specMtpActive?: boolean;
  specMtpType?: string;
  specMtpSupported?: boolean;
  specMtpModelPath?: string;
  specMtpDraftMax?: number;
  extraArgsFallback?: boolean;
  draftFallback?: boolean;
  mtpFallback?: boolean;
}

export interface NativeDownloadStatus {
  active: boolean;
  downloadId: string;
  fileName: string;
  targetPath: string;
  downloadedBytes: number;
  totalBytes: number;
  resumableBytes?: number;
  speedBytesPerSec?: number;
  httpStatus?: number;
  metaJson?: string;
  percent: number;
  status: 'idle' | 'downloading' | 'completed' | 'error' | 'cancelled';
  error?: string;
}

export interface LoadLiteRtParams {
  modelPath: string;
  backend?: 'npu' | 'gpu' | 'cpu';
  maxTokens?: number;
  threads?: number;
  enableVision?: boolean;
  enableSpeculative?: boolean;
}

export interface LoadLiteRtResult {
  ok: boolean;
  modelName: string;
  modelPath: string;
  backend: string;
  baseUrl?: string;
  maxTokens?: number;
  requestedMaxTokens?: number;
  contextFallbackApplied?: boolean;
  contextFallbackReason?: string;
  hasVision?: boolean;
  speculativeDecoding?: boolean;
  httpBridgeActive?: boolean;
  httpBridgeError?: string;
  fallbackNote?: string;
  localApiToken?: string;
}

export interface ChatLiteRtParams {
  systemInstruction?: string;
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string; images?: string[] }>;
  temperature?: number;
  topP?: number;
  topK?: number;
  seed?: number;
  repeatPenalty?: number;
  repeatPenaltyRange?: number;
  presencePenalty?: number;
  frequencyPenalty?: number;
  requestId?: string;
}

export interface ChatLiteRtResult {
  ok: boolean;
  text: string;
  model: string;
  backend: string;
}

export type AiCoreAvailabilityStatus =
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable';

export interface AiCoreStatusResult {
  ok: boolean;
  status: AiCoreAvailabilityStatus;
  reason?: string;
  errorCode?: string;
  modelName?: string;
  baseModelName?: string | null;
  tokenLimit?: number | null;
  supportsSystemPrompt?: boolean;
  loaded?: boolean;
}

export interface AiCoreDownloadEvent {
  status: 'downloading' | 'available' | 'error';
  downloadedBytes?: number;
  totalBytes?: number;
  percent?: number;
  errorCode?: string;
  message?: string;
}

export interface AiCoreChunkEvent {
  requestId?: string;
  delta?: string;
  thought?: string;
}

export interface GenerateAiCoreParams {
  systemInstruction?: string;
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string; images?: string[] }>;
  temperature?: number;
  topP?: number;
  topK?: number;
  seed?: number;
  maxOutputTokens?: number;
  requestId?: string;
  sessionId?: string;
  enableSessionCacheWrite?: boolean;
  jsonMode?: boolean;
  responseJsonSchema?: string;
}

export interface GenerateAiCoreResult {
  ok: boolean;
  text: string;
  thinking?: string;
  model: string;
}

export interface MlKitFeatureCapabilityInfo {
  id: MlKitGenAiFeatureId;
  group: 'generation' | 'audio' | 'vision_text';
  label: string;
  status: MlKitFeatureAvailabilityStatus;
  reason: string;
  errorCode: string;
  loaded: boolean;
  engineMode?: 'native' | 'device_ondevice' | 'hybrid' | string;
}

export interface MlKitCapabilitiesResult {
  ok: boolean;
  baseModelName?: string | null;
  modelName: string;
  tokenLimit?: number | null;
  supportsSystemPrompt: boolean;
  supportsStructuredOutput: boolean;
  supportsFunctionCalling: boolean;
  features: MlKitFeatureCapabilityInfo[];
}

export interface MlKitDownloadEvent {
  feature: MlKitGenAiFeatureId;
  status: 'downloading' | 'available' | 'error';
  downloadedBytes?: number;
  totalBytes?: number;
  percent?: number;
  errorCode?: string;
  message?: string;
}

export interface MlKitSpeechEvent {
  requestId?: string;
  type: 'partial' | 'final' | 'audio_level' | 'completed' | 'error';
  text?: string;
  level?: number;
  errorCode?: string;
  message?: string;
}

export interface MlKitSpeechTranslationEvent {
  requestId?: string;
  type: 'text' | 'audio' | 'completed' | 'error';
  text?: string;
  locale?: string;
  audioBase64?: string;
  errorCode?: string;
  message?: string;
}

export interface MlKitTtsVoiceInfo {
  voiceId: string;
  displayName: string;
  locale: string;
  gender: 'female' | 'male' | 'unknown' | string;
  quality: string;
  status: string;
}

export interface MlKitTtsEvent {
  requestId?: string;
  type: 'status' | 'range' | 'error';
  status?: 'start' | 'stop' | 'done' | string;
  start?: number;
  end?: number;
  frame?: number;
  errorCode?: string;
  message?: string;
}

export interface SherpaVoiceModelInfo {
  id: string;
  name: string;
  kind: 'stt' | 'tts' | 'vad';
  recommended: boolean;
  sizeHint: string;
  description: string;
  installed: boolean;
  sizeBytes: number;
}

export interface SherpaVoiceStatusResult {
  ok: boolean;
  modelsRoot: string;
  sttRunning: boolean;
  ttsRunning: boolean;
  sttReady: boolean;
  ttsReady: boolean;
  vadReady: boolean;
  recommendedSttModel: string;
  recommendedTtsModel: string;
  models: SherpaVoiceModelInfo[];
}

export interface SherpaVoiceDownloadProgressEvent {
  modelId: string;
  phase: 'downloading' | 'completed' | string;
  percent: number;
  downloadedMB: number;
  totalMB: number;
}

export interface ZonosVoiceDownloadProgressEvent {
  modelId: string;
  phase: string;
  percent: number;
  downloadedMB: number;
  totalMB: number;
  fileName?: string;
}

export interface ZonosVoiceStatusResult {
  available: boolean;
  binaryReady: boolean;
  cliBinaryReady?: boolean;
  serverBinaryReady?: boolean;
  installed: boolean;
  ready: boolean;
  modelDir?: string;
  missingFiles?: string[];
  totalBytes?: number;
  activeDownload?: {
    active: boolean;
    percent: number;
    phase: string;
  };
}

export interface Qwen3TtsModelInfo {
  id: string;
  name: string;
  kind?: string;
  variant?: 'base' | 'voicedesign' | 'customvoice' | string;
  uiScope?: 'main' | 'voice_create' | 'runtime' | string;
  description?: string;
  sizeHint?: string;
  recommended?: boolean;
  installed: boolean;
  sizeBytes?: number;
  path?: string;
}

export interface Qwen3TtsDownloadProgressEvent {
  modelId: string;
  phase: string;
  percent: number;
  downloadedMB: number;
  totalMB: number;
  fileName?: string;
}

export interface Qwen3TtsStatusResult {
  ok?: boolean;
  available: boolean;
  binaryReady: boolean;
  binaryPath?: string;
  modelsDir?: string;
  voxcpm2Installed?: boolean;
  baseInstalled: boolean;
  base06bInstalled?: boolean;
  base17bInstalled?: boolean;
  voiceDesignInstalled: boolean;
  customVoiceInstalled: boolean;
  ready: boolean;
  activeModelId?: string | null;
  models?: Qwen3TtsModelInfo[];
  activeDownload?: {
    active: boolean;
    modelId?: string;
    percent: number;
    phase: string;
    downloadedMB?: number;
    totalMB?: number;
  };
}

export interface Qwen3TtsSynthesizeResult {
  ok: boolean;
  audioBase64?: string;
  mimeType?: string;
  sampleRate?: number;
  durationSec?: number;
  modelId?: string;
  speaker?: string;
  error?: string;
}

export interface KoraQwen3TtsPlugin {
  getStatus(): Promise<Qwen3TtsStatusResult>;
  downloadModel(options: { modelId: string }): Promise<Qwen3TtsStatusResult>;
  cancelDownload(): Promise<{ ok: boolean }>;
  deleteModel(options: { modelId: string }): Promise<{
    ok: boolean;
    modelId?: string;
    deleted?: boolean;
    freedBytes?: number;
    freedMB?: number;
    status?: Qwen3TtsStatusResult;
  }>;
  stop(): Promise<{ ok: boolean }>;
  playAudioBase64?(options: {
    audioBase64: string;
    mimeType?: string;
  }): Promise<{ ok: boolean; durationMs?: number; cancelled?: boolean; error?: string }>;
  stopAudio?(): Promise<{ ok: boolean }>;
  synthesizeClone(options: {
    text: string;
    referenceWavPath?: string;
    referenceWavBase64?: string;
    voiceId?: string;
    referenceText?: string;
    promptText?: string;
    speed?: number;
    pitch?: number;
    language?: string;
    modelId?: string;
    maxTokens?: number;
  }): Promise<Qwen3TtsSynthesizeResult>;
  designVoice(options: {
    description: string;
    text: string;
    speed?: number;
    pitch?: number;
    language?: string;
    modelId?: string;
    maxTokens?: number;
  }): Promise<Qwen3TtsSynthesizeResult>;
  synthesizeCustomVoice(options: {
    speaker: string;
    instruction?: string;
    text: string;
    speed?: number;
    pitch?: number;
    language?: string;
    maxTokens?: number;
  }): Promise<Qwen3TtsSynthesizeResult>;
  addListener?(
    eventName: 'qwen3TtsDownloadProgress',
    listenerFunc: (event: Qwen3TtsDownloadProgressEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    eventName: 'qwen3TtsSynthesisProgress',
    listenerFunc: (event: {
      modelId?: string;
      phase: string;
      elapsedSec: number;
      detail?: string;
    }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

export interface SherpaSpeechEvent {
  requestId?: string;
  type: 'partial' | 'final' | 'audio_level' | 'completed' | 'error';
  text?: string;
  level?: number;
  errorCode?: string;
  message?: string;
}

export interface SherpaTtsEvent {
  requestId?: string;
  type: 'started' | 'progress' | 'completed' | 'stopped' | 'error';
  sampleRate?: number;
  chunkIndex?: number;
  totalSamples?: number;
  errorCode?: string;
  message?: string;
}

export interface MlKitAgentEvent {
  requestId?: string;
  type: 'delta' | 'tool_call' | 'tool_response';
  delta?: string;
  name?: string;
  argsJson?: string;
  responseJson?: string;
}

export interface MlKitAgentToolDefinition {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
}

export interface MlKitAgentTurnResult {
  ok: boolean;
  text: string;
  toolCalls: Array<{ id?: string; name: string; args: Record<string, unknown> }>;
  usedNativeTools: boolean;
  sessionId: string;
}

let cachedLocalLlmAuthToken = '';
let cachedLocalLlmPort = 8080;
export function setLocalLlmAuthToken(token?: string, port?: number): void {
  const clean = (token || '').trim();
  if (clean) cachedLocalLlmAuthToken = clean;
  if (typeof port === 'number' && Number.isFinite(port) && port > 0) {
    cachedLocalLlmPort = Math.trunc(port);
  }
}
export function getLocalLlmAuthToken(): string {
  return cachedLocalLlmAuthToken;
}
export function getLocalLlmAuthPort(): number {
  return cachedLocalLlmPort;
}

let cachedLocalSdAuthToken = '';
let cachedLocalSdPort = 8081;
export function setLocalSdAuthToken(token?: string, port?: number): void {
  const clean = (token || '').trim();
  if (clean) cachedLocalSdAuthToken = clean;
  if (typeof port === 'number' && Number.isFinite(port) && port > 0) {
    cachedLocalSdPort = Math.trunc(port);
  }
}
export function getLocalSdAuthToken(): string {
  return cachedLocalSdAuthToken;
}
export function getLocalSdAuthPort(): number {
  return cachedLocalSdPort;
}

export interface StartSdServerParams {
  port?: number;
  modelName?: string;
  checkpointPath?: string;
  diffusionModelPath?: string;
  highNoiseDiffusionModelPath?: string;
  uncondDiffusionModelPath?: string;
  vaePath?: string;
  audioVaePath?: string;
  taePath?: string;
  taeDecodeMode?: 'preview_only' | 'fast_decode';
  clipLPath?: string;
  clipGPath?: string;
  t5xxlPath?: string;
  llmPath?: string;
  llmVisionPath?: string;
  embeddingsConnectorsPath?: string;
  clipVisionPath?: string;
  tokenizerPath?: string;
  controlNetPath?: string;
  weightType?: string;
  prediction?: string;
  vaeFormat?: string;
  rngType?: string;
  tensorTypeRules?: string;
  loraApplyMode?: string;
  backend?: string;
  hexagonDevices?: string;
  vramBudgetMb?: number;
  autoFit?: string;
  modelDir?: string;
  loraModelDir?: string;
  extraArgs?: string;
  loraPaths?: string[];
  cpuThreads?: number;
  flashAttn?: string;
  mmap?: string;
  offloadParamsToCpu?: string;
  keepClipOnCpu?: string;
  keepControlNetOnCpu?: string;
  keepVaeOnCpu?: string;
  diffusionFlashAttn?: string;
  vaeTiling?: string;
  forceVaeOnCpu?: boolean;
  vulkanSafeMode?: boolean;
  vulkanCompatLevel?: 0 | 1 | 2;
  cfgScale?: number;
  steps?: number;
  hiresFixEnabled?: boolean;
  upscaleRequested?: boolean;
  upscalerModel?: string;
}

export interface StartSdServerResult {
  ok: boolean;
  reused?: boolean;
  baseUrl: string;
  port: number;
  localApiToken?: string;
  backend?: string;
  fallbackReason?: string;
  diagSummary?: string;
  paramsBackendArg?: string;
  batchedCfg?: boolean;
  weightType?: string;
  steps?: number;
  cfgScale?: number;
  availRamMb?: number;
  totalRamMb?: number;
  modelName?: string;
  loraModelDir?: string;
  convertedModelPath?: string;
  convertedModelField?: 'ditModelPath' | 'checkpointPath' | '';
  modelConverted?: boolean;
  sourceDeleted?: boolean;
  freedSourceBytes?: number;
}

export interface SdServerRuntimeStatus {
  running: boolean;
  exitCode: number;
  crashReason: string;
  port: number;
  baseUrl: string;
  backend: string;
  fallbackReason?: string;
  diagSummary?: string;
  modelName: string;
  loadedComponents: string;
  stage: string;
  timingSummary?: string;
  stageTeMs?: number;
  stageDitMs?: number;
  stageDitSteps?: number;
  stageHiresMs?: number;
  hiresMs?: number;
  stageVaeMs?: number;
  stageUpscaleMs?: number;
  upscaleMs?: number;
  timingCycleDone?: boolean;
  timingCycleId?: number;
  availRamMb?: number;
  totalRamMb?: number;
  lastLog: string;
  recentLogs?: string;
  logTail: string;
  hasHexagon?: boolean;
  detectedHtpDevices?: string[];
  effectiveHtpDevices?: string[];
  hexagonArch?: number;
  detectedCDSPCount?: number;
  physicalCdspCount?: number;
  liveStep?: number;
  liveTotalSteps?: number;
  alive?: boolean;
  backendKind?: string;
  cliArgsSummary?: string;
  stageStartedAtMs?: number;
  stageElapsedMs?: number;
  teStartedAtMs?: number;
  ditStartedAtMs?: number;
  hiresStartedAtMs?: number;
  vaeStartedAtMs?: number;
  upscaleStartedAtMs?: number;
  lastLogAtMs?: number;
  lastLogAgeMs?: number;
  lastPollHttpStatus?: number;
  lastPollError?: string;
  fullLogs?: string;
  logFilePath?: string;
}

export interface PollSdJobResult {
  httpStatus?: number;
  nativeDiag?: Partial<SdServerRuntimeStatus>;
  status?: string;
  savedToDisk?: boolean;
  mediaType?: 'image' | 'video';
  filePath?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  fps?: number;
  frameCount?: number;
  durationSec?: number;
  fileSize?: number;
  thumbnailDataUrl?: string;
  generationInfo?: string;
  flatDecodeDetected?: boolean;
  progress?: {
    stage?: string;
    detail?: string;
    unit?: string | null;
    completed?: number | null;
    total?: number | null;
    stage_elapsed_ms?: number;
    elapsed_ms?: number;
  };
  preview?: {
    pass?: number;
    step?: number;
    total_steps?: number;
    b64_json?: string;
    unchanged?: boolean;
  } | null;
  result?: {
    output_format?: string;
    mime_type?: string;
    fps?: number;
    frame_count?: number;
    b64_json?: string;
    images?: Array<{
      index?: number;
      b64_json?: string;
      generation_info?: string;
    }>;
  } | null;
  error?: {
    code?: string;
    message?: string;
  } | null;
}

export interface ConvertSdModelParams {
  modelPath: string;
  weightType?: string;
  outputPath?: string;
  tensorTypeRules?: string;
  cpuThreads?: number;
  overwrite?: boolean;
}

export interface SdModelConvertProgressEvent {
  stage?: 'started' | 'progress' | 'completed' | 'error';
  line?: string;
  weightType?: string;
  inputPath?: string;
  outputPath?: string;
  percent?: number;
  sizeBytes?: number;
  sourceDeleted?: boolean;
  freedSourceBytes?: number;
  error?: string;
}

export interface ConvertSdModelResult {
  ok: boolean;
  converted: boolean;
  skipped: boolean;
  inputPath: string;
  outputPath: string;
  weightType: string;
  sizeBytes?: number;
  sourceDeleted?: boolean;
  freedSourceBytes?: number;
  logTail?: string;
}

export interface RisuOtaStatus {
  hasOtaOverride: boolean;
  sha: string;
  shortSha: string;
  commitDate: string;
  commitMessage: string;
  builtAt: string;
}

export interface RisuOtaUpdateResult {
  ok: boolean;
  updated: boolean;
  upToDate?: boolean;
  sha: string;
  shortSha: string;
  commitDate: string;
  commitMessage: string;
  builtAt: string;
  message?: string;
}

export interface InstalledAppVersionInfo {
  versionName: string;
  versionCode: number;
  hasWebOtaOverride: boolean;
  webOtaSha: string;
  webOtaShortSha: string;
  webOtaBuiltAt: string;
  hasRisuOtaOverride: boolean;
  risuOtaSha: string;
  risuOtaShortSha: string;
}

export interface ComponentUpdateProgress {
  active: boolean;
  stage: string;
  component: string;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  message: string;
}

export interface WebOtaUpdateResult {
  ok: boolean;
  updated: boolean;
  upToDate?: boolean;
  sha: string;
  shortSha: string;
  builtAt: string;
  message?: string;
}

export interface PcRuntimeStatus {
  installed: boolean;
  packageName: string;
  versionName: string;
  displayName: string;
  directLaunchSupported: boolean;
  downloadUrl: string;
  releasesUrl?: string;
  recommendedVersion: string;
  approxSizeMb: number;
  imeOverlayGranted?: boolean;
  pcGamesRootPath?: string;
  imeBridgeDirPath?: string;
}

export interface RpgMakerNativeGame {
  id: string;
  title: string;
  engine:
    | 'MV'
    | 'MZ'
    | 'TYRANO'
    | 'UNITY'
    | 'GODOT'
    | 'RENPY'
    | 'TWINE'
    | 'CONSTRUCT'
    | 'GAMEMAKER'
    | 'HTML5'
    | 'WIN_UNITY'
    | 'WIN_UNREAL'
    | 'WIN_RGSS'
    | 'WIN_KIRIKIRI'
    | 'WIN_WOLF'
    | 'WIN_RENPY'
    | 'WIN_EXE';
  locale?: string;
  rootPath: string;
  managedCopy: boolean;
  managedDirPath?: string;
  coverDataUrl?: string;
  launchUrl: string;
  addedAt: number;
  exists?: boolean;
  exePath?: string;
  pcExeCandidates?: string[];
  pcContainerId?: number;
  pcScreenSize?: string;
  pcOverrideContainerConfig?: boolean;
  pcExecArgs?: string;
  pcLaunchMode?: 'wrapper' | 'direct_exe';
}

export interface MobileNodeStatusResult {
  ok: boolean;
  running: boolean;
  persistedEnabled?: boolean;
  port: number;
  token: string;
  deviceName?: string;
  soc?: string;
  lanIps: string[];
  urls: string[];
  primaryUrl: string;
  batteryPercent?: number;
  thermalStatus?: number;
  capabilities?: {
    llm: boolean;
    sd: boolean;
    upscale: boolean;
    aiCore: boolean;
  };
  enginesRunning?: {
    llm: boolean;
    sd: boolean;
  };
}

export interface KoraOnDevicePlugin {
  startMobileNode?(options?: { port?: number }): Promise<MobileNodeStatusResult>;
  stopMobileNode?(): Promise<MobileNodeStatusResult>;
  getMobileNodeStatus?(): Promise<MobileNodeStatusResult>;
  rotateMobileNodeToken?(): Promise<MobileNodeStatusResult>;
  setServerIntegrationEnabled?(options: { enabled: boolean }): Promise<{ ok: boolean; enabled: boolean }>;
  isIgnoringBatteryOptimizations?(): Promise<{ ok: boolean; ignoring: boolean }>;
  openBatteryOptimizationSettings?(): Promise<{ ok: boolean; target?: string }>;
  getEngineStatus(options?: { light?: boolean }): Promise<OnDeviceEngineStatus>;
  getHardwareMetrics(): Promise<DeviceHardwareMetrics>;
  cleanupDeviceMemory(): Promise<CleanupMemoryResult>;
  openSystemMemoryCleaner(): Promise<{ ok: boolean; target?: string }>;
  requestStoragePermission(): Promise<{ granted: boolean; openedSettings?: boolean }>;
  scanLocalModels(): Promise<{
    files: ScannedLocalFile[];
    scannedRoots: string[];
    hasAllFilesAccess: boolean;
  }>;
  pickModelFile(options?: { strictModelExt?: boolean; ggufOnly?: boolean }): Promise<PickedLocalFile>;
  pickSdModelFile(options?: {
    category?: SdVaultCategory;
    multiple?: boolean;
  }): Promise<PickedSdVaultFile & { files?: PickedSdVaultFile[] }>;
  deleteSdVaultFile(options: { filePath: string }): Promise<{
    ok: boolean;
    deleted: boolean;
    deletedBytes: number;
  }>;
  listSdVaultFiles(): Promise<{
    files: SdVaultFileEntry[];
    partialFiles?: SdVaultPartialFileEntry[];
  }>;
  importFileToVault(options: {
    sourcePath: string;
    targetVault: 'llm_vault' | 'sd_vault';
    sdCategory?: SdVaultCategory;
  }): Promise<{
    ok: boolean;
    path: string;
    name: string;
    sizeBytes: number;
    copied: boolean;
    inVault: boolean;
  }>;
  inspectVaultStorage(options?: {
    referencedPaths?: string[];
  }): Promise<VaultStorageInspectionResult>;
  cleanupVaultJunk(options: {
    paths: string[];
  }): Promise<{
    ok: boolean;
    deletedCount: number;
    freedBytes: number;
    freedMB: number;
  }>;
  deleteLocalModelFile(options: {
    filePath?: string;
    fileName?: string;
  }): Promise<{
    ok: boolean;
    deleted: boolean;
    alreadyMissing?: boolean;
    cleanedEmptyFastDir?: boolean;
    deletedBytes: number;
    freedMB: number;
    path?: string;
  }>;
  startLlamaServer(options: StartLlamaParams): Promise<StartLlamaResult>;
  stopLlamaServer(): Promise<{ ok: boolean }>;
  cancelLlamaLoad?(): Promise<{ ok: boolean }>;
  startSdServer(options: StartSdServerParams): Promise<StartSdServerResult>;
  stopSdServer(): Promise<{ ok: boolean }>;
  getSdServerStatus(options?: {
    includeLogs?: boolean;
    maxLogLines?: number;
    light?: boolean;
  }): Promise<SdServerRuntimeStatus>;
  readLastSdRunLog(): Promise<{
    ok: boolean;
    exists: boolean;
    path: string;
    sizeBytes?: number;
    updatedAtMs?: number;
    content: string;
  }>;
  pollSdJob(options: {
    url: string;
    token?: string;
    timeoutMs?: number;
    saveCompletedToDisk?: boolean;
    lastPreviewKey?: string;
    includeLogs?: boolean;
    expectedFps?: number;
  }): Promise<PollSdJobResult>;
  convertSdModel(options: ConvertSdModelParams): Promise<ConvertSdModelResult>;
  unloadAllLocalEngines(options?: {
    excludeAiCore?: boolean;
    excludeSd?: boolean;
    forceMemoryReclaim?: boolean;
  }): Promise<
    DeviceHardwareMetrics & {
      ok: boolean;
      unloadedEngines: string[];
      llamaRunning?: boolean;
      liteRtLoaded?: boolean;
      aiCoreLoaded?: boolean;
    }
  >;
  downloadModelFile(options: {
    url: string;
    fileName: string;
    subdir?: string;
    authToken?: string;
    authProvider?: 'huggingface' | 'civitai' | '';
    targetVault?: 'sd_vault' | 'llm_vault' | 'kora_models' | '';
    sdCategory?: SdVaultCategory;
    metaJson?: string;
  }): Promise<{ ok: boolean; downloadId: string; targetPath: string }>;
  getDownloadStatus(): Promise<NativeDownloadStatus>;
  cancelDownload(): Promise<{ ok: boolean }>;
  loadLiteRtModel(options: LoadLiteRtParams): Promise<LoadLiteRtResult>;
  unloadLiteRtModel(): Promise<{ ok: boolean }>;
  chatLiteRt(options: ChatLiteRtParams): Promise<ChatLiteRtResult>;
  cancelLiteRtChat(): Promise<{ ok: boolean }>;
  checkAiCoreStatus(): Promise<AiCoreStatusResult>;
  downloadAiCoreModel(): Promise<{
    ok: boolean;
    status: AiCoreAvailabilityStatus;
    modelName?: string;
    baseModelName?: string | null;
    tokenLimit?: number | null;
  }>;
  unloadAiCoreModel(): Promise<{ ok: boolean; unloaded: boolean }>;
  generateAiCoreStream(options: GenerateAiCoreParams): Promise<GenerateAiCoreResult>;
  cancelAiCoreGeneration(): Promise<{ ok: boolean }>;
  checkMlKitGenAiCapabilities(): Promise<MlKitCapabilitiesResult>;
  downloadMlKitGenAiFeature(options: {
    feature: MlKitGenAiFeatureId;
  }): Promise<{ ok: boolean; feature: MlKitGenAiFeatureId; status: MlKitFeatureAvailabilityStatus }>;
  cancelMlKitGenAiDownload?(options: {
    feature: MlKitGenAiFeatureId;
  }): Promise<{ ok: boolean; cancelled?: boolean }>;
  releaseMlKitGenAiFeature(options?: {
    feature?: MlKitGenAiFeatureId | 'all';
  }): Promise<{ ok: boolean; released: string[] }>;
  setMlKitFeatureModelSlot?(options: {
    feature: MlKitGenAiFeatureId;
    path?: string;
    name?: string;
    sizeBytes?: number;
  }): Promise<{ ok: boolean }>;
  getMlKitFeatureModelSlots?(): Promise<{
    ok: boolean;
    slots: Record<string, { name: string; path: string; sizeBytes?: number; registeredAt?: number }>;
  }>;
  runMlKitAgentTurn(options: {
    sessionId?: string;
    systemInstruction?: string;
    userMessage: string;
    tools?: MlKitAgentToolDefinition[];
    toolResults?: Array<{ id?: string; name: string; response?: Record<string, unknown>; result?: string }>;
    temperature?: number;
    topK?: number;
    maxOutputTokens?: number;
    requestId?: string;
  }): Promise<MlKitAgentTurnResult>;
  resetMlKitAgentSession(options: { sessionId: string }): Promise<{ ok: boolean }>;
  startMlKitSpeechRecognition(options?: {
    locale?: string;
    preferAdvanced?: boolean;
    requestId?: string;
  }): Promise<{ ok: boolean }>;
  stopMlKitSpeechRecognition(): Promise<{ ok: boolean }>;
  startMlKitSpeechTranslation(options?: {
    sourceLocale?: string;
    targetLocale?: string;
    requestId?: string;
  }): Promise<{ ok: boolean }>;
  stopMlKitSpeechTranslation(): Promise<{ ok: boolean }>;
  listMlKitTtsVoices(options?: {
    locale?: string;
  }): Promise<{ ok: boolean; locale?: string; voices: MlKitTtsVoiceInfo[] }>;
  synthesizeMlKitTts(options: {
    text: string;
    locale?: string;
    voiceName?: string;
    speechRate?: number;
    pitch?: number;
    requestId?: string;
  }): Promise<{ ok: boolean; voiceName?: string }>;
  stopMlKitTts(): Promise<{ ok: boolean }>;
  getSherpaVoiceStatus(): Promise<SherpaVoiceStatusResult>;
  downloadSherpaVoiceModel(options: { modelId: string }): Promise<SherpaVoiceStatusResult>;
  cancelSherpaVoiceDownload(): Promise<{ ok: boolean }>;
  startSherpaSpeechRecognition(options?: {
    modelId?: string;
    requestId?: string;
  }): Promise<{ ok: boolean; modelId?: string }>;
  stopSherpaSpeechRecognition(): Promise<{ ok: boolean }>;
  synthesizeSherpaTts(options: {
    text: string;
    speakerId?: number;
    steps?: number;
    speed?: number;
    lang?: string;
    requestId?: string;
  }): Promise<{ ok: boolean }>;
  stopSherpaTts(): Promise<{ ok: boolean }>;
  saveVoiceWavToVisibleStorage?(options: {
    wavBase64: string;
    fileName: string;
    voiceId?: string;
  }): Promise<{
    ok: boolean;
    fileName?: string;
    savedFilePath?: string;
    vaultPath?: string;
    mediaUri?: string;
    sizeBytes?: number;
  }>;
  getZonosVoiceStatus?(): Promise<ZonosVoiceStatusResult>;
  downloadZonosVoiceModel?(): Promise<ZonosVoiceStatusResult>;
  cancelZonosVoiceDownload?(): Promise<{ ok: boolean }>;
  synthesizeZonosClone?(options: {
    text: string;
    voiceId?: string;
    referenceWavBase64?: string;
    referenceWavPath?: string;
    speed?: number;
    requestId?: string;
  }): Promise<{ ok: boolean; cancelled?: boolean }>;
  stopZonosClone?(): Promise<{ ok: boolean }>;
  deleteVoiceModel?(options: { modelId: string }): Promise<{
    ok: boolean;
    modelId: string;
    deleted: boolean;
    freedBytes: number;
    freedMB: number;
    sherpaStatus?: SherpaVoiceStatusResult;
    zonosStatus?: ZonosVoiceStatusResult;
  }>;
  describeImageWithMlKit(options: {
    image?: string;
    imageUri?: string;
    imageDataUrl?: string;
  }): Promise<{ ok: boolean; description: string }>;
  summarizeWithMlKit(options: {
    text: string;
    inputType?: 'conversation' | 'article';
    outputType?: 'one_bullet' | 'two_bullets' | 'three_bullets';
    language?: 'ko' | 'en' | 'ja';
  }): Promise<{ ok: boolean; summary: string }>;
  proofreadWithMlKit(options: {
    text: string;
    inputType?: 'keyboard' | 'voice';
    language?: string;
  }): Promise<{ ok: boolean; text: string; suggestions: string[] }>;
  rewriteWithMlKit(options: {
    text: string;
    tone?: MlKitRewriteTone;
    language?: string;
  }): Promise<{ ok: boolean; text: string; suggestions: string[] }>;
  embedWithMlKit(options: {
    text?: string;
    image?: string;
    taskType?:
      | 'retrieval_query'
      | 'retrieval_document'
      | 'semantic_similarity'
      | 'classification'
      | 'clustering';
    documentTitle?: string;
  }): Promise<{ ok: boolean; vector: number[]; dimension: number; modelSignature: string }>;
  getAppCacheSize?(): Promise<{ ok: boolean; totalBytes: number; totalMB: number }>;
  clearAppCache(): Promise<{ ok: boolean; freedBytes: number; freedMB: number }>;
  getInstalledAppVersion(): Promise<InstalledAppVersionInfo>;
  getComponentUpdateProgress(): Promise<ComponentUpdateProgress>;
  setKeepAliveWorkloadState?(options: {
    llmActive?: boolean;
    imageActive?: boolean;
  }): Promise<{ ok: boolean; active: boolean }>;
  installWebOtaFromUrl(options: {
    manifestUrl: string;
    currentSha?: string;
    force?: boolean;
  }): Promise<WebOtaUpdateResult>;
  resetWebOta(): Promise<{ ok: boolean }>;
  downloadAndInstallApkUpdate(options: {
    apkUrl: string;
    fileName?: string;
    componentName?: string;
    sha256?: string;
  }): Promise<{ ok: boolean; needsInstallPermission?: boolean; apkPath?: string }>;
  getRisuOtaStatus(): Promise<RisuOtaStatus>;
  installRisuOtaFromUrl(options: {
    manifestUrl: string;
    currentSha?: string;
    currentBuiltAt?: string;
    force?: boolean;
  }): Promise<RisuOtaUpdateResult>;
  resetRisuOta(): Promise<{ ok: boolean }>;
  beginRonaModuleZipUpload?(): Promise<{ ok: boolean; uploadId: string }>;
  appendRonaModuleZipChunk?(options: {
    uploadId: string;
    chunkBase64: string;
  }): Promise<{ ok: boolean; bytesWritten: number }>;
  abortRonaModuleZipUpload?(options: { uploadId: string }): Promise<{ ok: boolean }>;
  installRonaModuleZip(options: {
    zipUrl?: string;
    uploadId?: string;
    zipBase64?: string;
    moduleId?: string;
    expectedVersion?: string;
    keepVersions?: number;
  }): Promise<{
    ok: boolean;
    moduleId: string;
    version: string;
    vaultPath: string;
    manifestJson: string;
    entryPath: string;
    entryHtml: string;
    files: Record<string, { path: string; mime: string; content: string }>;
    bundledPaths: string[];
    iconDataUrl?: string;
    installedVersions: string[];
  }>;
  listRonaVaultModules(): Promise<{
    ok: boolean;
    modules: Array<{
      moduleId: string;
      versions: Array<{
        version: string;
        vaultPath: string;
        installedAtMs: number;
        manifestJson: string;
      }>;
    }>;
  }>;
  readRonaVaultModuleBundle(options: {
    moduleId: string;
    version: string;
  }): Promise<{
    ok: boolean;
    moduleId: string;
    version: string;
    vaultPath: string;
    manifestJson: string;
    entryPath: string;
    entryHtml: string;
    files: Record<string, { path: string; mime: string; content: string }>;
    bundledPaths: string[];
    iconDataUrl?: string;
  }>;
  deleteRonaVaultModule(options: {
    moduleId: string;
    version?: string;
  }): Promise<{ ok: boolean; deleted: boolean }>;
  openWebUiBrowser(options: {
    url: string;
    title?: string;
    desktopMode?: boolean;
    autoCapture?: boolean;
    comfyUrl?: string;
    forgeUrl?: string;
    customUrl?: string;
    koreanCsv?: string;
  }): Promise<{ ok: boolean }>;
  drainCapturedWebUiImages(options?: { deferDelete?: boolean }): Promise<{
    images: Array<{
      id: string;
      queueKey?: string;
      dataUrl: string;
      mediaType?: 'image' | 'video';
      mimeType?: string;
      thumbnailDataUrl?: string;
      durationSec?: number;
      prompt: string;
      width: number;
      height: number;
      model: string;
      fileName?: string;
      nativePath?: string;
      sourceUrl?: string;
      contentHash?: string;
      fileSize?: number;
      createdAt?: string;
    }>;
  }>;
  ackCapturedWebUiImages(options: { keys: string[] }): Promise<{
    ok: boolean;
    deletedCount: number;
  }>;
  scanExternalGalleryImages(options?: {
    existingIds?: string[];
    existingHashes?: string[];
    existingFileKeys?: string[];
    existingItems?: Array<{
      id: string;
      source?: string;
      fileName?: string;
      nativePath?: string;
      mediaUri?: string;
      contentHash?: string;
      fileSize?: number;
    }>;
    limit?: number;
  }): Promise<{
    images: Array<{
      id: string;
      dataUrl: string;
      mediaType?: 'image' | 'video';
      mimeType?: string;
      thumbnailDataUrl?: string;
      durationSec?: number;
      prompt: string;
      width: number;
      height: number;
      model: string;
      source: 'webui';
      fileName?: string;
      nativePath?: string;
      mediaUri?: string;
      contentHash?: string;
      fileSize?: number;
      createdAt?: string;
    }>;
    pruneIds?: string[];
    scannedCount: number;
    hasMore: boolean;
  }>;
  openExternalUrl?(options: { url: string }): Promise<{ ok: boolean }>;
  beginNativeFileSave(options: {
    fileName: string;
    mimeType?: string;
    subDir?: string;
  }): Promise<{ ok: boolean; sessionId: string; displayPath: string }>;
  appendNativeFileChunk(options: {
    sessionId: string;
    base64: string;
  }): Promise<{ ok: boolean; bytesWritten: number }>;
  finishNativeFileSave(options: {
    sessionId: string;
    abort?: boolean;
  }): Promise<{ ok: boolean; fileName?: string; displayPath?: string; bytesWritten?: number; aborted?: boolean }>;
  deleteExternalGalleryImages(options: {
    items: Array<{
      id: string;
      source?: string;
      fileName?: string;
      nativePath?: string;
      mediaUri?: string;
      contentHash?: string;
      fileSize?: number;
    }>;
  }): Promise<{
    ok: boolean;
    deletedFiles: number;
    deletedMediaRows: number;
  }>;
  saveGalleryImagesToDevice(options: {
    items: Array<{
      dataUrl: string;
      fileName: string;
      nativePath?: string;
      mediaUri?: string;
      mimeType?: string;
    }>;
  }): Promise<{
    ok: boolean;
    savedCount: number;
    failedCount?: number;
    errorCode?: string;
    errorMessage?: string;
  }>;
  pickRpgMakerFolder(): Promise<RpgMakerNativeGame>;
  importRpgMakerZip(options?: { charset?: string }): Promise<RpgMakerNativeGame>;
  registerRpgMakerGamePath(options: { path: string }): Promise<RpgMakerNativeGame>;
  scanRpgMakerGames(): Promise<{
    games: RpgMakerNativeGame[];
    scannedRoots: string[];
    hasAllFilesAccess: boolean;
    addedCount: number;
  }>;
  listRpgMakerGames(): Promise<{ games: RpgMakerNativeGame[] }>;
  deleteRpgMakerGame(options: { id: string }): Promise<{ ok: boolean; removed: boolean }>;
  getPcRuntimeStatus(): Promise<PcRuntimeStatus>;
  requestPcImeOverlayPermission(): Promise<{ granted: boolean; openedSettings?: boolean }>;
  startPcImeOverlay(options?: { stop?: boolean }): Promise<{
    ok: boolean;
    active: boolean;
    permissionNeeded?: boolean;
    imeBridgeDirPath?: string;
  }>;
  openPcRuntimeApp(options?: { packageName?: string; startOverlay?: boolean }): Promise<{ ok: boolean }>;
  uninstallPcRuntime(options: { packageName: string }): Promise<{ ok: boolean }>;
  launchPcGame(options: {
    gameId: string;
    title: string;
    exePath: string;
    rootPath?: string;
    packageName?: string;
    containerId?: number;
    screenSize?: string;
    overrideContainerConfig?: boolean;
    locale?: string;
    execArgs?: string;
    launchMode?: 'wrapper' | 'direct_exe';
  }): Promise<{
    ok: boolean;
    title?: string;
    shortcutPath: string;
    packageName: string;
    launchMode?: 'direct' | 'app_open';
    pcLaunchMode?: 'wrapper' | 'direct_exe';
    launchTarget?: string;
    gameFolderPath?: string;
    imeBridgeDirPath?: string;
    needsFolderImportHint?: boolean;
    imeOverlayActive?: boolean;
    imeOverlayPermissionNeeded?: boolean;
  }>;
  readPcGameLaunchLog(options: {
    exePath?: string;
    rootPath?: string;
  }): Promise<{
    ok: boolean;
    exists: boolean;
    path: string;
    sizeBytes?: number;
    content: string;
  }>;
  updatePcGameConfig(options: {
    gameId: string;
    exePath?: string;
    containerId?: number;
    screenSize?: string;
    overrideContainerConfig?: boolean;
    execArgs?: string;
    launchMode?: 'wrapper' | 'direct_exe';
  }): Promise<RpgMakerNativeGame>;
  saveLocaleConfig(options: { configJson: string }): Promise<{ ok: boolean }>;
  pickAndRepairMojibakeFolder(options: {
    sourceCharset: string;
    dryRun?: boolean;
  }): Promise<{
    ok: boolean;
    folderPath: string;
    scannedCount: number;
    repairedCount: number;
    samples: Array<{ before: string; after: string }>;
  }>;
  repairMojibakeFolder(options: {
    path: string;
    sourceCharset: string;
    dryRun?: boolean;
  }): Promise<{
    ok: boolean;
    folderPath: string;
    scannedCount: number;
    repairedCount: number;
    samples: Array<{ before: string; after: string }>;
  }>;
  setScreenOrientation(options: {
    orientation: 'landscape' | 'portrait' | 'auto';
  }): Promise<{ ok: boolean; orientation: string }>;
  setImmersiveMode(options: {
    enabled: boolean;
  }): Promise<{ ok: boolean; enabled: boolean }>;
  setAppLocale(options: {
    language: string;
  }): Promise<{ ok: boolean; language: string }>;
  listMediaVault(): Promise<{
    items: Array<Record<string, unknown>>;
    vaultPath: string;
    legacyVaultPath?: string;
  }>;
  importMediaVaultZip(options?: {
    charset?: string;
  }): Promise<Record<string, unknown>>;
  pickMediaVaultFiles(options?: {
    multiple?: boolean;
    title?: string;
  }): Promise<Record<string, unknown>>;
  deleteMediaVaultItem(options: { id: string }): Promise<{ ok: boolean }>;
  deleteMediaSourceZip(options: {
    sourceZipToken?: string;
    sourceZipPath?: string;
  }): Promise<{ ok: boolean; deleted: boolean; message: string }>;
  getMediaStreamUrl(options: {
    itemId: string;
    trackIndex?: number;
    relPath?: string;
  }): Promise<{
    url: string;
    webViewUrl: string;
    mimeType: string;
    sizeBytes: number;
    rangeSupported: boolean;
  }>;
  openMediaPlayer(options: {
    itemId?: string;
    trackIndex?: number;
    playlistId?: string;
    startPositionMs?: number;
    backgroundPlay?: boolean;
    koSubtitle?: boolean;
  }): Promise<{ ok: boolean }>;
  openExternalMediaPlayer(options: {
    itemId: string;
    trackIndex?: number;
    relPath?: string;
  }): Promise<{ ok: boolean; uri?: string }>;
  getMediaPlaybackState(): Promise<Record<string, unknown>>;
  controlMediaPlayback(options: {
    action: 'play' | 'pause' | 'toggle' | 'seek_delta' | 'next' | 'prev' | 'stop';
    deltaMs?: number;
  }): Promise<Record<string, unknown>>;
  getMediaPlaylists(): Promise<{ playlists: Array<Record<string, unknown>> }>;
  saveMediaPlaylists(options: {
    playlists: Array<Record<string, unknown>>;
  }): Promise<{ playlists: Array<Record<string, unknown>> }>;
  getMediaSettings(): Promise<Record<string, unknown>>;
  saveMediaSettings(options: {
    patch: Record<string, unknown>;
  }): Promise<Record<string, unknown>>;
  getMediaSubtitleStatus(): Promise<Record<string, unknown>>;
  downloadMediaAsrModel(): Promise<Record<string, unknown>>;
  cancelMediaAsrModelDownload(): Promise<{ ok: boolean }>;
  clearMediaSubtitleCache(options: {
    itemId: string;
    trackIndex?: number;
  }): Promise<{ ok: boolean; deletedCount: number }>;
  startMediaSubtitleBatchTranslate(options: {
    itemId: string;
    folderPrefix?: string;
    forceRetranslate?: boolean;
  }): Promise<Record<string, unknown>>;
  getMediaSubtitleBatchStatus(): Promise<Record<string, unknown>>;
  cancelMediaSubtitleBatchTranslate(): Promise<Record<string, unknown>>;
  readMediaVaultTextFile(options: {
    itemId: string;
    relPath: string;
    charset?: string;
    maxBytes?: number;
  }): Promise<{
    text: string;
    charset: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    truncated: boolean;
  }>;
  getMediaPdfInfo(options: {
    itemId: string;
    relPath: string;
  }): Promise<{
    pageCount: number;
    fileName: string;
    sizeBytes: number;
  }>;
  renderMediaPdfPage(options: {
    itemId: string;
    relPath: string;
    pageIndex: number;
    maxWidth?: number;
  }): Promise<{
    pageIndex: number;
    pageCount: number;
    width: number;
    height: number;
    dataUrl: string;
  }>;
  extractNestedMediaZip(options: {
    itemId: string;
    relPath: string;
    charset?: string;
    deleteAfterExtract?: boolean;
  }): Promise<Record<string, unknown>>;
  getEmbeddingGemmaStatus(): Promise<{
    available: boolean;
    loaded: boolean;
    loadedModel: string;
    backend: string;
    precision: 'bfloat16' | 'float32';
    allowedPrecisions: Array<'bfloat16' | 'float32'>;
    float16Forbidden: boolean;
    models: Array<{ name: string; path: string; sizeBytes: number }>;
  }>;
  unloadEmbeddingGemma(): Promise<{ ok: boolean }>;
  embedWithEmbeddingGemma(options: {
    text?: string;
    imageDataUrl?: string;
    modelPath?: string;
    precision?: 'auto' | 'bfloat16' | 'float32';
    isQuery?: boolean;
  }): Promise<{
    ok: boolean;
    embedding: number[];
    dimension: number;
    precision: 'bfloat16' | 'float32';
    backend: string;
    modelName: string;
  }>;
  searchGalleryWithEmbeddingGemma(options: {
    query: string;
    items: Array<{ id: string; filePath?: string; caption?: string }>;
    topK?: number;
    modelPath?: string;
    precision?: 'auto' | 'bfloat16' | 'float32';
    requestId?: number;
  }): Promise<{
    ok: boolean;
    available?: boolean;
    cancelled?: boolean;
    hits: Array<{ id: string; score: number; source: 'image' | 'caption' }>;
    precision: 'bfloat16' | 'float32';
    backend?: string;
    modelName?: string;
  }>;
  searchMediaScenesWithEmbeddingGemma(options: {
    itemId: string;
    trackIndex?: number;
    query: string;
    maxFrames?: number;
    topK?: number;
    modelPath?: string;
    precision?: 'auto' | 'bfloat16' | 'float32';
  }): Promise<{
    ok: boolean;
    hits: Array<{
      itemId: string;
      trackIndex: number;
      title: string;
      timestampMs: number;
      score: number;
      source: 'visual' | 'subtitle';
      snippet: string;
    }>;
    usedEmbedding: boolean;
    precision: 'bfloat16' | 'float32';
    backend?: string;
    modelName?: string;
    message?: string;
  }>;
  startNeodragonVideoJob?(options: {
    prompt: string;
    negativePrompt?: string;
    inputMode: 't2v' | 'i2v';
    initImageBase64?: string;
    fitMode?: 'contain_pad' | 'crop_frame' | 'match_source';
    padColor?: string;
    fps?: number;
    targetFrames?: number;
    steps?: number;
    cfgScale?: number;
    seed?: number;
    preferredBackend?: 'auto' | 'litert_cpu' | 'qairt_htp';
    paths: {
      dt5Encoder: string;
      contextAdapter: string;
      clipLEncoder: string;
      clipGEncoder: string;
      ditStage0: string;
      ditStage1: string;
      ditStage2: string;
      vaeEncoder: string;
      vaeDecoder: string;
      clipVocab: string;
      clipMerges: string;
      t5SpieceModel: string;
      ssd1bClipL?: string;
      ssd1bClipG?: string;
      ssd1bUnet?: string;
      ssd1bVaeDecoder?: string;
      qairtContextDir?: string;
    };
  }): Promise<{ ok: boolean; jobId: string }>;
  getNeodragonVideoJobStatus?(options: { jobId?: string }): Promise<{
    jobId?: string;
    status: 'running' | 'completed' | 'cancelled' | 'failed';
    stage?: string;
    phase?: string;
    percent?: number;
    step?: number;
    totalSteps?: number;
    chunkIndex?: number;
    totalChunks?: number;
    framesDone?: number;
    targetFrames?: number;
    backend?: string;
    stageTeMs?: number;
    stageDitMs?: number;
    stageDitSteps?: number;
    stageVaeMs?: number;
    timingSummary?: string;
    savedToDisk?: boolean;
    filePath?: string;
    mimeType?: string;
    fileSize?: number;
    width?: number;
    height?: number;
    fps?: number;
    frameCount?: number;
    durationSec?: number;
    thumbnailDataUrl?: string;
    error?: string;
  }>;
  cancelNeodragonVideoJob?(): Promise<{ ok: boolean }>;
  addListener?(
    eventName: 'mediaAsrDownloadProgress',
    listenerFunc: (event: {
      phase: string;
      percent: number;
      downloadedMB?: number;
      totalMB?: number;
    }) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    eventName: 'liteRtChunk',
    listenerFunc: (event: { requestId?: string; delta?: string; replace?: boolean; text?: string }) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    eventName: 'aiCoreChunk',
    listenerFunc: (event: AiCoreChunkEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    eventName: 'aiCoreDownload',
    listenerFunc: (event: AiCoreDownloadEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    eventName: 'mlKitDownload',
    listenerFunc: (event: MlKitDownloadEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    eventName: 'mlKitSpeechEvent',
    listenerFunc: (event: MlKitSpeechEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    eventName: 'sherpaSpeechEvent',
    listenerFunc: (event: SherpaSpeechEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    eventName: 'sherpaTtsEvent',
    listenerFunc: (event: SherpaTtsEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    eventName: 'sherpaVoiceDownloadProgress',
    listenerFunc: (event: SherpaVoiceDownloadProgressEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    eventName: 'zonosVoiceDownloadProgress',
    listenerFunc: (event: ZonosVoiceDownloadProgressEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    eventName: 'mlKitSpeechTranslationEvent',
    listenerFunc: (event: MlKitSpeechTranslationEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    eventName: 'mlKitTtsEvent',
    listenerFunc: (event: MlKitTtsEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    eventName: 'mlKitAgentEvent',
    listenerFunc: (event: MlKitAgentEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    eventName: 'mobileNodeStatusChanged',
    listenerFunc: (event: MobileNodeStatusResult) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener?(
    eventName: 'sdModelConvertProgress',
    listenerFunc: (event: SdModelConvertProgressEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const RawKoraOnDevice = registerPlugin<KoraOnDevicePlugin>('KoraOnDevice');
export const KoraQwen3Tts = registerPlugin<KoraQwen3TtsPlugin>('KoraQwen3Tts');

const NATIVE_ENGINE_SLOT_GUARDS: Record<string, { slot: string; label: string }> = {
  startSdServer: { slot: 'lana', label: 'Lana' },
  generateSdImage: { slot: 'lana', label: 'Lana' },
  startNeodragonVideoJob: { slot: 'lana', label: 'Lana' },
  openMediaPlayer: { slot: 'media-player', label: '미디어' },
  downloadMediaAsrModel: { slot: 'media-player', label: '미디어' },
  searchMediaScenesWithEmbeddingGemma: { slot: 'media-player', label: '미디어' },
  startPcImeOverlay: { slot: 'game-player', label: '게임' },
};

function isSlotOtaModuleInstalled(slot: string): boolean {
  try {
    const raw = window.localStorage.getItem('rona_installed_modules_registry_v1');
    if (!raw) return false;
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return false;
    return list.some(
      (m: { mode?: string; slot?: string; enabled?: boolean; activeVersion?: string }) =>
        m && m.mode === 'slot-override' && m.slot === slot && m.enabled && Boolean(m.activeVersion)
    );
  } catch {
    return false;
  }
}

export interface PendingLocalSdUpscaleHint {
  hiresFixEnabled: boolean;
  upscaleRequested: boolean;
  upscalerModel: string;
}

let pendingLocalSdUpscaleHint: PendingLocalSdUpscaleHint | null = null;

export function setPendingLocalSdUpscaleHint(hint: PendingLocalSdUpscaleHint | null): void {
  pendingLocalSdUpscaleHint = hint;
}

// Guard native engine entrypoints so embedded engines never load when their UI module is uninstalled.
export const KoraOnDevice: KoraOnDevicePlugin = new Proxy(RawKoraOnDevice, {
  get(target, prop, receiver) {
    if (typeof prop === 'string' && !isNativeAndroidApp() && isDesktopApp()) {
      const desktopImpl = getDesktopKoraOnDeviceMethod(prop);
      if (desktopImpl) return desktopImpl;
    }
    const val = Reflect.get(target, prop, receiver);
    if (typeof prop === 'string' && typeof val === 'function') {
      const guard = NATIVE_ENGINE_SLOT_GUARDS[prop];
      if (guard) {
        return (...args: unknown[]) => {
          if (!isSlotOtaModuleInstalled(guard.slot)) {
            return Promise.reject(
              new Error(`${guard.label} 모듈이 설치되어 있지 않습니다. 앱 관리에서 먼저 설치해 주세요.`)
            );
          }
          if (prop === 'startSdServer' && pendingLocalSdUpscaleHint && args[0] && typeof args[0] === 'object') {
            const opts = args[0] as StartSdServerParams;
            const merged: StartSdServerParams = {
              ...opts,
              hiresFixEnabled: opts.hiresFixEnabled ?? pendingLocalSdUpscaleHint.hiresFixEnabled,
              upscaleRequested: opts.upscaleRequested ?? pendingLocalSdUpscaleHint.upscaleRequested,
              upscalerModel: opts.upscalerModel ?? (pendingLocalSdUpscaleHint.upscalerModel || undefined),
            };
            return (val as (...a: unknown[]) => unknown).apply(target, [merged, ...args.slice(1)]);
          }
          return (val as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
    }
    return val;
  },
});

export { isDesktopApp };

export function isNativeAndroidApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

const EMPTY_MOBILE_NODE_STATUS: MobileNodeStatusResult = {
  ok: false,
  running: false,
  port: 18790,
  token: '',
  lanIps: [],
  urls: [],
  primaryUrl: '',
};

export async function startMobileNode(options?: { port?: number }): Promise<MobileNodeStatusResult> {
  if (!isNativeAndroidApp() || typeof KoraOnDevice.startMobileNode !== 'function') {
    return { ...EMPTY_MOBILE_NODE_STATUS };
  }
  return KoraOnDevice.startMobileNode(options);
}

export async function stopMobileNode(): Promise<MobileNodeStatusResult> {
  if (!isNativeAndroidApp() || typeof KoraOnDevice.stopMobileNode !== 'function') {
    return { ...EMPTY_MOBILE_NODE_STATUS };
  }
  return KoraOnDevice.stopMobileNode();
}

export async function getMobileNodeStatus(): Promise<MobileNodeStatusResult> {
  if (!isNativeAndroidApp() || typeof KoraOnDevice.getMobileNodeStatus !== 'function') {
    return { ...EMPTY_MOBILE_NODE_STATUS };
  }
  return KoraOnDevice.getMobileNodeStatus();
}

export async function rotateMobileNodeToken(): Promise<MobileNodeStatusResult> {
  if (!isNativeAndroidApp() || typeof KoraOnDevice.rotateMobileNodeToken !== 'function') {
    return { ...EMPTY_MOBILE_NODE_STATUS };
  }
  return KoraOnDevice.rotateMobileNodeToken();
}

export async function setServerIntegrationEnabled(
  enabled: boolean
): Promise<{ ok: boolean; enabled: boolean }> {
  if (!isNativeAndroidApp() || typeof KoraOnDevice.setServerIntegrationEnabled !== 'function') {
    return { ok: true, enabled };
  }
  return KoraOnDevice.setServerIntegrationEnabled({ enabled });
}

export async function isIgnoringBatteryOptimizations(): Promise<{ ok: boolean; ignoring: boolean }> {
  if (!isNativeAndroidApp() || typeof KoraOnDevice.isIgnoringBatteryOptimizations !== 'function') {
    return { ok: false, ignoring: true };
  }
  return KoraOnDevice.isIgnoringBatteryOptimizations();
}

export async function openBatteryOptimizationSettings(): Promise<{ ok: boolean; target?: string }> {
  if (!isNativeAndroidApp() || typeof KoraOnDevice.openBatteryOptimizationSettings !== 'function') {
    return { ok: false };
  }
  return KoraOnDevice.openBatteryOptimizationSettings();
}

export async function getSherpaVoiceStatus(): Promise<SherpaVoiceStatusResult | null> {
  if (!isNativeAndroidApp() || typeof KoraOnDevice.getSherpaVoiceStatus !== 'function') {
    return null;
  }
  try {
    return await KoraOnDevice.getSherpaVoiceStatus();
  } catch {
    return null;
  }
}

export async function downloadSherpaVoiceModel(modelId: string): Promise<SherpaVoiceStatusResult> {
  if (!isNativeAndroidApp() || typeof KoraOnDevice.downloadSherpaVoiceModel !== 'function') {
    throw new Error('안드로이드 기기에서만 온디바이스 음성 모델을 설치할 수 있습니다.');
  }
  return KoraOnDevice.downloadSherpaVoiceModel({ modelId });
}

export async function cancelSherpaVoiceDownload(): Promise<void> {
  if (!isNativeAndroidApp() || typeof KoraOnDevice.cancelSherpaVoiceDownload !== 'function') {
    return;
  }
  await KoraOnDevice.cancelSherpaVoiceDownload().catch(() => undefined);
}

export async function getZonosVoiceStatus(): Promise<ZonosVoiceStatusResult | null> {
  if (!isNativeAndroidApp() || typeof KoraOnDevice.getZonosVoiceStatus !== 'function') {
    return null;
  }
  try {
    return await KoraOnDevice.getZonosVoiceStatus();
  } catch {
    return null;
  }
}

export async function downloadZonosVoiceModel(): Promise<ZonosVoiceStatusResult> {
  if (!isNativeAndroidApp() || typeof KoraOnDevice.downloadZonosVoiceModel !== 'function') {
    throw new Error('안드로이드 기기에서만 모바일 ZONOS3-Mini 복제 모델을 설치할 수 있습니다.');
  }
  return KoraOnDevice.downloadZonosVoiceModel();
}

export async function cancelZonosVoiceDownload(): Promise<void> {
  if (!isNativeAndroidApp() || typeof KoraOnDevice.cancelZonosVoiceDownload !== 'function') {
    return;
  }
  await KoraOnDevice.cancelZonosVoiceDownload().catch(() => undefined);
}

export async function getQwen3TtsStatus(): Promise<Qwen3TtsStatusResult | null> {
  if (!isNativeAndroidApp() || typeof KoraQwen3Tts.getStatus !== 'function') {
    return null;
  }
  try {
    return await KoraQwen3Tts.getStatus();
  } catch {
    return null;
  }
}

export async function downloadQwen3TtsModel(modelId: string): Promise<Qwen3TtsStatusResult> {
  if (!isNativeAndroidApp() || typeof KoraQwen3Tts.downloadModel !== 'function') {
    throw new Error('안드로이드 기기에서만 온디바이스 Qwen3-TTS 모델을 설치할 수 있습니다.');
  }
  return KoraQwen3Tts.downloadModel({ modelId });
}

export async function cancelQwen3TtsDownload(): Promise<void> {
  if (!isNativeAndroidApp() || typeof KoraQwen3Tts.cancelDownload !== 'function') {
    return;
  }
  await KoraQwen3Tts.cancelDownload().catch(() => undefined);
}

export async function deleteQwen3TtsModel(modelId: string): Promise<{
  ok: boolean;
  modelId: string;
  deleted: boolean;
  freedBytes: number;
  freedMB: number;
  status?: Qwen3TtsStatusResult;
}> {
  if (!isNativeAndroidApp() || typeof KoraQwen3Tts.deleteModel !== 'function') {
    throw new Error('안드로이드 기기에서만 온디바이스 Qwen3-TTS 모델을 삭제할 수 있습니다.');
  }
  const res = await KoraQwen3Tts.deleteModel({ modelId });
  return {
    ok: Boolean(res?.ok),
    modelId: res?.modelId || modelId,
    deleted: Boolean(res?.deleted),
    freedBytes: Number(res?.freedBytes) || 0,
    freedMB: Number(res?.freedMB) || 0,
    status: res?.status,
  };
}

export async function stopQwen3Tts(): Promise<void> {
  if (!isNativeAndroidApp() || typeof KoraQwen3Tts.stop !== 'function') {
    return;
  }
  await KoraQwen3Tts.stop().catch(() => undefined);
}

export async function synthesizeOnDeviceQwen3Clone(options: {
  text: string;
  referenceWavPath?: string;
  referenceWavBase64?: string;
  voiceId?: string;
  referenceText?: string;
  promptText?: string;
  speed?: number;
  language?: string;
  modelId?: string;
}): Promise<Qwen3TtsSynthesizeResult> {
  if (!isNativeAndroidApp() || typeof KoraQwen3Tts.synthesizeClone !== 'function') {
    throw new Error('안드로이드 기기에서만 온디바이스 Qwen3-TTS 보이스 클로닝을 실행할 수 있습니다.');
  }
  return KoraQwen3Tts.synthesizeClone(options);
}

export async function designOnDeviceQwen3Voice(options: {
  description: string;
  text: string;
  speed?: number;
  pitch?: number;
  language?: string;
  modelId?: string;
}): Promise<Qwen3TtsSynthesizeResult> {
  if (!isNativeAndroidApp() || typeof KoraQwen3Tts.designVoice !== 'function') {
    throw new Error('안드로이드 기기에서만 온디바이스 보이스 디자인을 실행할 수 있습니다.');
  }
  return KoraQwen3Tts.designVoice(options);
}

export async function synthesizeOnDeviceQwen3CustomVoice(options: {
  speaker: string;
  instruction?: string;
  text: string;
  speed?: number;
  pitch?: number;
  language?: string;
}): Promise<Qwen3TtsSynthesizeResult> {
  if (!isNativeAndroidApp() || typeof KoraQwen3Tts.synthesizeCustomVoice !== 'function') {
    throw new Error('안드로이드 기기에서만 온디바이스 커스텀 보이스를 실행할 수 있습니다.');
  }
  return KoraQwen3Tts.synthesizeCustomVoice(options);
}

export async function deleteNativeVoiceModel(modelId: string): Promise<{
  ok: boolean;
  modelId: string;
  deleted: boolean;
  freedBytes: number;
  freedMB: number;
  message?: string;
  error?: string;
  sherpaStatus?: SherpaVoiceStatusResult;
  zonosStatus?: ZonosVoiceStatusResult;
}> {
  if (!isNativeAndroidApp() || typeof KoraOnDevice.deleteVoiceModel !== 'function') {
    throw new Error('안드로이드 기기에서만 온디바이스 음성 모델을 삭제할 수 있습니다.');
  }
  return KoraOnDevice.deleteVoiceModel({ modelId });
}

/**
 * Builds complete StartLlamaParams from EngineSettings so Home, LocalModels, ChatWorkspace,
 * and EngineSettings all launch llama-server with identical KV cache, Flash Attention, and Chat Template flags.
 */
export function buildStartLlamaParams(
  modelPath: string,
  settings: EngineSettings,
  options?: { mmprojPath?: string }
): StartLlamaParams {
  const maxMem = settings.llamaMaxMemoryMode !== false;
  const effLlamaThreads =
    typeof settings.llamaThreads === 'number' && Number.isFinite(settings.llamaThreads)
      ? Math.max(0, Math.round(settings.llamaThreads))
      : 0;
  const effLlamaThreadsBatch =
    typeof settings.llamaThreadsBatch === 'number' && Number.isFinite(settings.llamaThreadsBatch)
      ? Math.max(0, Math.round(settings.llamaThreadsBatch))
      : 0;
  const rawDraft = (settings.llamaDraftModelPath || '').trim();
  const safeDraft =
    rawDraft && rawDraft.toLowerCase() !== modelPath.trim().toLowerCase() ? rawDraft : undefined;
  const rawMtpModel = (settings.llamaSpecMtpModelPath || '').trim();
  const safeMtpModel =
    rawMtpModel && rawMtpModel.toLowerCase() !== modelPath.trim().toLowerCase()
      ? rawMtpModel
      : undefined;
  const effMtpDraftMax =
    typeof settings.llamaSpecMtpDraftMax === 'number' && Number.isFinite(settings.llamaSpecMtpDraftMax)
      ? Math.max(1, Math.min(4, Math.round(settings.llamaSpecMtpDraftMax)))
      : 2;
  return {
    modelPath,
    port: 8080,
    contextSize: settings.contextSize,
    threads: effLlamaThreads,
    threadsBatch: effLlamaThreadsBatch,
    batchSize: settings.batchSize,
    ubatchSize: settings.ubatchSize,
    nGpuLayers: settings.nGpuLayers,
    kvCacheTypeK: settings.kvCacheTypeK,
    kvCacheTypeV: settings.kvCacheTypeV,
    flashAttn: settings.flashAttn || 'auto',
    useMmap: maxMem ? true : settings.useMmap !== false,
    useMlock: maxMem ? false : Boolean(settings.useMlock),
    contextShift: settings.contextShift,
    useJinja: settings.useJinja,
    chatTemplateMode: settings.chatTemplateMode,
    customChatTemplate: settings.customChatTemplate,
    ropeFreqBase: settings.ropeFreqBase,
    ropeFreqScale: settings.ropeFreqScale,
    accelerator: settings.llamaAccelerator || 'auto',
    moeMode: settings.llamaMoeMode || 'auto',
    nCpuMoe:
      typeof settings.llamaNCpuMoe === 'number' && Number.isFinite(settings.llamaNCpuMoe)
        ? Math.max(0, Math.round(settings.llamaNCpuMoe))
        : 0,
    mmprojPath: options?.mmprojPath || undefined,
    maxMemoryMode: maxMem,
    parallelSlots: settings.llamaParallelSlots ?? 1,
    reasoningFormat: settings.llamaReasoningFormat ?? 'deepseek',
    enableThinking: settings.enableThinking !== false,
    vulkanSafeMode: settings.llamaVulkanSafeMode !== false,
    specNgramEnabled: Boolean(settings.llamaSpecNgramEnabled),
    specMtpEnabled: Boolean(settings.llamaSpecMtpEnabled),
    specMtpModelPath: safeMtpModel,
    specMtpDraftMax: effMtpDraftMax,
    draftModelPath: safeDraft,
    extraArgs: (settings.llamaExtraArgs || '').trim() || undefined,
  };
}
