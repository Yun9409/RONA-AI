export const RONA_SDK_VERSION = '1.5.1' as const;
export const RONA_BRIDGE_VERSION = '1.5.1' as const;

export type RonaPermission =
  | 'llm'
  | 'images'
  | 'videos'
  | 'gallery'
  | 'memories'
  | 'memory'
  | 'docs'
  | 'characters'
  | 'models'
  | 'model_hub'
  | 'tags'
  | 'audio'
  | 'storage.shared'
  | 'ui'
  | 'ipc'
  | 'fs'
  | 'encoding'
  | 'games'
  | 'media'
  | 'voice'
  | 'aicore'
  | 'agents'
  | 'webui'
  | 'rag'
  | 'group_chat'
  | 'presets'
  | 'device_sync'
  | 'asset_studio'
  | 'net.proxy';

export type RonaExtensionPermission = RonaPermission;

export type RonaModuleMode = 'slot-override' | 'workspace-tile' | 'background';
export type RonaModuleSlot =
  | 'encoding-fix'
  | 'game-player'
  | 'lana'
  | 'media-player'
  | 'aicore-lab'
  | 'agent-hub'
  | 'webui-studio'
  | 'memory-docs'
  | 'memory_docs'
  | 'tag_dict'
  | 'gallery'
  | 'model-hub'
  | 'model_hub'
  | 'workshop'
  | 'group_chat'
  | 'presets'
  | 'device_sync'
  | 'asset_studio';

export type RonaExtensionSlot = RonaModuleSlot;

export type RonaModuleInstallKind = 'miniapp' | 'bundle_pack';

export type RonaModuleCategory =
  | 'creative'
  | 'voice'
  | 'engine'
  | 'memory'
  | 'tools'
  | 'entertainment';

export interface RonaServiceDescriptor {
  id: string;
  extensionId?: string;
  capability: string;
  name: string;
  description?: string;
  version?: string;
}

export interface RonaCompanionPackageSpec {
  id?: string;
  kind: 'tag_data' | 'data' | 'engine' | 'bundle';
  label?: string;
  downloadUrl?: string;
  version?: string;
  sizeBytes?: number;
}

export interface RonaExtensionManifest {
  schemaVersion?: '1.0';
  id?: string;
  name: string;
  version?: string;
  tagline?: string;
  description?: string;
  author?: string;
  entry?: string;
  entryUrl?: string;
  icon?: string;
  accent?: string;
  category?: RonaModuleCategory;
  installKind?: RonaModuleInstallKind;
  sizeBytes?: number;
  sha256?: string;
  mode?: RonaModuleMode;
  slot?: RonaModuleSlot;
  repo?: string;
  minBridgeVersion?: string;
  permissions?: RonaPermission[];
  providers?: Array<Omit<RonaServiceDescriptor, 'extensionId'>>;
  companionPackages?: RonaCompanionPackageSpec[];
}

export interface RonaOtaModuleCatalogEntry {
  id: string;
  name: string;
  tagline?: string;
  description?: string;
  icon?: string;
  accent?: string;
  category?: RonaModuleCategory;
  installKind?: RonaModuleInstallKind;
  slot?: RonaModuleSlot | null;
  mode: RonaModuleMode;
  repo: string;
  latestVersion: string;
  downloadUrl: string;
  sizeBytes?: number;
  sha256?: string;
  minBridgeVersion?: string;
  updatedAt: string;
  companionPackages?: RonaCompanionPackageSpec[];
}

export interface RonaOtaModuleCatalog {
  schemaVersion?: '1.0';
  updatedAt: string;
  modules: RonaOtaModuleCatalogEntry[];
}

export interface RonaInstalledModuleVersion {
  version: string;
  installedAt: string;
  vaultPath?: string;
  manifest: RonaExtensionManifest;
}

export interface RonaInstalledModuleRecord {
  moduleId: string;
  packId: string;
  name: string;
  tagline?: string;
  description?: string;
  icon?: string;
  accent?: string;
  category?: RonaModuleCategory;
  installKind?: RonaModuleInstallKind;
  sizeBytes?: number;
  iconDataUrl?: string;
  mode: RonaModuleMode;
  slot?: RonaModuleSlot;
  repo?: string;
  minBridgeVersion?: string;
  activeVersion: string;
  enabled: boolean;
  versions: RonaInstalledModuleVersion[];
  updatedAt: string;
}

export type RonaThemeMode = 'light' | 'dark';

export interface RonaHostInfo {
  appName: 'RONA';
  sdkVersion: string;
  bridgeVersion: string;
  platform: 'android' | 'web';
  isDesktop?: boolean;
  theme: RonaThemeMode;
  themeMode: 'system' | 'light' | 'dark';
  language: string;
  extensionId: string;
  capabilities: RonaPermission[];
  launchPayload?: unknown;
}

export interface RonaLlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  images?: string[];
}

export interface RonaLlmChatRequest {
  system?: string;
  messages: RonaLlmMessage[];
  runtime?: 'auto' | 'llama' | 'litert' | 'aicore' | 'api' | 'server';
  jsonSchema?: Record<string, unknown>;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  stop?: string[];
  modelId?: string;
  signal?: AbortSignal;
}

export interface RonaLlmStatusSnapshot {
  busy: 'llm' | 'images' | null;
  activeCount: number;
  runtime: string;
  model: string;
  modelId?: string;
  pcServerConnected?: boolean;
}

export interface RonaNetFetchRequest {
  url: string;
  method?: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  expectBinary?: boolean;
  signal?: AbortSignal;
}

export interface RonaNetFetchResponse {
  ok: boolean;
  status: number;
  statusText: string;
  contentType: string;
  headers: Record<string, string>;
  text?: string;
  base64?: string;
  isBinary: boolean;
  via?: 'desktop_ipc' | 'pc_server' | 'host_fetch';
  error?: string;
}

export interface RonaStorageQueryPrefixOptions {
  limit?: number;
  offset?: number;
  scope?: 'app' | 'shared';
}

export interface RonaStorageQueryPrefixItem<T = unknown> {
  key: string;
  value: T;
  updatedAt: string;
}

export interface RonaStorageQueryPrefixResult<T = unknown> {
  items: RonaStorageQueryPrefixItem<T>[];
  total: number;
  hasMore: boolean;
  offset: number;
  limit: number;
}

export interface RonaStorageBlobResult {
  dataBase64: string;
  dataBuffer?: ArrayBuffer;
  byteLength?: number;
  mimeType: string;
}

export interface RonaLlmChatResponse {
  text: string;
  thinking?: string;
  model: string;
  runtime: string;
}

export interface RonaLlmStreamChunk {
  delta: string;
  text: string;
  thinking?: string;
  isThinking?: boolean;
  done?: boolean;
  model?: string;
}

export interface RonaLlmStreamHandle extends AsyncIterable<RonaLlmStreamChunk> {
  requestId: string;
  abort: () => void;
  result: Promise<RonaLlmChatResponse>;
}

export interface RonaLlmVisionRequest {
  prompt: string;
  images: string[];
  system?: string;
  runtime?: 'auto' | 'llama' | 'litert' | 'aicore' | 'api' | 'server';
  signal?: AbortSignal;
}

export interface RonaLoraInput {
  id?: string;
  name: string;
  path?: string;
  weight: number;
  enabled?: boolean;
  triggerWords?: string[];
}

export interface RonaImageGenerateRequest {
  prompt: string;
  negativePrompt?: string;
  backend?: 'sd' | 'server' | 'comfyui' | 'forge' | 'novelai' | 'openrouter' | 'custom_api';
  modelId?: string;
  serverModelId?: string;
  serverVaeId?: string;
  serverClipLId?: string;
  serverClipGId?: string;
  serverT5xxlId?: string;
  serverLlmEncoderId?: string;
  width?: number;
  height?: number;
  steps?: number;
  cfgScale?: number;
  seed?: number;
  sampler?: string;
  scheduler?: string;
  clipSkip?: number;
  flowShift?: number;
  distilledGuidance?: number;
  vaeTileSize?: number;
  promptPrefixId?: string;
  promptPrefixText?: string;
  promptNegativePrefixText?: string;
  promptSuffixText?: string;
  loras?: RonaLoraInput[];
  initImageDataUrl?: string;
  denoisingStrength?: number;
  batchCount?: number;
  batchSeeds?: number[];
  hiresFixEnabled?: boolean;
  hiresFixScale?: 1.5 | 2;
  hiresFixDenoise?: number;
  hiresFixSteps?: number;
  hiresFixUpscaler?: string;
  hiresUpscaleMode?: 'latent' | 'esrgan';
  saveToGallery?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: RonaImageProgress) => void;
}

export interface RonaImageProgress {
  phase: string;
  step?: number;
  totalSteps?: number;
  percent?: number;
  previewDataUrl?: string;
  elapsedMs?: number;
  alive?: boolean;
  exitCode?: number;
  stage?: string;
  stageElapsedMs?: number;
  stageTeMs?: number;
  stageDitMs?: number;
  stageHiresMs?: number;
  hiresMs?: number;
  stageVaeMs?: number;
  stageUpscaleMs?: number;
  upscaleMs?: number;
  lastLogAgeMs?: number;
  httpStatus?: number;
  accelerator?: string;
  fallbackReason?: string;
  timingSummary?: string;
  batchIndex?: number;
  batchTotal?: number;
  completedImage?: {
    dataUrl: string;
    seed: number;
    model: string;
    backend: string;
    elapsedMs: number;
    galleryItemId?: string;
    timingSummary?: string;
    batchIndex: number;
    batchTotal: number;
  };
}

export interface RonaSdLogsSnapshot {
  alive: boolean;
  running: boolean;
  exitCode: number;
  crashReason: string;
  backend: string;
  backendKind: string;
  cliArgsSummary: string;
  fallbackReason: string;
  diagSummary: string;
  modelName: string;
  loadedComponents: string;
  stage: string;
  stageStartedAtMs: number;
  stageElapsedMs: number;
  teStartedAtMs: number;
  ditStartedAtMs: number;
  hiresStartedAtMs?: number;
  vaeStartedAtMs: number;
  upscaleStartedAtMs?: number;
  stageTeMs: number;
  stageDitMs: number;
  stageDitSteps: number;
  stageHiresMs?: number;
  hiresMs?: number;
  stageVaeMs: number;
  stageUpscaleMs?: number;
  upscaleMs?: number;
  lastLog: string;
  lastLogAgeMs: number;
  lastPollHttpStatus: number;
  lastPollError: string;
  timingSummary: string;
  recentLogs: string;
  logTail: string;
  fullLogs: string;
  logFilePath: string;
}

export interface RonaSdLastRunLog {
  ok: boolean;
  exists: boolean;
  path: string;
  sizeBytes?: number;
  updatedAtMs?: number;
  content: string;
}

export interface RonaImageGenerateResponse {
  dataUrl: string;
  seed: number;
  model: string;
  backend: string;
  galleryItemId?: string;
  timingSummary?: string;
  elapsedMs?: number;
  batchCompleted?: number;
  batchTotal?: number;
  cancelled?: boolean;
}

export type RonaVideoExecutionMode = 'local' | 'server' | 'external_api';
export type RonaVideoInputMode = 't2v' | 'i2v';
export type RonaVideoFramingMode = 'contain_pad' | 'crop_frame' | 'match_source';

export interface RonaVideoFramingConfig {
  fitMode: RonaVideoFramingMode;
  padColor?: string;
  panX?: number;
  panY?: number;
  zoom?: number;
  sourceWidth?: number;
  sourceHeight?: number;
}

export type RonaVideoModelInstallState = 'installed' | 'partial' | 'not_installed';

export interface RonaVideoModelDefaultPreset {
  width: number;
  height: number;
  serverWidth?: number;
  serverHeight?: number;
  durationSec?: number;
  fps?: number;
  videoFrames?: number;
  steps: number;
  cfgScale: number;
  flowShift?: number;
  sampler: string;
  scheduler: string;
  vaeTiling: boolean;
  vaeTileSize?: number;
  fixedResolution?: boolean;
  fixedSteps?: boolean;
  fixedCfg?: boolean;
  fixedFps?: boolean;
  recommendedInputMode?: 'i2v' | 't2v';
  summaryLabel: string;
}

export interface RonaVideoInstallBundleRequest {
  modelKey: string;
  optionalGroup?: 't2v_first_frame' | 'high_noise';
}

export interface RonaVideoInstallBundleResult {
  ok: boolean;
  modelKey: string;
  queuedCount: number;
  reusedCount: number;
  reusedLabels?: string[];
  alreadyInstalled?: boolean;
  fallbackOpenModelHub?: boolean;
  message: string;
}

export interface RonaVideoBackendCapability {
  mode: RonaVideoExecutionMode;
  label: string;
  ready: boolean;
  status: 'not_connected' | 'model_missing' | 'preparing' | 'ready';
  message: string;
  detectedModels?: string[];
  missingComponents?: string[];
  availableModels?: Array<{
    id: string;
    name: string;
    modelKey?: string;
    ready: boolean;
    installState?: RonaVideoModelInstallState;
    installedRequiredCount?: number;
    totalRequiredCount?: number;
    i2vReady?: boolean;
    t2vReady?: boolean;
    missingComponents?: string[];
    missingOptionalComponents?: string[];
    directBundleDownloadable?: boolean;
    defaultPreset?: RonaVideoModelDefaultPreset;
  }>;
}

export interface RonaVideoRecommendedModel {
  id: string;
  repoId: string;
  modelKey: 'neodragon' | 'wan22_5b' | 'wan22_14b' | 'minimax_h3';
  title: string;
  searchQuery: string;
  taskBadge: 'T2V+I2V' | 'I2V' | 'T2V' | 'V2V' | '영상+오디오';
  pipelineTags: Array<'text-to-video' | 'image-to-video' | 'video-to-video'>;
  envBadge: string;
  envTier: 'mobile_local' | 'pc_high_spec';
  isGguf: boolean;
  approxSizeLabel: string;
  summary: string;
  specCaution: string;
  directBundleDownloadable?: boolean;
  defaultPreset?: RonaVideoModelDefaultPreset;
}

export interface RonaVideoCapabilitiesSnapshot {
  backends: RonaVideoBackendCapability[];
  recommendedModels?: RonaVideoRecommendedModel[];
}

export interface RonaVideoProgress {
  phase: string;
  percent?: number;
  step?: number;
  totalSteps?: number;
  chunkIndex?: number;
  totalChunks?: number;
  framesDone?: number;
  targetFrames?: number;
  stage?: string;
  previewDataUrl?: string;
  elapsedMs?: number;
  stageTeMs?: number;
  stageDitMs?: number;
  stageDitSteps?: number;
  stageVaeMs?: number;
  timingSummary?: string;
}

export interface RonaVideoGenerateRequest {
  mode: RonaVideoExecutionMode;
  inputMode: RonaVideoInputMode;
  prompt: string;
  negativePrompt?: string;
  modelPreset?: string;
  width: number;
  height: number;
  durationSec: number;
  fps: number;
  targetFrames?: number;
  steps?: number;
  cfgScale?: number;
  seed?: number;
  initImageDataUrl?: string;
  framing?: RonaVideoFramingConfig;
  externalApi?: { endpointUrl?: string; model?: string };
  signal?: AbortSignal;
  onProgress?: (progress: RonaVideoProgress) => void;
}

export interface RonaVideoGenerateResponse {
  ok: boolean;
  ready: boolean;
  status: 'not_connected' | 'model_missing' | 'preparing' | 'done' | 'error' | 'cancelled';
  mode: RonaVideoExecutionMode;
  message: string;
  videoUrl?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  internalWidth?: number;
  internalHeight?: number;
  fps?: number;
  frameCount?: number;
  chunks?: number;
  durationSec?: number;
  nativePath?: string;
  fileName?: string;
  galleryItemId?: string;
  seed?: number;
  model?: string;
  elapsedMs?: number;
  timingSummary?: string;
}

export type RonaServerModelCategory =
  | 'llm'
  | 'checkpoints'
  | 'diffusion_models'
  | 'loras'
  | 'vae'
  | 'text_encoders'
  | 'upscalers'
  | 'draft_mtp';

export interface RonaOntologyRecommendedPreset {
  steps?: number;
  cfg_scale?: number;
  cfg_range?: [number, number];
  sampler?: string;
  scheduler?: string;
  flow_shift?: number;
  distilled_guidance?: number;
  min_vram_gb?: number;
}

export interface RonaModelOntologyMatch {
  domain: string;
  tier: 'page' | 'snippet';
  status: 'published' | 'draft';
  entityClass: 'Architecture' | 'Checkpoint' | 'TextEncoder' | 'Vae' | 'Lora';
  matched: boolean;
  architecture?: string;
  architectureLabel?: string;
  variant?: 'base' | 'sft';
  roleTags: string[];
  requiredAssets?: Array<'Architecture' | 'Checkpoint' | 'TextEncoder' | 'Vae' | 'Lora'>;
  recommendedPreset?: RonaOntologyRecommendedPreset;
  isLargeTextEncoder?: boolean;
  notes?: string;
}

export interface RonaServerModelItem {
  id: string;
  filename: string;
  displayName: string;
  category: RonaServerModelCategory;
  relativePath: string;
  sizeBytes: number;
  modifiedAt: number;
  ontology?: RonaModelOntologyMatch;
}

export interface RonaServerModelsCatalog {
  scannedAt: number;
  counts: Record<string, number>;
  warnings: string[];
  ontologyVersion?: string;
  models: RonaServerModelItem[];
}

export interface RonaServerStatusSnapshot {
  ok: boolean;
  reachable: boolean;
  baseUrl: string;
  version?: string;
  state: string;
  stateLabel: string;
  gpu?: { backend: string; deviceName: string; vramTotalMb: number; vramFreeMb: number };
  cuda?: { source: 'system' | 'bundled' | 'none' | string; path: string; version: string };
  models?: { counts: Record<string, number> };
  engine?: { llmRunning: boolean; sdRunning: boolean; llmModelName?: string };
  ontologyAdviceEnabled?: boolean;
  error?: string;
}

export interface RonaImageBackendInfo {
  id: string;
  name: string;
  active: boolean;
  kind: 'local' | 'remote';
  models?: Array<{ id: string; name: string; kind: string }>;
}

export interface RonaLoraMetadataEntry {
  triggerWords?: string[];
  preferredWeight?: number;
  baseModel?: string;
  modelVariant?: 'base' | 'sft';
  displayName?: string;
  notes?: string;
  sourceUrl?: string;
  updatedAt?: string;
}

export interface RonaEmbeddingStatus {
  available: boolean;
  loaded: boolean;
  loadedModel: string;
  backend: string;
  precision: 'bfloat16' | 'float32';
  allowedPrecisions: Array<'bfloat16' | 'float32'>;
  float16Forbidden: boolean;
  models: Array<{ name: string; path: string; sizeBytes: number }>;
}

export interface RonaGallerySearchHit {
  item: RonaGalleryItem;
  score: number;
  source: 'image' | 'caption' | 'keyword';
}

export interface RonaMediaSceneHit {
  itemId: string;
  trackIndex: number;
  title: string;
  timestampMs: number;
  score: number;
  source: 'visual' | 'subtitle';
  snippet: string;
}

export interface RonaStudioPreset {
  id: string;
  name: string;
  positivePrefix?: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  steps?: number;
  cfgScale?: number;
  sampler?: string;
  scheduler?: string;
}

export interface RonaSdModelSummary {
  id: string;
  name: string;
  kind: string;
  downloaded?: boolean;
  checkpointPath?: string;
  ditModelPath?: string;
  vaePath?: string;
  taePath?: string;
  taeDecodeMode?: 'preview_only' | 'fast_decode';
  t5xxlPath?: string;
  clipLPath?: string;
  clipGPath?: string;
  llmPath?: string;
  weightType?: string;
  backend?: string;
  vramBudgetMb?: number;
  tags?: string[];
  originalFileName?: string;
  modelVariant?: 'base' | 'sft';
}

export interface RonaSdStudioSnapshot {
  imageBackend: string;
  selectedModelId: string;
  sdModelName: string;
  prompt?: string;
  promptPrefixId?: string;
  promptPrefixText?: string;
  promptNegativePrefixText?: string;
  promptSuffixText?: string;
  promptPrefixPresets?: Array<{ id: string; label: string; prefix: string; negativePrefix?: string }>;
  width: number;
  height: number;
  steps: number;
  cfgScale: number;
  sampler: string;
  scheduler: string;
  seed: number;
  clipSkip?: number;
  flowShift?: number;
  distilledGuidance?: number;
  vaeTileSize?: number;
  autoUpscale?: boolean;
  autoUpscaleScale?: 2 | 4;
  hiresFixEnabled?: boolean;
  hiresFixScale?: 1.5 | 2;
  hiresFixDenoise?: number;
  hiresFixSteps?: number;
  hiresFixUpscaler?: string;
  hiresUpscaleMode?: 'latent' | 'esrgan';
  hiresUpscalerModel?: string;
  hiresTileSize?: number;
  remoteUpscalers?: string[];
  negativePrompt: string;
  denoisingStrength: number;
  activeLoras: RonaLoraInput[];
  models: RonaSdModelSummary[];
  vaultFiles: Array<{ path: string; name: string; sizeBytes: number; category: string; displayName?: string; modelVariant?: 'base' | 'sft' }>;
  loraMetadata: Record<string, RonaLoraMetadataEntry>;
  backendAccelerator?: string;
  hexagonDevices?: string;
  detectedHtpDevices?: string[];
  effectiveHtpDevices?: string[];
  detectedCDSPCount?: number;
  hasHexagon?: boolean;
  isDesktop?: boolean;
  serverIntegrationEnabled?: boolean;
  desktopImageTarget?: 'local_cuda' | 'mobile_node';
  serverBaseUrl?: string;
  serverSelectedModelId?: string;
  serverSelectedVaeId?: string;
  serverSelectedClipLId?: string;
  serverSelectedClipGId?: string;
  serverSelectedT5xxlId?: string;
  serverSelectedLlmEncoderId?: string;
  serverSelectedLoras?: RonaLoraInput[];
  serverModels?: RonaServerModelsCatalog;
  serverStatus?: RonaServerStatusSnapshot;
  ontologyAdviceEnabled?: boolean;
  sageAttentionEnabled?: boolean;
  sageAttentionMode?: string;
  vramBudgetMb?: number;
  vaeTiling?: string;
  hasTae?: boolean;
  taeDecodeMode?: 'preview_only' | 'fast_decode';
  stepCache?: Record<string, unknown>;
  flashAttn?: string;
  offloadParamsToCpu?: string;
  keepClipOnCpu?: string;
  keepVaeOnCpu?: string;
  sdPerModelSettings?: Record<string, Record<string, unknown>>;
  activeGeneration?: RonaBridgeImageGenerationSnapshot | null;
}

export interface RonaBridgeImageGenerationSnapshot {
  jobId: string;
  packId: string;
  requestId: string;
  active: boolean;
  cancelling: boolean;
  label: string;
  prompt: string;
  backend: string;
  modelName: string;
  startedAt: number;
  finishedAt: number | null;
  batchIndex?: number;
  batchTotal?: number;
  batchCompleted?: number;
  progress: Record<string, unknown> | null;
  result: {
    dataUrl: string;
    seed: number;
    model: string;
    backend: string;
    elapsedMs: number;
    width?: number;
    height?: number;
    galleryItemId?: string;
    timingSummary?: string;
  } | null;
  error: string | null;
}

export interface RonaTagSuggestion {
  tag: string;
  ko: string;
  category?: number;
  count?: number;
}

export interface RonaGalleryItem {
  id: string;
  dataUrl: string;
  thumbnailDataUrl?: string;
  mediaType: 'image' | 'video';
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
  model?: string;
  backend?: string;
  seed?: number;
  steps?: number;
  cfgScale?: number;
  sampler?: string;
  source?: string;
  characterId?: string;
  characterName?: string;
  favorite?: boolean;
  durationSec?: number;
  createdAt: string;
  fileName?: string;
  mimeType?: string;
}

export interface RonaGalleryListParams {
  limit?: number;
  offset?: number;
  characterId?: string;
  mediaType?: 'all' | 'image' | 'video';
  query?: string;
  favoritesOnly?: boolean;
}

export interface RonaGalleryListResult {
  items: RonaGalleryItem[];
  total: number;
  hasMore: boolean;
  characters?: Array<{ id: string; name: string; avatar?: string }>;
}

export interface RonaTagDictionaryEntry {
  tag: string;
  rawTag?: string;
  ko: string;
  category?: string;
  keywords?: string;
  description?: string;
  tagCategory?: number;
  postCount?: number;
  isCustom?: boolean;
}

export interface RonaCustomTagEntry {
  tag: string;
  ko: string;
  category?: string;
  keywords?: string;
  description?: string;
  updatedAt?: string;
}

export interface RonaTagDictionaryStatus {
  installed: boolean;
  count: number;
  customCount: number;
  totalCount: number;
  sourceVersion?: string;
  fileName?: string;
  sizeBytes?: number;
  updatedAt?: string;
  categories?: string[];
}

export interface RonaWorkshopLorebookEntry {
  id: string;
  name?: string;
  keys: string[];
  content: string;
  enabled?: boolean;
  alwaysActive?: boolean;
  insertionOrder?: number;
  priority?: number;
  selective?: boolean;
  secondaryKeys?: string[];
}

export interface RonaWorkshopCharacterRecord {
  id: string;
  name: string;
  subtitle?: string;
  description?: string;
  personality?: string;
  scenario?: string;
  firstMessage?: string;
  alternateGreetings?: string[];
  mesExample?: string;
  systemPrompt?: string;
  postHistoryInstructions?: string;
  creatorNotes?: string;
  creator?: string;
  characterVersion?: string;
  tags?: string[];
  avatar?: string;
  avatarPosition?: { x: number; y: number; scale?: number };
  visualAppearance?: string;
  visualOutfits?: Array<{ id?: string; name: string; prompt: string }>;
  lorebook?: RonaWorkshopLorebookEntry[];
  assets?: Array<{ id?: string; name: string; type?: string; ext?: string; dataUrl?: string; url?: string }>;
  expressionImages?: Record<
    string,
    {
      emotionKey: string;
      dataUrl: string;
      label?: string;
      prompt?: string;
      expressionTags?: string;
      seed?: number;
      updatedAt: string;
    }
  >;
  voiceProfile?: RonaCharacterVoiceProfile;
  responseLang?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface RonaModelHubLocalModelItem {
  id: string;
  name: string;
  category: string;
  format?: string;
  fileName?: string;
  filePath?: string;
  sizeBytes?: number;
  sizeMB?: number;
  tags?: string[];
  active?: boolean;
  downloaded?: boolean;
  sourceRepo?: string;
  updatedAt?: string;
}

export interface RonaModelHubDownloadItem {
  id: string;
  title: string;
  fileName: string;
  url: string;
  targetKind: string;
  sizeBytes?: number;
  repoId?: string;
  status?: 'queued' | 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled';
  percent?: number;
  downloadedBytes?: number;
  totalBytes?: number;
  speedBytesPerSec?: number;
  phase?: string;
  error?: string;
}

export interface RonaModelHubVoiceModelItem {
  id: string;
  name: string;
  target: 'pc' | 'android';
  kind: string;
  description?: string;
  sizeHint?: string;
  sizeBytes?: number;
  recommended?: boolean;
  installed: boolean;
  running?: boolean;
  path?: string;
}

export interface RonaModelHubStateSnapshot {
  isAndroid: boolean;
  hfTokenConfigured: boolean;
  hfTokenMasked?: string;
  civitaiTokenConfigured?: boolean;
  autoQ4Enabled?: boolean;
  localModels: RonaModelHubLocalModelItem[];
  voiceModels?: RonaModelHubVoiceModelItem[];
  pcVoiceInstallStatus?: RonaVoiceInstallStatus | null;
  vaultFiles: Array<{
    id?: string;
    path: string;
    name: string;
    sizeBytes: number;
    category: string;
    displayName?: string;
  }>;
  curatedPackages: Array<{
    id: string;
    name: string;
    subtitle?: string;
    description?: string;
    category?: string;
    fileName: string;
    repoId?: string;
    downloadUrl?: string;
    sizeLabel?: string;
    sizeBytes?: number;
    minRamGb?: number;
    recommended?: boolean;
    installed?: boolean;
    tags?: string[];
    targetKind?: string;
  }>;
  downloads: {
    active: RonaModelHubDownloadItem | null;
    queue: RonaModelHubDownloadItem[];
    paused?: RonaModelHubDownloadItem[];
    lastCompleted?: string | null;
    lastError?: string | null;
  };
  storageSummary?: {
    totalModelBytes: number;
    modelCount: number;
    freeStorageGB?: number;
    totalRamGB?: number;
  };
  launchContext?: Record<string, unknown> | null;
}

export interface RonaModelHubIntegrityResult {
  ok: boolean;
  id: string;
  exists: boolean;
  readable: boolean;
  sizeBytes: number;
  expectedSizeBytes?: number;
  formatValid?: boolean;
  sha256?: string;
  message: string;
}

export interface RonaGallerySaveInput {
  dataUrl: string;
  mediaType?: 'image' | 'video';
  nativePath?: string;
  mimeType?: string;
  fileName?: string;
  prompt?: string;
  negativePrompt?: string;
  model?: string;
  backend?: string;
  seed?: number;
  steps?: number;
  cfgScale?: number;
  sampler?: string;
}

export interface RonaMemoryEntry {
  id: string;
  scope: 'solo' | 'group';
  sessionId: string;
  sessionName: string;
  primaryCharId?: string;
  category?: 'event' | 'emotion' | 'relationship' | 'fact';
  title: string;
  summary: string;
  detail: string;
  keywords: string[];
  emotion: string;
  importance: 1 | 2 | 3 | 4 | 5;
  pinned?: boolean;
  protected: boolean;
  createdAt: string;
}

export interface RonaMemoryAddInput {
  title: string;
  summary: string;
  detail?: string;
  keywords?: string[];
  emotion?: string;
  category?: 'event' | 'emotion' | 'relationship' | 'fact';
  importance?: 1 | 2 | 3 | 4 | 5;
  scope?: 'solo' | 'group';
  sessionId?: string;
  sessionName?: string;
  primaryCharId?: string;
  pinned?: boolean;
}

export interface RonaCharacterSummary {
  id: string;
  name: string;
  subtitle?: string;
  description?: string;
  personality?: string;
  scenario?: string;
  firstMessage?: string;
  avatar?: string;
  tags?: string[];
}

export interface RonaActiveChatContext {
  characterId: string | null;
  characterName: string | null;
  sessionId: string | null;
  messages: Array<{
    id: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    createdAt: string;
  }>;
}

export interface RonaModelDescriptor {
  id: string;
  name: string;
  category: 'llm' | 'sd';
  runtime: string;
  active: boolean;
  downloaded?: boolean;
  tags?: string[];
  filePath?: string;
}

export interface RonaEngineStatusSnapshot {
  platform: 'android' | 'web';
  activeLlmRuntime: string;
  activeImageBackend: string;
  llmRunning?: boolean;
  sdRunning?: boolean;
  sdActiveBackend?: string;
  sdLoadedModel?: string;
  sdStage?: string;
  sdTimingSummary?: string;
  hasLlamaBinary?: boolean;
  hasSdBinary?: boolean;
  hasLiteRt?: boolean;
  freeRamGB?: number;
  totalRamGB?: number;
  freeStorageGB?: number;
}

export interface RonaTtsVoice {
  voiceId: string;
  displayName: string;
  locale: string;
  gender?: string;
  quality?: string;
}

export interface RonaStorageOptions {
  scope?: 'app' | 'shared';
}

export type RonaNavigationTarget =
  | 'home'
  | 'chat'
  | 'risu'
  | 'sd_studio'
  | 'image'
  | 'ltm'
  | 'workshop'
  | 'model_hub'
  | 'aicore'
  | 'settings'
  | 'rpgmaker'
  | 'locale'
  | 'media'
  | 'presets'
  | 'agents'
  | 'group'
  | 'webui'
  | 'tag_dict'
  | 'gallery'
  | 'server_hub'
  | 'device_sync';

export type RonaLocaleCharset = 'MS932' | 'GBK' | 'Big5' | 'EUC-KR' | 'UTF-8';

export interface RonaLocaleProfile {
  id: string;
  name: string;
  description: string;
  locale: string;
  timezone: string;
  tzOffsetMinutes: number;
  charset: RonaLocaleCharset;
  fontFallback: 'jp' | 'sc' | 'tc' | 'kr' | 'en';
  spoofNavigator: boolean;
  spoofTimezone: boolean;
  transcodeFiles: boolean;
  builtin?: boolean;
}

export interface RonaLocaleConfig {
  enabled: boolean;
  defaultProfileId: string;
  gameOverrides: Record<string, string>;
  profiles: RonaLocaleProfile[];
}

export interface RonaMojibakeRepairResult {
  ok: boolean;
  folderPath: string;
  scannedCount: number;
  repairedCount: number;
  samples: Array<{ before: string; after: string }>;
}

export interface RonaGameEntry {
  id: string;
  title: string;
  engine: string;
  locale?: string;
  source?: 'native' | 'web';
  rootPath?: string;
  managedCopy?: boolean;
  launchUrl?: string;
  coverDataUrl?: string;
  addedAt: number;
  lastPlayedAt?: number;
  exists?: boolean;
  exePath?: string;
  pcExeCandidates?: string[];
  pcContainerId?: number;
  pcScreenSize?: string;
  pcOverrideContainerConfig?: boolean;
  pcExecArgs?: string;
  pcLaunchMode?: 'wrapper' | 'direct_exe';
}

export interface RonaPcRuntimeInfo {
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

export type RonaVoiceSttProvider =
  | 'auto_korean_best'
  | 'pc_qwen3_asr'
  | 'pc_zipformer_ko'
  | 'pc_whisper_ko'
  | 'pc_sensevoice_ko'
  | 'ondevice_sherpa_zipformer_ko'
  | 'ondevice_sherpa_streaming_ko'
  | 'ondevice_sherpa_qwen3_asr'
  | 'ondevice_sherpa_sensevoice_ko'
  | 'mlkit_system'
  | 'browser_web_speech';

export type RonaVoiceTtsProvider =
  | 'auto_korean_best'
  | 'mlkit_system'
  | 'browser_web_speech';

export type RonaElevenLabsModelChoice =
  | 'eleven_v4'
  | 'eleven_v4_turbo'
  | 'eleven_v3'
  | 'eleven_v3_conversational'
  | 'eleven_flash_v2_5'
  | 'eleven_multilingual_v2'
  | 'eleven_turbo_v2_5'
  | (string & {});

export type RonaSpeechQuoteFilterChoice = 'none' | 'double' | 'single' | 'both';

export type RonaExternalCloneApiFormat = 'openai_speech' | 'gpt_sovits_v2' | 'cosyvoice';

export type RonaQwen3CustomVoiceSpeaker =
  | 'Sohee'
  | 'Serena'
  | 'Vivian'
  | 'Ryan'
  | 'Aiden'
  | 'Ono_Anna'
  | 'Dylan'
  | 'Eric'
  | 'Uncle_Fu';

export interface RonaCharacterVoiceProfile {
  mode: 'inherit' | 'cloned_voice' | 'preset_voice' | 'custom_voice' | 'elevenlabs_direct';
  voiceBankId?: string;
  localVoiceBlobId?: string;
  sampleLabel?: string;
  promptText?: string;
  supertonicSpeakerId?: number;
  customVoiceSpeaker?: RonaQwen3CustomVoiceSpeaker | string;
  customVoiceInstruction?: string;
  elevenLabsVoiceId?: string;
  elevenLabsModelId?: RonaElevenLabsModelChoice;
  speed?: number;
  pitch?: number;
  readNarration?: boolean;
  quoteFilter?: 'inherit' | RonaSpeechQuoteFilterChoice;
  autoPlayReplies?: boolean;
}

export interface RonaVoiceRoutingConfig {
  enabled: boolean;
  sttProvider: RonaVoiceSttProvider;
  ttsProvider: RonaVoiceTtsProvider;
  koreanLanguageLock: boolean;
  readNarrationByDefault: boolean;
  quoteFilter: RonaSpeechQuoteFilterChoice;
  previewSampleText: string;
  autoPlayAssistantReplies: boolean;
  minStreamCharsBeforeTts?: number;
  supertonicSpeakerId: number;
  supertonicSteps: number;
  externalCloneApiUrl: string;
  externalCloneApiFormat: RonaExternalCloneApiFormat;
  elevenLabsApiKey: string;
  elevenLabsVoiceId: string;
  elevenLabsVoiceName?: string;
  elevenLabsModelId: RonaElevenLabsModelChoice;
  elevenLabsAudioTagsEnabled?: boolean;
  elevenLabsStability?: number;
  elevenLabsSimilarityBoost?: number;
  elevenLabsStyle?: number;
}

export interface RonaElevenLabsModelInfo {
  id: string;
  name: string;
  label: string;
  description?: string;
  supportsAudioTags: boolean;
  voiceSettingsMode: 'v4' | 'v3' | 'v2';
  languagesCount?: number;
  isDynamic?: boolean;
}

export interface RonaElevenLabsAccountVoice {
  voiceId: string;
  name: string;
  category: string;
  isCustom: boolean;
  previewUrl?: string;
  description?: string;
  labels?: Record<string, string>;
  language?: string;
  sampleId?: string;
  sampleCount?: number;
}

export interface RonaVoiceModelArtifact {
  id: string;
  name: string;
  kind?: string;
  hiddenInUi?: boolean;
  uiScope?: 'main' | 'voice_create' | 'runtime';
  description?: string;
  sizeHint?: string;
  sizeBytes?: number;
  recommended?: boolean;
  installed: boolean;
  active?: boolean;
  path?: string;
}

export interface RonaVoiceInstallStatus {
  running: boolean;
  artifactId?: string;
  artifactName?: string;
  percent: number;
  phase?: string;
  message?: string;
  error?: string;
  completedIds?: string[];
  cancelled?: boolean;
  finishedAt?: number | null;
}

export interface RonaVoiceStatusSnapshot {
  isNativeAndroid: boolean;
  isDesktopApp?: boolean;
  showSensitiveContent?: boolean;
  pcConfigured: boolean;
  pcAllowed: boolean;
  externalCloudIsolated: boolean;
  pcServerBaseUrl?: string;
  pcVoiceBankFolder?: string;
  pcServerStatus?: {
    version?: string;
    state?: string;
    stateLabel?: string;
    gpu?: {
      backend?: string;
      deviceName?: string;
      vramTotalMb?: number;
      vramUsedMb?: number;
      vramFreeMb?: number;
      driverVersion?: string;
    };
    cuda?: {
      source?: string;
      version?: string;
      path?: string;
    };
    cpu?: {
      model?: string;
      cores?: number;
    };
  } | null;
  pcAudioStatus?: Record<string, unknown> | null;
  pcInstallStatus?: RonaVoiceInstallStatus | null;
  androidDownload?: {
    active: boolean;
    modelId: string | null;
    percent: number;
    phase?: string;
  };
  androidZonosReady: boolean;
  androidZonosInstalled: boolean;
  androidZonosDownload?: {
    active: boolean;
    percent: number;
    phase: string;
  };
  sherpaStatus?: {
    available: boolean;
    ready?: boolean;
    activeSttModelId?: string;
    activeTtsModelId?: string;
    models: RonaVoiceModelArtifact[];
  } | null;
  ttsState: {
    activeItemId: string | null;
    speaking: boolean;
    engineLabel: string;
  };
  routing: RonaVoiceRoutingConfig;
}

export interface RonaVoiceCatalogSnapshot {
  pcAllowed: boolean;
  pcArtifacts: RonaVoiceModelArtifact[];
  pcInstallStatus?: RonaVoiceInstallStatus | null;
  androidAllowed: boolean;
  androidModels: RonaVoiceModelArtifact[];
}

export interface RonaVoiceBankEntry {
  id: string;
  name: string;
  source: 'local' | 'pc';
  promptText?: string;
  durationSec?: number;
  sampleRate?: number;
  sizeBytes?: number;
  sourceFileName?: string;
  savedFilePath?: string;
  audioUrl?: string;
  createdAt?: string;
  syncedToPc?: boolean;
  pcVoiceId?: string;
  elevenLabsVoiceId?: string;
}

export interface RonaVoiceCharacterItem {
  id: string;
  name: string;
  subtitle?: string;
  avatar?: string;
  voiceProfile?: RonaCharacterVoiceProfile;
}

export interface RonaAiCoreStateSnapshot {
  isAndroid: boolean;
  aiCoreRuntime: {
    available: boolean;
    status: string;
    availability?: string;
    modelName?: string;
    detail?: string;
    checkedAt?: number;
    [key: string]: unknown;
  };
  capabilities: Record<string, unknown>;
  downloadStates: Record<string, {
    status: string;
    progress?: number;
    percent?: number | null;
    downloadedBytes?: number;
    totalBytes?: number;
    error?: string;
    errorMessage?: string;
    [key: string]: unknown;
  }>;
  settings: Record<string, unknown>;
  engineSettings?: Record<string, unknown>;
  models: Array<{
    id: string;
    name: string;
    fileName?: string;
    filePath?: string;
    runtime?: string;
    backend?: string;
    sizeBytes?: number;
    sizeGB?: number;
    downloaded?: boolean;
    isVision?: boolean;
    tags?: string[];
    [key: string]: unknown;
  }>;
  ttsVoices: RonaTtsVoice[];
  ttsState?: {
    speaking: boolean;
    activeItemId?: string | null;
    voiceId?: string;
    [key: string]: unknown;
  };
  curatedPackages?: Array<Record<string, unknown>>;
  hubDownloads?: Record<string, unknown>;
  agentTools?: Array<{
    id: string;
    name: string;
    description: string;
    [key: string]: unknown;
  }>;
}

export interface RonaCustomAgentRecord {
  id: string;
  name: string;
  icon: string;
  description: string;
  systemPrompt: string;
  engineMode: 'inherit' | 'aicore' | 'local' | 'api';
  localModelId?: string;
  toolIds: string[];
  skillIds: string[];
  temperature?: number;
  updatedAt: string;
}

export interface RonaCustomSkillRecord {
  id: string;
  name: string;
  description: string;
  trigger: string;
  instructions: string;
  enabled: boolean;
  updatedAt: string;
}

export interface RonaAgentsStateSnapshot {
  isAndroid: boolean;
  agents: RonaCustomAgentRecord[];
  skills: RonaCustomSkillRecord[];
  activeChatAgentId: string;
  activeWorkshopAgentId: string;
  models: Array<{
    id: string;
    name: string;
    runtime?: string;
    downloaded?: boolean;
    [key: string]: unknown;
  }>;
  availableTools: Array<{
    id: string;
    name: string;
    description: string;
    [key: string]: unknown;
  }>;
  activeLlmSummary?: {
    mode: string;
    label: string;
    externalCloudApi?: boolean;
  };
}

export interface RonaWebUiBookmark {
  id: string;
  label: string;
  url: string;
}

export interface RonaWebUiStateSnapshot {
  isNative: boolean;
  comfyBaseUrl: string;
  forgeBaseUrl: string;
  customImageApiUrl: string;
  imageBackend: string;
  bookmarks: RonaWebUiBookmark[];
  desktopMode: boolean;
  autoDownloadGallery: boolean;
  gallery: RonaGalleryItem[];
  tagDictPresetId?: string;
  tagDictCount?: number;
  tagDictHasCustomCsv?: boolean;
}

export type RonaMediaKind = 'video' | 'audio';

export type RonaSubtitleTranslationEngine =
  | 'translategemma'
  | 'uncensored_gguf'
  | 'remote_api'
  | 'aicore';

export type RonaMediaAttachmentKind = 'image' | 'text' | 'pdf' | 'archive' | 'other';

export interface RonaMediaStandaloneSubtitleEntry {
  relPath: string;
  folderPath?: string;
  diskFolderPath?: string;
  fileName: string;
  ext: string;
  sizeBytes: number;
}

export interface RonaMediaAttachmentEntry {
  relPath: string;
  folderPath?: string;
  diskFolderPath?: string;
  fileName: string;
  ext: string;
  kind: RonaMediaAttachmentKind;
  mimeType: string;
  sizeBytes: number;
}

export interface RonaMediaTextFileResult {
  text: string;
  charset: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  truncated: boolean;
}

export interface RonaMediaPdfInfoResult {
  pageCount: number;
  fileName: string;
  sizeBytes: number;
}

export interface RonaMediaPdfPageResult {
  pageIndex: number;
  pageCount: number;
  width: number;
  height: number;
  dataUrl: string;
}

export interface RonaMediaExtractNestedZipResult {
  ok: boolean;
  item: RonaMediaVaultItem;
  extractedCount: number;
  extractedFolderRelPath: string;
  recoveredCharset: string;
}

export interface RonaMediaTrackEntry {
  index: number;
  relPath: string;
  folderPath?: string;
  diskFolderPath?: string;
  fileName: string;
  mediaKind: RonaMediaKind;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  hasKoSrt: boolean;
  subtitleIsKorean?: boolean;
  hasTranslatableSubtitle?: boolean;
  koSrtPath?: string;
  hasExternalSubtitle?: boolean;
  matchedSubtitlePath?: string;
  subtitles?: string[];
  embeddedSubCount?: number;
  resumePositionMs?: number;
}

export interface RonaMediaVaultItem {
  id: string;
  title: string;
  folderPath: string;
  vaultOrigin: 'rona_vault' | 'kora_vault';
  mediaKind: RonaMediaKind;
  primaryRelPath: string;
  trackCount: number;
  videoCount: number;
  audioCount: number;
  subtitleCount?: number;
  matchedSubtitleCount?: number;
  standaloneSubtitleCount?: number;
  hasExternalSubtitle?: boolean;
  standaloneSubtitles?: RonaMediaStandaloneSubtitleEntry[];
  attachmentCount?: number;
  imageCount?: number;
  documentCount?: number;
  archiveCount?: number;
  otherFileCount?: number;
  attachments?: RonaMediaAttachmentEntry[];
  totalSizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  thumbDataUrl?: string;
  hasKoSrt: boolean;
  hasSubfolders?: boolean;
  subfolderCount?: number;
  translatableTrackCount?: number;
  koSubtitleTrackCount?: number;
  commonWrapperFolder?: string;
  resumeTrackIndex?: number;
  resumePositionMs?: number;
  addedAt: number;
  lastPlayedAt?: number;
  tracks: RonaMediaTrackEntry[];
}

export interface RonaMediaSubtitleBatchStatus {
  ok?: boolean;
  started?: boolean;
  message?: string;
  active: boolean;
  cancelled: boolean;
  done: boolean;
  error: string;
  itemId: string;
  folderPrefix: string;
  phase: string;
  engine: string;
  currentFileName: string;
  currentRelPath: string;
  totalTracks: number;
  completedTracks: number;
  failedTracks: number;
  skippedAlreadyKorean: number;
  skippedNoSubtitle: number;
  currentTrackDoneCues: number;
  currentTrackTotalCues: number;
  percent: number;
}

export interface RonaMediaImportZipResult {
  item: RonaMediaVaultItem;
  extractedCount: number;
  mediaCount?: number;
  subtitleCount?: number;
  matchedSubtitleCount?: number;
  standaloneSubtitleCount?: number;
  recoveredCharset: string;
  recommendDeleteSourceZip: boolean;
  recommendMessage: string;
  sourceZipName?: string;
  sourceZipPath?: string;
  sourceZipToken?: string;
  sourceZipSizeBytes?: number;
}

export interface RonaMediaPlaylistItemRef {
  itemId: string;
  trackIndex: number;
  title: string;
  relPath: string;
  mediaKind: RonaMediaKind;
  durationSec?: number;
}

export interface RonaMediaPlaylist {
  id: string;
  name: string;
  description?: string;
  backgroundAudioDefault?: boolean;
  items: RonaMediaPlaylistItemRef[];
  createdAt: number;
  updatedAt: number;
}

export interface RonaMediaSettings {
  koSubtitleEnabled: boolean;
  sourceLanguage: 'auto' | 'ja' | 'en' | 'zh' | 'ko';
  lookAheadSec: number;
  translationEngine: RonaSubtitleTranslationEngine;
  translationContextSize: number;
  translateGemmaModelPath?: string;
  uncensoredGgufModelPath?: string;
  remoteApiBaseUrl?: string;
  remoteApiKey?: string;
  remoteApiModel?: string;
  doubleTapSeekSec: number;
  longPressSpeed: number;
  seekSensitivity: number;
  verticalSensitivity: number;
  subtitleFontSizeSp: number;
  subtitleBottomMarginDp: number;
  backgroundPlayForAudio: boolean;
  backgroundPlayForVideo: boolean;
  autoRestoreMainLlmOnExit: boolean;
}

export interface RonaMediaSubtitleEngineStatus {
  asrReady: boolean;
  asrModelDir: string;
  asrModelName: string;
  asrDownloading?: boolean;
  translateGemmaReady: boolean;
  translateGemmaCandidates: Array<{ name: string; path: string; sizeBytes: number }>;
  ggufCandidates: Array<{ name: string; path: string; sizeBytes: number }>;
  aiCoreAvailable: boolean;
  activeSwapModel?: string;
  savedMainSlotSnapshot?: boolean;
}

export interface RonaMediaPlaybackState {
  active: boolean;
  backgroundServiceRunning: boolean;
  itemId?: string;
  trackIndex?: number;
  title?: string;
  playing?: boolean;
  positionMs?: number;
  durationMs?: number;
  rate?: number;
  koSubtitleActive?: boolean;
}

export interface RonaSdk {
  readonly version: string;
  readonly bridgeVersion: string;
  readonly extensionId: string;
  info: {
    get: () => Promise<RonaHostInfo>;
  };
  llm: {
    chat: (req: RonaLlmChatRequest) => Promise<RonaLlmChatResponse>;
    stream: (req: RonaLlmChatRequest) => RonaLlmStreamHandle;
    vision: (req: RonaLlmVisionRequest) => Promise<RonaLlmChatResponse>;
    abort: (requestId?: string) => Promise<void>;
    getStatus: () => Promise<RonaLlmStatusSnapshot>;
  };
  net?: {
    fetch: (req: RonaNetFetchRequest) => Promise<RonaNetFetchResponse>;
  };
  images: {
    generate: (req: RonaImageGenerateRequest) => Promise<RonaImageGenerateResponse>;
    cancel: () => Promise<void>;
    getGenerationState: () => Promise<RonaBridgeImageGenerationSnapshot | null>;
    listBackends: () => Promise<RonaImageBackendInfo[]>;
    getStudioState: () => Promise<RonaSdStudioSnapshot>;
    updateStudioState: (patch: Record<string, unknown>) => Promise<RonaSdStudioSnapshot>;
    searchTags: (query: string, limit?: number) => Promise<RonaTagSuggestion[]>;
    testBackend: (backend?: string) => Promise<{ ok: boolean; message: string; models?: string[] }>;
  };
  videos?: {
    getCapabilities: () => Promise<RonaVideoCapabilitiesSnapshot>;
    generate: (req: RonaVideoGenerateRequest) => Promise<RonaVideoGenerateResponse>;
    cancel: () => Promise<void>;
  };
  gallery: {
    list: (opts?: { limit?: number; offset?: number }) => Promise<RonaGalleryItem[]>;
    save: (input: RonaGallerySaveInput) => Promise<{ id: string; width: number; height: number }>;
    pick: (opts?: { title?: string; subtitle?: string }) => Promise<RonaGalleryItem | null>;
    open: () => Promise<void>;
    search?: (opts: { query: string; limit?: number }) => Promise<{
      hits: RonaGallerySearchHit[];
      usedEmbedding: boolean;
      precision?: 'bfloat16' | 'float32';
      message?: string;
    }>;
    getEmbeddingStatus?: () => Promise<RonaEmbeddingStatus>;
  };
  memories: {
    list: (opts?: { sessionId?: string; limit?: number }) => Promise<RonaMemoryEntry[]>;
    search: (
      query: string,
      opts?: { sessionId?: string; charId?: string; maxHits?: number }
    ) => Promise<RonaMemoryEntry[]>;
    add: (input: RonaMemoryAddInput) => Promise<{ memory: RonaMemoryEntry; mergedWithId?: string }>;
    remove: (id: string) => Promise<{ deleted: boolean; reason?: string }>;
  };
  characters: {
    list: () => Promise<RonaCharacterSummary[]>;
    get: (id: string) => Promise<RonaCharacterSummary | null>;
    getActiveChat: () => Promise<RonaActiveChatContext>;
  };
  models: {
    list: () => Promise<RonaModelDescriptor[]>;
    getStatus: () => Promise<RonaEngineStatusSnapshot>;
    listSdVault: () => Promise<{
      models: RonaSdModelSummary[];
      selectedModelId: string;
      vaultFiles: Array<{ path: string; name: string; sizeBytes: number; category: string; displayName?: string; modelVariant?: 'base' | 'sft' }>;
      loraMetadata: Record<string, RonaLoraMetadataEntry>;
    }>;
    pickSdFile: (opts?: {
      category?: 'checkpoints' | 'loras' | 'vae' | 'encoders' | 'upscalers';
      multiple?: boolean;
    }) => Promise<{
      picked: Array<{
        path: string;
        name: string;
        sizeBytes: number;
        category: string;
        extractedTriggers?: string[];
        extractedBaseModel?: string;
      }>;
    }>;
    selectSdModel: (
      modelId: string,
      currentWorkState?: Record<string, unknown>
    ) => Promise<RonaSdStudioSnapshot>;
    saveSdModel: (model: Record<string, unknown>) => Promise<RonaSdStudioSnapshot>;
    deleteSdModel: (modelId: string, deleteVaultFile?: boolean) => Promise<RonaSdStudioSnapshot>;
    openSdModelConfig?: (opts?: {
      modelId?: string;
      isNew?: boolean;
    }) => Promise<RonaSdStudioSnapshot | null>;
    saveLoraMeta: (
      key: string,
      meta: { triggerWords?: string[]; preferredWeight?: number; baseModel?: string; modelVariant?: 'base' | 'sft'; displayName?: string; notes?: string; sourceUrl?: string }
    ) => Promise<void>;
    convertSdModel: (opts: {
      modelPath?: string;
      modelId?: string;
      weightType?: string;
      deleteSource?: boolean;
      overwrite?: boolean;
      async?: boolean;
    }) => Promise<{
      ok: boolean;
      outputPath?: string;
      outputModelId?: string;
      outputDisplayName?: string;
      outputFileName?: string;
      weightType: string;
      jobId?: string;
      job?: Record<string, unknown>;
    }>;
    getSdConvertStatus?: (opts?: { jobId?: string }) => Promise<{
      ok: boolean;
      sdCliReady: boolean;
      busy: boolean;
      active: Record<string, unknown> | null;
      latest: Record<string, unknown> | null;
      job: Record<string, unknown> | null;
    }>;
    cancelSdConvert?: (opts?: { jobId?: string }) => Promise<{
      ok: boolean;
      cancelled: boolean;
      job: Record<string, unknown> | null;
    }>;
    stopSdEngine: () => Promise<void>;
    getSdLogs?: (opts?: { includeLogs?: boolean; maxLogLines?: number }) => Promise<RonaSdLogsSnapshot>;
    readLastSdLog?: () => Promise<RonaSdLastRunLog>;
    openModelHub: (ctx?: {
      tab?: string;
      mode?: string;
      hfFilter?: string;
      civitaiType?: string;
      manageCategory?: string;
      query?: string;
    }) => Promise<void>;
    downloadUpscaler?: (opts: {
      id: 'realesrgan-x4plus' | 'realesrgan-x4plus-anime-6b';
    }) => Promise<{
      ok: boolean;
      alreadyInstalled?: boolean;
      fileName?: string;
      message: string;
    }>;
    listServerModels?: (opts?: { rescan?: boolean }) => Promise<RonaServerModelsCatalog>;
    getServerStatus?: () => Promise<RonaServerStatusSnapshot>;
    unloadServerEngine?: () => Promise<{ ok: boolean }>;
    restartLocalServer?: () => Promise<{ ok: boolean; baseUrl?: string; error?: string }>;
  };
  fs: {
    pickAndPreviewMojibake: (opts: { sourceCharset: string }) => Promise<RonaMojibakeRepairResult>;
    repairMojibakeFolder: (opts: {
      path: string;
      sourceCharset: string;
      dryRun?: boolean;
    }) => Promise<RonaMojibakeRepairResult>;
    requestStoragePermission: () => Promise<{ granted: boolean; openedSettings?: boolean }>;
    hasStoragePermission: () => Promise<boolean>;
  };
  encoding: {
    getConfig: () => Promise<RonaLocaleConfig>;
    saveConfig: (config: RonaLocaleConfig) => Promise<RonaLocaleConfig>;
    repairText: (opts: {
      text: string;
      sourceCharset: RonaLocaleCharset;
    }) => Promise<{ before: string; after: string; changed: boolean }>;
    listGames: () => Promise<RonaGameEntry[]>;
  };
  games: {
    list: () => Promise<RonaGameEntry[]>;
    saveLibrary: (games: RonaGameEntry[]) => Promise<void>;
    getPrefs: () => Promise<Record<string, unknown>>;
    savePrefs: (patch: Record<string, unknown>) => Promise<Record<string, unknown>>;
    pickFolder: () => Promise<RonaGameEntry | null>;
    importZip: (opts?: { charset?: string }) => Promise<RonaGameEntry | null>;
    scanDevice: () => Promise<{ games: RonaGameEntry[]; addedCount: number; hasAllFilesAccess: boolean }>;
    registerPath: (path: string) => Promise<RonaGameEntry>;
    remove: (id: string) => Promise<{ ok: boolean }>;
    getPcRuntimeStatus: () => Promise<RonaPcRuntimeInfo | null>;
    installPcRuntime: () => Promise<{ ok: boolean; needsInstallPermission?: boolean; openedReleases?: boolean }>;
    openPcRuntimeApp: (opts?: { packageName?: string; startOverlay?: boolean }) => Promise<{ ok: boolean }>;
    uninstallPcRuntime: (packageName: string) => Promise<{ ok: boolean }>;
    startPcImeOverlay: (opts?: { stop?: boolean }) => Promise<{ ok: boolean; active: boolean; permissionNeeded?: boolean }>;
    requestPcImeOverlayPermission: () => Promise<{ granted: boolean; openedSettings?: boolean }>;
    launchPcGame: (opts: Record<string, unknown>) => Promise<Record<string, unknown>>;
    updatePcGameConfig: (opts: Record<string, unknown>) => Promise<RonaGameEntry>;
    readPcGameLaunchLog: (opts: { exePath?: string; rootPath?: string }) => Promise<{
      ok: boolean;
      exists: boolean;
      path: string;
      content: string;
    }>;
    startSession: (opts: {
      gameId: string;
      directTouch?: boolean;
      orientation?: 'landscape' | 'portrait' | 'auto';
    }) => Promise<{ ok: boolean; launchUrl: string; title: string; engine: string }>;
    stopSession: () => Promise<void>;
    setSessionLayout: (opts: {
      directTouch?: boolean;
      topInsetPx?: number;
      bottomInsetPx?: number;
      orientation?: 'landscape' | 'portrait' | 'auto';
      immersive?: boolean;
    }) => Promise<void>;
    sendSessionCommand: (payload: Record<string, unknown>) => Promise<void>;
    translateDialogue: (opts: {
      speaker?: string;
      text: string;
      choices?: string[];
      targetLang?: string;
    }) => Promise<{ translated: string; choices: string[]; usedEngine: string }>;
    translateScreen: (opts: {
      imageDataUrl: string;
      targetLang?: string;
    }) => Promise<{
      boxes: Array<{ x: number; y: number; w: number; h: number; original?: string; translated: string }>;
      usedEngine: string;
    }>;
  };
  media: {
    listVault: () => Promise<{
      items: RonaMediaVaultItem[];
      vaultPath: string;
      legacyVaultPath?: string;
    }>;
    importZip: (opts?: {
      charset?: string;
      signal?: AbortSignal;
    }) => Promise<RonaMediaImportZipResult | null>;
    pickFiles: (opts?: {
      multiple?: boolean;
      title?: string;
    }) => Promise<{ item: RonaMediaVaultItem; importedCount: number } | null>;
    deleteItem: (id: string) => Promise<{ ok: boolean }>;
    deleteSourceZip: (opts: {
      sourceZipToken?: string;
      sourceZipPath?: string;
    }) => Promise<{ ok: boolean; deleted: boolean; message: string }>;
    getStreamUrl: (opts: {
      itemId: string;
      trackIndex?: number;
      relPath?: string;
    }) => Promise<{
      url: string;
      webViewUrl: string;
      mimeType: string;
      sizeBytes: number;
      rangeSupported: boolean;
    }>;
    openPlayer: (opts: {
      itemId?: string;
      trackIndex?: number;
      playlistId?: string;
      startPositionMs?: number;
      backgroundPlay?: boolean;
      koSubtitle?: boolean;
    }) => Promise<{ ok: boolean }>;
    openExternalPlayer: (opts: {
      itemId: string;
      trackIndex?: number;
      relPath?: string;
    }) => Promise<{ ok: boolean; uri?: string }>;
    getPlaybackState: () => Promise<RonaMediaPlaybackState>;
    controlPlayback: (opts: {
      action: 'play' | 'pause' | 'toggle' | 'seek_delta' | 'next' | 'prev' | 'stop';
      deltaMs?: number;
    }) => Promise<RonaMediaPlaybackState>;
    getPlaylists: () => Promise<RonaMediaPlaylist[]>;
    savePlaylists: (playlists: RonaMediaPlaylist[]) => Promise<RonaMediaPlaylist[]>;
    getSettings: () => Promise<RonaMediaSettings>;
    saveSettings: (patch: Partial<RonaMediaSettings>) => Promise<RonaMediaSettings>;
    getSubtitleStatus: () => Promise<RonaMediaSubtitleEngineStatus>;
    downloadAsrModel: (opts?: {
      signal?: AbortSignal;
      onProgress?: (progress: {
        phase: string;
        percent: number;
        downloadedMB?: number;
        totalMB?: number;
      }) => void;
    }) => Promise<RonaMediaSubtitleEngineStatus>;
    clearSubtitleCache: (opts: {
      itemId: string;
      trackIndex?: number;
    }) => Promise<{ ok: boolean; deletedCount: number }>;
    startSubtitleBatchTranslate?: (opts: {
      itemId: string;
      folderPrefix?: string;
      forceRetranslate?: boolean;
    }) => Promise<RonaMediaSubtitleBatchStatus>;
    getSubtitleBatchStatus?: () => Promise<RonaMediaSubtitleBatchStatus>;
    cancelSubtitleBatchTranslate?: () => Promise<RonaMediaSubtitleBatchStatus>;
    readTextFile?: (opts: {
      itemId: string;
      relPath: string;
      charset?: string;
      maxBytes?: number;
    }) => Promise<RonaMediaTextFileResult>;
    getPdfInfo?: (opts: {
      itemId: string;
      relPath: string;
    }) => Promise<RonaMediaPdfInfoResult>;
    renderPdfPage?: (opts: {
      itemId: string;
      relPath: string;
      pageIndex: number;
      maxWidth?: number;
    }) => Promise<RonaMediaPdfPageResult>;
    extractNestedZip?: (opts: {
      itemId: string;
      relPath: string;
      charset?: string;
      deleteAfterExtract?: boolean;
    }) => Promise<RonaMediaExtractNestedZipResult>;
    searchScenes?: (opts: {
      itemId?: string;
      trackIndex?: number;
      query: string;
      topK?: number;
    }) => Promise<{
      hits: RonaMediaSceneHit[];
      usedEmbedding: boolean;
      precision?: 'bfloat16' | 'float32';
      message?: string;
    }>;
    getEmbeddingStatus?: () => Promise<RonaEmbeddingStatus>;
  };
  audio: {
    speak: (
      text: string,
      opts?: { locale?: string; voiceId?: string; rate?: number; pitch?: number }
    ) => Promise<void>;
    stopSpeaking: () => Promise<void>;
    listVoices: (locale?: string) => Promise<RonaTtsVoice[]>;
    listen: (opts?: { locale?: string; signal?: AbortSignal }) => Promise<{ text: string }>;
  };
  voice: {
    getStatus: () => Promise<RonaVoiceStatusSnapshot>;
    getCatalog: () => Promise<RonaVoiceCatalogSnapshot>;
    installModel: (payload: {
      target: 'pc' | 'android';
      ids?: string[];
      modelId?: string;
    }) => Promise<{ ok: boolean; accepted?: boolean; status?: RonaVoiceInstallStatus; sherpaStatus?: RonaVoiceStatusSnapshot['sherpaStatus']; error?: string }>;
    deleteModel?: (payload: {
      target: 'pc' | 'android';
      modelId: string;
    }) => Promise<{
      ok: boolean;
      id?: string;
      deleted?: boolean;
      freedBytes?: number;
      stoppedProcess?: boolean;
      message?: string;
      error?: string;
    }>;
    cancelInstall: (payload?: { target?: 'pc' | 'android' }) => Promise<{ ok: boolean; status?: RonaVoiceInstallStatus | null }>;
    listVoiceBank: () => Promise<{
      pcReady: boolean;
      pcVoices: RonaVoiceBankEntry[];
      localVoices: RonaVoiceBankEntry[];
    }>;
    importVoice: (payload: {
      name?: string;
      wavBase64?: string;
      durationSec?: number;
      sampleRate?: number;
      promptText?: string;
      sourceFileName?: string;
      syncToPc?: boolean;
      localVoiceId?: string;
    }) => Promise<{ ok: boolean; localId?: string; pcVoiceId?: string; savedFilePath?: string; entry?: RonaVoiceBankEntry; error?: string }>;
    deleteVoice: (voiceId: string | { voiceId: string; target?: 'local' | 'pc' | 'both' }) => Promise<{ ok: boolean; error?: string }>;
    listElevenLabsVoices: (params?: {
      apiKey?: string;
      forceRefresh?: boolean;
    }) => Promise<{
      ok: boolean;
      voices: RonaElevenLabsAccountVoice[];
      totalCount?: number;
      cached?: boolean;
      error?: string;
    }>;
    listElevenLabsModels?: (params?: {
      apiKey?: string;
      forceRefresh?: boolean;
    }) => Promise<{
      ok: boolean;
      models: RonaElevenLabsModelInfo[];
      source: 'api' | 'cache' | 'static';
      error?: string;
    }>;
    pullElevenLabs: (payload: {
      apiKey?: string;
      historyItemId?: string;
      voiceId?: string;
      sampleId?: string;
      name?: string;
      promptText?: string;
    }) => Promise<{
      ok: boolean;
      voiceId?: string;
      elevenLabsVoiceId?: string;
      localId?: string;
      pcVoiceId?: string;
      savedFilePath?: string;
      name?: string;
      message?: string;
      error?: string;
    }>;
    exportVoiceToDownloads: (params: {
      voiceId: string;
      source: 'local' | 'pc';
    }) => Promise<{ ok: boolean; savedFilePath?: string; error?: string }>;
    openVoicesFolder: () => Promise<{ ok: boolean; folderPath?: string; error?: string }>;
    getRouting: () => Promise<RonaVoiceRoutingConfig>;
    updateRouting: (patch: Partial<RonaVoiceRoutingConfig>) => Promise<RonaVoiceRoutingConfig>;
    designVoice?: (payload: {
      description: string;
      text: string;
      speed?: number;
      pitch?: number;
      language?: string;
      preferDevice?: boolean;
      provider?: string;
      modelId?: string;
    }) => Promise<{
      ok: boolean;
      audioBase64?: string;
      mimeType?: string;
      durationSec?: number;
      sampleRate?: number;
      error?: string;
    }>;
    synthesizeCustomVoice?: (payload: {
      speaker: string;
      instruction?: string;
      text: string;
      speed?: number;
      language?: string;
    }) => Promise<{
      ok: boolean;
      speaker?: string;
      audioBase64?: string;
      mimeType?: string;
      durationSec?: number;
      sampleRate?: number;
      error?: string;
    }>;
    previewSpeak: (payload: {
      text?: string;
      characterId?: string;
      voiceProfile?: RonaCharacterVoiceProfile;
      itemId?: string;
      localVoiceBlobId?: string;
      voiceBankId?: string;
      sampleUrl?: string;
      emotionKey?: string;
      emotionIntensity?: number;
    }) => Promise<{ ok: boolean; engineLabel?: string; audioDataUrl?: string; error?: string }>;
    stopSpeak: () => Promise<{ ok: boolean }>;
    listCharacters: () => Promise<RonaVoiceCharacterItem[]>;
    updateCharacterVoice: (
      characterId: string,
      voiceProfile: RonaCharacterVoiceProfile | null | undefined
    ) => Promise<{ ok: boolean; character?: RonaVoiceCharacterItem }>;
  };
  aicore: {
    getState: () => Promise<RonaAiCoreStateSnapshot>;
    checkCapabilities: () => Promise<RonaAiCoreStateSnapshot>;
    downloadFeature: (
      feature: string | { feature: string; action?: 'download' | 'clearError' | 'enqueueCuratedPackage'; packageId?: string }
    ) => Promise<{ ok: boolean; state?: RonaAiCoreStateSnapshot; message?: string; error?: string }>;
    cancelDownload: (feature: string) => Promise<{ ok: boolean; state?: RonaAiCoreStateSnapshot }>;
    releaseFeature: (feature: string) => Promise<{ ok: boolean; state?: RonaAiCoreStateSnapshot }>;
    updateSettings: (patch: Record<string, unknown>) => Promise<RonaAiCoreStateSnapshot>;
    runPlayground: (payload: {
      mode: string;
      [key: string]: unknown;
    }) => Promise<{
      ok: boolean;
      text?: string;
      output?: string;
      similarity?: number;
      elapsedMs?: number;
      detail?: string;
      status?: string;
      data?: unknown;
      error?: string;
    }>;
  };
  agents: {
    getState: () => Promise<RonaAgentsStateSnapshot>;
    saveAgent: (agent: Partial<RonaCustomAgentRecord> & { name: string }) => Promise<{ ok: boolean; agent: RonaCustomAgentRecord; state: RonaAgentsStateSnapshot }>;
    deleteAgent: (agentId: string) => Promise<{ ok: boolean; state: RonaAgentsStateSnapshot }>;
    setActiveAgents: (ids: {
      chatAgentId?: string | null;
      workshopAgentId?: string | null;
    }) => Promise<{ ok: boolean; state: RonaAgentsStateSnapshot }>;
    saveSkill: (skill: Partial<RonaCustomSkillRecord> & { name?: string; markdown?: string }) => Promise<{ ok: boolean; skill: RonaCustomSkillRecord; state: RonaAgentsStateSnapshot }>;
    deleteSkill: (skillId: string) => Promise<{ ok: boolean; state: RonaAgentsStateSnapshot }>;
    updateRouting: (patch: Record<string, unknown>) => Promise<{ ok: boolean; state?: RonaAgentsStateSnapshot; output?: string; logs?: string[]; error?: string; [key: string]: unknown }>;
  };
  webui: {
    getState: () => Promise<RonaWebUiStateSnapshot>;
    saveState: (patch: {
      comfyBaseUrl?: string;
      forgeBaseUrl?: string;
      customImageApiUrl?: string;
      bookmarks?: RonaWebUiBookmark[];
      desktopMode?: boolean;
      autoDownloadGallery?: boolean;
      tagDictPresetId?: string;
    }) => Promise<RonaWebUiStateSnapshot>;
    openNativeBrowser: (payload: {
      url: string;
      title?: string;
      desktopMode?: boolean;
      autoCapture?: boolean;
      comfyUrl?: string;
      forgeUrl?: string;
      customUrl?: string;
      includeKoreanCsv?: boolean;
    }) => Promise<{ ok: boolean; message?: string; error?: string }>;
    drainCapturedImages: () => Promise<{
      ok: boolean;
      addedCount: number;
      captured: Array<{ id?: string; dataUrl: string; prompt?: string; model?: string; width?: number; height?: number }>;
      gallery: RonaGalleryItem[];
    }>;
    importCapturedToGallery: (payload?: {
      items?: Array<{ dataUrl: string; prompt?: string; model?: string; width?: number; height?: number }>;
      syncNative?: boolean;
    }) => Promise<{ ok: boolean; addedCount: number; gallery: RonaGalleryItem[] }>;
  };
  groupChat?: Record<string, (...args: never[]) => Promise<unknown>>;
  memoryDocs?: Record<string, (...args: never[]) => Promise<unknown>>;
  presets?: Record<string, (...args: never[]) => Promise<unknown>>;
  deviceSync?: Record<string, (...args: never[]) => Promise<unknown>>;
  storage: {
    get: <T = unknown>(key: string, opts?: RonaStorageOptions) => Promise<T | null>;
    set: (key: string, value: unknown, opts?: RonaStorageOptions) => Promise<void>;
    remove: (key: string, opts?: RonaStorageOptions) => Promise<void>;
    keys: (opts?: RonaStorageOptions) => Promise<string[]>;
    queryPrefix: <T = unknown>(
      prefix: string,
      opts?: RonaStorageQueryPrefixOptions
    ) => Promise<RonaStorageQueryPrefixResult<T>>;
    getBlob: (
      key: string,
      opts?: RonaStorageOptions
    ) => Promise<RonaStorageBlobResult | null>;
    setBlob: (
      key: string,
      data: string | ArrayBuffer | Uint8Array | Blob,
      mimeType?: string,
      opts?: RonaStorageOptions
    ) => Promise<void>;
  };
  ui: {
    toast: (
      message: string,
      opts?: { tone?: 'info' | 'success' | 'warning' | 'error'; durationMs?: number }
    ) => Promise<void>;
    onThemeChange: (handler: (theme: RonaThemeMode, palette?: 'arona' | 'plana') => void) => () => void;
    navigate: (target: RonaNavigationTarget) => Promise<void>;
    openMiniApp: (extensionId: string, launchPayload?: unknown) => Promise<boolean>;
    useBuiltinFallback: () => Promise<void>;
  };
  navigation?: {
    registerBackHandler: (
      handler: () => boolean | void | Promise<boolean | void>
    ) => () => void;
  };
  bus: {
    emit: (topic: string, payload?: unknown) => Promise<void>;
    on: (
      topic: string,
      handler: (event: { topic: string; senderId: string; payload: unknown }) => void
    ) => () => void;
  };
  ipc: {
    handle: (
      method: string,
      handler: (params: unknown, ctx: { senderId: string; method: string }) => unknown | Promise<unknown>
    ) => () => void;
    call: <T = unknown>(
      targetExtensionId: string,
      method: string,
      params?: unknown,
      opts?: { timeoutMs?: number; signal?: AbortSignal }
    ) => Promise<T>;
  };
  registry: {
    registerProvider: (
      service: Omit<RonaServiceDescriptor, 'extensionId'>,
      handler?: (params: unknown, ctx: { senderId: string; providerId: string }) => unknown | Promise<unknown>
    ) => Promise<() => void>;
    listProviders: (capability?: string) => Promise<RonaServiceDescriptor[]>;
    invokeProvider: <T = unknown>(
      providerId: string,
      params?: unknown,
      opts?: { timeoutMs?: number; signal?: AbortSignal }
    ) => Promise<T>;
  };
}

export interface RonaWireRpcRequest {
  __ronaRpc: true;
  requestId: string;
  method: string;
  params?: unknown;
  stream?: boolean;
}

export interface RonaWireRpcResponse {
  __ronaRpcRes: true;
  requestId: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface RonaWireStreamChunk {
  __ronaStreamChunk: true;
  requestId: string;
  chunk: unknown;
}

export interface RonaWireStreamEnd {
  __ronaStreamEnd: true;
  requestId: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface RonaWireAbort {
  __ronaAbort: true;
  requestId?: string;
}

export interface RonaWireEvent {
  __ronaEvent: true;
  kind: 'bus' | 'theme';
  topic?: string;
  senderId?: string;
  payload?: unknown;
}

export interface RonaWireIpcDeliver {
  __ronaIpcDeliver: true;
  callId: string;
  senderId: string;
  mode: 'ipc' | 'provider';
  target: string;
  params?: unknown;
}

export interface RonaWireIpcReply {
  __ronaIpcReply: true;
  callId: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface RonaWireAssetReq {
  __ronaAssetReq: true;
  requestId: string;
  path: string;
}

export interface RonaWireAssetRes {
  __ronaAssetRes: true;
  requestId: string;
  ok: boolean;
  mime?: string;
  buffer?: ArrayBuffer;
  base64?: string;
  error?: string;
}

export interface RonaWireBackReq {
  __ronaBackReq: true;
  requestId: string;
}

export interface RonaWireBackRes {
  __ronaBackRes: true;
  requestId: string;
  handled: boolean;
}
