import { Capacitor } from '@capacitor/core';
import { getNativeWebViewFetch, sanitizeBearerToken } from '@rona/core-ai';
import { DEFAULT_IMAGE_PREFIX_PRESETS } from '../data/defaults';
import {
  loadActiveKoreanTagDictionary,
  searchKoreanTags,
} from '../data/koreanTagCsv';
import type {
  ActiveLlmRuntime,
  ActiveLoraItem,
  CharacterCard,
  EngineSettings,
  ImageBackendMode,
  LocaleCharset,
  LocaleEmulatorConfig,
  LocalModel,
  LtmMemoryNode,
  RpgMakerGameEntry,
  RpgMakerPlayerPrefs,
  SdModelConfig,
  SdModelWorkState,
  SdTriState,
  UserPersona,
} from '../types/studio';
import {
  resolveEffectiveTheme,
  resolveTranslationTargetLang,
} from '../utils/i18n';
import {
  cancelSdStudioGeneration,
  fetchSdBackendCatalog,
  generateStudioImage,
  testImageBackendConnection,
} from '../utils/imageBackends';
import {
  loadRecentGalleryImagesFromIdb,
  probeImageDimensions,
  saveGalleryImageToIdb,
} from '../utils/imageGalleryIdb';
import {
  persistableImageDataUrlFromUrl,
  revokePcServerObjectUrl,
} from '../utils/pcServerClient';
import {
  clampHiresFixDenoise,
  normalizeHiresFixScale,
  normalizeHiresFixStepsInput,
  resolveBatchIterationSeed,
  resolveHiresFixExecutionPlan,
  resolveHiresFixSteps,
  resolveHiresFixTargetDimensions,
} from '../utils/galleryRemixHelpers';
import { scheduleAutoSyncPush } from '../utils/ronaSyncClient';
import { upscaleImageViaDesktopTarget } from '../utils/mobileNodeClient';
import { sendLocalLlmChat, type LlmChatMessage } from '../utils/localBackends';
import {
  loadLocaleEmulatorConfig,
  saveLocaleEmulatorConfig,
} from '../utils/localeEmulatorStore';
import {
  isProtectedLtmNode,
  mergeOrInsertLtmNode,
  retrieveRelevantLtmNodes,
} from '../utils/ltmEngine';
import {
  describeImageWithMlKit,
  isMlKitFeatureUsable,
  listMlKitTtsVoices,
  speakWithMlKitTts,
  startMlKitStt,
  stopMlKitStt,
  stopMlKitTts,
} from '../utils/mlKitGenAiService';
import {
  buildRecommendedUpscalerDownloadItem,
  parseModelHubLaunchParams,
  RECOMMENDED_UPSCALER_SPECS,
  type ModelHubLaunchContext,
} from '../utils/modelHubAndComfy';
import {
  detectInstalledVideoModelKeys,
  RECOMMENDED_VIDEO_MODELS,
} from '../utils/videoModelCatalog';
import {
  buildMissingBundleDownloadItems,
  evaluateRecommendedBundleStatus,
  getRecommendedBundleByKey,
  type BundleOptionalGroup,
} from '../utils/recommendedModelBundles';
import { enqueueOrStartHubDownload } from '../utils/modelHubDownloader';
import {
  isDesktopApp,
  isNativeAndroidApp,
  KoraOnDevice,
  type RpgMakerNativeGame,
  type SdVaultCategory,
} from '../utils/nativeBridge';
import {
  getLocalEngineActivitySnapshot,
  runWithImageBackendLifecycle,
  runWithLocalLlmLifecycle,
} from '../utils/onDeviceLifecycle';
import {
  normalizeSdPerModelKey,
  resolveLocalExecutionModelLabel,
  sanitizeHiresUpscalerModelStem,
} from '../utils/pcServerRouting';
import {
  deleteWebRpgMakerGame,
  loadRpgMakerLibrary,
  loadRpgMakerPrefs,
  saveRpgMakerLibrary,
  saveRpgMakerPrefs,
  translateRpgMakerDialogue,
  translateRpgMakerScreenImage,
} from '../utils/rpgMakerStore';
import {
  autoPairFamilyEncodersAndVae,
  buildHubComponentCandidates,
  buildSettingsPatchForSdModelSwitch,
  createSdModelConfig,
  extractSdModelWorkStateFromSettings,
  getAutoPairedComponentFields,
  getLoraMetadata,
  getSelectedSdModelConfig,
  getVaultAssetDisplayName,
  inferModelVariantTag,
  loadLoraMetadataMap,
  loadVaultAssetDisplayNames,
  normalizeModelVariantTag,
  normalizeSdStepCacheConfig,
  normalizeSdStepCacheMode,
  normalizeSdTaeDecodeMode,
  resolveLoraDisplayName,
  resolveLoraVariantTag,
  resolveSdModelDisplayName,
  resolveSdModelOriginalFileName,
  resolveSdModelVariantTag,
  resolveSdStudioSettings,
  saveLoraMetadata,
  setVaultAssetDisplayName,
  stripModelFileExtension,
  syncSdModelsRegistry,
} from '../utils/sdStudioHelpers';
import { restartDesktopLocalServer } from '../utils/desktopBridgeAdapter';
import { getDesktopBridge, getDesktopLoopbackServerBinding } from '../utils/desktopEnv';
import {
  buildPcServerAttnModePatch,
  buildSageAttentionTogglePatch,
  cancelActivePcServerVideoJob,
  cancelPcServerSdConvert,
  fetchPcServerEngineSettings,
  fetchPcServerModels,
  fetchPcServerSdConvertStatus,
  fetchPcServerVideoModels,
  generatePcServerVideo,
  getEffectiveImageBackend,
  getEffectiveLlmRuntime,
  getPcServerStatusSnapshot,
  hasPcServerConfigured,
  isPcServerFeatureEnabled,
  isPcServerImage,
  isPcServerLlm,
  normalizePcServerAttnMode,
  normalizePcServerSettingsPatch,
  resolvePcServerBase,
  savePcServerPresets,
  startPcServerSdConvert,
  unloadPcServerEngine,
  updatePcServerEngineSettings,
} from '../utils/pcServerClient';
import {
  fetchMobileNodeModels,
  fetchMobileNodeStatus,
} from '../utils/mobileNodeClient';
import {
  cancelActiveLocalVideoJob,
  generateLocalAndroidVideo,
  resolveLocalVideoModelBundle,
} from '../utils/localVideoBackend';
import {
  callIpc,
  consumePendingMiniAppLaunchPayload,
  emitBus,
  invokeServiceProvider,
  listServiceProviders,
  registerIpcEndpoint,
  registerServiceProvider,
  resolvePendingIpcReply,
  setPendingMiniAppLaunchPayload,
  subscribeBus,
  unregisterExtensionEndpoints,
  unregisterServiceProvider,
} from './ronaEventBus';
import {
  assertSlotModuleInstalled,
  bytesToBase64,
  getInstalledRonaModules,
  guessRonaAssetMime,
  loadRonaExtensionAssetFromIdb,
  normalizeExtensionRelativePath,
  ronaStorageGet,
  ronaStorageGetBlobBinary,
  ronaStorageKeys,
  ronaStorageQueryPrefix,
  ronaStorageRemove,
  ronaStorageSet,
  ronaStorageSetBlob,
  type RonaExtensionBundle,
} from './ronaExtensionStore';
import { handleDomainExtensionRpc } from './ronaDomainRpcHandlers';
import {
  RONA_BRIDGE_VERSION,
  RONA_SDK_VERSION,
  type RonaBridgeImageGenerationSnapshot,
  type RonaGalleryItem,
  type RonaLlmStatusSnapshot,
  type RonaNetFetchRequest,
  type RonaNetFetchResponse,
  type RonaServerModelItem,
  type RonaGameEntry,
  type RonaMemoryEntry,
  type RonaNavigationTarget,
  type RonaPermission,
  type RonaSdModelSummary,
  type RonaSdStudioSnapshot,
  type RonaServerModelsCatalog,
  type RonaServerStatusSnapshot,
  type RonaServiceDescriptor,
  type RonaVideoBackendCapability,
  type RonaVideoCapabilitiesSnapshot,
  type RonaVideoExecutionMode,
  type RonaVideoGenerateResponse,
  type RonaWireAssetReq,
  type RonaWireRpcRequest,
} from './ronaSdkTypes';

export interface RonaGameStageSessionLayout {
  directTouch?: boolean;
  topInsetPx?: number;
  bottomInsetPx?: number;
  orientation?: 'landscape' | 'portrait' | 'auto';
  immersive?: boolean;
}

export interface RonaHostBridgeOptions {
  packId: string;
  getIframeWindow: () => Window | null;
  getBundle: () => RonaExtensionBundle | null;
  getSettings: () => EngineSettings;
  getModels: () => LocalModel[];
  getCharacters: () => CharacterCard[];
  getActiveCharId: () => string;
  getContextualSelection: () => { characterId: string | null; sessionId: string | null };
  getSessionsByChar: () => Record<
    string,
    Array<{
      id: string;
      messages: Array<{
        id: string;
        role: 'user' | 'assistant' | 'system';
        content: string;
        createdAt: string;
        disabled?: boolean;
      }>;
    }>
  >;
  getPersonas: () => UserPersona[];
  getActivePersonaId: () => string;
  getLtmMemories: () => LtmMemoryNode[];
  onUpsertLtmMemories?: (nodes: LtmMemoryNode[]) => void;
  onDeleteLtmMemories?: (ids: string[]) => void;
  onUpdateSettings?: (patch: Partial<EngineSettings>) => void;
  onAddCharacter?: (character: CharacterCard) => void;
  onUpdateCharacter?: (character: CharacterCard) => void;
  onDeleteCharacter?: (id: string) => void;
  getPresets?: () => import('../types/studio').RisuPreset[];
  getActivePresetId?: () => string;
  onSelectPreset?: (id: string) => void;
  onAddPreset?: (preset: import('../types/studio').RisuPreset) => void;
  onUpdatePreset?: (preset: import('../types/studio').RisuPreset) => void;
  onDeletePreset?: (id: string) => void;
  getGroupSessions?: () => import('../types/studio').GroupChatSession[];
  onSaveGroupSession?: (session: import('../types/studio').GroupChatSession) => void;
  onDeleteGroupSession?: (id: string) => void;
  getWorldviews?: () => import('../types/studio').GroupWorldview[];
  onSaveWorldview?: (wv: import('../types/studio').GroupWorldview) => void;
  onDeleteWorldview?: (id: string) => void;
  getLtmSettings?: () => import('../types/studio').LtmSettings;
  onUpdateLtmSettings?: (patch: Partial<import('../types/studio').LtmSettings>) => void;
  onAddModel?: (model: LocalModel) => void;
  onDeleteModel?: (id: string) => void;
  getModelHubLaunchContext?: () => ModelHubLaunchContext | null;
  onOpenModelHub?: (ctx?: ModelHubLaunchContext) => void;
  onOpenSdModelConfig?: (opts?: {
    modelId?: string;
    isNew?: boolean;
    isServerModel?: boolean;
    serverModelName?: string;
    serverModelCategory?: string;
  }) => Promise<boolean>;
  onPickGalleryImage?: (opts?: { title?: string; subtitle?: string }) => Promise<RonaGalleryItem | null>;
  onToast?: (message: string, opts?: { tone?: 'info' | 'success' | 'warning' | 'error'; durationMs?: number }) => void;
  onNavigate?: (target: RonaNavigationTarget) => void;
  onOpenMiniApp?: (extensionId: string) => boolean;
  onUseBuiltinFallback?: () => void;
  onModuleRuntimeError?: (message: string) => void;
  onStartGameSession?: (
    game: RpgMakerGameEntry,
    layout: RonaGameStageSessionLayout
  ) => Promise<{ ok: boolean; launchUrl: string; title: string; engine: string }>;
  onStopGameSession?: () => Promise<void>;
  onUpdateGameSessionLayout?: (layout: RonaGameStageSessionLayout) => Promise<void>;
  onSendGameSessionCommand?: (payload: Record<string, unknown>) => Promise<void>;
  onActivityChange?: (activity: { active: boolean; label: string }) => void;
}

export interface RonaHostBridgeController {
  handleMessage: (event: MessageEvent) => void;
  notifyThemeChanged: (
    theme: 'light' | 'dark',
    palette?: 'arona' | 'plana',
    glassOpts?: { glassMode?: 'crystal' | 'balanced' | 'solid'; liquidGlass?: 'on' | 'off' }
  ) => void;
  notifyNetworkPolicyChanged: (allowAllOrigins: boolean, allowedOrigins: string[]) => void;
  syncManifestProviders?: () => void;
  emitGameEvent: (payload: unknown) => void;
  handleBack: (timeoutMs?: number) => Promise<boolean>;
  abortAll: () => void;
  dispose: () => void;
}

const ALL_CAPABILITIES: RonaPermission[] = [
  'llm',
  'images',
  'videos',
  'gallery',
  'memories',
  'characters',
  'models',
  'model_hub',
  'tags',
  'audio',
  'storage.shared',
  'ui',
  'ipc',
  'fs',
  'encoding',
  'games',
  'media',
  'voice',
  'aicore',
  'agents',
  'webui',
  'rag',
  'group_chat',
  'memory',
  'docs',
  'presets',
  'device_sync',
  'asset_studio',
  'net.proxy',
];

const HOST_PRIVATE_MEDIA_SETTINGS_PACK = '__rona_host_media__';
const HOST_PRIVATE_MEDIA_SETTINGS_KEY = '__host_media_settings_v1';

/**
 * Returns the set of acceptable manifest permissions for a given host RPC call.
 * Returns `null` when the RPC is a core lifecycle/runtime call allowed for all extensions.
 */
export function resolveRequiredPermissionsForRpc(
  method: string,
  params?: Record<string, unknown>
): RonaPermission[] | null {
  const m = String(method || '').trim();
  if (!m) return ['ui'];
  if (m.startsWith('info.') || m.startsWith('navigation.') || m.startsWith('bus.')) {
    return null;
  }
  if (m === 'registry.listProviders') return null;
  if (m.startsWith('storage.')) {
    const key = typeof params?.key === 'string' ? params.key : '';
    if (key === '__media_settings_v1' || key === '__media_playlists_v1' || key === HOST_PRIVATE_MEDIA_SETTINGS_KEY) {
      return ['media'];
    }
    return params?.scope === 'shared' ? ['storage.shared'] : null;
  }
  if (m.startsWith('llm.')) return ['llm'];
  if (m.startsWith('net.')) return ['net.proxy'];
  if (m.startsWith('images.')) return ['images'];
  if (m.startsWith('videos.')) return ['videos'];
  if (m.startsWith('gallery.')) return ['gallery'];
  if (m.startsWith('tags.')) return ['tags'];
  if (m.startsWith('workshop.')) return ['characters'];
  if (m.startsWith('modelHub.')) return ['model_hub'];
  if (m.startsWith('memories.')) return ['memories', 'memory'];
  if (m.startsWith('characters.')) return ['characters'];
  if (m.startsWith('models.')) return ['models'];
  if (m.startsWith('fs.')) return ['fs'];
  if (m.startsWith('encoding.')) return ['encoding'];
  if (m.startsWith('games.')) return ['games'];
  if (m.startsWith('media.')) return ['media'];
  if (m.startsWith('audio.')) return ['audio'];
  if (m.startsWith('voice.')) return ['voice'];
  if (m.startsWith('aicore.')) return ['aicore'];
  if (m.startsWith('agents.')) return ['agents'];
  if (m.startsWith('webui.')) return ['webui'];
  if (m.startsWith('groupChat.')) return ['group_chat'];
  if (m.startsWith('memoryDocs.')) return ['memory', 'memories', 'docs', 'rag'];
  if (m.startsWith('presets.')) return ['presets'];
  if (m.startsWith('deviceSync.')) return ['device_sync'];
  if (m.startsWith('ui.')) return ['ui'];
  if (m.startsWith('ipc.') || m.startsWith('registry.')) return ['ipc'];
  return ['ui'];
}

export function isRpcMethodPermitted(
  grantedPermissions: ReadonlyArray<string> | undefined,
  method: string,
  params?: Record<string, unknown>
): { allowed: boolean; required: RonaPermission[] | null } {
  const required = resolveRequiredPermissionsForRpc(method, params);
  if (!required || required.length === 0) {
    return { allowed: true, required: null };
  }
  const effective = new Set(
    (Array.isArray(grantedPermissions) ? grantedPermissions : ['ui'])
      .map((p) => String(p || '').trim())
      .filter(Boolean)
  );
  const allowed = required.some((perm) => effective.has(perm));
  return { allowed, required };
}

function toRonaMemory(node: LtmMemoryNode): RonaMemoryEntry {
  return {
    id: node.id,
    scope: node.scope,
    sessionId: node.sessionId,
    sessionName: node.sessionName,
    primaryCharId: node.primaryCharId,
    category: node.category,
    title: node.title,
    summary: node.summary,
    detail: node.detail,
    keywords: Array.isArray(node.keywords) ? node.keywords : [],
    emotion: node.emotion,
    importance: node.importance,
    pinned: node.pinned,
    protected: isProtectedLtmNode(node),
    createdAt: node.createdAt,
  };
}

function resolveRuntimeOverride(base: EngineSettings, runtime?: unknown): EngineSettings {
  if (typeof runtime !== 'string' || runtime === 'auto') return base;
  if (runtime === 'server') return { ...base, activeLlmRuntime: 'api', pcServerLlmActive: true };
  const map: Record<string, ActiveLlmRuntime> = {
    llama: 'llama_native',
    litert: 'litert_native',
    aicore: 'aicore',
    api: 'api',
  };
  const mapped = map[runtime];
  return mapped ? { ...base, activeLlmRuntime: mapped, pcServerLlmActive: false } : base;
}

/**
 * Applies optional per-request SDK LLM parameters (`runtime`, `temperature`, `maxTokens`,
 * `timeoutMs`, `stop`, `modelId`) while preserving host defaults for any omitted fields.
 */
export function applyRonaLlmRequestOverrides(
  base: EngineSettings,
  params: Record<string, unknown>,
  models?: ReadonlyArray<Pick<LocalModel, 'id' | 'name'>>
): EngineSettings {
  let eff = resolveRuntimeOverride(base, params.runtime);
  const patch: Partial<EngineSettings> = {};
  let hasPatch = false;
  const setPatch = <K extends keyof EngineSettings>(key: K, val: EngineSettings[K]) => {
    patch[key] = val;
    hasPatch = true;
  };

  if (typeof params.temperature === 'number' && Number.isFinite(params.temperature)) {
    setPatch('temperature', Math.max(0, Math.min(2, params.temperature)));
  }
  if (typeof params.maxTokens === 'number' && Number.isFinite(params.maxTokens) && params.maxTokens > 0) {
    setPatch('maxTokens', Math.max(16, Math.min(32768, Math.round(params.maxTokens))));
  }
  if (typeof params.timeoutMs === 'number' && Number.isFinite(params.timeoutMs) && params.timeoutMs > 0) {
    setPatch('requestTimeoutSec', Math.max(5, Math.min(600, Math.round(params.timeoutMs / 1000))));
  }
  if (Array.isArray(params.stop)) {
    const stops = params.stop
      .filter((s): s is string => typeof s === 'string' && s.length > 0)
      .slice(0, 16);
    setPatch('stopStrings', stops.join('\n'));
  }
  if (typeof params.modelId === 'string' && params.modelId.trim()) {
    const reqModelId = params.modelId.trim();
    if (isPcServerLlm(eff)) {
      setPatch('pcServerLlmModelId', reqModelId);
    } else if (eff.activeLlmRuntime === 'api') {
      setPatch('llmModelName', reqModelId);
    } else {
      const matched = models?.find((m) => m.id === reqModelId || m.name === reqModelId);
      setPatch('activeLocalModelId', matched ? matched.id : reqModelId);
    }
  }
  if (hasPatch) {
    eff = { ...eff, ...patch };
  }
  return eff;
}

const NET_PROXY_ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
const NET_PROXY_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const NET_PROXY_DEFAULT_TIMEOUT_MS = 30000;
const NET_PROXY_MAX_TIMEOUT_MS = 120000;
const NET_PROXY_MAX_REDIRECTS = 3;
const NET_PROXY_FORBIDDEN_REQ_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'upgrade',
  'proxy-authorization',
  'proxy-connection',
]);

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 192 && parts[1] === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
  if (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19)) return true;
  if (parts[0] >= 224) return true;
  return false;
}

function isBlockedNetProxyHostname(hostname: string): boolean {
  const clean = String(hostname || '')
    .trim()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
    .toLowerCase();
  if (!clean) return true;
  if (
    clean === 'localhost' ||
    clean === 'localhost.localdomain' ||
    clean === 'metadata' ||
    clean === 'metadata.google.internal' ||
    clean === 'host.docker.internal' ||
    clean === 'gateway.docker.internal' ||
    clean.endsWith('.localhost') ||
    clean.endsWith('.local') ||
    clean.endsWith('.internal') ||
    clean.endsWith('.home.arpa') ||
    clean.endsWith('.localdomain')
  ) {
    return true;
  }
  if (/^\d+$/.test(clean) || /^0x[0-9a-f]+$/i.test(clean)) {
    return true;
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(clean)) {
    return isPrivateOrReservedIpv4(clean);
  }
  if (clean.includes(':')) {
    if (
      clean === '::' ||
      clean === '::1' ||
      /^0+:0+:0+:0+:0+:0+:0+:[01]$/.test(clean) ||
      clean.startsWith('fc') ||
      clean.startsWith('fd') ||
      /^fe[89ab][0-9a-f]?:/i.test(clean) ||
      clean.startsWith('ff')
    ) {
      return true;
    }
    const v4MappedDotted = clean.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (v4MappedDotted) {
      return isPrivateOrReservedIpv4(v4MappedDotted[1]);
    }
    const v4MappedHex = clean.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (v4MappedHex) {
      const hi = parseInt(v4MappedHex[1], 16);
      const lo = parseInt(v4MappedHex[2], 16);
      const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrReservedIpv4(ipv4);
    }
  }
  return false;
}

export function validateNetProxyTargetUrl(rawUrl: string): {
  ok: boolean;
  parsed?: URL;
  reason?: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, reason: '올바른 URL 형식이 아닙니다.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'http 또는 https 주소만 요청할 수 있습니다.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'URL에 인증 정보를 직접 포함할 수 없습니다.' };
  }
  if (isBlockedNetProxyHostname(parsed.hostname)) {
    return { ok: false, reason: '내부 사설망 및 민감 호스트 주소는 차단되었습니다.' };
  }
  return { ok: true, parsed };
}

function sanitizeNetProxyHeaders(raw?: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = String(k || '').trim();
    if (!key || NET_PROXY_FORBIDDEN_REQ_HEADERS.has(key.toLowerCase())) continue;
    if (typeof v === 'string') out[key] = v;
    else if (typeof v === 'number' || typeof v === 'boolean') out[key] = String(v);
  }
  return out;
}

export async function executeRonaNetProxyFetch(
  settings: EngineSettings,
  req: RonaNetFetchRequest,
  outerSignal?: AbortSignal
): Promise<RonaNetFetchResponse> {
  const checked = validateNetProxyTargetUrl(req?.url);
  if (!checked.ok || !checked.parsed) {
    throw new Error(checked.reason || '허용되지 않은 외부 요청 주소입니다.');
  }
  const method = String(req.method || 'GET').toUpperCase();
  if (!NET_PROXY_ALLOWED_METHODS.has(method)) {
    throw new Error(`지원하지 않는 HTTP 메서드입니다: ${method}`);
  }
  const headers = sanitizeNetProxyHeaders(req.headers);
  const body =
    method !== 'GET' && method !== 'HEAD' && typeof req.body === 'string'
      ? req.body
      : undefined;
  const rawTimeout = Number(req.timeoutMs);
  const timeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout > 0
      ? Math.max(1000, Math.min(NET_PROXY_MAX_TIMEOUT_MS, Math.round(rawTimeout)))
      : NET_PROXY_DEFAULT_TIMEOUT_MS;
  const expectBinary = Boolean(req.expectBinary);

  // 1) Electron Desktop IPC (runs executeExternalHttpFetch in main process for allowlisted HTTPS domains)
  const desktopBridge = getDesktopBridge();
  if (
    desktopBridge?.httpFetch &&
    checked.parsed.protocol === 'https:' &&
    (method === 'GET' || method === 'HEAD' || method === 'POST')
  ) {
    try {
      const ipcRes = await desktopBridge.httpFetch({
        url: checked.parsed.toString(),
        method,
        headers,
        body,
        timeoutMs,
        expectBinary,
      });
      if (ipcRes && (ipcRes.status > 0 || ipcRes.ok)) {
        const isDomainBlockedByAllowlist =
          ipcRes.status === 403 &&
          typeof ipcRes.error === 'string' &&
          ipcRes.error.includes('허용되지 않은 외부 도메인');
        if (!isDomainBlockedByAllowlist) {
          return { ...ipcRes, via: 'desktop_ipc' };
        }
      }
    } catch {
      // Fall through to PC server or host fetch
    }
  }

  // 2) Connected PC Server `/api/hub/proxy` (delegates to existing `executeExternalHttpFetch`)
  if (
    hasPcServerConfigured(settings) &&
    checked.parsed.protocol === 'https:' &&
    (method === 'GET' || method === 'HEAD' || method === 'POST')
  ) {
    const base = resolvePcServerBase(settings);
    if (base) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs + 3000);
      const onOuterAbort = () => ctrl.abort();
      if (outerSignal) {
        if (outerSignal.aborted) ctrl.abort();
        else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
      }
      try {
        const doFetch: typeof fetch = getNativeWebViewFetch() || fetch;
        const proxyHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
        const desktopBinding = isDesktopApp() ? getDesktopLoopbackServerBinding() : null;
        const token = sanitizeBearerToken(desktopBinding?.authToken || settings.pcServerAccessToken);
        if (token) proxyHeaders.Authorization = `Bearer ${token}`;
        const proxyRes = await doFetch(`${base}/api/hub/proxy`, {
          method: 'POST',
          headers: proxyHeaders,
          body: JSON.stringify({
            url: checked.parsed.toString(),
            method,
            headers,
            body,
            timeoutMs,
            expectBinary,
          }),
          signal: ctrl.signal,
        });
        const parsedJson = (await proxyRes.json().catch(() => null)) as RonaNetFetchResponse | null;
        if (parsedJson && typeof parsedJson.status === 'number') {
          const isDomainBlockedByAllowlist =
            parsedJson.status === 403 &&
            typeof parsedJson.error === 'string' &&
            parsedJson.error.includes('허용되지 않은 외부 도메인');
          if (!isDomainBlockedByAllowlist) {
            return { ...parsedJson, via: 'pc_server' };
          }
        }
      } catch {
        // Fall back to direct host fetch
      } finally {
        clearTimeout(timer);
        if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
      }
    }
  }

  // 3) Direct Host Fetch (with SSRF redirect validation + strict timeout guard)
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onOuterAbort = () => ctrl.abort();
  if (outerSignal) {
    if (outerSignal.aborted) ctrl.abort();
    else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
  }
  try {
    const doFetch: typeof fetch = getNativeWebViewFetch() || fetch;
    let currentUrl = checked.parsed.toString();
    let res: Response | null = null;
    for (let hop = 0; hop <= NET_PROXY_MAX_REDIRECTS; hop++) {
      res = await doFetch(currentUrl, {
        method,
        headers,
        body,
        redirect: 'manual',
        signal: ctrl.signal,
      });
      const loc = res.headers.get('location');
      if (loc && res.status >= 300 && res.status < 400 && hop < NET_PROXY_MAX_REDIRECTS) {
        const nextUrl = new URL(loc, currentUrl).toString();
        const nextCheck = validateNetProxyTargetUrl(nextUrl);
        if (!nextCheck.ok) {
          throw new Error(nextCheck.reason || '리다이렉트 대상 주소가 차단되었습니다.');
        }
        currentUrl = nextCheck.parsed!.toString();
        continue;
      }
      break;
    }
    if (!res) {
      throw new Error('외부 HTTP 요청 응답을 받지 못했습니다.');
    }
    const respHeaders: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      respHeaders[k.toLowerCase()] = v;
    });
    const contentType = respHeaders['content-type'] || '';
    const isBinary =
      expectBinary ||
      /^(image|audio|video)\//i.test(contentType) ||
      /application\/(octet-stream|zip|pdf)/i.test(contentType);

    if (method === 'HEAD') {
      return {
        ok: res.ok,
        status: res.status,
        statusText: res.statusText || '',
        contentType,
        headers: respHeaders,
        text: '',
        isBinary: false,
        via: 'host_fetch',
      };
    }

    const buf = await res.arrayBuffer();
    if (buf.byteLength > NET_PROXY_MAX_RESPONSE_BYTES) {
      throw new Error('외부 응답 크기가 허용 한도(16MB)를 초과했습니다.');
    }
    if (isBinary) {
      return {
        ok: res.ok,
        status: res.status,
        statusText: res.statusText || '',
        contentType,
        headers: respHeaders,
        base64: bytesToBase64(new Uint8Array(buf)),
        isBinary: true,
        via: 'host_fetch',
      };
    }
    const text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
    return {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText || '',
      contentType,
      headers: respHeaders,
      text,
      isBinary: false,
      via: 'host_fetch',
    };
  } finally {
    clearTimeout(timer);
    if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
  }
}

function mapNativeGameToEntry(g: RpgMakerNativeGame, prev?: RpgMakerGameEntry): RpgMakerGameEntry {
  return {
    id: g.id,
    title: g.title || prev?.title || '게임',
    engine: g.engine || prev?.engine || 'MV',
    locale: g.locale || prev?.locale || '',
    source: 'native',
    rootPath: g.rootPath,
    managedCopy: Boolean(g.managedCopy),
    launchUrl: g.launchUrl || (g.engine?.startsWith('WIN_') ? '' : `/rpgmaker/${g.id}/index.html`),
    coverDataUrl: g.coverDataUrl || prev?.coverDataUrl || '',
    addedAt: g.addedAt || prev?.addedAt || Date.now(),
    lastPlayedAt: prev?.lastPlayedAt,
    exists: g.exists !== false,
    exePath: g.exePath ?? prev?.exePath,
    pcExeCandidates: g.pcExeCandidates ?? prev?.pcExeCandidates,
    pcContainerId: g.pcContainerId ?? prev?.pcContainerId,
    pcScreenSize: g.pcScreenSize ?? prev?.pcScreenSize,
    pcOverrideContainerConfig:
      g.pcOverrideContainerConfig ?? prev?.pcOverrideContainerConfig ?? false,
    pcExecArgs: g.pcExecArgs ?? prev?.pcExecArgs,
    pcLaunchMode: g.pcLaunchMode ?? prev?.pcLaunchMode ?? 'wrapper',
  };
}

async function loadMergedGamesLibrary(): Promise<RpgMakerGameEntry[]> {
  const saved = await loadRpgMakerLibrary();
  if (!isNativeAndroidApp()) return saved;
  try {
    const nativeRes = await KoraOnDevice.listRpgMakerGames();
    const byId = new Map<string, RpgMakerGameEntry>();
    for (const s of saved) byId.set(s.id, s);
    for (const ng of nativeRes.games || []) {
      byId.set(ng.id, mapNativeGameToEntry(ng, byId.get(ng.id)));
    }
    return Array.from(byId.values()).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  } catch {
    return saved;
  }
}

function repairMojibakeString(text: string, sourceCharset: string): {
  before: string;
  after: string;
  changed: boolean;
} {
  const raw = String(text || '');
  if (!raw || sourceCharset === 'UTF-8') {
    return { before: raw, after: raw, changed: false };
  }
  const decoderLabelMap: Record<string, string> = {
    MS932: 'shift_jis',
    'Shift-JIS': 'shift_jis',
    CP932: 'shift_jis',
    GBK: 'gbk',
    CP936: 'gbk',
    Big5: 'big5',
    CP950: 'big5',
    'EUC-KR': 'euc-kr',
    CP949: 'euc-kr',
  };
  const label = decoderLabelMap[sourceCharset] || 'shift_jis';
  try {
    // Classic Latin-1 / CP437 mis-decoded mojibake recovery -> re-decode original low bytes
    const bytes: number[] = [];
    let allLatin1 = true;
    for (let i = 0; i < raw.length; i++) {
      const code = raw.charCodeAt(i);
      if (code <= 0xff) {
        bytes.push(code);
      } else {
        allLatin1 = false;
        break;
      }
    }
    if (allLatin1 && bytes.length > 0) {
      const dec = new TextDecoder(label, { fatal: false });
      const after = dec.decode(new Uint8Array(bytes));
      if (after && !after.includes('\uFFFD') && after !== raw) {
        return { before: raw, after, changed: true };
      }
    }
  } catch {
    // Ignore unsupported decoder in stripped environments
  }
  return { before: raw, after: raw, changed: false };
}

function toSdModelSummary(m: SdModelConfig, assetNameMap?: Record<string, string>): RonaSdModelSummary {
  const originalFileName = resolveSdModelOriginalFileName(m);
  const modelVariant = resolveSdModelVariantTag(m);
  return {
    id: m.id,
    name: resolveSdModelDisplayName(m, assetNameMap),
    ...(originalFileName ? { originalFileName } : {}),
    ...(modelVariant ? { modelVariant } : {}),
    kind: m.kind,
    downloaded: Boolean(m.downloaded || m.checkpointPath || m.diffusionModelPath),
    checkpointPath: m.checkpointPath,
    ditModelPath: m.diffusionModelPath,
    vaePath: m.vaePath,
    taePath: m.taePath,
    ...(m.taePath ? { taeDecodeMode: normalizeSdTaeDecodeMode(m.taeDecodeMode) } : {}),
    t5xxlPath: m.t5xxlPath,
    clipLPath: m.clipLPath,
    clipGPath: m.clipGPath,
    llmPath: m.llmPath,
    weightType: m.weightType,
    backend: m.backend,
    vramBudgetMb: m.vramBudgetMb,
    tags: m.tags,
  };
}

function isDesktopMobileNodeImageTarget(settings: EngineSettings): boolean {
  return (
    isDesktopApp() &&
    settings.desktopImageTarget === 'mobile_node' &&
    hasPcServerConfigured(settings)
  );
}

function normalizeMobileNodeCategory(raw: string): RonaServerModelItem['category'] {
  const clean = (raw || '').trim().toLowerCase();
  if (clean === 'encoders' || clean === 'text_encoders') return 'text_encoders';
  if (clean === 'checkpoints' || clean === 'diffusion_models' || clean === 'loras' || clean === 'vae' || clean === 'upscalers' || clean === 'llm') {
    return clean;
  }
  return 'checkpoints';
}

async function fetchEffectiveServerModels(
  settings: EngineSettings,
  rescan = false
): Promise<RonaServerModelsCatalog> {
  if (isDesktopMobileNodeImageTarget(settings)) {
    const res = await fetchMobileNodeModels(settings);
    const now = Date.now();
    const counts: Record<string, number> = {};
    const models: RonaServerModelItem[] = (res.models || []).map((m) => {
      const cat = normalizeMobileNodeCategory(m.category);
      counts[cat] = (counts[cat] || 0) + 1;
      const cleanDisplay = m.name.replace(/\.(safetensors|gguf|ckpt|pt|pth|bin)$/i, '');
      return {
        id: m.id,
        filename: m.name,
        displayName: cleanDisplay || m.name,
        category: cat,
        relativePath: m.name,
        sizeBytes: m.sizeBytes || 0,
        modifiedAt: now,
      };
    });
    return {
      scannedAt: now,
      counts,
      warnings: [],
      models,
    };
  }
  return fetchPcServerModels(settings, rescan);
}

async function getEffectiveServerStatusSnapshot(
  settings: EngineSettings
): Promise<RonaServerStatusSnapshot> {
  if (isDesktopMobileNodeImageTarget(settings)) {
    try {
      const st = await fetchMobileNodeStatus(settings);
      const ping = st.ping;
      const reachable = Boolean(ping?.reachable);
      return {
        ok: reachable,
        reachable,
        baseUrl: ping?.baseUrl || st.config?.baseUrl || resolvePcServerBase(settings),
        state: reachable ? (ping?.running?.sd ? 'SD_ACTIVE' : 'IDLE') : 'IDLE',
        stateLabel: reachable
          ? ping?.running?.sd
            ? '모바일 노드 실행 중'
            : '모바일 노드 대기 중'
          : '모바일 노드 연결 안 됨',
        gpu: reachable
          ? {
              backend: ping?.soc || 'mobile',
              deviceName: ping?.deviceName || st.config?.label || '모바일 노드',
              vramTotalMb: 0,
              vramFreeMb: 0,
            }
          : undefined,
        engine: {
          llmRunning: Boolean(ping?.running?.llm),
          sdRunning: Boolean(ping?.running?.sd),
        },
        ...(reachable ? {} : { error: ping?.error || '모바일 노드에 연결할 수 없습니다.' }),
      };
    } catch (err) {
      return {
        ok: false,
        reachable: false,
        baseUrl: resolvePcServerBase(settings),
        state: 'IDLE',
        stateLabel: '모바일 노드 연결 안 됨',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
  return getPcServerStatusSnapshot(settings);
}

export const SD_STUDIO_SNAPSHOT_CACHE_TTL_MS = 8000;

interface SdVaultSnapshotCacheEntry {
  fetchedAt: number;
  files: Array<{ path: string; name: string; sizeBytes: number; category: string }> | null;
  sdStatus: Awaited<ReturnType<typeof KoraOnDevice.getSdServerStatus>> | null;
}

interface SdServerSnapshotCacheEntry {
  key: string;
  fetchedAt: number;
  serverModels?: RonaServerModelsCatalog;
  serverStatus?: RonaServerStatusSnapshot;
  sageAttentionEnabled?: boolean;
  sageAttentionMode?: string;
}

interface SdRemoteUpscalersCacheEntry {
  key: string;
  fetchedAt: number;
  upscalers?: string[];
}

let sdVaultSnapshotCache: SdVaultSnapshotCacheEntry | null = null;
let sdServerSnapshotCache: SdServerSnapshotCacheEntry | null = null;
let sdRemoteUpscalersCache: SdRemoteUpscalersCacheEntry | null = null;

export function invalidateSdStudioSnapshotCache(): void {
  sdVaultSnapshotCache = null;
  sdServerSnapshotCache = null;
  sdRemoteUpscalersCache = null;
}

export function buildIsolatedLocalModelSwitchPatch(
  base: EngineSettings,
  targetModel: SdModelConfig,
  opts?: { nextModels?: SdModelConfig[] }
): Partial<EngineSettings> {
  const studio = resolveSdStudioSettings(base.sdStudio);
  const nextModels = opts?.nextModels || studio.models;
  const sharedPrompt = base.imgPositivePrompt || '';
  const prevIsServer = isPcServerImage(base);
  const prevRawId = prevIsServer
    ? base.pcServerSdModelId || ''
    : studio.selectedModelId || getSelectedSdModelConfig(base)?.id || '';
  const prevKey = prevRawId ? normalizeSdPerModelKey(prevIsServer, prevRawId) : '';
  const targetKey = normalizeSdPerModelKey(false, targetModel.id);

  const nextPerModel: Record<string, SdModelWorkState> = {
    ...studio.sdPerModelSettings,
  };
  if (prevKey && prevKey !== targetKey) {
    const prevExisting =
      nextPerModel[prevKey] ?? (!prevIsServer && prevRawId ? nextPerModel[prevRawId] : undefined);
    const prevExtracted = extractSdModelWorkStateFromSettings(base);
    const prevNegPrefix =
      typeof base.imgNegativePromptPrefix === 'string'
        ? base.imgNegativePromptPrefix
        : prevExisting?.promptNegativePrefixText || '';
    const prevHasAnyPrefix = Boolean(prevExtracted.promptPrefixText.trim() || prevNegPrefix.trim());
    nextPerModel[prevKey] = {
      ...prevExtracted,
      promptPrefixId: prevHasAnyPrefix
        ? prevExtracted.promptPrefixId || prevExisting?.promptPrefixId || ''
        : '',
      promptNegativePrefixText: prevNegPrefix,
      updatedAt: new Date().toISOString(),
    };
  }

  const savedTarget = nextPerModel[targetKey] ?? nextPerModel[targetModel.id];
  // Use core helper to compute clean architecture defaults for brand-new models (never previous model's values)
  const cleanBaseForArchDefaults: EngineSettings = {
    ...base,
    sdStudio: {
      ...studio,
      models: nextModels,
      selectedModelId: '',
      sdPerModelSettings: {},
    },
  };
  const archDefaultPatch = buildSettingsPatchForSdModelSwitch(cleanBaseForArchDefaults, targetModel, {
    nextModels,
  });
  const archDefaultStudio = resolveSdStudioSettings(archDefaultPatch.sdStudio);
  const archWork = archDefaultStudio.sdPerModelSettings?.[targetModel.id];

  if (savedTarget) {
    const resolvedPrefixText =
      typeof savedTarget.promptPrefixText === 'string' ? savedTarget.promptPrefixText : '';
    const resolvedNegPrefixText =
      typeof savedTarget.promptNegativePrefixText === 'string'
        ? savedTarget.promptNegativePrefixText
        : '';
    const resolvedPrefixId =
      typeof savedTarget.promptPrefixId === 'string' ? savedTarget.promptPrefixId : '';
    const resolvedHires = savedTarget.hiresFix
      ? {
          ...studio.hiresFix,
          ...savedTarget.hiresFix,
          steps: normalizeHiresFixStepsInput(savedTarget.hiresFix.steps),
        }
      : { ...studio.hiresFix, enabled: 'off' as const, steps: 0 };
    const restoredWork: SdModelWorkState = {
      ...savedTarget,
      prompt: sharedPrompt,
      promptPrefixId: resolvedPrefixId,
      promptPrefixText: resolvedPrefixText,
      promptNegativePrefixText: resolvedNegPrefixText,
      hiresFix: resolvedHires,
      loras: Array.isArray(savedTarget.loras) ? savedTarget.loras.map((l) => ({ ...l })) : [],
      updatedAt: savedTarget.updatedAt || new Date().toISOString(),
    };
    nextPerModel[targetKey] = restoredWork;
    return {
      ...archDefaultPatch,
      imgPositivePrompt: sharedPrompt,
      imgPromptPrefix: resolvedPrefixText,
      imgNegativePromptPrefix: resolvedNegPrefixText,
      imgNegativePrompt:
        typeof savedTarget.negativePrompt === 'string' ? savedTarget.negativePrompt : '',
      imgWidth: savedTarget.width,
      imgHeight: savedTarget.height,
      imgSteps: savedTarget.steps,
      imgCfgScale: savedTarget.cfgScale,
      imgDistilledCfg: savedTarget.distilledCfg,
      imgSampler: savedTarget.sampler,
      imgScheduler: savedTarget.scheduler,
      imgDenoisingStrength: savedTarget.denoisingStrength,
      activeLoras: restoredWork.loras.map((l) => ({ ...l })),
      sdStudio: {
        ...archDefaultStudio,
        models: nextModels,
        selectedModelId: targetModel.id,
        autoUpscale: savedTarget.autoUpscale,
        autoUpscaleScale: savedTarget.autoUpscaleScale,
        hiresFix: resolvedHires,
        generationOptions: { ...studio.generationOptions, ...savedTarget.generationOptions },
        advancedSampling: { ...studio.advancedSampling, ...savedTarget.advancedSampling },
        slg: { ...studio.slg, ...savedTarget.slg },
        controlNet: { ...studio.controlNet, ...savedTarget.controlNet },
        photoMaker: { ...studio.photoMaker, ...savedTarget.photoMaker },
        pulid: { ...studio.pulid, ...savedTarget.pulid },
        vaeTiling: { ...studio.vaeTiling, ...savedTarget.vaeTiling },
        stepCache: { ...studio.stepCache, ...savedTarget.stepCache },
        sdPerModelSettings: nextPerModel,
      },
    };
  }

  // Brand-new local model with no saved history: preserve shared main prompt, clear prefix & LoRAs,
  // and use only the model's clean architecture default negative prompt (never previous model's).
  const cleanNewHires = {
    ...(archDefaultStudio.hiresFix || studio.hiresFix),
    enabled: 'off' as const,
    steps: 0,
  };
  const cleanNegative =
    typeof archDefaultPatch.imgNegativePrompt === 'string' ? archDefaultPatch.imgNegativePrompt : '';
  const initialWork: SdModelWorkState = {
    ...(archWork || extractSdModelWorkStateFromSettings(base)),
    prompt: sharedPrompt,
    promptPrefixId: '',
    promptPrefixText: '',
    promptNegativePrefixText: '',
    negativePrompt: cleanNegative,
    loras: [],
    hiresFix: cleanNewHires,
    updatedAt: new Date().toISOString(),
  };
  nextPerModel[targetKey] = initialWork;
  return {
    ...archDefaultPatch,
    imgPositivePrompt: sharedPrompt,
    imgPromptPrefix: '',
    imgNegativePromptPrefix: '',
    imgNegativePrompt: cleanNegative,
    activeLoras: [],
    sdStudio: {
      ...archDefaultStudio,
      models: nextModels,
      selectedModelId: targetModel.id,
      hiresFix: cleanNewHires,
      sdPerModelSettings: nextPerModel,
    },
  };
}

export function buildIsolatedModeOrServerSwitchPatch(
  base: EngineSettings,
  opts: {
    prevServerActive: boolean;
    serverWillBeActive: boolean;
    prevServerModelId: string;
    nextServerModelId: string;
    prevLocalModelId: string;
    params: Record<string, unknown>;
    patch: Partial<EngineSettings>;
    promptPrefixIdOverride?: string;
  }
): {
  patch: Partial<EngineSettings>;
  effectivePrefixIdOverride?: string;
} {
  const {
    prevServerActive,
    serverWillBeActive,
    prevServerModelId,
    nextServerModelId,
    prevLocalModelId,
    params,
  } = opts;
  const patch: Partial<EngineSettings> = { ...opts.patch };
  let effectivePrefixIdOverride = opts.promptPrefixIdOverride;
  const baseStudio = resolveSdStudioSettings(base.sdStudio);
  const sharedPrompt =
    typeof params.prompt === 'string' ? params.prompt : base.imgPositivePrompt || '';

  const isModeToggle =
    params.imageBackend !== undefined && prevServerActive !== serverWillBeActive;
  const isServerModelSwitch =
    !isModeToggle &&
    serverWillBeActive &&
    typeof params.serverSelectedModelId === 'string' &&
    prevServerModelId !== nextServerModelId;

  if (!isModeToggle && !isServerModelSwitch) {
    return { patch, effectivePrefixIdOverride };
  }

  const curStudio = patch.sdStudio ? resolveSdStudioSettings(patch.sdStudio) : baseStudio;
  const nextPerModel: Record<string, SdModelWorkState> = {
    ...curStudio.sdPerModelSettings,
  };

  const prevRawId = prevServerActive ? prevServerModelId : prevLocalModelId;
  const targetRawId = serverWillBeActive ? nextServerModelId : prevLocalModelId;
  const prevKey = prevRawId ? normalizeSdPerModelKey(prevServerActive, prevRawId) : '';
  const targetKey = normalizeSdPerModelKey(serverWillBeActive, targetRawId);

  if (prevKey && prevKey !== targetKey) {
    const prevExisting = nextPerModel[prevKey];
    const prevExtracted = extractSdModelWorkStateFromSettings(base);
    const prevNegPrefix =
      typeof base.imgNegativePromptPrefix === 'string'
        ? base.imgNegativePromptPrefix
        : prevExisting?.promptNegativePrefixText || '';
    const prevHasAnyPrefix = Boolean(prevExtracted.promptPrefixText.trim() || prevNegPrefix.trim());
    nextPerModel[prevKey] = {
      ...prevExtracted,
      promptPrefixId: prevHasAnyPrefix
        ? prevExtracted.promptPrefixId || prevExisting?.promptPrefixId || ''
        : '',
      promptNegativePrefixText: prevNegPrefix,
      updatedAt: new Date().toISOString(),
    };
  }

  const targetState =
    nextPerModel[targetKey] ??
    (!serverWillBeActive && prevLocalModelId ? nextPerModel[prevLocalModelId] : undefined);

  // Main body prompt is ALWAYS shared across models/modes (never overwritten by targetState.prompt)
  if (params.prompt === undefined) {
    patch.imgPositivePrompt = sharedPrompt;
  }

  if (targetState) {
    if (params.promptPrefixText === undefined) {
      patch.imgPromptPrefix =
        typeof targetState.promptPrefixText === 'string' ? targetState.promptPrefixText : '';
    }
    if (params.promptNegativePrefixText === undefined) {
      patch.imgNegativePromptPrefix =
        typeof targetState.promptNegativePrefixText === 'string'
          ? targetState.promptNegativePrefixText
          : '';
    }
    if (effectivePrefixIdOverride === undefined) {
      effectivePrefixIdOverride =
        typeof targetState.promptPrefixId === 'string' ? targetState.promptPrefixId : '';
    }
    if (params.negativePrompt === undefined) {
      patch.imgNegativePrompt =
        typeof targetState.negativePrompt === 'string' ? targetState.negativePrompt : '';
    }
    if (params.width === undefined) patch.imgWidth = targetState.width;
    if (params.height === undefined) patch.imgHeight = targetState.height;
    if (params.steps === undefined) patch.imgSteps = targetState.steps;
    if (params.cfgScale === undefined) patch.imgCfgScale = targetState.cfgScale;
    if (params.sampler === undefined) patch.imgSampler = targetState.sampler;
    if (params.scheduler === undefined) patch.imgScheduler = targetState.scheduler;
    if (params.activeLoras === undefined) {
      patch.activeLoras = Array.isArray(targetState.loras)
        ? targetState.loras.map((l) => ({ ...l }))
        : [];
    }
  } else {
    // Brand-new model/mode with no saved history: never inherit previous model's prefix/negative/LoRAs.
    if (params.promptPrefixText === undefined) patch.imgPromptPrefix = '';
    if (params.promptNegativePrefixText === undefined) patch.imgNegativePromptPrefix = '';
    if (effectivePrefixIdOverride === undefined) effectivePrefixIdOverride = '';
    if (params.negativePrompt === undefined) patch.imgNegativePrompt = '';
    if (params.activeLoras === undefined) patch.activeLoras = [];
  }

  patch.sdStudio = {
    ...curStudio,
    ...(params.hiresFixEnabled === undefined && params.hiresFix === undefined
      ? targetState?.hiresFix
        ? {
            hiresFix: {
              ...curStudio.hiresFix,
              ...targetState.hiresFix,
              ...(params.hiresFixSteps === undefined
                ? { steps: normalizeHiresFixStepsInput(targetState.hiresFix.steps) }
                : {}),
            },
          }
        : {
            hiresFix: {
              ...curStudio.hiresFix,
              enabled: 'off' as const,
              ...(params.hiresFixSteps === undefined ? { steps: 0 } : {}),
            },
          }
      : {}),
    sdPerModelSettings: nextPerModel,
  };

  return { patch, effectivePrefixIdOverride };
}

export async function buildSdStudioSnapshot(
  settings: EngineSettings,
  opts?: { forceRefresh?: boolean }
): Promise<RonaSdStudioSnapshot> {
  const forceRefresh = Boolean(opts?.forceRefresh);
  const nowMs = Date.now();
  const studio = resolveSdStudioSettings(settings.sdStudio);
  const selected = getSelectedSdModelConfig(settings);
  const assetNameMap = loadVaultAssetDisplayNames();
  const rawLoraMap = loadLoraMetadataMap();
  let vaultFiles: Array<{
    path: string;
    name: string;
    sizeBytes: number;
    category: string;
    displayName?: string;
    modelVariant?: 'base' | 'sft';
  }> = [];
  let hasHexagon: boolean | undefined;
  let detectedHtpDevices: string[] | undefined;
  let effectiveHtpDevices: string[] | undefined;
  let detectedCDSPCount: number | undefined;
  if (isNativeAndroidApp()) {
    const cacheValid =
      !forceRefresh &&
      sdVaultSnapshotCache !== null &&
      nowMs - sdVaultSnapshotCache.fetchedAt < SD_STUDIO_SNAPSHOT_CACHE_TTL_MS;
    let rawFiles: Array<{ path: string; name: string; sizeBytes: number; category: string }> | null =
      null;
    let sdSt: Awaited<ReturnType<typeof KoraOnDevice.getSdServerStatus>> | null = null;
    if (cacheValid && sdVaultSnapshotCache) {
      rawFiles = sdVaultSnapshotCache.files;
      sdSt = sdVaultSnapshotCache.sdStatus;
    } else {
      const [res, liveSdSt] = await Promise.all([
        KoraOnDevice.listSdVaultFiles().catch(() => null),
        KoraOnDevice.getSdServerStatus().catch(() => null),
      ]);
      rawFiles = res?.files ?? null;
      sdSt = liveSdSt;
      sdVaultSnapshotCache = {
        fetchedAt: Date.now(),
        files: rawFiles,
        sdStatus: sdSt,
      };
    }
    if (rawFiles) {
      vaultFiles = rawFiles
        .filter((f) => f.category !== 'upscalers' || Boolean(sanitizeHiresUpscalerModelStem(f.name)))
        .map((f) => {
          const ref = { filePath: f.path, fileName: f.name, name: stripModelFileExtension(f.name) };
          const matchedLoraMeta = f.category === 'loras' ? getLoraMetadata(ref, rawLoraMap) : null;
          const modelVariant =
            f.category === 'loras'
              ? resolveLoraVariantTag(ref, matchedLoraMeta)
              : inferModelVariantTag({ filePath: f.path, fileName: f.name });
          return {
            path: f.path,
            name: f.name,
            sizeBytes: f.sizeBytes,
            category: f.category,
            displayName:
              f.category === 'loras'
                ? resolveLoraDisplayName(ref, rawLoraMap, assetNameMap)
                : getVaultAssetDisplayName(f.path, stripModelFileExtension(f.name), assetNameMap),
            ...(modelVariant ? { modelVariant } : {}),
          };
        });
    }
    if (sdSt) {
      if (typeof sdSt.hasHexagon === 'boolean') hasHexagon = sdSt.hasHexagon;
      const cdsp = sdSt.detectedCDSPCount ?? sdSt.physicalCdspCount;
      if (typeof cdsp === 'number' && Number.isFinite(cdsp)) detectedCDSPCount = Math.max(1, Math.round(cdsp));
      const eff = Array.isArray(sdSt.effectiveHtpDevices)
        ? sdSt.effectiveHtpDevices
        : Array.isArray(sdSt.detectedHtpDevices)
          ? sdSt.detectedHtpDevices
          : undefined;
      if (eff) {
        effectiveHtpDevices = detectedCDSPCount && detectedCDSPCount <= 1 ? (eff.length > 0 ? ['HTP0'] : []) : eff;
        detectedHtpDevices = effectiveHtpDevices;
      }
    }
  }
  const loraMetadata: Record<
    string,
    {
      triggerWords?: string[];
      preferredWeight?: number;
      baseModel?: string;
      modelVariant?: 'base' | 'sft';
      displayName?: string;
      notes?: string;
      sourceUrl?: string;
      updatedAt?: string;
    }
  > = {};
  for (const [k, v] of Object.entries(rawLoraMap)) {
    loraMetadata[k] = {
      triggerWords: v.triggerWords,
      preferredWeight: v.recommendedStrength,
      baseModel: v.baseModel,
      ...(v.modelVariant ? { modelVariant: v.modelVariant } : {}),
      ...(v.displayName ? { displayName: v.displayName } : {}),
      ...(v.notes ? { notes: v.notes } : {}),
      ...(v.sourceUrl ? { sourceUrl: v.sourceUrl } : {}),
      ...(v.updatedAt ? { updatedAt: v.updatedAt } : {}),
    };
  }
  const serverIntegrationEnabled = isPcServerFeatureEnabled(settings);
  let serverModels: RonaServerModelsCatalog | undefined;
  let serverStatus: RonaServerStatusSnapshot | undefined;
  let sageAttentionEnabled: boolean | undefined;
  let sageAttentionMode: string | undefined;
  if (
    serverIntegrationEnabled &&
    (isPcServerImage(settings) || isDesktopMobileNodeImageTarget(settings)) &&
    hasPcServerConfigured(settings)
  ) {
    const serverCacheKey = `${resolvePcServerBase(settings)}|${settings.desktopImageTarget || 'pc_cuda'}|${settings.pcServerSdModelId || ''}|${settings.pcServerAccessToken || ''}`;
    const serverCacheValid =
      !forceRefresh &&
      sdServerSnapshotCache !== null &&
      sdServerSnapshotCache.key === serverCacheKey &&
      nowMs - sdServerSnapshotCache.fetchedAt < SD_STUDIO_SNAPSHOT_CACHE_TTL_MS;
    if (serverCacheValid && sdServerSnapshotCache) {
      serverModels = sdServerSnapshotCache.serverModels;
      serverStatus = sdServerSnapshotCache.serverStatus;
      sageAttentionEnabled = sdServerSnapshotCache.sageAttentionEnabled;
      sageAttentionMode = sdServerSnapshotCache.sageAttentionMode;
    } else {
      const [fetchedModels, fetchedStatus, engineData] = await Promise.all([
        fetchEffectiveServerModels(settings).catch(() => undefined),
        getEffectiveServerStatusSnapshot(settings),
        fetchPcServerEngineSettings(settings, {
          sdModelId: settings.pcServerSdModelId || undefined,
        }).catch(() => null),
      ]);
      serverModels = fetchedModels;
      serverStatus = fetchedStatus;
      if (engineData) {
        const effSd =
          settings.pcServerSdModelId && engineData.sd_models?.[settings.pcServerSdModelId]
            ? engineData.sd_models[settings.pcServerSdModelId]
            : engineData.sd_default;
        const normalizedAttn = normalizePcServerAttnMode(effSd);
        sageAttentionEnabled = normalizedAttn !== 'off';
        sageAttentionMode = normalizedAttn;
      }
      sdServerSnapshotCache = {
        key: serverCacheKey,
        fetchedAt: Date.now(),
        serverModels,
        serverStatus,
        sageAttentionEnabled,
        sageAttentionMode,
      };
    }
  }
  const effectiveBackend = getEffectiveImageBackend(settings);
  let remoteUpscalers: string[] | undefined;
  if (effectiveBackend === 'forge' || (effectiveBackend === 'custom_api' && settings.customImageApiProtocol === 'sdapi')) {
    const remoteTarget =
      effectiveBackend === 'forge'
        ? settings.forgeBaseUrl
        : settings.customImageApiUrl;
    if (remoteTarget && remoteTarget.trim()) {
      const upCacheKey = `${effectiveBackend}|${remoteTarget.trim()}`;
      if (
        !forceRefresh &&
        sdRemoteUpscalersCache &&
        sdRemoteUpscalersCache.key === upCacheKey &&
        nowMs - sdRemoteUpscalersCache.fetchedAt < SD_STUDIO_SNAPSHOT_CACHE_TTL_MS
      ) {
        remoteUpscalers = sdRemoteUpscalersCache.upscalers;
      } else {
        const cat = await fetchSdBackendCatalog({
          ...settings,
          sdBaseUrl: remoteTarget.trim(),
        }).catch(() => null);
        if (cat?.upscalers && cat.upscalers.length > 0) {
          remoteUpscalers = cat.upscalers;
        }
        sdRemoteUpscalersCache = {
          key: upCacheKey,
          fetchedAt: Date.now(),
          upscalers: remoteUpscalers,
        };
      }
    }
  } else if (effectiveBackend === 'sd' && settings.sdBaseUrl && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(settings.sdBaseUrl.trim())) {
    const upCacheKey = `sd|${settings.sdBaseUrl.trim()}`;
    if (
      !forceRefresh &&
      sdRemoteUpscalersCache &&
      sdRemoteUpscalersCache.key === upCacheKey &&
      nowMs - sdRemoteUpscalersCache.fetchedAt < SD_STUDIO_SNAPSHOT_CACHE_TTL_MS
    ) {
      remoteUpscalers = sdRemoteUpscalersCache.upscalers;
    } else {
      const cat = await fetchSdBackendCatalog(settings).catch(() => null);
      if (cat?.upscalers && cat.upscalers.length > 0) {
        remoteUpscalers = cat.upscalers;
      }
      sdRemoteUpscalersCache = {
        key: upCacheKey,
        fetchedAt: Date.now(),
        upscalers: remoteUpscalers,
      };
    }
  } else if (effectiveBackend === 'server' && serverModels?.models) {
    const serverUpscalers = serverModels.models
      .filter((m) => String(m.category || '').toLowerCase().includes('upscal'))
      .map((m) => m.displayName || m.filename || m.id)
      .filter(Boolean);
    if (serverUpscalers.length > 0) {
      remoteUpscalers = serverUpscalers;
    }
  }
  const isServerImg = isPcServerImage(settings);
  const rawActiveId = isServerImg ? settings.pcServerSdModelId : studio.selectedModelId || selected?.id;
  const activeModelId = normalizeSdPerModelKey(isServerImg, rawActiveId);
  const legacyLocalId = !isServerImg ? (studio.selectedModelId || selected?.id || '').trim() : '';
  const activeWork: SdModelWorkState | undefined =
    (studio.sdPerModelSettings?.[activeModelId] as SdModelWorkState | undefined) ??
    (legacyLocalId
      ? (studio.sdPerModelSettings?.[legacyLocalId] as SdModelWorkState | undefined)
      : undefined);
  const effectivePrefixPresets = Array.isArray(settings.imgPromptPrefixPresets)
    ? settings.imgPromptPrefixPresets
    : DEFAULT_IMAGE_PREFIX_PRESETS;
  return {
    imageBackend: effectiveBackend,
    selectedModelId: studio.selectedModelId || selected?.id || '',
    sdModelName: selected ? resolveSdModelDisplayName(selected, assetNameMap) : settings.sdModelName || '',
    prompt:
      typeof settings.imgPositivePrompt === 'string'
        ? settings.imgPositivePrompt
        : activeWork?.prompt || '',
    promptPrefixId: activeWork ? activeWork.promptPrefixId || '' : '',
    promptPrefixText: activeWork
      ? typeof activeWork.promptPrefixText === 'string'
        ? activeWork.promptPrefixText
        : ''
      : settings.imgPromptPrefix || '',
    promptNegativePrefixText: activeWork
      ? typeof activeWork.promptNegativePrefixText === 'string'
        ? activeWork.promptNegativePrefixText
        : ''
      : settings.imgNegativePromptPrefix || '',
    promptSuffixText: settings.imgPromptSuffix || '',
    promptPrefixPresets: effectivePrefixPresets.map((p) => ({
      id: p.id,
      label: p.label,
      prefix: p.prefix,
      ...(typeof p.negativePrefix === 'string' && p.negativePrefix.trim()
        ? { negativePrefix: p.negativePrefix }
        : {}),
    })),
    width: settings.imgWidth,
    height: settings.imgHeight,
    steps: settings.imgSteps,
    cfgScale: settings.imgCfgScale,
    sampler: settings.imgSampler,
    scheduler: settings.imgScheduler,
    seed: settings.imgSeed,
    clipSkip: studio.generationOptions?.clipSkip,
    flowShift: studio.advancedSampling?.flowShift,
    distilledGuidance: settings.imgDistilledCfg,
    vaeTileSize: studio.vaeTiling?.tileSizeX,
    autoUpscale: Boolean(studio.autoUpscale),
    autoUpscaleScale: studio.autoUpscaleScale === 4 ? 4 : 2,
    hiresFixEnabled: studio.hiresFix?.enabled === 'on',
    hiresFixScale: normalizeHiresFixScale(studio.hiresFix?.scale),
    hiresFixDenoise: clampHiresFixDenoise(studio.hiresFix?.denoisingStrength),
    hiresFixSteps: normalizeHiresFixStepsInput(studio.hiresFix?.steps),
    hiresUpscaleMode:
      /^(esrgan|model)$/i.test((studio.hiresFix?.upscaler || '').trim()) ? 'esrgan' : 'latent',
    hiresFixUpscaler: /^(esrgan|model)$/i.test((studio.hiresFix?.upscaler || '').trim())
      ? 'esrgan'
      : 'Latent (bicubic antialiased)',
    hiresUpscalerModel: sanitizeHiresUpscalerModelStem(
      isServerImg ? settings.pcServerSdUpscalerModel || '' : studio.hiresFix?.upscalerModel || ''
    ),
    hiresTileSize:
      typeof studio.hiresFix?.tileSize === 'number' &&
      Number.isFinite(studio.hiresFix.tileSize) &&
      studio.hiresFix.tileSize >= 32
        ? Math.round(studio.hiresFix.tileSize)
        : 128,
    ...(remoteUpscalers && remoteUpscalers.length > 0 ? { remoteUpscalers } : {}),
    negativePrompt: settings.imgNegativePrompt,
    denoisingStrength: settings.imgDenoisingStrength,
    activeLoras: (settings.activeLoras || []).map((l) => ({
      id: l.id,
      name: resolveLoraDisplayName(l, rawLoraMap, assetNameMap),
      path: l.filePath || (typeof l.id === 'string' && l.id.startsWith('loras:') ? l.id : undefined),
      weight: l.weight,
      enabled: l.enabled !== false,
    })),
    models: studio.models.map((m) => toSdModelSummary(m, assetNameMap)),
    vaultFiles,
    loraMetadata,
    backendAccelerator: selected?.backend || (isDesktopApp() ? 'cuda' : 'auto'),
    hexagonDevices: selected?.devices || '',
    detectedHtpDevices,
    effectiveHtpDevices,
    detectedCDSPCount,
    hasHexagon: isDesktopApp() ? false : hasHexagon,
    isDesktop: isDesktopApp(),
    serverIntegrationEnabled,
    desktopImageTarget: settings.desktopImageTarget === 'mobile_node' ? 'mobile_node' : 'local_cuda',
    vramBudgetMb: selected?.vramBudgetMb,
    vaeTiling: studio.vaeTiling?.enabled || selected?.vaeTilingDefault || 'default',
    hasTae: Boolean(selected?.taePath?.trim()),
    taeDecodeMode: normalizeSdTaeDecodeMode(selected?.taeDecodeMode),
    stepCache: { ...normalizeSdStepCacheConfig(studio.stepCache) } as Record<string, unknown>,
    flashAttn: selected?.flashAttn || 'default',
    offloadParamsToCpu: selected?.offloadParamsToCpu || 'default',
    keepClipOnCpu: selected?.keepClipOnCpu || 'default',
    keepVaeOnCpu: selected?.keepVaeOnCpu || 'default',
    sdPerModelSettings: (studio.sdPerModelSettings || {}) as unknown as Record<string, Record<string, unknown>>,
    activeGeneration: getHostBridgeImageGenerationSnapshot(),
    serverBaseUrl: serverIntegrationEnabled ? resolvePcServerBase(settings) : '',
    serverSelectedModelId: settings.pcServerSdModelId || '',
    serverSelectedVaeId: settings.pcServerSdVaeId || '',
    serverSelectedClipLId: settings.pcServerSdClipLId || '',
    serverSelectedClipGId: settings.pcServerSdClipGId || '',
    serverSelectedT5xxlId: settings.pcServerSdT5xxlId || '',
    serverSelectedLlmEncoderId: settings.pcServerSdLlmEncoderId || '',
    ...(serverModels ? { serverModels } : {}),
    ...(serverStatus ? { serverStatus } : {}),
    ontologyAdviceEnabled:
      typeof serverStatus?.ontologyAdviceEnabled === 'boolean'
        ? serverStatus.ontologyAdviceEnabled
        : true,
    ...(sageAttentionEnabled !== undefined ? { sageAttentionEnabled } : {}),
    ...(sageAttentionMode !== undefined ? { sageAttentionMode } : {}),
  };
}

// ==================== Host-Global Detached Bridge Image Generation Manager ====================
// Keeps `images.generate` running across iframe/tab unmounts so SD polling, gallery saving,
// and completion toasts finish reliably; only explicit user cancel aborts the active job.

let hostBridgeImageJob: RonaBridgeImageGenerationSnapshot | null = null;
let hostBridgeImageController: AbortController | null = null;
let activeBridgeLlmRequests = 0;
const hostBridgeImageListeners = new Set<
  (snapshot: RonaBridgeImageGenerationSnapshot | null) => void
>();

export function getRonaLlmStatusSnapshot(
  settings: EngineSettings,
  models: ReadonlyArray<LocalModel>
): RonaLlmStatusSnapshot {
  const engineSnap = getLocalEngineActivitySnapshot();
  const imageActiveCount = Math.max(
    engineSnap.activeImageRequests || 0,
    hostBridgeImageJob?.active ? 1 : 0
  );
  const llmActiveCount = Math.max(engineSnap.activeLlmRequests || 0, activeBridgeLlmRequests);
  const activeCount = llmActiveCount + imageActiveCount;
  const busy: 'llm' | 'images' | null =
    imageActiveCount > 0 ? 'images' : llmActiveCount > 0 ? 'llm' : null;
  const runtime = getEffectiveLlmRuntime(settings);
  const activeLocal = models.find((m) => m.id === settings.activeLocalModelId);
  const model = resolveLocalExecutionModelLabel(settings, undefined, activeLocal?.name);
  const modelId =
    runtime === 'server'
      ? settings.pcServerLlmModelId || ''
      : runtime === 'api'
        ? settings.llmModelName || ''
        : settings.activeLocalModelId || '';
  return {
    busy,
    activeCount,
    runtime,
    model,
    modelId,
    pcServerConnected: hasPcServerConfigured(settings),
  };
}

export function getHostBridgeImageGenerationSnapshot(): RonaBridgeImageGenerationSnapshot | null {
  return hostBridgeImageJob ? { ...hostBridgeImageJob } : null;
}

export function subscribeHostBridgeImageGeneration(
  listener: (snapshot: RonaBridgeImageGenerationSnapshot | null) => void
): () => void {
  hostBridgeImageListeners.add(listener);
  return () => {
    hostBridgeImageListeners.delete(listener);
  };
}

export function buildHostBridgeProgressPayload(
  chunk: Record<string, unknown>,
  lastEmittedPreviewDataUrl: string | undefined
): { progress: Record<string, unknown>; nextPreviewDataUrl: string | undefined } {
  const incomingPreview =
    typeof chunk.previewDataUrl === 'string' && chunk.previewDataUrl.length > 0
      ? chunk.previewDataUrl
      : undefined;
  const hasFreshPreview =
    Boolean(incomingPreview) && incomingPreview !== lastEmittedPreviewDataUrl;
  const { previewDataUrl: _omitPreview, ...progressWithoutPreview } = chunk;
  if (hasFreshPreview) {
    return {
      progress: {
        ...progressWithoutPreview,
        previewDataUrl: incomingPreview,
      },
      nextPreviewDataUrl: incomingPreview,
    };
  }
  return {
    progress: progressWithoutPreview,
    nextPreviewDataUrl: lastEmittedPreviewDataUrl,
  };
}

function emitHostBridgeImageState(next: RonaBridgeImageGenerationSnapshot | null): void {
  hostBridgeImageJob = next;
  const copy = next ? { ...next } : null;
  for (const listener of hostBridgeImageListeners) {
    try {
      listener(copy);
    } catch {
      // Ignore individual bridge listener errors
    }
  }
}

export function cancelHostBridgeImageGeneration(packId?: string): boolean {
  if (!hostBridgeImageJob?.active) {
    return false;
  }
  if (packId && hostBridgeImageJob.packId !== packId) {
    return false;
  }
  emitHostBridgeImageState({
    ...hostBridgeImageJob,
    cancelling: true,
    label: '이미지 생성 중단 중…',
  });
  hostBridgeImageController?.abort();
  return true;
}

function formatHostBridgeImageActivityLabel(
  job: RonaBridgeImageGenerationSnapshot
): string {
  if (job.cancelling) return '이미지 생성 중단 중…';
  const batchPrefix =
    typeof job.batchTotal === 'number' && job.batchTotal > 1 && typeof job.batchIndex === 'number'
      ? `${job.batchIndex}/${job.batchTotal}장 · `
      : '';
  const pct =
    job.progress && typeof job.progress.percent === 'number' && job.progress.percent >= 0
      ? Math.round(job.progress.percent)
      : null;
  if (pct !== null && pct > 0 && pct < 100) {
    return `Lana 이미지 생성 중 (${batchPrefix}${pct}%)`;
  }
  return job.label || `Lana 이미지 생성 중${batchPrefix ? ` (${batchPrefix.replace(/ · $/, '')})` : '…'}`;
}

async function resizeImageDataUrlHighQuality(
  src: string,
  targetWidth: number,
  targetHeight: number
): Promise<string | null> {
  if (typeof document === 'undefined' || !src) return null;
  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = src;
  });
  if (!img || !img.naturalWidth || !img.naturalHeight) return null;
  const outW = Math.max(64, Math.round(targetWidth));
  const outH = Math.max(64, Math.round(targetHeight));
  if (img.naturalWidth === outW && img.naturalHeight === outH && src.startsWith('data:image/')) {
    return src;
  }
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, outW, outH);
  try {
    const out = canvas.toDataURL('image/png');
    return out && out.startsWith('data:image/') ? out : null;
  } catch {
    return null;
  }
}

function startHostBridgeImageGeneration(input: {
  packId: string;
  requestId: string;
  prompt: string;
  negativePrompt: string;
  initImageDataUrl?: string;
  batchCount?: number;
  batchSeeds?: number[];
  saveToGallery: boolean;
  effSettings: EngineSettings;
  backend: ImageBackendMode | 'server';
  modelName: string;
  onChunk?: (chunk: Record<string, unknown>) => void;
  onToast?: RonaHostBridgeOptions['onToast'];
}): Promise<{
  dataUrl: string;
  seed: number;
  model: string;
  backend: string;
  elapsedMs: number;
  width?: number;
  height?: number;
  galleryItemId?: string;
  timingSummary?: string;
  batchCompleted?: number;
  batchTotal?: number;
  cancelled?: boolean;
}> {
  if (hostBridgeImageJob?.active && hostBridgeImageController) {
    return Promise.reject(new Error('이미 이미지 생성이 진행 중입니다.'));
  }

  const totalBatch =
    typeof input.batchCount === 'number' && Number.isFinite(input.batchCount)
      ? Math.max(1, Math.min(20, Math.round(input.batchCount)))
      : 1;
  const baseSeed =
    typeof input.effSettings.imgSeed === 'number' && Number.isFinite(input.effSettings.imgSeed)
      ? Math.round(input.effSettings.imgSeed)
      : -1;

  const controller = new AbortController();
  hostBridgeImageController = controller;
  const startedAt = Date.now();
  const jobId = `rona-img-${startedAt}-${Math.random().toString(36).slice(2, 6)}`;
  let lastSentPreviewDataUrl: string | undefined;
  let lastPreviewDataUrl: string | undefined;

  emitHostBridgeImageState({
    jobId,
    packId: input.packId,
    requestId: input.requestId,
    active: true,
    cancelling: false,
    label: totalBatch > 1 ? `Lana 이미지 생성 중 1 / ${totalBatch}장` : 'Lana 이미지 생성 중…',
    prompt: input.prompt,
    backend: input.backend,
    modelName: input.modelName,
    startedAt,
    finishedAt: null,
    batchIndex: 1,
    batchTotal: totalBatch,
    batchCompleted: 0,
    progress: {
      phase: 'SD 엔진 준비 중…',
      percent: 0,
      elapsedMs: 0,
      batchIndex: 1,
      batchTotal: totalBatch,
    },
    result: null,
    error: null,
  });

  return (async () => {
    type BatchItemPayload = {
      dataUrl: string;
      seed: number;
      model: string;
      backend: string;
      elapsedMs: number;
      width?: number;
      height?: number;
      galleryItemId?: string;
      timingSummary?: string;
    };
    const batchState: {
      completedCount: number;
      lastCompletedPayload: BatchItemPayload | null;
    } = {
      completedCount: 0,
      lastCompletedPayload: null,
    };
    const usedBatchSeeds = new Set<number>();

    try {
      await runWithImageBackendLifecycle(
        input.effSettings,
        async () => {
          for (let batchIdx = 0; batchIdx < totalBatch; batchIdx++) {
            if (controller.signal.aborted) break;
            const currentBatchNumber = batchIdx + 1;
            const iterStartedAt = Date.now();
            lastSentPreviewDataUrl = undefined;
            lastPreviewDataUrl = undefined;
            const iterSeed = resolveBatchIterationSeed({
              baseSeed,
              batchIndex: batchIdx,
              explicitBatchSeeds: input.batchSeeds,
              usedSeeds: usedBatchSeeds,
            });
            const iterStudio = resolveSdStudioSettings(input.effSettings.sdStudio);
            const isMobileNodeTarget =
              isDesktopApp() && input.effSettings.desktopImageTarget === 'mobile_node';
            const isPcServerTarget =
              (isPcServerImage(input.effSettings) ||
                (isDesktopApp() && input.effSettings.imageBackend === 'sd')) &&
              !isMobileNodeTarget;
            const isServerTarget = isPcServerTarget || isMobileNodeTarget;
            const isExternalA1111 =
              !isServerTarget &&
              input.effSettings.imageBackend === 'sd' &&
              /\/sdapi\/v1/i.test((input.effSettings.sdBaseUrl || '').trim());
            const selectedLocalModel = !isServerTarget
              ? getSelectedSdModelConfig(input.effSettings)
              : null;
            const hiresPlan = resolveHiresFixExecutionPlan({
              hiresFixEnabled: iterStudio.hiresFix?.enabled === 'on',
              isServerTarget,
              isMobileNodeTarget,
              isExternalA1111,
              imageBackend: input.effSettings.imageBackend,
              selectedModelKind: selectedLocalModel?.kind,
              baseWidth: input.effSettings.imgWidth,
              baseHeight: input.effSettings.imgHeight,
              baseSteps: input.effSettings.imgSteps,
              rawScale: iterStudio.hiresFix?.scale,
              rawDenoise: iterStudio.hiresFix?.denoisingStrength,
              rawSteps: iterStudio.hiresFix?.steps,
            });
            const useNativeHiresFix = hiresPlan.mode === 'native_sd_server';
            const clientTwoStageHiresActive = hiresPlan.mode === 'client_two_stage';
            const rawPcOrLocalUpscaler = isPcServerTarget
              ? (input.effSettings.pcServerSdUpscalerModel || iterStudio.hiresFix?.upscalerModel || '').trim()
              : (iterStudio.hiresFix?.upscalerModel || '').trim();
            const nativePcUpscaler = sanitizeHiresUpscalerModelStem(rawPcOrLocalUpscaler);
            const rawIterHiresUp = (iterStudio.hiresFix?.upscaler || '').trim();
            const effectiveNativeHiresUpscaler = /^(esrgan|model)$/i.test(rawIterHiresUp)
              ? nativePcUpscaler
                ? 'esrgan'
                : 'Latent (bicubic antialiased)'
              : rawIterHiresUp &&
                  rawIterHiresUp.toLowerCase() !== 'default' &&
                  !/^(none|null|off|disabled)$/i.test(rawIterHiresUp)
                ? /^(lanczos|nearest|latent(\s*\(.*\))?)$/i.test(rawIterHiresUp)
                  ? rawIterHiresUp
                  : sanitizeHiresUpscalerModelStem(rawIterHiresUp) || 'Latent (bicubic antialiased)'
                : 'Latent (bicubic antialiased)';
            const iterSettings: EngineSettings = {
              ...input.effSettings,
              imgSeed: iterSeed,
              sdStudio: {
                ...iterStudio,
                ...(useNativeHiresFix ? { autoUpscale: false } : {}),
                sdPerModelSettings: {},
                generationOptions: {
                  ...iterStudio.generationOptions,
                  batchCount: 1,
                },
                hiresFix: useNativeHiresFix
                  ? {
                      ...iterStudio.hiresFix,
                      enabled: 'on',
                      upscaler: effectiveNativeHiresUpscaler,
                      ...(nativePcUpscaler ? { upscalerModel: nativePcUpscaler } : {}),
                      scale: hiresPlan.scale,
                      width: hiresPlan.targetWidth,
                      height: hiresPlan.targetHeight,
                      denoisingStrength: hiresPlan.denoise,
                      steps: hiresPlan.steps,
                    }
                  : {
                      ...iterStudio.hiresFix,
                      enabled: 'off',
                    },
              },
            };

            const emitProgressChunk = (chunk: Record<string, unknown>) => {
              if (hostBridgeImageJob?.jobId === jobId) {
                const { progress, nextPreviewDataUrl } = buildHostBridgeProgressPayload(
                  chunk,
                  lastPreviewDataUrl
                );
                lastPreviewDataUrl = nextPreviewDataUrl;
                emitHostBridgeImageState({
                  ...hostBridgeImageJob,
                  batchIndex: currentBatchNumber,
                  batchTotal: totalBatch,
                  batchCompleted: batchState.completedCount,
                  progress,
                });
              }
              try {
                input.onChunk?.(chunk);
              } catch {
                // Ignore detached iframe stream callback
              }
            };

            if (hostBridgeImageJob?.jobId === jobId) {
              emitHostBridgeImageState({
                ...hostBridgeImageJob,
                batchIndex: currentBatchNumber,
                batchTotal: totalBatch,
                batchCompleted: batchState.completedCount,
                label:
                  totalBatch > 1
                    ? `Lana 이미지 생성 중 ${currentBatchNumber} / ${totalBatch}장`
                    : 'Lana 이미지 생성 중…',
                progress: {
                  phase:
                    batchIdx === 0
                      ? 'SD 엔진 준비 중…'
                      : `${currentBatchNumber} / ${totalBatch}장 생성 준비 중…`,
                  percent: batchIdx === 0 ? 0 : 2,
                  elapsedMs: 0,
                  batchIndex: currentBatchNumber,
                  batchTotal: totalBatch,
                },
              });
            }

            if (batchIdx > 0) {
              try {
                input.onChunk?.({
                  phase: `${currentBatchNumber} / ${totalBatch}장 생성 준비 중…`,
                  percent: 2,
                  elapsedMs: 0,
                  batchIndex: currentBatchNumber,
                  batchTotal: totalBatch,
                });
              } catch {
                // Ignore detached iframe stream callback
              }
            }

            const configuredUpscaler = (
              isServerTarget
                ? iterSettings.pcServerSdUpscalerModel || ''
                : iterStudio.hiresFix?.upscalerModel || ''
            ).trim();
            const hasConfiguredUpscaler = Boolean(
              configuredUpscaler && configuredUpscaler.toLowerCase() !== 'default'
            );

            // Local sd-server runs native Hires.fix in a single pass; never stack client 2-stage ESRGAN+img2img on top.
            // Non-native backends run clean 2-stage img2img with native hiresFix & stage1 autoUpscale explicitly disabled.
            const stage1Settings: EngineSettings = clientTwoStageHiresActive
              ? {
                  ...iterSettings,
                  sdStudio: {
                    ...iterStudio,
                    sdPerModelSettings: {},
                    generationOptions: {
                      ...iterStudio.generationOptions,
                      batchCount: 1,
                    },
                    autoUpscale: false,
                    hiresFix: { ...iterStudio.hiresFix, enabled: 'off' },
                  },
                }
              : iterSettings;

            let stage1TeMs = 0;
            let stage1DitMs = 0;
            let stage1HiresMs = 0;
            let stage1VaeMs = 0;
            let stage1UpscaleMs = 0;
            let iterHighWaterPercent = 0;
            let nativePass1PeakStep = 0;
            let nativePass1TotalSteps = 0;
            let nativeInHiresPass = false;

            const stage1Result = await generateStudioImage(stage1Settings, {
              prompt: input.prompt,
              negativePrompt: input.negativePrompt,
              initImageDataUrl: input.initImageDataUrl,
              comfyApplyGenerationParams: true,
              signal: controller.signal,
              onProgress: (p) => {
                const sendPreview =
                  Boolean(p.previewDataUrl) && p.previewDataUrl !== lastSentPreviewDataUrl;
                if (sendPreview) {
                  lastSentPreviewDataUrl = p.previewDataUrl;
                }
                const pExt = p as typeof p & {
                  stageTeMs?: number;
                  stageDitMs?: number;
                  stageHiresMs?: number;
                  hiresMs?: number;
                  stageVaeMs?: number;
                  stageUpscaleMs?: number;
                  upscaleMs?: number;
                };
                if (typeof pExt.stageTeMs === 'number' && pExt.stageTeMs > stage1TeMs) {
                  stage1TeMs = pExt.stageTeMs;
                }
                if (typeof pExt.stageDitMs === 'number' && pExt.stageDitMs > stage1DitMs) {
                  stage1DitMs = pExt.stageDitMs;
                }
                const pHiresMs =
                  typeof pExt.stageHiresMs === 'number' && pExt.stageHiresMs > 0
                    ? pExt.stageHiresMs
                    : typeof pExt.hiresMs === 'number' && pExt.hiresMs > 0
                      ? pExt.hiresMs
                      : undefined;
                if (pHiresMs !== undefined && pHiresMs > stage1HiresMs) {
                  stage1HiresMs = pHiresMs;
                }
                if (typeof pExt.stageVaeMs === 'number' && pExt.stageVaeMs > stage1VaeMs) {
                  stage1VaeMs = pExt.stageVaeMs;
                }
                const pUpscaleMs =
                  typeof pExt.stageUpscaleMs === 'number' && pExt.stageUpscaleMs > 0
                    ? pExt.stageUpscaleMs
                    : typeof pExt.upscaleMs === 'number' && pExt.upscaleMs > 0
                      ? pExt.upscaleMs
                      : undefined;
                if (pUpscaleMs !== undefined && pUpscaleMs > stage1UpscaleMs) {
                  stage1UpscaleMs = pUpscaleMs;
                }
                const isTensorSpeedPhase = /\b(?:MB|GB|KB)\/s\b/i.test(p.phase || '');
                const safeTotal =
                  typeof p.totalSteps === 'number' && p.totalSteps > 0 ? p.totalSteps : undefined;
                const safeStep =
                  !isTensorSpeedPhase && typeof p.step === 'number' && p.step >= 0
                    ? safeTotal !== undefined
                      ? Math.min(p.step, safeTotal)
                      : p.step
                    : undefined;
                const rawPct = typeof p.percent === 'number' ? p.percent : undefined;
                let mappedPct = rawPct;
                let emittedStage = p.stage;
                let emittedPhase = p.phase || 'Generating...';
                if (clientTwoStageHiresActive) {
                  const stg = (p.stage || '').toLowerCase();
                  if (stg === 'conditioning' || stg === 'loading' || stg === 'preparing') {
                    mappedPct =
                      rawPct !== undefined ? Math.min(10, Math.max(0, Math.round(rawPct * 0.4))) : 5;
                  } else if (stg === 'sampling' && safeStep !== undefined && safeTotal) {
                    mappedPct = 10 + Math.round((safeStep / safeTotal) * 35);
                  } else if (rawPct !== undefined) {
                    mappedPct = Math.min(45, Math.max(0, Math.round(rawPct * 0.45)));
                  }
                } else if (useNativeHiresFix) {
                  const stg = (p.stage || '').toLowerCase();
                  const isDoneOrVae =
                    stg === 'done' || stg === 'vae_decode' || stg === 'tiling' || stg === 'encoding';
                  const explicitHires =
                    stg === 'hires_fix' || stg === 'hires' || /hires/i.test(p.phase || '');
                  if (!isDoneOrVae) {
                    if (explicitHires) {
                      nativeInHiresPass = true;
                    } else if (stg === 'sampling' && safeStep !== undefined && safeTotal) {
                      if (
                        !nativeInHiresPass &&
                        nativePass1PeakStep >= 1 &&
                        (safeStep < nativePass1PeakStep ||
                          (nativePass1TotalSteps > 0 && safeTotal !== nativePass1TotalSteps))
                      ) {
                        nativeInHiresPass = true;
                      } else if (!nativeInHiresPass) {
                        nativePass1PeakStep = Math.max(nativePass1PeakStep, safeStep);
                        if (nativePass1TotalSteps === 0) nativePass1TotalSteps = safeTotal;
                      }
                    }
                  }
                  if (stg === 'conditioning' || stg === 'loading' || stg === 'preparing') {
                    mappedPct =
                      rawPct !== undefined ? Math.min(10, Math.max(0, Math.round(rawPct * 0.4))) : 5;
                  } else if (nativeInHiresPass && !isDoneOrVae) {
                    emittedStage = 'hires_fix';
                    emittedPhase =
                      safeStep !== undefined && safeTotal
                        ? `Hires.fix (${safeStep}/${safeTotal})`
                        : 'Hires.fix 적용 중...';
                    mappedPct =
                      safeStep !== undefined && safeTotal
                        ? 45 + Math.round((safeStep / safeTotal) * 45)
                        : Math.min(90, Math.max(46, rawPct ?? 55));
                  } else if (stg === 'sampling') {
                    mappedPct =
                      safeStep !== undefined && safeTotal
                        ? 10 + Math.round((safeStep / safeTotal) * 35)
                        : Math.min(45, Math.max(10, rawPct ?? 15));
                  } else if (stg === 'vae_decode' || stg === 'tiling' || stg === 'encoding') {
                    mappedPct = Math.min(99, Math.max(90, rawPct ?? 92));
                  } else if (stg === 'done') {
                    mappedPct = 100;
                  }
                }
                if (typeof mappedPct === 'number' && Number.isFinite(mappedPct)) {
                  iterHighWaterPercent = Math.min(100, Math.max(iterHighWaterPercent, mappedPct));
                  mappedPct = iterHighWaterPercent;
                }
                const chunk: Record<string, unknown> = {
                  phase: emittedPhase,
                  ...(safeStep !== undefined ? { step: safeStep } : {}),
                  ...(safeTotal !== undefined ? { totalSteps: safeTotal } : {}),
                  percent: mappedPct,
                  ...(sendPreview ? { previewDataUrl: p.previewDataUrl } : {}),
                  elapsedMs: Date.now() - iterStartedAt,
                  alive: p.alive,
                  exitCode: p.exitCode,
                  stage: emittedStage,
                  stageElapsedMs: p.stageElapsedMs,
                  ...(stage1TeMs > 0 ? { stageTeMs: stage1TeMs } : {}),
                  ...(stage1DitMs > 0 ? { stageDitMs: stage1DitMs } : {}),
                  ...(stage1HiresMs > 0
                    ? { stageHiresMs: stage1HiresMs, hiresMs: stage1HiresMs }
                    : {}),
                  ...(stage1VaeMs > 0 ? { stageVaeMs: stage1VaeMs } : {}),
                  ...(stage1UpscaleMs > 0
                    ? { stageUpscaleMs: stage1UpscaleMs, upscaleMs: stage1UpscaleMs }
                    : {}),
                  lastLogAgeMs: p.lastLogAgeMs,
                  httpStatus: p.httpStatus,
                  accelerator: p.accelerator,
                  fallbackReason: p.fallbackReason,
                  timingSummary: p.timingSummary,
                  batchIndex: currentBatchNumber,
                  batchTotal: totalBatch,
                };
                emitProgressChunk(chunk);
              },
            });

            if (controller.signal.aborted) {
              revokePcServerObjectUrl(stage1Result.dataUrl);
              break;
            }

            if (!clientTwoStageHiresActive && stage1Result.dataUrl) {
              iterHighWaterPercent = 100;
              emitProgressChunk({
                phase: '이미지 생성 완료',
                percent: 100,
                elapsedMs: Date.now() - iterStartedAt,
                alive: false,
                stage: 'done',
                ...(stage1TeMs > 0 ? { stageTeMs: stage1TeMs } : {}),
                ...(stage1DitMs > 0 ? { stageDitMs: stage1DitMs } : {}),
                ...(stage1HiresMs > 0
                  ? { stageHiresMs: stage1HiresMs, hiresMs: stage1HiresMs }
                  : {}),
                ...(stage1VaeMs > 0 ? { stageVaeMs: stage1VaeMs } : {}),
                batchIndex: currentBatchNumber,
                batchTotal: totalBatch,
              });
            }

            let result = stage1Result;
            if (clientTwoStageHiresActive && stage1Result.dataUrl) {
              const baseW =
                stage1Settings.imgWidth || stage1Result.width || 832;
              const baseH =
                stage1Settings.imgHeight || stage1Result.height || 1216;
              const targetDims = resolveHiresFixTargetDimensions(
                baseW,
                baseH,
                iterStudio.hiresFix?.scale
              );
              const hiresDenoise = clampHiresFixDenoise(iterStudio.hiresFix?.denoisingStrength);
              const hiresSteps = resolveHiresFixSteps(
                iterStudio.hiresFix?.steps,
                iterSettings.imgSteps
              );

              const upscalePhaseStartedAt = Date.now();
              iterHighWaterPercent = Math.max(iterHighWaterPercent, 45);
              emitProgressChunk({
                phase: `Hires.fix 확대 중 (${targetDims.width}×${targetDims.height})...`,
                percent: iterHighWaterPercent,
                elapsedMs: Date.now() - iterStartedAt,
                alive: true,
                stage: 'hires_fix',
                ...(stage1TeMs > 0 ? { stageTeMs: stage1TeMs } : {}),
                ...(stage1DitMs > 0 ? { stageDitMs: stage1DitMs } : {}),
                ...(stage1VaeMs > 0 ? { stageVaeMs: stage1VaeMs } : {}),
                batchIndex: currentBatchNumber,
                batchTotal: totalBatch,
              });

              let enlargedDataUrl = stage1Result.dataUrl;
              let usedEsrgan = false;
              if (isServerTarget && hasConfiguredUpscaler) {
                try {
                  const hiresUpscaleInput = stage1Result.dataUrl.startsWith('blob:')
                    ? await persistableImageDataUrlFromUrl(stage1Result.dataUrl)
                    : stage1Result.dataUrl;
                  const upRes = await upscaleImageViaDesktopTarget(
                    {
                      ...iterSettings,
                      desktopImageTarget: isDesktopApp()
                        ? iterSettings.desktopImageTarget
                        : 'pc_cuda',
                    },
                    {
                      image: hiresUpscaleInput,
                      upscalerModel: configuredUpscaler,
                      scale: 2,
                      tileSize: iterStudio.hiresFix?.tileSize ?? 128,
                      signal: controller.signal,
                    }
                  );
                  if (upRes?.dataUrl) {
                    enlargedDataUrl = upRes.dataUrl;
                    usedEsrgan = true;
                  }
                } catch (upErr) {
                  if (
                    controller.signal.aborted ||
                    (upErr instanceof Error && upErr.name === 'AbortError')
                  ) {
                    throw upErr;
                  }
                  usedEsrgan = false;
                }
              }

              if (controller.signal.aborted) {
                revokePcServerObjectUrl(stage1Result.dataUrl);
                break;
              }

              const resizedDataUrl = await resizeImageDataUrlHighQuality(
                enlargedDataUrl,
                targetDims.width,
                targetDims.height
              );
              if (resizedDataUrl) {
                enlargedDataUrl = resizedDataUrl;
              }
              const bridgeUpscaleMs = usedEsrgan
                ? Math.max(stage1UpscaleMs, Date.now() - upscalePhaseStartedAt)
                : stage1UpscaleMs;
              const hiresPhaseStartedAt = Date.now();
              let hiresPhaseElapsedMs = stage1HiresMs;

              iterHighWaterPercent = Math.max(iterHighWaterPercent, 46);
              emitProgressChunk({
                phase: 'Hires.fix 2단계 디퓨전 중...',
                percent: iterHighWaterPercent,
                elapsedMs: Date.now() - iterStartedAt,
                alive: true,
                stage: 'hires_fix',
                step: 0,
                totalSteps: hiresSteps,
                ...(stage1TeMs > 0 ? { stageTeMs: stage1TeMs } : {}),
                ...(stage1DitMs > 0 ? { stageDitMs: stage1DitMs } : {}),
                ...(stage1VaeMs > 0 ? { stageVaeMs: stage1VaeMs } : {}),
                ...(bridgeUpscaleMs > 0
                  ? { stageUpscaleMs: bridgeUpscaleMs, upscaleMs: bridgeUpscaleMs }
                  : {}),
                batchIndex: currentBatchNumber,
                batchTotal: totalBatch,
              });

              const stage2Seed =
                typeof stage1Result.seed === 'number' &&
                Number.isFinite(stage1Result.seed) &&
                stage1Result.seed > 0
                  ? Math.floor(stage1Result.seed)
                  : iterSeed;

              const stage2Settings: EngineSettings = {
                ...iterSettings,
                imgWidth: targetDims.width,
                imgHeight: targetDims.height,
                imgSteps: hiresSteps,
                imgDenoisingStrength: hiresDenoise,
                imgSeed: stage2Seed,
                sdStudio: {
                  ...iterStudio,
                  sdPerModelSettings: {},
                  generationOptions: {
                    ...iterStudio.generationOptions,
                    batchCount: 1,
                  },
                  autoUpscale: false,
                  hiresFix: { ...iterStudio.hiresFix, enabled: 'off' },
                },
              };

              const stage2Result = await generateStudioImage(stage2Settings, {
                prompt: input.prompt,
                negativePrompt: input.negativePrompt,
                initImageDataUrl: enlargedDataUrl,
                comfyApplyGenerationParams: true,
                signal: controller.signal,
                onProgress: (p) => {
                  const sendPreview =
                    Boolean(p.previewDataUrl) && p.previewDataUrl !== lastSentPreviewDataUrl;
                  if (sendPreview) {
                    lastSentPreviewDataUrl = p.previewDataUrl;
                  }
                  const pExt = p as typeof p & {
                    stageTeMs?: number;
                    stageDitMs?: number;
                    stageHiresMs?: number;
                    hiresMs?: number;
                    stageVaeMs?: number;
                    stageUpscaleMs?: number;
                    upscaleMs?: number;
                  };
                  const isTensorSpeedPhase = /\b(?:MB|GB|KB)\/s\b/i.test(p.phase || '');
                  const effTotalSteps = p.totalSteps && p.totalSteps > 0 ? p.totalSteps : hiresSteps;
                  const clampedStep =
                    !isTensorSpeedPhase && typeof p.step === 'number' && p.step >= 0
                      ? Math.min(p.step, effTotalSteps)
                      : undefined;
                  const mappedStage =
                    p.stage === 'error'
                      ? 'error'
                      : p.stage === 'vae_decode' || p.stage === 'tiling' || p.stage === 'encoding'
                        ? p.stage
                        : p.stage === 'upscale'
                          ? 'upscale'
                          : 'hires_fix';
                  const rawPct = typeof p.percent === 'number' ? p.percent : undefined;
                  let mappedPct: number;
                  if (mappedStage === 'vae_decode' || mappedStage === 'tiling' || mappedStage === 'encoding') {
                    mappedPct =
                      rawPct !== undefined && rawPct >= 90
                        ? Math.min(99, rawPct)
                        : 92;
                  } else if (clampedStep !== undefined && effTotalSteps > 0) {
                    mappedPct = Math.min(90, 45 + Math.round((clampedStep / effTotalSteps) * 45));
                  } else if (rawPct !== undefined) {
                    mappedPct = Math.min(90, 45 + Math.round(rawPct * 0.45));
                  } else {
                    mappedPct = 55;
                  }
                  iterHighWaterPercent = Math.min(99, Math.max(iterHighWaterPercent, mappedPct));
                  mappedPct = iterHighWaterPercent;
                  const stepSuffix =
                    clampedStep !== undefined && effTotalSteps > 0
                      ? ` (${clampedStep}/${effTotalSteps})`
                      : '';
                  const pHiresMs =
                    typeof pExt.stageHiresMs === 'number' && pExt.stageHiresMs > 0
                      ? pExt.stageHiresMs
                      : typeof pExt.hiresMs === 'number' && pExt.hiresMs > 0
                        ? pExt.hiresMs
                        : typeof pExt.stageDitMs === 'number' && pExt.stageDitMs > 0
                          ? pExt.stageDitMs
                          : Math.max(0, Date.now() - hiresPhaseStartedAt);
                  if (mappedStage === 'hires_fix' && pHiresMs > hiresPhaseElapsedMs) {
                    hiresPhaseElapsedMs = pHiresMs;
                  }
                  const effTeMs = stage1TeMs || (typeof pExt.stageTeMs === 'number' ? pExt.stageTeMs : 0);
                  const effDitMs = stage1DitMs;
                  const effVaeMs = Math.max(
                    stage1VaeMs,
                    typeof pExt.stageVaeMs === 'number' && pExt.stageVaeMs > 0 ? pExt.stageVaeMs : 0
                  );
                  const effUpscaleMs = Math.max(
                    bridgeUpscaleMs,
                    typeof pExt.stageUpscaleMs === 'number' ? pExt.stageUpscaleMs : 0,
                    typeof pExt.upscaleMs === 'number' ? pExt.upscaleMs : 0
                  );
                  const chunk: Record<string, unknown> = {
                    phase:
                      mappedStage === 'vae_decode' || mappedStage === 'tiling'
                        ? p.phase || 'VAE 디코딩 중...'
                        : `Hires.fix 2단계 디퓨전 중...${stepSuffix}`,
                    ...(clampedStep !== undefined ? { step: clampedStep } : {}),
                    totalSteps: effTotalSteps,
                    percent: mappedPct,
                    ...(sendPreview ? { previewDataUrl: p.previewDataUrl } : {}),
                    elapsedMs: Date.now() - iterStartedAt,
                    alive: p.alive,
                    exitCode: p.exitCode,
                    stage: mappedStage,
                    stageElapsedMs: p.stageElapsedMs,
                    ...(effTeMs > 0 ? { stageTeMs: effTeMs } : {}),
                    ...(effDitMs > 0 ? { stageDitMs: effDitMs } : {}),
                    ...(hiresPhaseElapsedMs > 0
                      ? { stageHiresMs: hiresPhaseElapsedMs, hiresMs: hiresPhaseElapsedMs }
                      : {}),
                    ...(effVaeMs > 0 ? { stageVaeMs: effVaeMs } : {}),
                    ...(effUpscaleMs > 0
                      ? { stageUpscaleMs: effUpscaleMs, upscaleMs: effUpscaleMs }
                      : {}),
                    lastLogAgeMs: p.lastLogAgeMs,
                    httpStatus: p.httpStatus,
                    accelerator: p.accelerator,
                    fallbackReason: p.fallbackReason,
                    timingSummary: p.timingSummary,
                    batchIndex: currentBatchNumber,
                    batchTotal: totalBatch,
                  };
                  emitProgressChunk(chunk);
                },
              });

              if (controller.signal.aborted) {
                revokePcServerObjectUrl(stage1Result.dataUrl);
                revokePcServerObjectUrl(stage2Result.dataUrl);
                break;
              }
              if (stage1Result.dataUrl !== stage2Result.dataUrl) {
                revokePcServerObjectUrl(stage1Result.dataUrl);
              }

              const upscaleNote = usedEsrgan ? 'ESRGAN' : '고품질 리사이즈';
              const hiresNote = `Hires.fix ×${targetDims.scale} · ${targetDims.width}×${targetDims.height} · ${upscaleNote} · Denoise ${hiresDenoise} · ${hiresSteps}스텝`;
              const combinedTiming = [stage1Result.timingSummary, hiresNote]
                .filter(Boolean)
                .join(' · ');

              result = {
                ...stage2Result,
                seed: stage2Seed,
                width: stage2Result.width || targetDims.width,
                height: stage2Result.height || targetDims.height,
                timingSummary: combinedTiming,
              };
            } else if (
              isServerTarget &&
              iterStudio.autoUpscale === true &&
              !clientTwoStageHiresActive &&
              !useNativeHiresFix &&
              stage1Result.dataUrl &&
              !controller.signal.aborted
            ) {
              const targetScale: 2 | 4 = iterStudio.autoUpscaleScale === 4 ? 4 : 2;
              const autoUpscaleStartedAt = Date.now();
              iterHighWaterPercent = Math.max(iterHighWaterPercent, 92);
              emitProgressChunk({
                phase: `자동 업스케일 ×${targetScale} 처리 중...`,
                percent: iterHighWaterPercent,
                elapsedMs: Date.now() - iterStartedAt,
                alive: true,
                stage: 'upscale',
                ...(stage1TeMs > 0 ? { stageTeMs: stage1TeMs } : {}),
                ...(stage1DitMs > 0 ? { stageDitMs: stage1DitMs } : {}),
                ...(stage1VaeMs > 0 ? { stageVaeMs: stage1VaeMs } : {}),
                batchIndex: currentBatchNumber,
                batchTotal: totalBatch,
              });
              try {
                const autoUpscaleInput = stage1Result.dataUrl.startsWith('blob:')
                  ? await persistableImageDataUrlFromUrl(stage1Result.dataUrl)
                  : stage1Result.dataUrl;
                const upRes = await upscaleImageViaDesktopTarget(
                  {
                    ...iterSettings,
                    desktopImageTarget: isDesktopApp()
                      ? iterSettings.desktopImageTarget
                      : 'pc_cuda',
                  },
                  {
                    image: autoUpscaleInput,
                    upscalerModel: hasConfiguredUpscaler ? configuredUpscaler : undefined,
                    scale: targetScale,
                    tileSize: iterStudio.hiresFix?.tileSize ?? 128,
                    signal: controller.signal,
                  }
                );
                if (!upRes?.dataUrl) {
                  throw new Error('업스케일 결과 이미지를 받지 못했습니다.');
                }
                if (!controller.signal.aborted) {
                  const stage1Dims =
                    stage1Result.width && stage1Result.height
                      ? { width: stage1Result.width, height: stage1Result.height }
                      : await probeImageDimensions(stage1Result.dataUrl);
                  const probedUpDims = await probeImageDimensions(upRes.dataUrl);
                  const actualUpW =
                    probedUpDims.width > 0 ? probedUpDims.width : upRes.width ?? 0;
                  const actualUpH =
                    probedUpDims.height > 0 ? probedUpDims.height : upRes.height ?? 0;
                  if (stage1Dims.width > 0 && stage1Dims.height > 0) {
                    const minExpectedW = Math.max(
                      stage1Dims.width + 1,
                      Math.round(stage1Dims.width * targetScale * 0.95)
                    );
                    const minExpectedH = Math.max(
                      stage1Dims.height + 1,
                      Math.round(stage1Dims.height * targetScale * 0.95)
                    );
                    if (actualUpW < minExpectedW || actualUpH < minExpectedH) {
                      throw new Error(
                        `업스케일 결과 해상도(${actualUpW}×${actualUpH})가 요청 배율 ×${targetScale}에 미달합니다.`
                      );
                    }
                  }
                  const upscaleMs = Math.max(1, Date.now() - autoUpscaleStartedAt);
                  const upModelLabel = (upRes.model || configuredUpscaler || 'ESRGAN').replace(
                    /\.(pth|safetensors|gguf)$/i,
                    ''
                  );
                  const upNote = `업스케일 ×${targetScale} · ${upModelLabel}`;
                  emitProgressChunk({
                    phase: `자동 업스케일 완료 · ×${targetScale}`,
                    percent: 99,
                    elapsedMs: Date.now() - iterStartedAt,
                    alive: true,
                    stage: 'upscale',
                    ...(stage1TeMs > 0 ? { stageTeMs: stage1TeMs } : {}),
                    ...(stage1DitMs > 0 ? { stageDitMs: stage1DitMs } : {}),
                    ...(stage1VaeMs > 0 ? { stageVaeMs: stage1VaeMs } : {}),
                    stageUpscaleMs: upscaleMs,
                    upscaleMs,
                    batchIndex: currentBatchNumber,
                    batchTotal: totalBatch,
                  });
                  const prevStage1Url = stage1Result.dataUrl;
                  result = {
                    ...stage1Result,
                    dataUrl: upRes.dataUrl,
                    nativePath: undefined,
                    thumbnailDataUrl: undefined,
                    fileSize: undefined,
                    width: actualUpW > 0 ? actualUpW : upRes.width,
                    height: actualUpH > 0 ? actualUpH : upRes.height,
                    timingSummary: [stage1Result.timingSummary, upNote].filter(Boolean).join(' · '),
                  };
                  if (prevStage1Url && prevStage1Url !== upRes.dataUrl) {
                    revokePcServerObjectUrl(prevStage1Url);
                  }
                }
              } catch (upErr) {
                if (
                  controller.signal.aborted ||
                  (upErr instanceof Error && upErr.name === 'AbortError')
                ) {
                  throw upErr;
                }
                const errDetail =
                  upErr instanceof Error ? upErr.message : String(upErr || '알 수 없는 오류');
                const upscaleErrMsg = `자동 업스케일 ×${targetScale}에 실패했습니다: ${errDetail}`;
                emitProgressChunk({
                  phase: upscaleErrMsg,
                  percent: iterHighWaterPercent,
                  elapsedMs: Date.now() - iterStartedAt,
                  alive: false,
                  stage: 'upscale',
                  error: upscaleErrMsg,
                  batchIndex: currentBatchNumber,
                  batchTotal: totalBatch,
                });
                input.onToast?.(upscaleErrMsg, { tone: 'error', durationMs: 7000 });
                throw new Error(upscaleErrMsg);
              }
            }

            if (controller.signal.aborted) {
              revokePcServerObjectUrl(result.dataUrl);
              break;
            }

            const transientResultUrl = result.dataUrl;
            const persistableResultDataUrl = transientResultUrl.startsWith('blob:')
              ? await persistableImageDataUrlFromUrl(transientResultUrl)
              : transientResultUrl;
            if (transientResultUrl.startsWith('blob:')) {
              revokePcServerObjectUrl(transientResultUrl);
              result = { ...result, dataUrl: persistableResultDataUrl };
            }

            const actualSeed =
              typeof result.seed === 'number' && Number.isFinite(result.seed) && result.seed > 0
                ? Math.floor(result.seed)
                : iterSeed;
            usedBatchSeeds.add(actualSeed);

            const iterFinishedAt = Date.now();
            const iterElapsedMs = iterFinishedAt - iterStartedAt;
            const createdAt = new Date().toISOString();
            const resolvedModelName = input.modelName || result.model || 'Lana SD';
            let galleryItemId: string | undefined;
            let resolvedWidth = result.width;
            let resolvedHeight = result.height;

            if (input.saveToGallery && result.dataUrl) {
              const snap = result.generationSnapshot;
              const dims =
                result.width && result.height
                  ? { width: result.width, height: result.height }
                  : await probeImageDimensions(result.dataUrl);
              resolvedWidth = dims.width;
              resolvedHeight = dims.height;
              galleryItemId = `rona-gal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
              const enabledLoraNames = (iterSettings.activeLoras || [])
                .filter((l) => l && l.enabled !== false && l.name)
                .map((l) => l.name);
              await saveGalleryImageToIdb(
                {
                  id: galleryItemId,
                  dataUrl: result.dataUrl,
                  ...(result.nativePath ? { nativePath: result.nativePath } : {}),
                  ...(result.thumbnailDataUrl ? { thumbnailDataUrl: result.thumbnailDataUrl } : {}),
                  ...(result.fileSize ? { fileSize: result.fileSize } : {}),
                  ...(result.mimeType ? { mimeType: result.mimeType } : {}),
                  mediaType: 'image',
                  prompt: snap?.prompt || input.prompt,
                  negativePrompt: snap?.negativePrompt ?? input.negativePrompt,
                  width: dims.width,
                  height: dims.height,
                  steps: snap?.steps ?? iterSettings.imgSteps,
                  cfgScale: snap?.cfgScale ?? iterSettings.imgCfgScale,
                  sampler: snap?.sampler || iterSettings.imgSampler,
                  ...(snap?.scheduler ? { scheduler: snap.scheduler } : {}),
                  ...(snap?.effectiveCacheMode && snap.effectiveCacheMode !== 'none'
                    ? { stepCacheMode: snap.effectiveCacheMode }
                    : {}),
                  seed: actualSeed,
                  model: resolvedModelName,
                  ...(enabledLoraNames.length > 0 ? { loras: enabledLoraNames } : {}),
                  backend: snap?.backend || result.backend,
                  source: 'webui',
                  createdAt,
                },
                { force: true }
              );
              window.dispatchEvent(new CustomEvent('kora:gallery-updated', { detail: { addedCount: 1 } }));
              scheduleAutoSyncPush(true);
              window.dispatchEvent(
                new CustomEvent('kora:sd-completed-toast', {
                  detail: {
                    id: galleryItemId,
                    dataUrl: result.dataUrl,
                    seed: actualSeed,
                    modelName: resolvedModelName,
                    timingSummary: result.timingSummary || '',
                    totalElapsedSec: Math.max(0, iterElapsedMs / 1000),
                    createdAt,
                    ...(result.flatDecodeDetected ? { flatDecodeDetected: true } : {}),
                  },
                })
              );
            }

            const itemPayload: BatchItemPayload = {
              dataUrl: result.dataUrl,
              seed: actualSeed,
              model: resolvedModelName,
              backend: isPcServerImage(iterSettings) ? 'server' : result.backend,
              elapsedMs: iterElapsedMs,
              ...(resolvedWidth ? { width: resolvedWidth } : {}),
              ...(resolvedHeight ? { height: resolvedHeight } : {}),
              ...(galleryItemId ? { galleryItemId } : {}),
              ...(result.timingSummary ? { timingSummary: result.timingSummary } : {}),
            };
            batchState.lastCompletedPayload = itemPayload;
            batchState.completedCount += 1;

            if (hostBridgeImageJob?.jobId === jobId) {
              emitHostBridgeImageState({
                ...hostBridgeImageJob,
                batchIndex: currentBatchNumber,
                batchTotal: totalBatch,
                batchCompleted: batchState.completedCount,
                result: itemPayload,
              });
            }

            try {
              input.onChunk?.({
                phase:
                  totalBatch > 1
                    ? `${currentBatchNumber} / ${totalBatch}장 완료`
                    : '생성 완료',
                percent: 100,
                elapsedMs: iterElapsedMs,
                batchIndex: currentBatchNumber,
                batchTotal: totalBatch,
                completedImage: {
                  ...itemPayload,
                  batchIndex: currentBatchNumber,
                  batchTotal: totalBatch,
                },
              });
            } catch {
              // Ignore detached iframe stream callback
            }
          }
        },
        {
          signal: controller.signal,
          activityLabel:
            totalBatch > 1 ? `Lana 이미지 생성 중 1 / ${totalBatch}장` : 'Lana 이미지 생성 중…',
        }
      );

      const finishedAt = Date.now();
      const latestCompleted = batchState.lastCompletedPayload;
      if (controller.signal.aborted) {
        if (batchState.completedCount > 0 && latestCompleted) {
          const partialResponse = {
            ...latestCompleted,
            batchCompleted: batchState.completedCount,
            batchTotal: totalBatch,
            cancelled: true,
          };
          if (hostBridgeImageJob?.jobId === jobId) {
            emitHostBridgeImageState({
              ...hostBridgeImageJob,
              active: false,
              cancelling: false,
              finishedAt,
              batchCompleted: batchState.completedCount,
              batchTotal: totalBatch,
              result: latestCompleted,
              error: null,
            });
          }
          return partialResponse;
        }
        throw new DOMException('Aborted', 'AbortError');
      }

      if (!latestCompleted) {
        throw new Error('생성된 이미지 결과가 없습니다.');
      }

      const responsePayload = {
        ...latestCompleted,
        batchCompleted: batchState.completedCount,
        batchTotal: totalBatch,
        cancelled: false,
      };

      if (hostBridgeImageJob?.jobId === jobId) {
        emitHostBridgeImageState({
          ...hostBridgeImageJob,
          active: false,
          cancelling: false,
          finishedAt,
          batchCompleted: batchState.completedCount,
          batchTotal: totalBatch,
          result: latestCompleted,
          error: null,
        });
      }

      return responsePayload;
    } catch (err) {
      const finishedAt = Date.now();
      const isAbort =
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError');
      const latestCompleted = batchState.lastCompletedPayload;
      if (isAbort && batchState.completedCount > 0 && latestCompleted) {
        const partialResponse = {
          ...latestCompleted,
          batchCompleted: batchState.completedCount,
          batchTotal: totalBatch,
          cancelled: true,
        };
        if (hostBridgeImageJob?.jobId === jobId) {
          emitHostBridgeImageState({
            ...hostBridgeImageJob,
            active: false,
            cancelling: false,
            finishedAt,
            batchCompleted: batchState.completedCount,
            batchTotal: totalBatch,
            result: latestCompleted,
            error: null,
          });
        }
        return partialResponse;
      }
      const errMsg = isAbort
        ? '이미지 생성을 중단했습니다.'
        : err instanceof Error
          ? err.message
          : '이미지 생성 중 오류가 발생했습니다.';
      if (hostBridgeImageJob?.jobId === jobId) {
        emitHostBridgeImageState({
          ...hostBridgeImageJob,
          active: false,
          cancelling: false,
          finishedAt,
          batchCompleted: batchState.completedCount,
          batchTotal: totalBatch,
          error: errMsg,
        });
      }
      throw err;
    } finally {
      if (hostBridgeImageController === controller) {
        hostBridgeImageController = null;
      }
    }
  })();
}

export function createRonaHostBridge(
  options: RonaHostBridgeOptions
): RonaHostBridgeController {
  let disposed = false;
  let backSeq = 0;
  const activeControllers = new Map<string, { controller: AbortController; label: string }>();
  const voiceControllerIds = new Set<string>();
  const pendingBackReqs = new Map<string, { resolve: (handled: boolean) => void; timer: number }>();
  const VOICE_ABORTABLE_METHODS = new Set([
    'voice.designVoice',
    'voice.synthesizeCustomVoice',
    'voice.previewSpeak',
    'voice.speak',
    'voice.importVoice',
    'voice.pullElevenLabs',
    'voice.exportVoiceToDownloads',
  ]);

  const postToIframe = (payload: unknown, transfer?: Transferable[]) => {
    if (disposed) return;
    const win = options.getIframeWindow();
    if (!win) return;
    try {
      if (transfer && transfer.length > 0) {
        win.postMessage(payload, '*', transfer);
      } else {
        win.postMessage(payload, '*');
      }
    } catch {
      // Ignore detached iframe
    }
  };

  const updateActivity = () => {
    if (!options.onActivityChange) return;
    if (hostBridgeImageJob?.active && hostBridgeImageJob.packId === options.packId) {
      options.onActivityChange({
        active: true,
        label: formatHostBridgeImageActivityLabel(hostBridgeImageJob),
      });
      return;
    }
    const entries = Array.from(activeControllers.values());
    if (entries.length === 0) {
      options.onActivityChange({ active: false, label: '' });
    } else {
      options.onActivityChange({ active: true, label: entries[0].label });
    }
  };

  const unsubscribeImageGen = subscribeHostBridgeImageGeneration((snapshot) => {
    if (disposed) return;
    if (snapshot && snapshot.packId === options.packId) {
      postToIframe({
        __ronaEvent: true,
        kind: 'bus',
        topic: 'images.generationState',
        senderId: 'host',
        payload: snapshot,
      });
    }
    updateActivity();
  });
  // Reconcile immediately on mount if a detached image job is already active for this module.
  updateActivity();

  const unregisterIpc = registerIpcEndpoint(options.packId, (req) => {
    postToIframe({
      __ronaIpcDeliver: true,
      callId: req.callId,
      senderId: req.senderId,
      mode: req.mode,
      target: req.target,
      params: req.params,
    });
  });

  const unsubscribeWildcardBus = subscribeBus(options.packId, '*', (env) => {
    postToIframe({
      __ronaEvent: true,
      kind: 'bus',
      topic: env.topic,
      senderId: env.senderId,
      payload: env.payload,
    });
  });

  const syncManifestProviders = () => {
    const manifest = options.getBundle()?.manifest;
    if (Array.isArray(manifest?.providers)) {
      for (const p of manifest.providers) {
        if (p?.id) registerServiceProvider(options.packId, p);
      }
    }
  };
  syncManifestProviders();

  const resolvePersonaName = (): string => {
    const personas = options.getPersonas();
    const activeId = options.getActivePersonaId();
    return personas.find((p) => p.id === activeId)?.name || 'User';
  };

  const applySettingsPatch = (rawPatch: Partial<EngineSettings>): EngineSettings => {
    const patch = normalizePcServerSettingsPatch(rawPatch);
    const next = { ...options.getSettings(), ...patch };
    options.onUpdateSettings?.(patch);
    return next;
  };

  const decodeBase64ToArrayBuffer = (b64: string): ArrayBuffer | null => {
    try {
      const bin = atob(b64);
      const len = bin.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i += 1) {
        bytes[i] = bin.charCodeAt(i);
      }
      return bytes.buffer;
    } catch {
      return null;
    }
  };

  const decodeDataUrlToTransferBuffer = (
    dataUrl?: string
  ): { buffer: ArrayBuffer; mime: string } | null => {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return null;
    const header = dataUrl.slice(5, commaIdx);
    if (!/;base64$/i.test(header)) return null;
    const mime = header.replace(/;base64$/i, '') || 'application/octet-stream';
    const b64 = dataUrl.slice(commaIdx + 1);
    if (!b64) return null;
    const buffer = decodeBase64ToArrayBuffer(b64);
    if (!buffer) return null;
    return { buffer, mime };
  };

  const resolveGalleryBridgeDataUrl = (item: {
    dataUrl?: string;
    thumbnailDataUrl?: string;
    nativePath?: string;
  }): string => {
    // Mini-app iframes run inside sandboxed srcDoc (Origin: null, no allow-same-origin).
    // Prefer lightweight IDB STORE_META thumbnailDataUrl (data:image/*) for gallery.list/search
    // to avoid multi-MB Base64 copies and CORS / Tainted Canvas errors from Capacitor file URLs.
    if (item.thumbnailDataUrl && item.thumbnailDataUrl.startsWith('data:image/')) {
      return item.thumbnailDataUrl;
    }
    if (item.dataUrl && item.dataUrl.startsWith('data:')) {
      return item.dataUrl;
    }
    if (isNativeAndroidApp() && item.nativePath) {
      try {
        const converted = Capacitor.convertFileSrc(item.nativePath);
        if (converted) return converted;
      } catch {
        // Fallback to stored URL below
      }
    }
    return item.dataUrl || item.thumbnailDataUrl || '';
  };

  const applyStudioWorkFieldsToSettings = (
    base: EngineSettings,
    fields: Record<string, unknown>
  ): { patch: Partial<EngineSettings>; promptPrefixIdOverride?: string } => {
    const studio = resolveSdStudioSettings(base.sdStudio);
    const patch: Partial<EngineSettings> = {};
    if (typeof fields.prompt === 'string') patch.imgPositivePrompt = fields.prompt;
    if (typeof fields.negativePrompt === 'string') patch.imgNegativePrompt = fields.negativePrompt;
    if (typeof fields.promptPrefixText === 'string') patch.imgPromptPrefix = fields.promptPrefixText;
    if (typeof fields.promptNegativePrefixText === 'string') {
      patch.imgNegativePromptPrefix = fields.promptNegativePrefixText;
    }
    if (typeof fields.promptSuffixText === 'string') patch.imgPromptSuffix = fields.promptSuffixText;
    if (Array.isArray(fields.promptPrefixPresets)) {
      const normalized = fields.promptPrefixPresets
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
        .map((p, idx) => {
          const negPrefix = typeof p.negativePrefix === 'string' ? p.negativePrefix.trim() : '';
          return {
            id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `prefix-${Date.now()}-${idx}`,
            label: typeof p.label === 'string' ? p.label.trim() : '',
            prefix: typeof p.prefix === 'string' ? p.prefix : '',
            ...(negPrefix ? { negativePrefix: negPrefix } : {}),
          };
        })
        .filter((p) => p.label.length > 0);
      patch.imgPromptPrefixPresets = normalized;
    }
    if (typeof fields.width === 'number' && Number.isFinite(fields.width) && fields.width >= 64) {
      patch.imgWidth = Math.min(4096, Math.max(64, Math.round(fields.width)));
    }
    if (typeof fields.height === 'number' && Number.isFinite(fields.height) && fields.height >= 64) {
      patch.imgHeight = Math.min(4096, Math.max(64, Math.round(fields.height)));
    }
    if (typeof fields.steps === 'number' && Number.isFinite(fields.steps) && fields.steps >= 1) {
      patch.imgSteps = Math.round(fields.steps);
    }
    if (typeof fields.cfgScale === 'number' && Number.isFinite(fields.cfgScale) && fields.cfgScale >= 0) {
      patch.imgCfgScale = fields.cfgScale;
    }
    if (typeof fields.sampler === 'string') patch.imgSampler = fields.sampler;
    if (typeof fields.scheduler === 'string') patch.imgScheduler = fields.scheduler;
    if (typeof fields.seed === 'number' && Number.isFinite(fields.seed)) {
      patch.imgSeed = Math.round(fields.seed);
    }
    if (typeof fields.denoisingStrength === 'number' && Number.isFinite(fields.denoisingStrength)) {
      patch.imgDenoisingStrength = fields.denoisingStrength;
    }
    if ('distilledGuidance' in fields) {
      const dg = fields.distilledGuidance;
      patch.imgDistilledCfg =
        typeof dg === 'number' && Number.isFinite(dg) && dg >= 0 ? dg : undefined;
    }
    if (Array.isArray(fields.activeLoras) || Array.isArray(fields.loras)) {
      const rawLoras = Array.isArray(fields.activeLoras) ? fields.activeLoras : (fields.loras as unknown[]);
      patch.activeLoras = rawLoras
        .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === 'object'))
        .map((l, idx) => {
          const rawWeight =
            typeof l.weight === 'number'
              ? l.weight
              : typeof l.strength === 'number'
                ? l.strength
                : typeof l.multiplier === 'number'
                  ? l.multiplier
                  : Number(l.weight);
          const rawPath =
            typeof l.path === 'string' && l.path.trim()
              ? l.path.trim()
              : typeof l.filePath === 'string' && l.filePath.trim()
                ? l.filePath.trim()
                : typeof l.id === 'string' && l.id.trim().startsWith('loras:')
                  ? l.id.trim()
                  : undefined;
          return {
            id: typeof l.id === 'string' && l.id ? l.id : `lora-${idx}-${Date.now()}`,
            name: typeof l.name === 'string' ? l.name : 'LoRA',
            weight: Number.isFinite(rawWeight) ? rawWeight : 0.8,
            filePath: rawPath,
            enabled: l.enabled !== false,
          };
        });
    }

    let nextStudio = studio;
    let studioChanged = false;
    if ('clipSkip' in fields) {
      const cs = fields.clipSkip;
      const nextClip =
        typeof cs === 'number' && Number.isFinite(cs) && cs >= 1 ? Math.round(cs) : undefined;
      nextStudio = {
        ...nextStudio,
        generationOptions: {
          ...nextStudio.generationOptions,
          clipSkip: nextClip,
        },
      };
      studioChanged = true;
    }
    if ('flowShift' in fields) {
      const fsVal = fields.flowShift;
      const nextFlowShift =
        typeof fsVal === 'number' && Number.isFinite(fsVal) ? fsVal : undefined;
      nextStudio = {
        ...nextStudio,
        advancedSampling: {
          ...nextStudio.advancedSampling,
          flowShift: nextFlowShift,
        },
      };
      studioChanged = true;
    }
    if ('vaeTileSize' in fields) {
      const vt = fields.vaeTileSize;
      const nextTile =
        typeof vt === 'number' && Number.isFinite(vt) && vt >= 64 ? Math.round(vt) : undefined;
      nextStudio = {
        ...nextStudio,
        vaeTiling: {
          ...nextStudio.vaeTiling,
          tileSizeX: nextTile,
        },
      };
      studioChanged = true;
    }
    if (typeof fields.autoUpscale === 'boolean') {
      nextStudio = {
        ...nextStudio,
        autoUpscale: fields.autoUpscale,
        ...(fields.autoUpscale
          ? {
              hiresFix: {
                ...nextStudio.hiresFix,
                enabled: 'off',
              },
            }
          : {}),
      };
      studioChanged = true;
    }
    if (typeof fields.autoUpscaleScale === 'number' && Number.isFinite(fields.autoUpscaleScale)) {
      nextStudio = {
        ...nextStudio,
        autoUpscaleScale: fields.autoUpscaleScale === 4 ? 4 : 2,
      };
      studioChanged = true;
    }
    const rawHiresObj =
      fields.hiresFix && typeof fields.hiresFix === 'object'
        ? (fields.hiresFix as Record<string, unknown>)
        : null;
    if (
      typeof fields.hiresFixEnabled === 'boolean' ||
      (rawHiresObj && typeof rawHiresObj.enabled === 'string') ||
      (rawHiresObj && typeof rawHiresObj.enabled === 'boolean')
    ) {
      const nextEnabled: SdTriState =
        typeof fields.hiresFixEnabled === 'boolean'
          ? fields.hiresFixEnabled
            ? 'on'
            : 'off'
          : typeof rawHiresObj?.enabled === 'boolean'
            ? rawHiresObj.enabled
              ? 'on'
              : 'off'
            : rawHiresObj?.enabled === 'on'
              ? 'on'
              : 'off';
      nextStudio = {
        ...nextStudio,
        ...(nextEnabled === 'on' ? { autoUpscale: false } : {}),
        hiresFix: {
          ...nextStudio.hiresFix,
          enabled: nextEnabled,
        },
      };
      studioChanged = true;
    }
    const rawHiresScale =
      fields.hiresFixScale !== undefined
        ? fields.hiresFixScale
        : rawHiresObj?.scale;
    if (rawHiresScale !== undefined) {
      nextStudio = {
        ...nextStudio,
        hiresFix: {
          ...nextStudio.hiresFix,
          scale: normalizeHiresFixScale(rawHiresScale),
        },
      };
      studioChanged = true;
    }
    const rawHiresDenoise =
      fields.hiresFixDenoise !== undefined
        ? fields.hiresFixDenoise
        : rawHiresObj?.denoisingStrength;
    if (rawHiresDenoise !== undefined) {
      nextStudio = {
        ...nextStudio,
        hiresFix: {
          ...nextStudio.hiresFix,
          denoisingStrength: clampHiresFixDenoise(rawHiresDenoise),
        },
      };
      studioChanged = true;
    }
    const rawHiresSteps =
      fields.hiresFixSteps !== undefined
        ? fields.hiresFixSteps
        : rawHiresObj?.steps;
    if (rawHiresSteps !== undefined) {
      nextStudio = {
        ...nextStudio,
        hiresFix: {
          ...nextStudio.hiresFix,
          steps: normalizeHiresFixStepsInput(rawHiresSteps),
        },
      };
      studioChanged = true;
    }
    const serverTargetForUpscaler =
      fields.imageBackend === 'server' ||
      (fields.imageBackend === undefined && isPcServerImage(base));
    if (
      typeof fields.hiresUpscalerModel === 'string' ||
      (rawHiresObj && typeof rawHiresObj.upscalerModel === 'string')
    ) {
      const rawUpscalerModelInput =
        typeof fields.hiresUpscalerModel === 'string'
          ? fields.hiresUpscalerModel.trim()
          : String(rawHiresObj?.upscalerModel || '').trim();
      const nextUpscalerModel = sanitizeHiresUpscalerModelStem(rawUpscalerModelInput);
      if (serverTargetForUpscaler) {
        patch.pcServerSdUpscalerModel = nextUpscalerModel;
      } else {
        nextStudio = {
          ...nextStudio,
          hiresFix: {
            ...nextStudio.hiresFix,
            upscalerModel: nextUpscalerModel,
          },
        };
        studioChanged = true;
      }
    }
    const rawHiresUpscalerInput =
      typeof fields.hiresFixUpscaler === 'string'
        ? fields.hiresFixUpscaler.trim()
        : typeof fields.hiresUpscaleMode === 'string'
          ? fields.hiresUpscaleMode.trim().toLowerCase() === 'esrgan'
            ? 'esrgan'
            : 'Latent (bicubic antialiased)'
          : rawHiresObj && typeof rawHiresObj.upscaler === 'string'
            ? rawHiresObj.upscaler.trim()
            : undefined;
    if (rawHiresUpscalerInput) {
      const normHiresUp = /^(esrgan|model)$/i.test(rawHiresUpscalerInput)
        ? 'esrgan'
        : /^(none|null|off|disabled|default|latent)$/i.test(rawHiresUpscalerInput)
          ? 'Latent (bicubic antialiased)'
          : rawHiresUpscalerInput;
      nextStudio = {
        ...nextStudio,
        hiresFix: {
          ...nextStudio.hiresFix,
          upscaler: normHiresUp,
        },
      };
      studioChanged = true;
    }
    const rawTileSize =
      typeof fields.hiresTileSize === 'number'
        ? fields.hiresTileSize
        : rawHiresObj && typeof rawHiresObj.tileSize === 'number'
          ? rawHiresObj.tileSize
          : undefined;
    if (typeof rawTileSize === 'number' && Number.isFinite(rawTileSize)) {
      const normTile = rawTileSize >= 32 ? Math.min(1024, Math.round(rawTileSize)) : 128;
      nextStudio = {
        ...nextStudio,
        hiresFix: {
          ...nextStudio.hiresFix,
          tileSize: normTile,
        },
      };
      studioChanged = true;
    }
    const rawStepCacheObj =
      fields.stepCache && typeof fields.stepCache === 'object'
        ? (fields.stepCache as Record<string, unknown>)
        : null;
    if (rawStepCacheObj || typeof fields.stepCacheMode === 'string') {
      nextStudio = {
        ...nextStudio,
        stepCache: normalizeSdStepCacheConfig(
          {
            ...nextStudio.stepCache,
            ...rawStepCacheObj,
            ...(typeof fields.stepCacheMode === 'string'
              ? { mode: normalizeSdStepCacheMode(fields.stepCacheMode) }
              : {}),
          },
          nextStudio.stepCache
        ),
      };
      studioChanged = true;
    }
    if (studioChanged) {
      patch.sdStudio = nextStudio;
    }
    const promptPrefixIdOverride =
      typeof fields.promptPrefixId === 'string' ? fields.promptPrefixId : undefined;
    return { patch, promptPrefixIdOverride };
  };

  const syncActivePerModelWorkState = (
    base: EngineSettings,
    patch: Partial<EngineSettings>,
    promptPrefixIdOverride?: string
  ): Partial<EngineSettings> => {
    const baseStudio = resolveSdStudioSettings(base.sdStudio);
    const mergedStudio = patch.sdStudio
      ? resolveSdStudioSettings({ ...baseStudio, ...patch.sdStudio })
      : baseStudio;
    const mergedSettings: EngineSettings = {
      ...base,
      ...patch,
      sdStudio: mergedStudio,
    };
    const isServerImg = isPcServerImage(mergedSettings);
    const rawActiveId = isServerImg
      ? mergedSettings.pcServerSdModelId
      : mergedStudio.selectedModelId || getSelectedSdModelConfig(mergedSettings)?.id;
    const activeId = normalizeSdPerModelKey(isServerImg, rawActiveId);
    if (!activeId) return patch;
    const extracted = extractSdModelWorkStateFromSettings(mergedSettings);
    const legacyLocalId = !isServerImg
      ? (mergedStudio.selectedModelId || getSelectedSdModelConfig(mergedSettings)?.id || '').trim()
      : '';
    const existingEntry: SdModelWorkState | undefined =
      (mergedStudio.sdPerModelSettings?.[activeId] as SdModelWorkState | undefined) ??
      (legacyLocalId
        ? (mergedStudio.sdPerModelSettings?.[legacyLocalId] as SdModelWorkState | undefined)
        : undefined);
    const resolvedNegativePrefixText =
      typeof mergedSettings.imgNegativePromptPrefix === 'string'
        ? mergedSettings.imgNegativePromptPrefix
        : existingEntry?.promptNegativePrefixText || '';
    const hasAnyPrefix = Boolean(
      extracted.promptPrefixText.trim() || resolvedNegativePrefixText.trim()
    );
    const resolvedPrefixId =
      promptPrefixIdOverride !== undefined
        ? promptPrefixIdOverride
        : hasAnyPrefix
          ? extracted.promptPrefixId || existingEntry?.promptPrefixId || ''
          : '';
    const nextPerModelMap: Record<string, SdModelWorkState> = {
      ...mergedStudio.sdPerModelSettings,
      [activeId]: {
        ...extracted,
        promptPrefixId: resolvedPrefixId,
        promptNegativePrefixText: resolvedNegativePrefixText,
        updatedAt: new Date().toISOString(),
      },
    };
    return {
      ...patch,
      sdStudio: {
        ...mergedStudio,
        sdPerModelSettings: nextPerModelMap,
      },
    };
  };

  const handleAssetRequest = async (req: RonaWireAssetReq) => {
    const cleanPath = normalizeExtensionRelativePath(req.path);
    const bundle = options.getBundle();
    const textFile = bundle?.files?.[cleanPath];
    if (textFile) {
      const bytes = new TextEncoder().encode(textFile.content);
      const textBuffer = bytes.buffer as ArrayBuffer;
      postToIframe(
        {
          __ronaAssetRes: true,
          requestId: req.requestId,
          ok: true,
          mime: textFile.mime || guessRonaAssetMime(cleanPath),
          buffer: textBuffer,
        },
        [textBuffer],
      );
      return;
    }
    const extAsset = await loadRonaExtensionAssetFromIdb(options.packId, cleanPath).catch(() => null);
    if (extAsset) {
      // Copy so any cached source bytes stay intact; transfer avoids Base64 encode + string copy.
      const assetBuffer = extAsset.bytes.slice().buffer as ArrayBuffer;
      postToIframe(
        {
          __ronaAssetRes: true,
          requestId: req.requestId,
          ok: true,
          mime: extAsset.mime || guessRonaAssetMime(cleanPath),
          buffer: assetBuffer,
        },
        [assetBuffer],
      );
      return;
    }
    if (isNativeAndroidApp()) {
      try {
        const modRec = getInstalledRonaModules().find((m) => m.packId === options.packId);
        const activeVer = modRec?.versions?.find((v) => v.version === modRec.activeVersion);
        const vaultPath = activeVer?.vaultPath;
        if (vaultPath) {
          const fileUrl = Capacitor.convertFileSrc(`${vaultPath}/${cleanPath}`);
          const resp = await fetch(fileUrl);
          if (resp.ok) {
            const assetBuffer = await resp.arrayBuffer();
            postToIframe(
              {
                __ronaAssetRes: true,
                requestId: req.requestId,
                ok: true,
                mime: guessRonaAssetMime(cleanPath),
                buffer: assetBuffer,
              },
              [assetBuffer],
            );
            return;
          }
        }
      } catch {
        // Fall through to asset not found
      }
    }
    postToIframe({
      __ronaAssetRes: true,
      requestId: req.requestId,
      ok: false,
      error: `Bundled asset not found: ${cleanPath}`,
    });
  };

  const executeRpc = async (req: RonaWireRpcRequest) => {
    const params = (req.params && typeof req.params === 'object'
      ? req.params
      : {}) as Record<string, unknown>;
    const sendOk = (result: unknown) => {
      postToIframe({ __ronaRpcRes: true, requestId: req.requestId, ok: true, result });
    };
    const sendErr = (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err || 'RONA SDK error');
      if (req.stream) {
        postToIframe({ __ronaStreamEnd: true, requestId: req.requestId, ok: false, error: message });
      } else {
        postToIframe({ __ronaRpcRes: true, requestId: req.requestId, ok: false, error: message });
      }
    };

    try {
      const manifestPerms = options.getBundle()?.manifest?.permissions;
      const permCheck = isRpcMethodPermitted(manifestPerms, req.method, params);
      if (!permCheck.allowed) {
        const needed = (permCheck.required || []).join(' 또는 ');
        throw new Error(
          `권한이 거부되었습니다: "${req.method}" 호출에는 manifest.permissions 에 "${needed}" 선언이 필요합니다.`
        );
      }

      switch (req.method) {
        case 'info.get': {
          const s = options.getSettings();
          const grantedCaps: RonaPermission[] = Array.isArray(manifestPerms)
            ? (manifestPerms.filter((p): p is RonaPermission =>
                ALL_CAPABILITIES.includes(p as RonaPermission)
              ) as RonaPermission[])
            : ['ui'];
          sendOk({
            appName: 'RONA',
            sdkVersion: RONA_SDK_VERSION,
            bridgeVersion: RONA_BRIDGE_VERSION,
            platform: isNativeAndroidApp() ? 'android' : 'web',
            isDesktop: isDesktopApp(),
            theme: resolveEffectiveTheme(s.theme),
            palette: s.themePalette === 'plana' ? 'plana' : 'arona',
            themeMode: s.theme,
            language: s.language,
            extensionId: options.packId,
            capabilities: grantedCaps,
            launchPayload: consumePendingMiniAppLaunchPayload(options.packId),
          });
          return;
        }

        case 'llm.getStatus': {
          sendOk(getRonaLlmStatusSnapshot(options.getSettings(), options.getModels()));
          return;
        }

        case 'llm.abort': {
          const targetId = typeof params.requestId === 'string' ? params.requestId : '';
          if (targetId && activeControllers.has(targetId)) {
            activeControllers.get(targetId)?.controller.abort();
            activeControllers.delete(targetId);
          } else {
            for (const entry of activeControllers.values()) entry.controller.abort();
            activeControllers.clear();
          }
          updateActivity();
          sendOk(null);
          return;
        }

        case 'llm.chat':
        case 'llm.stream': {
          const rawMessages = Array.isArray(params.messages) ? params.messages : [];
          const messages: LlmChatMessage[] = rawMessages
            .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
            .map((m) => ({
              role: m.role === 'system' || m.role === 'assistant' ? m.role : 'user',
              content: typeof m.content === 'string' ? m.content : String(m.content ?? ''),
              ...(Array.isArray(m.images)
                ? { images: m.images.filter((x): x is string => typeof x === 'string') }
                : {}),
            }));
          const system = typeof params.system === 'string' ? params.system : '';
          const effSettings = applyRonaLlmRequestOverrides(
            options.getSettings(),
            params,
            options.getModels()
          );
          const jsonSchema =
            params.jsonSchema && typeof params.jsonSchema === 'object'
              ? JSON.stringify(params.jsonSchema)
              : undefined;
          const controller = new AbortController();
          const reqTimeoutMs =
            typeof params.timeoutMs === 'number' &&
            Number.isFinite(params.timeoutMs) &&
            params.timeoutMs > 0
              ? Math.max(1000, Math.min(600000, Math.round(params.timeoutMs)))
              : 0;
          const reqTimer = reqTimeoutMs > 0 ? setTimeout(() => controller.abort(), reqTimeoutMs) : null;
          activeBridgeLlmRequests += 1;
          activeControllers.set(req.requestId, { controller, label: 'RONA 모듈 LLM 추론 중…' });
          updateActivity();

          let prevText = '';
          try {
            const res = await runWithLocalLlmLifecycle(
              effSettings,
              options.getModels(),
              () =>
                sendLocalLlmChat(
                  effSettings,
                  system,
                  messages,
                  controller.signal,
                  resolvePersonaName(),
                  req.stream
                    ? (upd) => {
                        const full = upd.content || '';
                        const delta = full.startsWith(prevText) ? full.slice(prevText.length) : full;
                        prevText = full;
                        postToIframe({
                          __ronaStreamChunk: true,
                          requestId: req.requestId,
                          chunk: {
                            delta,
                            text: full,
                            thinking: upd.thinking,
                            isThinking: upd.isThinking,
                            done: false,
                          },
                        });
                      }
                    : undefined,
                  jsonSchema ? { jsonMode: true, responseJsonSchema: jsonSchema } : undefined
                ),
              { activityKind: 'llm', activityLabel: 'RONA 모듈 LLM 추론 중…' }
            );
            const finalPayload = {
              text: res.text || '',
              thinking: res.thinking,
              model: res.model,
              runtime: getEffectiveLlmRuntime(effSettings),
            };
            if (req.stream) {
              postToIframe({
                __ronaStreamEnd: true,
                requestId: req.requestId,
                ok: true,
                result: finalPayload,
              });
            } else {
              sendOk(finalPayload);
            }
          } finally {
            if (reqTimer !== null) clearTimeout(reqTimer);
            activeBridgeLlmRequests = Math.max(0, activeBridgeLlmRequests - 1);
            activeControllers.delete(req.requestId);
            updateActivity();
          }
          return;
        }

        case 'llm.vision': {
          const prompt = typeof params.prompt === 'string' ? params.prompt : '';
          const images = Array.isArray(params.images)
            ? params.images.filter((x): x is string => typeof x === 'string')
            : [];
          const system = typeof params.system === 'string' ? params.system : '';
          const effSettings = resolveRuntimeOverride(options.getSettings(), params.runtime);
          const controller = new AbortController();
          activeBridgeLlmRequests += 1;
          activeControllers.set(req.requestId, { controller, label: 'RONA 모듈 비전 분석 중…' });
          updateActivity();

          try {
            if (
              effSettings.activeLlmRuntime === 'aicore' &&
              isNativeAndroidApp() &&
              images[0] &&
              isMlKitFeatureUsable('image_description', effSettings)
            ) {
              const desc = await describeImageWithMlKit({
                settings: effSettings,
                models: options.getModels(),
                imageDataUrl: images[0],
              });
              sendOk({ text: desc, model: 'AICore ImageDescription', runtime: 'aicore' });
              return;
            }
            const res = await runWithLocalLlmLifecycle(
              effSettings,
              options.getModels(),
              () =>
                sendLocalLlmChat(
                  effSettings,
                  system,
                  [{ role: 'user', content: prompt || '이미지를 설명해 주세요.', images }],
                  controller.signal,
                  resolvePersonaName()
                ),
              { activityKind: 'llm', activityLabel: 'RONA 모듈 비전 분석 중…' }
            );
            sendOk({
              text: res.text || '',
              thinking: res.thinking,
              model: res.model,
              runtime: getEffectiveLlmRuntime(effSettings),
            });
          } finally {
            activeBridgeLlmRequests = Math.max(0, activeBridgeLlmRequests - 1);
            activeControllers.delete(req.requestId);
            updateActivity();
          }
          return;
        }

        case 'net.fetch': {
          const controller = new AbortController();
          activeControllers.set(req.requestId, { controller, label: '외부 API 요청 중…' });
          updateActivity();
          try {
            const proxied = await executeRonaNetProxyFetch(
              options.getSettings(),
              {
                url: typeof params.url === 'string' ? params.url : '',
                method:
                  typeof params.method === 'string'
                    ? (params.method.toUpperCase() as RonaNetFetchRequest['method'])
                    : 'GET',
                headers:
                  params.headers && typeof params.headers === 'object'
                    ? (params.headers as Record<string, string>)
                    : undefined,
                body: typeof params.body === 'string' ? params.body : undefined,
                timeoutMs: typeof params.timeoutMs === 'number' ? params.timeoutMs : undefined,
                expectBinary: Boolean(params.expectBinary),
              },
              controller.signal
            );
            sendOk(proxied);
          } finally {
            activeControllers.delete(req.requestId);
            updateActivity();
          }
          return;
        }

        // ==================== Images / Lana Bridge ====================

        case 'images.listBackends': {
          const s = options.getSettings();
          const studio = resolveSdStudioSettings(s.sdStudio);
          const desktop = isDesktopApp();
          const serverEnabled = isPcServerFeatureEnabled(s);
          const effBackend = getEffectiveImageBackend(s);
          const backends = desktop
            ? [
                {
                  id: 'server',
                  name: s.desktopImageTarget === 'mobile_node' ? '모바일 기기' : 'PC CUDA GPU',
                  active: isPcServerImage(s),
                  kind: s.desktopImageTarget === 'mobile_node' ? 'remote' : 'local',
                },
                { id: 'comfyui', name: 'ComfyUI', active: s.imageBackend === 'comfyui', kind: 'remote' },
                { id: 'forge', name: 'Forge / WebUI', active: s.imageBackend === 'forge', kind: 'remote' },
                { id: 'novelai', name: 'NovelAI', active: s.imageBackend === 'novelai', kind: 'remote' },
                { id: 'openrouter', name: 'OpenRouter Image', active: s.imageBackend === 'openrouter', kind: 'remote' },
                { id: 'custom_api', name: 'Custom Image API', active: effBackend === 'custom_api', kind: 'remote' },
              ]
            : [
                {
                  id: 'sd',
                  name: '이 기기',
                  active: effBackend === 'sd',
                  kind: 'local',
                  models: studio.models.map((m) => ({ id: m.id, name: resolveSdModelDisplayName(m, loadVaultAssetDisplayNames()), kind: m.kind })),
                },
                ...(serverEnabled
                  ? [{ id: 'server', name: 'PC 서버', active: isPcServerImage(s), kind: 'remote' as const }]
                  : []),
                { id: 'comfyui', name: 'ComfyUI', active: s.imageBackend === 'comfyui', kind: 'remote' },
                { id: 'forge', name: 'Forge / WebUI', active: s.imageBackend === 'forge', kind: 'remote' },
                { id: 'novelai', name: 'NovelAI', active: s.imageBackend === 'novelai', kind: 'remote' },
                { id: 'openrouter', name: 'OpenRouter Image', active: s.imageBackend === 'openrouter', kind: 'remote' },
                { id: 'custom_api', name: 'Custom Image API', active: effBackend === 'custom_api', kind: 'remote' },
              ];
          sendOk(backends);
          return;
        }

        case 'images.cancel': {
          cancelSdStudioGeneration();
          cancelHostBridgeImageGeneration();
          for (const [id, entry] of activeControllers.entries()) {
            if (id.startsWith('img-')) {
              entry.controller.abort();
              activeControllers.delete(id);
            }
          }
          updateActivity();
          sendOk(null);
          return;
        }

        case 'images.getGenerationState': {
          sendOk(getHostBridgeImageGenerationSnapshot());
          return;
        }

        case 'images.getStudioState': {
          sendOk(
            await buildSdStudioSnapshot(options.getSettings(), {
              forceRefresh: Boolean(params.forceRefresh || params.rescan),
            })
          );
          return;
        }

        case 'images.updateStudioState': {
          const base = options.getSettings();
          const studio = resolveSdStudioSettings(base.sdStudio);
          const { patch, promptPrefixIdOverride } = applyStudioWorkFieldsToSettings(base, params);
          const validBackends: ImageBackendMode[] = [
            'sd',
            'comfyui',
            'forge',
            'novelai',
            'openrouter',
            'custom_api',
          ];
          if (typeof params.imageBackend === 'string' && validBackends.includes(params.imageBackend as ImageBackendMode)) {
            patch.imageBackend = params.imageBackend as ImageBackendMode;
          }
          const serverRequested =
            (params.imageBackend === 'server' && isPcServerFeatureEnabled(base)) ||
            (isDesktopApp() && params.imageBackend === 'sd');
          if (serverRequested) {
            patch.imageBackend = 'custom_api';
            patch.pcServerImageActive = true;
          } else if (params.imageBackend === 'server' && !isPcServerFeatureEnabled(base)) {
            patch.imageBackend = 'sd';
          }
          if (params.sdPerModelSettings && typeof params.sdPerModelSettings === 'object' && !Array.isArray(params.sdPerModelSettings)) {
            const curStudioForMerge = patch.sdStudio ? resolveSdStudioSettings(patch.sdStudio) : studio;
            const mergedPerModel: Record<string, SdModelWorkState> = {
              ...curStudioForMerge.sdPerModelSettings,
            };
            const toEpoch = (v: unknown): number => {
              if (typeof v === 'number' && Number.isFinite(v)) return v;
              if (typeof v === 'string' && v.trim()) {
                const parsed = Date.parse(v);
                if (Number.isFinite(parsed)) return parsed;
              }
              return 0;
            };
            const fallbackWork = extractSdModelWorkStateFromSettings(base);
            for (const [rawKey, rawVal] of Object.entries(params.sdPerModelSettings as Record<string, unknown>)) {
              if (!rawKey || !rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) continue;
              const v = rawVal as Record<string, unknown>;
              const normKey = normalizeSdPerModelKey(rawKey.startsWith('server:'), rawKey);
              const existing = mergedPerModel[normKey];
              const existingTs = existing ? toEpoch(existing.updatedAt) : 0;
              const incomingTs = toEpoch(v.updatedAt);
              if (existing && existingTs > incomingTs) continue;
              const rawLoras = Array.isArray(v.loras)
                ? v.loras
                : Array.isArray(v.activeLoras)
                  ? v.activeLoras
                  : undefined;
              const mappedLoras: ActiveLoraItem[] = rawLoras
                ? rawLoras
                    .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === 'object'))
                    .map((l) => ({
                      id: typeof l.id === 'string' ? l.id : typeof l.path === 'string' ? l.path : String(l.name || ''),
                      name: typeof l.name === 'string' ? l.name : '',
                      weight: typeof l.weight === 'number' && Number.isFinite(l.weight) ? l.weight : 0.8,
                      enabled: l.enabled !== false,
                      ...(typeof l.path === 'string' && l.path ? { filePath: l.path } : {}),
                    }))
                    .filter((l) => Boolean(l.id))
                : existing?.loras || [];
              const baseWork = existing || {
                ...fallbackWork,
                promptPrefixId: '',
                promptPrefixText: '',
                promptNegativePrefixText: '',
                negativePrompt: '',
                loras: [],
              };
              mergedPerModel[normKey] = {
                ...baseWork,
                ...(typeof v.prompt === 'string' ? { prompt: v.prompt } : {}),
                ...(typeof v.negativePrompt === 'string' ? { negativePrompt: v.negativePrompt } : {}),
                ...(typeof v.promptPrefixId === 'string' ? { promptPrefixId: v.promptPrefixId } : {}),
                ...(typeof v.promptPrefixText === 'string' ? { promptPrefixText: v.promptPrefixText } : {}),
                ...(typeof v.promptNegativePrefixText === 'string'
                  ? { promptNegativePrefixText: v.promptNegativePrefixText }
                  : {}),
                ...(typeof v.width === 'number' && Number.isFinite(v.width) ? { width: Math.round(v.width) } : {}),
                ...(typeof v.height === 'number' && Number.isFinite(v.height) ? { height: Math.round(v.height) } : {}),
                ...(typeof v.steps === 'number' && Number.isFinite(v.steps) ? { steps: Math.round(v.steps) } : {}),
                ...(typeof v.cfgScale === 'number' && Number.isFinite(v.cfgScale) ? { cfgScale: v.cfgScale } : {}),
                ...(typeof v.sampler === 'string' && v.sampler ? { sampler: v.sampler } : {}),
                ...(typeof v.scheduler === 'string' && v.scheduler ? { scheduler: v.scheduler } : {}),
                ...(typeof v.hiresFixEnabled === 'boolean' || v.hiresFixScale !== undefined || typeof v.hiresFixDenoise === 'number' || typeof v.hiresFixSteps === 'number'
                  ? {
                      hiresFix: {
                        ...baseWork.hiresFix,
                        ...(typeof v.hiresFixEnabled === 'boolean' ? { enabled: v.hiresFixEnabled ? 'on' : 'off' } : {}),
                        ...(v.hiresFixScale !== undefined ? { scale: normalizeHiresFixScale(v.hiresFixScale as number) } : {}),
                        ...(typeof v.hiresFixDenoise === 'number' ? { denoisingStrength: clampHiresFixDenoise(v.hiresFixDenoise) } : {}),
                        ...(typeof v.hiresFixSteps === 'number' ? { steps: normalizeHiresFixStepsInput(v.hiresFixSteps) } : {}),
                      },
                    }
                  : {}),
                loras: mappedLoras,
                updatedAt:
                  typeof v.updatedAt === 'string' && v.updatedAt.trim()
                    ? v.updatedAt.trim()
                    : new Date(incomingTs || Date.now()).toISOString(),
              };
            }
            patch.sdStudio = {
              ...curStudioForMerge,
              sdPerModelSettings: mergedPerModel,
            };
          }
          if (
            params.desktopImageTarget === 'local_cuda' ||
            params.desktopImageTarget === 'pc_cuda' ||
            params.desktopImageTarget === 'mobile_node'
          ) {
            patch.desktopImageTarget =
              params.desktopImageTarget === 'mobile_node' ? 'mobile_node' : 'pc_cuda';
            if (isDesktopApp()) {
              patch.imageBackend = 'custom_api';
              patch.pcServerImageActive = true;
            }
          }
          const strOrNull = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
          const serverFieldMap: Array<[string, keyof EngineSettings]> = [
            ['serverSelectedModelId', 'pcServerSdModelId'],
            ['serverSelectedVaeId', 'pcServerSdVaeId'],
            ['serverSelectedClipLId', 'pcServerSdClipLId'],
            ['serverSelectedClipGId', 'pcServerSdClipGId'],
            ['serverSelectedT5xxlId', 'pcServerSdT5xxlId'],
            ['serverSelectedLlmEncoderId', 'pcServerSdLlmEncoderId'],
          ];
          for (const [from, to] of serverFieldMap) {
            const v = strOrNull(params[from]);
            if (v !== undefined) (patch as Record<string, unknown>)[to] = v;
          }
          const serverWillBeActive = serverRequested || (params.imageBackend === undefined && isPcServerImage(base));
          if (serverWillBeActive) {
            // Server 모드의 가속·메모리 토글은 PC 서버의 이미지 프리셋에 반영합니다.
            const sdMap: Record<string, { serverKey: string; defaultVal: boolean }> = {
              vaeTiling: { serverKey: 'vae_tiling', defaultVal: false },
              flashAttn: { serverKey: 'flash_attn', defaultVal: true },
              offloadParamsToCpu: { serverKey: 'offload_to_cpu', defaultVal: false },
              keepClipOnCpu: { serverKey: 'clip_on_cpu', defaultVal: false },
              keepVaeOnCpu: { serverKey: 'vae_on_cpu', defaultVal: false },
            };
            const sdBody: Record<string, boolean | number | string> = {};
            for (const [k, spec] of Object.entries(sdMap)) {
              if (params[k] === 'on') sdBody[spec.serverKey] = true;
              else if (params[k] === 'off') sdBody[spec.serverKey] = false;
              else if (params[k] === 'default') sdBody[spec.serverKey] = spec.defaultVal;
            }
            if (typeof params.taeDecodeMode === 'string') {
              sdBody.tae_decode_mode = normalizeSdTaeDecodeMode(params.taeDecodeMode);
            }
            if (typeof params.vaeTileSize === 'number' && params.vaeTileSize >= 64) sdBody.vae_tile_size = Math.round(params.vaeTileSize);
            if (Object.keys(sdBody).length > 0) {
              void savePcServerPresets(base, { sd_default: sdBody as never }).catch(() => undefined);
            }
            if (typeof params.ontologyAdviceEnabled === 'boolean' && hasPcServerConfigured(base)) {
              await updatePcServerEngineSettings(base, {
                server: { ontologyAdviceEnabled: params.ontologyAdviceEnabled },
              }).catch(() => undefined);
            }
            if (
              (typeof params.sageAttentionMode === 'string' || typeof params.sageAttentionEnabled === 'boolean') &&
              hasPcServerConfigured(base)
            ) {
              const curModelId = (base.pcServerSdModelId || '').trim();
              const curEng = await fetchPcServerEngineSettings(base, {
                sdModelId: curModelId || undefined,
              }).catch(() => null);
              const hasModelOverride = Boolean(curModelId && curEng?.sd_models?.[curModelId]);
              const sdAttnPatch =
                typeof params.sageAttentionMode === 'string' && params.sageAttentionMode.trim()
                  ? buildPcServerAttnModePatch(params.sageAttentionMode)
                  : buildSageAttentionTogglePatch(Boolean(params.sageAttentionEnabled));
              await updatePcServerEngineSettings(base, {
                sdModelId: hasModelOverride ? curModelId : undefined,
                sd: sdAttnPatch,
              });
              invalidateSdStudioSnapshotCache();
            }
          }

          const activeStudio = patch.sdStudio ? resolveSdStudioSettings(patch.sdStudio) : studio;
          let nextModels = activeStudio.models;
          const activeModelId = activeStudio.selectedModelId || getSelectedSdModelConfig(base)?.id || '';
          if (
            activeModelId &&
            (typeof params.backendAccelerator === 'string' ||
              typeof params.hexagonDevices === 'string' ||
              typeof params.vramBudgetMb === 'number' ||
              typeof params.flashAttn === 'string' ||
              typeof params.offloadParamsToCpu === 'string' ||
              typeof params.keepClipOnCpu === 'string' ||
              typeof params.keepVaeOnCpu === 'string' ||
              typeof params.vaeTiling === 'string' ||
              typeof params.taeDecodeMode === 'string')
          ) {
            const asTri = (v: unknown, cur?: SdTriState): SdTriState | undefined =>
              v === 'on' || v === 'off' || v === 'default' ? v : cur;
            nextModels = activeStudio.models.map((m) =>
              m.id !== activeModelId
                ? m
                : {
                    ...m,
                    ...(typeof params.backendAccelerator === 'string' ? { backend: params.backendAccelerator } : {}),
                    ...(typeof params.hexagonDevices === 'string' ? { devices: params.hexagonDevices } : {}),
                    ...(typeof params.vramBudgetMb === 'number' ? { vramBudgetMb: Math.round(params.vramBudgetMb) } : {}),
                    ...(typeof params.taeDecodeMode === 'string'
                      ? { taeDecodeMode: normalizeSdTaeDecodeMode(params.taeDecodeMode) }
                      : {}),
                    flashAttn: asTri(params.flashAttn, m.flashAttn),
                    offloadParamsToCpu: asTri(params.offloadParamsToCpu, m.offloadParamsToCpu),
                    keepClipOnCpu: asTri(params.keepClipOnCpu, m.keepClipOnCpu),
                    keepVaeOnCpu: asTri(params.keepVaeOnCpu, m.keepVaeOnCpu),
                    vaeTilingDefault: asTri(params.vaeTiling, m.vaeTilingDefault),
                  }
            );
            patch.sdStudio = {
              ...activeStudio,
              models: nextModels,
              ...(params.vaeTiling === 'on' || params.vaeTiling === 'off' || params.vaeTiling === 'default'
                ? { vaeTiling: { ...activeStudio.vaeTiling, enabled: params.vaeTiling } }
                : {}),
            };
          }

          const prevServerActive = isPcServerImage(base);
          const prevServerModelId = (base.pcServerSdModelId || '').trim();
          const nextServerModelId =
            typeof params.serverSelectedModelId === 'string'
              ? params.serverSelectedModelId.trim()
              : prevServerModelId;
          const prevLocalModelId = studio.selectedModelId || getSelectedSdModelConfig(base)?.id || '';

          const switchedResult = buildIsolatedModeOrServerSwitchPatch(base, {
            prevServerActive,
            serverWillBeActive,
            prevServerModelId,
            nextServerModelId,
            prevLocalModelId,
            params,
            patch,
            promptPrefixIdOverride,
          });
          const finalPatch = syncActivePerModelWorkState(
            base,
            switchedResult.patch,
            switchedResult.effectivePrefixIdOverride
          );
          const updated = applySettingsPatch(finalPatch);
          const backendSwitched =
            (params.imageBackend !== undefined && prevServerActive !== serverWillBeActive) ||
            params.desktopImageTarget !== undefined;
          if (backendSwitched) {
            invalidateSdStudioSnapshotCache();
          }
          sendOk(await buildSdStudioSnapshot(updated, { forceRefresh: backendSwitched }));
          return;
        }

        case 'images.searchTags': {
          const query = typeof params.query === 'string' ? params.query : '';
          const limit = typeof params.limit === 'number' && params.limit > 0 ? Math.min(80, Math.floor(params.limit)) : 24;
          const dict = loadActiveKoreanTagDictionary();
          const hits = searchKoreanTags(dict.entries, query, limit);
          sendOk(
            hits.map((h) => ({
              tag: h.tag,
              ko: h.keywords || h.ko,
              category: h.tagCategory,
              count: h.postCount,
            }))
          );
          return;
        }

        case 'images.testBackend': {
          const s = options.getSettings();
          const target: ImageBackendMode | 'server' =
            typeof params.backend === 'string' && params.backend
              ? (params.backend as ImageBackendMode | 'server')
              : getEffectiveImageBackend(s);
          const res = await testImageBackendConnection(s, target);
          sendOk(res);
          return;
        }

        case 'images.generate': {
          const prompt = typeof params.prompt === 'string' ? params.prompt : '';
          if (!prompt.trim()) throw new Error('이미지 프롬프트가 비어 있습니다.');
          let base = options.getSettings();
          const serverRequestedGen =
            params.backend === 'server' ||
            (isDesktopApp() && params.backend === 'sd') ||
            (typeof params.backend !== 'string' && isPcServerImage(base));
          if (!serverRequestedGen && typeof params.modelId === 'string' && params.modelId.trim()) {
            const studio = resolveSdStudioSettings(base.sdStudio);
            const targetModel = studio.models.find((m) => m.id === params.modelId);
            if (targetModel && studio.selectedModelId !== targetModel.id) {
              const switchPatch = buildIsolatedLocalModelSwitchPatch(base, targetModel);
              base = applySettingsPatch(switchPatch);
            }
          }
          const validBackends: ImageBackendMode[] = [
            'sd',
            'comfyui',
            'forge',
            'novelai',
            'openrouter',
            'custom_api',
          ];
          const requestedBackend: ImageBackendMode = serverRequestedGen
            ? 'custom_api'
            : typeof params.backend === 'string' && validBackends.includes(params.backend as ImageBackendMode)
              ? (params.backend as ImageBackendMode)
              : base.imageBackend;
          const serverIdParams: Partial<EngineSettings> = serverRequestedGen
            ? {
                pcServerImageActive: true,
                ...(typeof params.serverModelId === 'string' && params.serverModelId ? { pcServerSdModelId: params.serverModelId } : {}),
                ...(typeof params.serverVaeId === 'string' ? { pcServerSdVaeId: params.serverVaeId } : {}),
                ...(typeof params.serverClipLId === 'string' ? { pcServerSdClipLId: params.serverClipLId } : {}),
                ...(typeof params.serverClipGId === 'string' ? { pcServerSdClipGId: params.serverClipGId } : {}),
                ...(typeof params.serverT5xxlId === 'string' ? { pcServerSdT5xxlId: params.serverT5xxlId } : {}),
                ...(typeof params.serverLlmEncoderId === 'string' ? { pcServerSdLlmEncoderId: params.serverLlmEncoderId } : {}),
              }
            : { pcServerImageActive: false };
          const { patch: workPatch, promptPrefixIdOverride } = applyStudioWorkFieldsToSettings(base, {
            ...params,
            prompt,
          });
          const rawEffSettings: EngineSettings = {
            ...base,
            ...workPatch,
            ...serverIdParams,
            imageBackend: requestedBackend,
            ...(workPatch.sdStudio
              ? { sdStudio: resolveSdStudioSettings({ ...resolveSdStudioSettings(base.sdStudio), ...workPatch.sdStudio }) }
              : {}),
          };
          const syncedGenPatch = syncActivePerModelWorkState(
            base,
            {
              ...workPatch,
              ...serverIdParams,
              imageBackend: requestedBackend,
              ...(rawEffSettings.sdStudio ? { sdStudio: rawEffSettings.sdStudio } : {}),
            },
            promptPrefixIdOverride
          );
          // Persist active prefix/suffix/negative & per-model work state to host settings
          // so Asset Studio and ChatWorkspace always read the exact latest Lana preset.
          const persistablePromptPatch: Partial<EngineSettings> = {
            ...(syncedGenPatch.imgPromptPrefix !== undefined
              ? { imgPromptPrefix: syncedGenPatch.imgPromptPrefix }
              : {}),
            ...(syncedGenPatch.imgNegativePromptPrefix !== undefined
              ? { imgNegativePromptPrefix: syncedGenPatch.imgNegativePromptPrefix }
              : {}),
            ...(syncedGenPatch.imgPromptSuffix !== undefined
              ? { imgPromptSuffix: syncedGenPatch.imgPromptSuffix }
              : {}),
            ...(syncedGenPatch.imgNegativePrompt !== undefined
              ? { imgNegativePrompt: syncedGenPatch.imgNegativePrompt }
              : {}),
            ...(syncedGenPatch.sdStudio ? { sdStudio: syncedGenPatch.sdStudio } : {}),
          };
          if (Object.keys(persistablePromptPatch).length > 0) {
            applySettingsPatch(persistablePromptPatch);
          }
          const effSettings: EngineSettings = {
            ...rawEffSettings,
            ...(syncedGenPatch.sdStudio ? { sdStudio: syncedGenPatch.sdStudio } : {}),
          };

          const selectedModelForGen = getSelectedSdModelConfig(effSettings);
          const resolvedModelLabel = serverRequestedGen
            ? effSettings.pcServerSdModelLabel || ''
            : selectedModelForGen
              ? resolveSdModelDisplayName(selectedModelForGen, loadVaultAssetDisplayNames())
              : effSettings.sdModelName || '';
          const negPrompt =
            typeof params.negativePrompt === 'string'
              ? params.negativePrompt
              : effSettings.imgNegativePrompt;

          const batchCount =
            typeof params.batchCount === 'number' && Number.isFinite(params.batchCount)
              ? Math.max(1, Math.min(20, Math.round(params.batchCount)))
              : 1;
          const batchSeeds = Array.isArray(params.batchSeeds)
            ? params.batchSeeds
                .map((v) => Number(v))
                .filter((v) => Number.isFinite(v) && v >= 1)
                .map((v) => Math.floor(v))
            : undefined;

          const responsePayload = await startHostBridgeImageGeneration({
            packId: options.packId,
            requestId: req.requestId,
            prompt,
            negativePrompt: negPrompt,
            initImageDataUrl:
              typeof params.initImageDataUrl === 'string' ? params.initImageDataUrl : undefined,
            batchCount,
            batchSeeds,
            saveToGallery: params.saveToGallery !== false,
            effSettings,
            backend: serverRequestedGen ? 'server' : requestedBackend,
            modelName: resolvedModelLabel,
            onToast: options.onToast,
            onChunk: (chunk) => {
              const transfers: Transferable[] = [];
              let outChunk: Record<string, unknown> = chunk;
              const previewUrl =
                typeof chunk.previewDataUrl === 'string' ? chunk.previewDataUrl : undefined;
              const decodedPreview = decodeDataUrlToTransferBuffer(previewUrl);
              if (decodedPreview) {
                const { previewDataUrl: _omit, ...restChunk } = outChunk;
                outChunk = {
                  ...restChunk,
                  __ronaPreviewBuffer: decodedPreview.buffer,
                  __ronaPreviewMime: decodedPreview.mime,
                };
                transfers.push(decodedPreview.buffer);
              }
              const completed =
                outChunk.completedImage && typeof outChunk.completedImage === 'object'
                  ? (outChunk.completedImage as Record<string, unknown>)
                  : null;
              if (completed && typeof completed.dataUrl === 'string') {
                const decodedCompleted = decodeDataUrlToTransferBuffer(completed.dataUrl);
                if (decodedCompleted) {
                  const { dataUrl: _omitCompleted, ...restCompleted } = completed;
                  outChunk = {
                    ...outChunk,
                    completedImage: {
                      ...restCompleted,
                      dataUrl: '',
                      __ronaCompletedBuffer: decodedCompleted.buffer,
                      __ronaCompletedMime: decodedCompleted.mime,
                    },
                  };
                  transfers.push(decodedCompleted.buffer);
                }
              }
              postToIframe(
                {
                  __ronaStreamChunk: true,
                  requestId: req.requestId,
                  chunk: outChunk,
                },
                transfers.length > 0 ? transfers : undefined
              );
            },
          });

          const decodedFinal = decodeDataUrlToTransferBuffer(responsePayload.dataUrl);
          if (decodedFinal) {
            postToIframe(
              {
                __ronaRpcRes: true,
                requestId: req.requestId,
                ok: true,
                result: {
                  ...responsePayload,
                  dataUrl: '',
                  __ronaDataBuffer: decodedFinal.buffer,
                  __ronaDataMime: decodedFinal.mime,
                },
              },
              [decodedFinal.buffer]
            );
          } else {
            sendOk(responsePayload);
          }
          return;
        }

        // ==================== Unified Video Generation Contract ====================

        case 'videos.getCapabilities': {
          const s = options.getSettings();
          const sdStudio = resolveSdStudioSettings(s.sdStudio);
          const isAndroid = isNativeAndroidApp();
          const vaultFiles = isAndroid
            ? (await KoraOnDevice.listSdVaultFiles().catch(() => null))?.files || []
            : [];

          const localBundles = isAndroid
            ? (['neodragon', 'wan22_5b', 'wan22_14b', 'minimax_h3'] as const).map((k) =>
                resolveLocalVideoModelBundle(s, vaultFiles, k)
              )
            : [];
          const readyLocalBundle = localBundles.find((b) => b.ready);
          const partialLocalBundle = localBundles.find((b) => b.installState === 'partial');
          const localAvailableModels = (['neodragon', 'wan22_5b', 'wan22_14b', 'minimax_h3'] as const).map(
            (k) => {
              const b = localBundles.find((item) => item.modelKey === k);
              const spec = getRecommendedBundleByKey(k);
              const evalStatus = isAndroid
                ? evaluateRecommendedBundleStatus(k, vaultFiles, sdStudio.models || [])
                : null;
              const installState = b?.installState ?? evalStatus?.installState ?? 'not_installed';
              const missingComponents = b ? b.missingComponents : evalStatus?.missingLabels || [];
              const missingOptionalComponents =
                b?.missingSsd1bComponents ??
                evalStatus?.missingOptionalAssets.map((a) => a.fileName) ??
                [];
              return {
                id: k,
                name: b?.displayName || spec?.title || k,
                modelKey: k,
                ready: installState === 'installed',
                installState,
                installedRequiredCount: b?.installedRequiredCount ?? evalStatus?.installedRequiredCount ?? 0,
                totalRequiredCount:
                  b?.totalRequiredCount ??
                  evalStatus?.totalRequiredCount ??
                  (spec ? spec.assets.filter((a) => a.required).length : 0),
                ...(typeof b?.i2vReady === 'boolean' ? { i2vReady: b.i2vReady } : {}),
                ...(typeof b?.t2vReady === 'boolean' ? { t2vReady: b.t2vReady } : {}),
                missingComponents,
                ...(missingOptionalComponents.length > 0 ? { missingOptionalComponents } : {}),
                directBundleDownloadable: Boolean(spec?.directBundleDownloadable),
                ...(spec?.defaultPreset ? { defaultPreset: spec.defaultPreset } : {}),
              };
            }
          );
          const effectiveLocalDetectedModels = localAvailableModels
            .filter((m) => m.ready)
            .map((m) => m.id);

          const hasServer = hasPcServerConfigured(s);
          const serverSnap = hasServer ? await getPcServerStatusSnapshot(s).catch(() => null) : null;
          const serverReachable = Boolean(serverSnap?.reachable);
          const [serverModelsCatalog, serverVideoInfo] = serverReachable
            ? await Promise.all([
                fetchPcServerModels(s, false).catch(() => null),
                fetchPcServerVideoModels(s).catch(() => null),
              ])
            : [null, null];
          const serverCandidates = (serverModelsCatalog?.models || []).flatMap((m) => [
            m.id,
            m.filename,
            m.displayName,
            m.relativePath,
          ]);
          const serverDetectedModels = Array.from(
            new Set([
              ...detectInstalledVideoModelKeys(serverCandidates),
              ...(serverVideoInfo?.detectedModels || []),
            ])
          );

          const localReady = Boolean(isAndroid && readyLocalBundle);
          const localStatus: RonaVideoBackendCapability['status'] = !isAndroid
            ? 'not_connected'
            : localReady
              ? 'ready'
              : 'model_missing';
          const localMessage = !isAndroid
            ? '로컬 영상 생성은 Android 기기 환경에서 지원됩니다.'
            : localReady
              ? `${readyLocalBundle?.displayName || '로컬 영상 모델'}이 준비되어 기기 안에서 바로 영상을 생성할 수 있습니다.`
              : partialLocalBundle
                ? `${partialLocalBundle.displayName} 모델이 감지되었으나 구성 파일이 부족합니다. 누락: ${partialLocalBundle.missingComponents.join(', ')}`
                : '설치된 로컬 영상 모델이 없습니다. 아래 추천 모델을 모델허브에서 받아 준비할 수 있습니다.';

          const serverReady = Boolean(serverReachable && serverVideoInfo?.ready);
          const serverStatus: RonaVideoBackendCapability['status'] = !serverReachable
            ? 'not_connected'
            : !serverVideoInfo
              ? 'preparing'
              : serverReady
                ? 'ready'
                : 'model_missing';
          const serverMessage = !serverReachable
            ? 'PC 서버에 연결되어 있지 않습니다. 설정에서 PC 서버를 먼저 연결해 주세요.'
            : !serverVideoInfo
              ? '연결된 PC 서버를 최신 버전으로 업데이트하면 영상 생성을 사용할 수 있습니다.'
              : serverVideoInfo.message ||
                (serverReady
                  ? 'PC 서버에서 영상을 바로 생성할 수 있습니다.'
                  : 'PC 서버에 영상 모델 또는 구성 파일이 부족합니다.');

          const backends: RonaVideoBackendCapability[] = [
            {
              mode: 'local',
              label: '로컬 엔진',
              ready: localReady,
              status: localStatus,
              message: localMessage,
              detectedModels: effectiveLocalDetectedModels,
              ...(partialLocalBundle ? { missingComponents: partialLocalBundle.missingComponents } : {}),
              ...(localAvailableModels.length > 0 ? { availableModels: localAvailableModels } : {}),
            },
            {
              mode: 'server',
              label: 'PC 서버',
              ready: serverReady,
              status: serverStatus,
              message: serverMessage,
              detectedModels: serverDetectedModels,
              ...(serverVideoInfo?.missingComponents?.length
                ? { missingComponents: serverVideoInfo.missingComponents }
                : {}),
              ...(serverVideoInfo?.models?.length ? { availableModels: serverVideoInfo.models } : {}),
            },
            {
              mode: 'external_api',
              label: '외부 API',
              ready: false,
              status: 'not_connected',
              message: '외부 영상 생성 API가 아직 연결되지 않았습니다.',
              detectedModels: [],
            },
          ];
          const snapshot: RonaVideoCapabilitiesSnapshot = {
            backends,
            recommendedModels: [...RECOMMENDED_VIDEO_MODELS],
          };
          sendOk(snapshot);
          return;
        }

        case 'videos.generate': {
          const rawMode = params.mode;
          const mode: RonaVideoExecutionMode =
            rawMode === 'local' || rawMode === 'server' || rawMode === 'external_api'
              ? rawMode
              : 'local';
          const inputMode = params.inputMode === 'i2v' ? 'i2v' : 't2v';
          const modelPreset = typeof params.modelPreset === 'string' ? params.modelPreset.trim() : '';
          const prompt = typeof params.prompt === 'string' ? params.prompt.trim() : '';
          if (inputMode === 't2v' && !prompt) {
            const emptyRes: RonaVideoGenerateResponse = {
              ok: false,
              ready: false,
              status: 'error',
              mode,
              message: '영상 프롬프트를 입력해 주세요.',
            };
            sendOk(emptyRes);
            return;
          }
          if (inputMode === 'i2v' && (typeof params.initImageDataUrl !== 'string' || !params.initImageDataUrl.trim())) {
            const noImgRes: RonaVideoGenerateResponse = {
              ok: false,
              ready: false,
              status: 'error',
              mode,
              message: '이미지 기반 영상 생성을 위해 참조 이미지를 먼저 선택해 주세요.',
            };
            sendOk(noImgRes);
            return;
          }

          const s = options.getSettings();
          const videoAc = new AbortController();
          activeControllers.set(req.requestId, { controller: videoAc, label: 'Lana 영상 생성 중…' });
          updateActivity();
          const emitVideoProgress = (chunk: {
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
          }) => {
            postToIframe({
              __ronaStreamChunk: true,
              requestId: req.requestId,
              chunk,
            });
          };

          const rawFraming =
            params.framing && typeof params.framing === 'object'
              ? (params.framing as Record<string, unknown>)
              : null;
          const framing = rawFraming
            ? {
                fitMode:
                  rawFraming.fitMode === 'crop_frame' || rawFraming.fitMode === 'match_source'
                    ? (rawFraming.fitMode as 'crop_frame' | 'match_source')
                    : ('contain_pad' as const),
                ...(typeof rawFraming.padColor === 'string' && rawFraming.padColor.trim()
                  ? { padColor: rawFraming.padColor.trim() }
                  : {}),
                ...(typeof rawFraming.panX === 'number' ? { panX: rawFraming.panX } : {}),
                ...(typeof rawFraming.panY === 'number' ? { panY: rawFraming.panY } : {}),
                ...(typeof rawFraming.zoom === 'number' ? { zoom: rawFraming.zoom } : {}),
                ...(typeof rawFraming.sourceWidth === 'number'
                  ? { sourceWidth: rawFraming.sourceWidth }
                  : {}),
                ...(typeof rawFraming.sourceHeight === 'number'
                  ? { sourceHeight: rawFraming.sourceHeight }
                  : {}),
              }
            : undefined;

          const videoReq = {
            mode,
            inputMode,
            prompt,
            negativePrompt: typeof params.negativePrompt === 'string' ? params.negativePrompt : undefined,
            modelPreset: modelPreset || undefined,
            width: typeof params.width === 'number' && Number.isFinite(params.width) ? params.width : 832,
            height: typeof params.height === 'number' && Number.isFinite(params.height) ? params.height : 480,
            durationSec:
              typeof params.durationSec === 'number' && Number.isFinite(params.durationSec)
                ? params.durationSec
                : 3,
            fps: typeof params.fps === 'number' && Number.isFinite(params.fps) ? params.fps : 16,
            targetFrames:
              typeof params.targetFrames === 'number' && Number.isFinite(params.targetFrames) && params.targetFrames > 0
                ? Math.round(params.targetFrames)
                : undefined,
            steps: typeof params.steps === 'number' && Number.isFinite(params.steps) ? params.steps : undefined,
            cfgScale:
              typeof params.cfgScale === 'number' && Number.isFinite(params.cfgScale)
                ? params.cfgScale
                : undefined,
            seed: typeof params.seed === 'number' && Number.isFinite(params.seed) ? params.seed : undefined,
            initImageDataUrl:
              typeof params.initImageDataUrl === 'string' ? params.initImageDataUrl : undefined,
            ...(framing ? { framing } : {}),
            signal: videoAc.signal,
          } as const;

          try {
            if (mode === 'local') {
              const resPayload = await generateLocalAndroidVideo(s, videoReq, emitVideoProgress);
              sendOk(resPayload);
              return;
            }
            if (mode === 'server') {
              const resPayload = await generatePcServerVideo(s, videoReq, emitVideoProgress);
              sendOk(resPayload);
              return;
            }
            const extRes: RonaVideoGenerateResponse = {
              ok: false,
              ready: false,
              status: 'not_connected',
              mode: 'external_api',
              message: '외부 영상 API가 아직 연결되지 않아 생성을 시작할 수 없습니다.',
            };
            sendOk(extRes);
            return;
          } finally {
            activeControllers.delete(req.requestId);
            updateActivity();
          }
        }

        case 'videos.cancel': {
          for (const [reqId, entry] of Array.from(activeControllers.entries())) {
            if (reqId.startsWith('vid-')) {
              try {
                entry.controller.abort();
              } catch {
                /* ignore */
              }
              activeControllers.delete(reqId);
            }
          }
          await Promise.allSettled([
            cancelActiveLocalVideoJob(),
            cancelActivePcServerVideoJob(),
          ]);
          sendOk(null);
          return;
        }

        case 'videos.installModelBundle': {
          const modelKey = typeof params.modelKey === 'string' ? params.modelKey.trim() : '';
          const optionalGroup: BundleOptionalGroup | undefined =
            params.optionalGroup === 't2v_first_frame' || params.optionalGroup === 'high_noise'
              ? params.optionalGroup
              : undefined;
          const spec = getRecommendedBundleByKey(modelKey);
          if (!spec) {
            sendOk({
              ok: false,
              modelKey,
              queuedCount: 0,
              reusedCount: 0,
              message: '지원하는 추천 모델 묶음을 찾지 못했습니다.',
            });
            return;
          }
          if (!spec.directBundleDownloadable) {
            if (options.onOpenModelHub) {
              options.onOpenModelHub(
                parseModelHubLaunchParams({
                  tab: 'huggingface',
                  mode: 'video',
                  hfFilter: 'video',
                  query: spec.searchQuery,
                })
              );
            }
            sendOk({
              ok: false,
              modelKey: spec.modelKey,
              queuedCount: 0,
              reusedCount: 0,
              fallbackOpenModelHub: true,
              message: `${spec.title}은 대용량 분할 모델이므로 모델허브에서 저장소를 열어 확인해 주세요.`,
            });
            return;
          }
          const s = options.getSettings();
          const sdStudio = resolveSdStudioSettings(s.sdStudio);
          const vaultFiles = isNativeAndroidApp()
            ? (await KoraOnDevice.listSdVaultFiles().catch(() => null))?.files || []
            : [];
          const { items, reusedSharedLabels } = buildMissingBundleDownloadItems(
            spec,
            vaultFiles,
            sdStudio.models || [],
            optionalGroup ? { optionalGroup } : undefined
          );
          if (items.length === 0) {
            sendOk({
              ok: true,
              modelKey: spec.modelKey,
              queuedCount: 0,
              reusedCount: reusedSharedLabels.length,
              reusedLabels: reusedSharedLabels,
              alreadyInstalled: true,
              message: `${spec.title} 필수 구성품이 이미 모두 설치되어 있습니다.`,
            });
            return;
          }
          for (const item of items) {
            await enqueueOrStartHubDownload(item);
          }
          const reusedHint =
            reusedSharedLabels.length > 0
              ? ` · 공용 구성품 ${reusedSharedLabels.length}개 자동 재사용`
              : '';
          sendOk({
            ok: true,
            modelKey: spec.modelKey,
            queuedCount: items.length,
            reusedCount: reusedSharedLabels.length,
            reusedLabels: reusedSharedLabels,
            message: `${spec.title} 누락 구성품 ${items.length}개를 다운로드 대기열에 추가했습니다.${reusedHint}`,
          });
          return;
        }

        // ==================== Gallery Bridge ====================

        case 'gallery.list': {
          const offset = typeof params.offset === 'number' && params.offset > 0 ? Math.floor(params.offset) : 0;
          const limit = typeof params.limit === 'number' && params.limit > 0 ? Math.min(100, Math.floor(params.limit)) : 50;
          const page = await loadRecentGalleryImagesFromIdb(limit, offset);
          sendOk(
            page.map((item) => ({
              id: item.id,
              dataUrl: resolveGalleryBridgeDataUrl(item),
              thumbnailDataUrl: item.thumbnailDataUrl,
              mediaType: item.mediaType || 'image',
              prompt: item.prompt,
              negativePrompt: item.negativePrompt,
              width: item.width,
              height: item.height,
              model: item.model,
              backend: item.backend,
              seed: item.seed,
              createdAt: item.createdAt,
              fileName: item.fileName,
              mimeType: item.mimeType,
            }))
          );
          return;
        }

        case 'gallery.save': {
          const dataUrl = typeof params.dataUrl === 'string' ? params.dataUrl : '';
          const nativePath = typeof params.nativePath === 'string' ? params.nativePath.trim() : '';
          const mimeType = typeof params.mimeType === 'string' ? params.mimeType.trim() : '';
          const fileName = typeof params.fileName === 'string' ? params.fileName.trim() : '';
          const isVideoSave =
            params.mediaType === 'video' ||
            dataUrl.startsWith('data:video/') ||
            mimeType.startsWith('video/') ||
            /\.(mp4|webm|mov)$/i.test(nativePath || fileName);

          if (isVideoSave) {
            const safeMime = mimeType || (dataUrl.startsWith('data:video/webm') || /\.webm$/i.test(nativePath || fileName) ? 'video/webm' : 'video/mp4');
            const ext = safeMime.includes('webm') ? 'webm' : 'mp4';
            const saveName = fileName || `lana-video-${Date.now()}.${ext}`;
            if (isNativeAndroidApp()) {
              let exportDataUrl = dataUrl.startsWith('data:video/') ? dataUrl : '';
              if (!nativePath && !exportDataUrl && (dataUrl.startsWith('http://') || dataUrl.startsWith('https://'))) {
                const resp = await fetch(dataUrl);
                if (!resp.ok) throw new Error('영상 파일을 내려받지 못했습니다.');
                const buf = new Uint8Array(await resp.arrayBuffer());
                exportDataUrl = `data:${safeMime};base64,${bytesToBase64(buf)}`;
              }
              await KoraOnDevice.saveGalleryImagesToDevice({
                items: [
                  {
                    dataUrl: exportDataUrl,
                    fileName: saveName,
                    ...(nativePath ? { nativePath } : {}),
                    mimeType: safeMime,
                  },
                ],
              });
            } else {
              let downloadHref = dataUrl;
              let revokeUrl: string | null = null;
              if (!downloadHref && nativePath) {
                throw new Error('웹/데스크톱 환경에서는 영상 데이터 URL이 필요합니다.');
              }
              if (downloadHref.startsWith('http://') || downloadHref.startsWith('https://')) {
                const resp = await fetch(downloadHref);
                if (!resp.ok) throw new Error('영상 파일을 내려받지 못했습니다.');
                const blob = await resp.blob();
                downloadHref = URL.createObjectURL(blob);
                revokeUrl = downloadHref;
              } else if (downloadHref.startsWith('data:video/')) {
                const resp = await fetch(downloadHref);
                const blob = await resp.blob();
                downloadHref = URL.createObjectURL(blob);
                revokeUrl = downloadHref;
              }
              if (!downloadHref) {
                throw new Error('저장할 영상 데이터가 비어 있습니다.');
              }
              if (typeof document !== 'undefined') {
                const a = document.createElement('a');
                a.href = downloadHref;
                a.download = saveName;
                a.style.display = 'none';
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                if (revokeUrl) {
                  window.setTimeout(() => URL.revokeObjectURL(revokeUrl!), 30_000);
                }
              }
            }
            sendOk({ id: saveName, width: 0, height: 0 });
            return;
          }

          if (!dataUrl.startsWith('data:image/')) {
            throw new Error('gallery.save requires a valid data:image/* dataUrl.');
          }
          const s = options.getSettings();
          const dims = await probeImageDimensions(dataUrl);
          const id = `rona-gal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const validBackends: ImageBackendMode[] = [
            'sd',
            'comfyui',
            'forge',
            'novelai',
            'openrouter',
            'custom_api',
          ];
          const backend =
            typeof params.backend === 'string' && validBackends.includes(params.backend as ImageBackendMode)
              ? (params.backend as ImageBackendMode)
              : params.backend === 'server'
                ? 'custom_api'
                : s.imageBackend;
          const rawLorasParam = Array.isArray(params.loras)
            ? params.loras
                .map((l) =>
                  typeof l === 'string'
                    ? l
                    : l && typeof l === 'object' && typeof (l as { name?: unknown }).name === 'string'
                      ? (l as { name: string }).name
                      : ''
                )
                .filter(Boolean)
            : [];
          await saveGalleryImageToIdb(
            {
              id,
              dataUrl,
              mediaType: 'image',
              prompt: typeof params.prompt === 'string' ? params.prompt : 'RONA 미니앱 이미지',
              negativePrompt:
                typeof params.negativePrompt === 'string' ? params.negativePrompt : s.imgNegativePrompt,
              width: dims.width,
              height: dims.height,
              steps: typeof params.steps === 'number' ? params.steps : s.imgSteps,
              cfgScale: typeof params.cfgScale === 'number' ? params.cfgScale : s.imgCfgScale,
              sampler: typeof params.sampler === 'string' ? params.sampler : s.imgSampler,
              seed: typeof params.seed === 'number' ? params.seed : -1,
              model: typeof params.model === 'string' ? params.model : s.sdModelName || backend,
              ...(rawLorasParam.length > 0 ? { loras: rawLorasParam } : {}),
              backend,
              source: 'webui',
              createdAt: new Date().toISOString(),
            },
            { force: true }
          );
          window.dispatchEvent(new CustomEvent('kora:gallery-updated', { detail: { addedCount: 1 } }));
          scheduleAutoSyncPush(true);
          sendOk({ id, width: dims.width, height: dims.height });
          return;
        }

        case 'gallery.pick': {
          if (!options.onPickGalleryImage) {
            sendOk(null);
            return;
          }
          const picked = await options.onPickGalleryImage({
            title: typeof params.title === 'string' ? params.title : undefined,
            subtitle: typeof params.subtitle === 'string' ? params.subtitle : undefined,
          });
          sendOk(picked);
          return;
        }

        case 'gallery.open': {
          options.onNavigate?.('image');
          sendOk(null);
          return;
        }

        case 'gallery.getEmbeddingStatus': {
          if (!isNativeAndroidApp()) {
            sendOk({
              available: false,
              loaded: false,
              loadedModel: '',
              backend: '',
              precision: 'float32',
              allowedPrecisions: ['bfloat16', 'float32'],
              float16Forbidden: true,
              models: [],
            });
            return;
          }
          sendOk(await KoraOnDevice.getEmbeddingGemmaStatus());
          return;
        }

        case 'gallery.search': {
          assertSlotModuleInstalled('lana', 'Lana');
          const query = typeof params.query === 'string' ? params.query.trim() : '';
          const limit =
            typeof params.limit === 'number' && params.limit > 0
              ? Math.min(60, Math.floor(params.limit))
              : 24;
          if (!query) {
            sendOk({ hits: [], usedEmbedding: false });
            return;
          }
          const allItems = await loadRecentGalleryImagesFromIdb(200, 0);
          const toSdkItem = (item: (typeof allItems)[number]) => ({
            id: item.id,
            dataUrl: resolveGalleryBridgeDataUrl(item),
            thumbnailDataUrl: item.thumbnailDataUrl,
            mediaType: item.mediaType || 'image',
            prompt: item.prompt,
            negativePrompt: item.negativePrompt,
            width: item.width,
            height: item.height,
            model: item.model,
            backend: item.backend,
            seed: item.seed,
            createdAt: item.createdAt,
            fileName: item.fileName,
            mimeType: item.mimeType,
          });

          if (isNativeAndroidApp()) {
            try {
              const embRes = await KoraOnDevice.searchGalleryWithEmbeddingGemma({
                query,
                items: allItems.map((it) => ({
                  id: it.id,
                  filePath: it.nativePath || '',
                  caption: [it.prompt, it.model, it.fileName].filter(Boolean).join(' '),
                })),
                topK: limit,
                precision: 'auto',
              });
              if (embRes.ok && embRes.available && Array.isArray(embRes.hits) && embRes.hits.length > 0) {
                const byId = new Map(allItems.map((it) => [it.id, it]));
                const hits = embRes.hits
                  .map((h) => {
                    const found = byId.get(h.id);
                    if (!found) return null;
                    return {
                      item: toSdkItem(found),
                      score: h.score,
                      source: h.source,
                    };
                  })
                  .filter((x): x is NonNullable<typeof x> => Boolean(x));
                sendOk({
                  hits,
                  usedEmbedding: true,
                  precision: embRes.precision,
                });
                return;
              }
            } catch {
              // Fall back cleanly to keyword search below
            }
          }

          const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
          const scored = allItems
            .map((item) => {
              const hay = `${item.prompt || ''} ${item.model || ''} ${item.fileName || ''}`.toLowerCase();
              let matched = 0;
              for (const tk of tokens) {
                if (hay.includes(tk)) matched += 1;
              }
              return { item, score: tokens.length > 0 ? matched / tokens.length : 0 };
            })
            .filter((x) => x.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, limit)
            .map((x) => ({
              item: toSdkItem(x.item),
              score: x.score,
              source: 'keyword' as const,
            }));

          sendOk({
            hits: scored,
            usedEmbedding: false,
            message:
              scored.length === 0
                ? '일치하는 이미지를 찾지 못했습니다. EmbeddingGemma 2 모델을 추가하면 이미지 내용으로 바로 찾을 수 있습니다.'
                : undefined,
          });
          return;
        }

        // ==================== Memories & Characters ====================

        case 'memories.list': {
          const sessionId = typeof params.sessionId === 'string' ? params.sessionId : '';
          const limit = typeof params.limit === 'number' && params.limit > 0 ? Math.floor(params.limit) : 100;
          const all = options.getLtmMemories();
          const filtered = sessionId ? all.filter((m) => m.sessionId === sessionId) : all;
          sendOk(filtered.slice(0, limit).map(toRonaMemory));
          return;
        }

        case 'memories.search': {
          const query = typeof params.query === 'string' ? params.query : '';
          const sessionId = typeof params.sessionId === 'string' ? params.sessionId : undefined;
          const charId = typeof params.charId === 'string' ? params.charId : '';
          const maxHits =
            typeof params.maxHits === 'number' && params.maxHits > 0 ? Math.floor(params.maxHits) : 12;
          const hits = retrieveRelevantLtmNodes({
            memories: options.getLtmMemories(),
            query,
            sessionId,
            participantCharIds: charId ? [charId] : [],
            maxHits,
          });
          sendOk(hits.map(toRonaMemory));
          return;
        }

        case 'memories.add': {
          const title = typeof params.title === 'string' ? params.title.trim() : '';
          const summary = typeof params.summary === 'string' ? params.summary.trim() : '';
          if (!title || !summary) throw new Error('memories.add requires title and summary.');
          const importanceRaw = Number(params.importance ?? 3);
          const importance = Math.min(5, Math.max(1, Math.round(importanceRaw || 3))) as 1 | 2 | 3 | 4 | 5;
          const newNode: LtmMemoryNode = {
            id: `ltm-ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            scope: params.scope === 'group' ? 'group' : 'solo',
            sessionId:
              typeof params.sessionId === 'string' && params.sessionId.trim()
                ? params.sessionId.trim()
                : `ext:${options.packId}`,
            sessionName:
              typeof params.sessionName === 'string' && params.sessionName.trim()
                ? params.sessionName.trim()
                : options.getBundle()?.manifest?.name || 'RONA 미니앱 기억',
            ...(typeof params.primaryCharId === 'string' && params.primaryCharId.trim()
              ? { primaryCharId: params.primaryCharId.trim() }
              : {}),
            turnRange: [0, 0],
            category:
              params.category === 'emotion' ||
              params.category === 'relationship' ||
              params.category === 'fact'
                ? params.category
                : 'event',
            title,
            summary,
            detail: typeof params.detail === 'string' && params.detail.trim() ? params.detail.trim() : summary,
            keywords: Array.isArray(params.keywords)
              ? params.keywords.filter((k): k is string => typeof k === 'string')
              : [],
            emotion: typeof params.emotion === 'string' ? params.emotion : '중립',
            importance,
            participants: [],
            interactions: [],
            sourceExcerpt: summary,
            pinned: Boolean(params.pinned),
            createdAt: new Date().toISOString(),
          };

          const existing = options.getLtmMemories();
          const { memories: mergedList, mergedWithId } = mergeOrInsertLtmNode(existing, newNode);
          const targetNode = mergedWithId
            ? mergedList.find((m) => m.id === mergedWithId) || newNode
            : newNode;
          options.onUpsertLtmMemories?.([targetNode]);
          sendOk({ memory: toRonaMemory(targetNode), ...(mergedWithId ? { mergedWithId } : {}) });
          return;
        }

        case 'memories.remove': {
          const id = typeof params.id === 'string' ? params.id : '';
          const target = options.getLtmMemories().find((m) => m.id === id);
          if (!target) {
            sendOk({ deleted: false, reason: 'not_found' });
            return;
          }
          if (isProtectedLtmNode(target)) {
            sendOk({ deleted: false, reason: 'protected_memory' });
            return;
          }
          options.onDeleteLtmMemories?.([id]);
          sendOk({ deleted: true });
          return;
        }

        case 'characters.list': {
          sendOk(
            options.getCharacters().map((c) => ({
              id: c.id,
              name: c.name,
              subtitle: c.subtitle,
              description: c.description,
              personality: c.personality,
              scenario: c.scenario,
              firstMessage: c.firstMessage,
              avatar: c.avatar,
              tags: c.tags,
            }))
          );
          return;
        }

        case 'characters.get': {
          const id = typeof params.id === 'string' ? params.id : '';
          const c = options.getCharacters().find((x) => x.id === id);
          sendOk(
            c
              ? {
                  id: c.id,
                  name: c.name,
                  subtitle: c.subtitle,
                  description: c.description,
                  personality: c.personality,
                  scenario: c.scenario,
                  firstMessage: c.firstMessage,
                  avatar: c.avatar,
                  tags: c.tags,
                }
              : null
          );
          return;
        }

        case 'characters.getActiveChat': {
          const ctx = options.getContextualSelection();
          const charId = ctx.characterId || options.getActiveCharId() || null;
          const char = charId ? options.getCharacters().find((c) => c.id === charId) || null : null;
          const sessions = charId ? options.getSessionsByChar()[charId] || [] : [];
          const sess = (ctx.sessionId ? sessions.find((s) => s.id === ctx.sessionId) : null) || sessions[0] || null;
          sendOk({
            characterId: char?.id || null,
            characterName: char?.name || null,
            sessionId: sess?.id || null,
            messages: (sess?.messages || [])
              .filter((m) => !m.disabled)
              .slice(-40)
              .map((m) => ({
                id: m.id,
                role: m.role,
                content: m.content,
                createdAt: m.createdAt,
              })),
          });
          return;
        }

        // ==================== Models & SD Vault Bridge ====================

        case 'models.list': {
          const s = options.getSettings();
          const sdStudio = resolveSdStudioSettings(s.sdStudio);
          const llmModels = options.getModels().map((m) => ({
            id: m.id,
            name: m.name,
            category: 'llm' as const,
            runtime: m.engine || s.activeLlmRuntime,
            active: s.llmModelName === m.name || s.llmModelName === m.fileName || s.activeLocalModelId === m.id,
            downloaded: Boolean(m.filePath),
            filePath: m.filePath,
          }));
          const hubNameMap = loadVaultAssetDisplayNames();
          const sdModels = sdStudio.models.map((m) => ({
            id: m.id,
            name: resolveSdModelDisplayName(m, hubNameMap),
            category: 'sd' as const,
            runtime: m.kind,
            active: sdStudio.selectedModelId === m.id || s.sdModelName === m.name,
            downloaded: Boolean(m.downloaded || m.checkpointPath || m.diffusionModelPath),
            tags: m.tags,
            filePath: m.checkpointPath || m.diffusionModelPath,
          }));
          sendOk([...llmModels, ...sdModels]);
          return;
        }

        case 'models.getStatus': {
          const s = options.getSettings();
          if (isNativeAndroidApp()) {
            const [st, sdSt] = await Promise.all([
              KoraOnDevice.getEngineStatus({ light: true }).catch(() => null),
              KoraOnDevice.getSdServerStatus().catch(() => null),
            ]);
            sendOk({
              platform: 'android',
              activeLlmRuntime: getEffectiveLlmRuntime(s),
              activeImageBackend: getEffectiveImageBackend(s),
              llmRunning: Boolean(st?.llamaRunning),
              sdRunning: Boolean(sdSt?.running ?? st?.sdRunning),
              sdActiveBackend: sdSt?.backend || st?.sdActiveBackend,
              sdLoadedModel: sdSt?.modelName || st?.sdLoadedModel,
              sdStage: sdSt?.stage || st?.sdStage,
              sdTimingSummary: sdSt?.timingSummary,
              hasLlamaBinary: Boolean(st?.hasLlamaBinary),
              hasSdBinary: Boolean(st?.hasSdBinary),
              hasLiteRt: Boolean(st?.hasLiteRtEngine),
              freeRamGB: st?.freeRamGB,
              totalRamGB: st?.totalRamGB,
              freeStorageGB: st?.freeStorageGB,
            });
          } else {
            sendOk({
              platform: 'web',
              activeLlmRuntime: getEffectiveLlmRuntime(s),
              activeImageBackend: getEffectiveImageBackend(s),
            });
          }
          return;
        }

        case 'models.listSdVault': {
          const snap = await buildSdStudioSnapshot(options.getSettings(), { forceRefresh: true });
          sendOk({
            models: snap.models,
            selectedModelId: snap.selectedModelId,
            vaultFiles: snap.vaultFiles,
            loraMetadata: snap.loraMetadata,
          });
          return;
        }

        case 'models.pickSdFile': {
          if (!isNativeAndroidApp() && !isDesktopApp()) {
            throw new Error('로컬 SD/LoRA 파일 선택은 Android 또는 PC 데스크톱 앱 환경에서 지원됩니다.');
          }
          const rawCat = typeof params.category === 'string' ? params.category : 'checkpoints';
          const category: SdVaultCategory =
            rawCat === 'loras' || rawCat === 'vae' || rawCat === 'encoders' || rawCat === 'upscalers'
              ? rawCat
              : 'checkpoints';
          const res = await KoraOnDevice.pickSdModelFile({
            category,
            multiple: Boolean(params.multiple),
          });
          invalidateSdStudioSnapshotCache();
          const list = Array.isArray(res.files) && res.files.length > 0 ? res.files : [res];
          for (const item of list) {
            if (item.category === 'loras' && item.extractedTriggers && item.extractedTriggers.length > 0) {
              saveLoraMetadata(
                { name: item.name, filePath: item.path, fileName: item.name },
                {
                  triggerWords: item.extractedTriggers,
                  baseModel: item.extractedBaseModel,
                },
                { overwriteExisting: false }
              );
            }
          }
          sendOk({
            picked: list.map((f) => ({
              path: f.path,
              name: f.name,
              sizeBytes: f.sizeBytes,
              category: f.category,
              extractedTriggers: f.extractedTriggers,
              extractedBaseModel: f.extractedBaseModel,
            })),
          });
          return;
        }

        case 'models.selectSdModel': {
          const modelId = typeof params.modelId === 'string' ? params.modelId : '';
          let base = options.getSettings();
          if (params.currentWorkState && typeof params.currentWorkState === 'object') {
            const { patch: curPatch, promptPrefixIdOverride } = applyStudioWorkFieldsToSettings(
              base,
              params.currentWorkState as Record<string, unknown>
            );
            const syncedCur = syncActivePerModelWorkState(base, curPatch, promptPrefixIdOverride);
            base = {
              ...base,
              ...syncedCur,
              ...(syncedCur.sdStudio ? { sdStudio: resolveSdStudioSettings(syncedCur.sdStudio) } : {}),
            };
          }
          const studio = resolveSdStudioSettings(base.sdStudio);
          const target = studio.models.find((m) => m.id === modelId);
          if (!target) throw new Error('선택한 SD 모델을 찾을 수 없습니다.');
          let effectiveTarget = target;
          let nextModels = studio.models;
          if (isNativeAndroidApp() && target.kind !== 'api') {
            const liveVault = (await KoraOnDevice.listSdVaultFiles().catch(() => null))?.files || [];
            if (liveVault.length > 0) {
              const candidates = buildHubComponentCandidates({
                vaultFiles: liveVault,
                localModels: options.getModels(),
              });
              const paired = autoPairFamilyEncodersAndVae(target, candidates, {
                replaceExisting: false,
                existingModels: studio.models,
              });
              if (getAutoPairedComponentFields(target, paired).length > 0) {
                effectiveTarget = createSdModelConfig({ ...target, ...paired, id: target.id });
                nextModels = studio.models.map((m) => (m.id === target.id ? effectiveTarget : m));
              }
            }
          }
          const patch = buildIsolatedLocalModelSwitchPatch(base, effectiveTarget, { nextModels });
          const switchedFromServer = isPcServerImage(base);
          if (switchedFromServer) {
            invalidateSdStudioSnapshotCache();
          }
          const updated = applySettingsPatch({ ...patch, imageBackend: 'sd' });
          sendOk(await buildSdStudioSnapshot(updated, { forceRefresh: switchedFromServer }));
          return;
        }

        case 'models.openSdModelConfig': {
          if (!options.onOpenSdModelConfig) {
            sendOk(null);
            return;
          }
          await options.onOpenSdModelConfig({
            modelId: typeof params.modelId === 'string' ? params.modelId : undefined,
            isNew: Boolean(params.isNew),
            isServerModel: Boolean(params.isServerModel),
            serverModelName: typeof params.serverModelName === 'string' ? params.serverModelName : undefined,
            serverModelCategory:
              typeof params.serverModelCategory === 'string' ? params.serverModelCategory : undefined,
          });
          invalidateSdStudioSnapshotCache();
          sendOk(await buildSdStudioSnapshot(options.getSettings(), { forceRefresh: true }));
          return;
        }

        case 'models.saveSdModel': {
          const raw = (params.model && typeof params.model === 'object' ? params.model : {}) as Record<string, unknown>;
          const base = options.getSettings();
          const studio = resolveSdStudioSettings(base.sdStudio);
          const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `sd-mod-${Date.now()}`;
          const existing = studio.models.find((m) => m.id === id);
          const kind = raw.kind === 'dit' || raw.kind === 'api' ? raw.kind : existing?.kind || 'checkpoint';
          const baseModel =
            existing ||
            createSdModelConfig({
              id,
              name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Lana SD 모델',
              kind,
            });
          const mergedModel: SdModelConfig = {
            ...baseModel,
            id,
            name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : baseModel.name,
            kind,
            downloaded: true,
            ...(typeof raw.checkpointPath === 'string' ? { checkpointPath: raw.checkpointPath } : {}),
            ...(typeof raw.ditModelPath === 'string' ? { diffusionModelPath: raw.ditModelPath } : {}),
            ...(typeof raw.vaePath === 'string' ? { vaePath: raw.vaePath } : {}),
            ...(typeof raw.t5xxlPath === 'string' ? { t5xxlPath: raw.t5xxlPath } : {}),
            ...(typeof raw.clipLPath === 'string' ? { clipLPath: raw.clipLPath } : {}),
            ...(typeof raw.clipGPath === 'string' ? { clipGPath: raw.clipGPath } : {}),
            ...(typeof raw.llmPath === 'string' ? { llmPath: raw.llmPath } : {}),
            ...(typeof raw.weightType === 'string' ? { weightType: raw.weightType } : {}),
            ...(typeof raw.backend === 'string' ? { backend: raw.backend } : {}),
            ...(typeof raw.vramBudgetMb === 'number' ? { vramBudgetMb: Math.round(raw.vramBudgetMb) } : {}),
            ...('modelVariant' in raw
              ? { modelVariant: normalizeModelVariantTag(raw.modelVariant as string) }
              : {}),
          };
          const nextModels = existing
            ? studio.models.map((m) => (m.id === id ? mergedModel : m))
            : [mergedModel, ...studio.models];
          if (mergedModel.kind !== 'api') {
            const hubPath = (mergedModel.diffusionModelPath || mergedModel.checkpointPath || '').trim();
            if (hubPath && mergedModel.name.trim()) setVaultAssetDisplayName(hubPath, mergedModel.name.trim());
          }
          const switchPatch = buildIsolatedLocalModelSwitchPatch(base, mergedModel, { nextModels });
          syncSdModelsRegistry(nextModels, switchPatch.activeLoras || base.activeLoras || []);
          const updated = applySettingsPatch({
            ...switchPatch,
            imageBackend: 'sd',
          });
          invalidateSdStudioSnapshotCache();
          sendOk(await buildSdStudioSnapshot(updated, { forceRefresh: true }));
          return;
        }

        case 'models.deleteSdModel': {
          const modelId = typeof params.modelId === 'string' ? params.modelId : '';
          const deleteVaultFile = Boolean(params.deleteVaultFile);
          const base = options.getSettings();
          const studio = resolveSdStudioSettings(base.sdStudio);
          const target = studio.models.find((m) => m.id === modelId);
          if (target && deleteVaultFile && isNativeAndroidApp()) {
            const pathToDelete = target.checkpointPath || target.diffusionModelPath || '';
            if (pathToDelete) {
              await KoraOnDevice.deleteSdVaultFile({ filePath: pathToDelete }).catch(() => undefined);
            }
          }
          const nextModels = studio.models.filter((m) => m.id !== modelId);
          const nextPerModel = { ...studio.sdPerModelSettings };
          delete nextPerModel[modelId];
          delete nextPerModel[normalizeSdPerModelKey(false, modelId)];
          const clearedSelected = studio.selectedModelId === modelId;
          let deletePatch: Partial<EngineSettings>;
          if (clearedSelected && nextModels.length > 0) {
            const baseWithoutDeleted: EngineSettings = {
              ...base,
              sdStudio: {
                ...studio,
                models: nextModels,
                selectedModelId: '',
                sdPerModelSettings: nextPerModel,
              },
            };
            deletePatch = buildIsolatedLocalModelSwitchPatch(baseWithoutDeleted, nextModels[0], {
              nextModels,
            });
          } else {
            deletePatch = {
              ...(clearedSelected ? { sdModelName: '' } : {}),
              sdStudio: {
                ...studio,
                models: nextModels,
                selectedModelId: clearedSelected ? '' : studio.selectedModelId,
                sdPerModelSettings: nextPerModel,
              },
            };
          }
          syncSdModelsRegistry(nextModels, deletePatch.activeLoras || base.activeLoras || []);
          const updated = applySettingsPatch(deletePatch);
          invalidateSdStudioSnapshotCache();
          sendOk(await buildSdStudioSnapshot(updated, { forceRefresh: true }));
          return;
        }

        case 'models.saveLoraMeta': {
          const key = typeof params.key === 'string' ? params.key : '';
          const meta = (params.meta && typeof params.meta === 'object' ? params.meta : {}) as Record<string, unknown>;
          if (key) {
            saveLoraMetadata(
              { name: key, filePath: key, fileName: key },
              {
                triggerWords: Array.isArray(meta.triggerWords)
                  ? meta.triggerWords.filter((t): t is string => typeof t === 'string')
                  : [],
                recommendedStrength:
                  typeof meta.preferredWeight === 'number' ? meta.preferredWeight : undefined,
                baseModel: typeof meta.baseModel === 'string' ? meta.baseModel : undefined,
                ...('modelVariant' in meta
                  ? { modelVariant: normalizeModelVariantTag(meta.modelVariant as string) }
                  : {}),
                ...(typeof meta.displayName === 'string' ? { displayName: meta.displayName } : {}),
                ...(typeof meta.notes === 'string' ? { notes: meta.notes } : {}),
                ...(typeof meta.sourceUrl === 'string' ? { sourceUrl: meta.sourceUrl } : {}),
              },
              { overwriteExisting: true }
            );
            if (typeof meta.displayName === 'string' && meta.displayName.trim()) {
              setVaultAssetDisplayName(key, meta.displayName.trim());
            }
          }
          sendOk(null);
          return;
        }

        case 'models.convertSdModel': {
          const s = options.getSettings();
          const modelId = typeof params.modelId === 'string' ? params.modelId.trim() : '';
          const modelPath = typeof params.modelPath === 'string' ? params.modelPath.trim() : '';
          const weightType = typeof params.weightType === 'string' && params.weightType.trim() ? params.weightType.trim() : 'q8_0';
          const deleteSource = Boolean(params.deleteSource);
          const overwrite = Boolean(params.overwrite);
          const runAsync = Boolean(params.async);
          const usePcServer = !isNativeAndroidApp() || Boolean(modelId && hasPcServerConfigured(s) && (isPcServerImage(s) || params.target === 'server'));

          if (usePcServer) {
            if (!hasPcServerConfigured(s)) {
              throw new Error('PC 서버에 연결되어 있지 않아 GGUF 변환을 시작할 수 없습니다.');
            }
            const started = await startPcServerSdConvert(s, {
              ...(modelId ? { modelId } : {}),
              ...(modelPath ? { modelRef: modelPath } : {}),
              weightType,
              deleteSource,
              overwrite,
            });
            if (runAsync) {
              sendOk({
                ok: true,
                jobId: started.id,
                job: started.job,
                weightType: started.job.weightType,
              });
              return;
            }
            // Poll until terminal state
            let latest = started.job;
            for (;;) {
              await new Promise((r) => setTimeout(r, 500));
              const st = await fetchPcServerSdConvertStatus(s, started.id);
              if (st.job) latest = st.job;
              if (latest.status === 'done') {
                invalidateSdStudioSnapshotCache();
                if (typeof window !== 'undefined') {
                  window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
                }
                sendOk({
                  ok: true,
                  jobId: latest.id,
                  job: latest,
                  outputPath: latest.outputRelativePath || latest.outputFileName,
                  outputModelId: latest.outputModelId,
                  outputDisplayName: latest.outputDisplayName,
                  outputFileName: latest.outputFileName,
                  weightType: latest.weightType,
                });
                return;
              }
              if (latest.status === 'cancelled') {
                throw new Error('GGUF 양자화 변환이 취소되었습니다.');
              }
              if (latest.status === 'error') {
                throw new Error(latest.error || 'GGUF 양자화 변환 중 오류가 발생했습니다.');
              }
            }
          }

          const res = await KoraOnDevice.convertSdModel({ modelPath, weightType });
          invalidateSdStudioSnapshotCache();
          sendOk({ ok: res.ok, outputPath: res.outputPath, weightType: res.weightType });
          return;
        }

        case 'models.getSdConvertStatus': {
          const s = options.getSettings();
          if (!hasPcServerConfigured(s)) {
            sendOk({ ok: false, sdCliReady: false, busy: false, active: null, latest: null, job: null });
            return;
          }
          const jobId = typeof params.jobId === 'string' && params.jobId.trim() ? params.jobId.trim() : undefined;
          const st = await fetchPcServerSdConvertStatus(s, jobId);
          if (st.job && st.job.status === 'done') {
            invalidateSdStudioSnapshotCache();
          }
          sendOk(st);
          return;
        }

        case 'models.cancelSdConvert': {
          const s = options.getSettings();
          if (!hasPcServerConfigured(s)) {
            sendOk({ ok: false, cancelled: false, job: null });
            return;
          }
          const jobId = typeof params.jobId === 'string' && params.jobId.trim() ? params.jobId.trim() : undefined;
          const res = await cancelPcServerSdConvert(s, jobId);
          sendOk(res);
          return;
        }

        case 'models.listServerModels': {
          const s = options.getSettings();
          if (!isPcServerFeatureEnabled(s)) {
            sendOk({ scannedAt: Date.now(), counts: {}, warnings: [], models: [] });
            return;
          }
          if (params.rescan) {
            invalidateSdStudioSnapshotCache();
          }
          sendOk(await fetchEffectiveServerModels(s, Boolean(params.rescan)));
          return;
        }

        case 'models.getServerStatus': {
          const s = options.getSettings();
          if (!isPcServerFeatureEnabled(s)) {
            sendOk({
              ok: false,
              reachable: false,
              baseUrl: '',
              state: 'IDLE',
              stateLabel: '서버 연동 꺼짐',
            });
            return;
          }
          sendOk(await getEffectiveServerStatusSnapshot(s));
          return;
        }

        case 'models.unloadServerEngine': {
          invalidateSdStudioSnapshotCache();
          await unloadPcServerEngine(options.getSettings());
          sendOk({ ok: true });
          return;
        }

        case 'models.restartLocalServer': {
          invalidateSdStudioSnapshotCache();
          const res = await restartDesktopLocalServer(applySettingsPatch);
          sendOk({
            ok: res.ok,
            ...(res.info?.baseUrl ? { baseUrl: res.info.baseUrl } : {}),
            ...(res.error ? { error: res.error } : {}),
          });
          return;
        }

        case 'models.stopSdEngine': {
          invalidateSdStudioSnapshotCache();
          if (isPcServerImage(options.getSettings())) {
            await unloadPcServerEngine(options.getSettings()).catch(() => undefined);
            sendOk(null);
            return;
          }
          if (isNativeAndroidApp()) {
            await KoraOnDevice.stopSdServer().catch(() => undefined);
          }
          sendOk(null);
          return;
        }

        case 'models.getSdLogs': {
          const includeLogs = Boolean(params.includeLogs);
          const maxLogLines =
            typeof params.maxLogLines === 'number' && params.maxLogLines > 0
              ? Math.min(160, Math.floor(params.maxLogLines))
              : 120;
          const curSettings = options.getSettings();
          if (isPcServerImage(curSettings) || (!isNativeAndroidApp() && isDesktopApp())) {
            const activeJob = getHostBridgeImageGenerationSnapshot();
            const prog = (activeJob?.progress || {}) as Record<string, unknown>;
            const pcStatus = hasPcServerConfigured(curSettings)
              ? await getPcServerStatusSnapshot(curSettings).catch(() => null)
              : null;
            const stageTeMs = typeof prog.stageTeMs === 'number' ? prog.stageTeMs : 0;
            const stageDitMs = typeof prog.stageDitMs === 'number' ? prog.stageDitMs : 0;
            const stageHiresMs =
              typeof prog.stageHiresMs === 'number'
                ? prog.stageHiresMs
                : typeof prog.hiresMs === 'number'
                  ? prog.hiresMs
                  : 0;
            const stageVaeMs = typeof prog.stageVaeMs === 'number' ? prog.stageVaeMs : 0;
            const stageUpscaleMs =
              typeof prog.stageUpscaleMs === 'number'
                ? prog.stageUpscaleMs
                : typeof prog.upscaleMs === 'number'
                  ? prog.upscaleMs
                  : 0;
            const stageElapsedMs =
              typeof prog.stageElapsedMs === 'number'
                ? prog.stageElapsedMs
                : typeof prog.elapsedMs === 'number'
                  ? prog.elapsedMs
                  : 0;
            const jobRunning = Boolean(activeJob?.active);
            const resolvedStage = jobRunning
              ? typeof prog.stage === 'string' && prog.stage
                ? prog.stage
                : 'sampling'
              : activeJob?.error
                ? 'error'
                : activeJob?.finishedAt
                  ? 'done'
                  : 'idle';
            const pcTimingParts = [
              stageTeMs > 0 ? `TE ${(stageTeMs / 1000).toFixed(1)}s` : '',
              stageDitMs > 0 ? `DiT ${(stageDitMs / 1000).toFixed(1)}s` : '',
              stageHiresMs > 0 ? `Hires ${(stageHiresMs / 1000).toFixed(1)}s` : '',
              stageVaeMs > 0 ? `VAE ${(stageVaeMs / 1000).toFixed(1)}s` : '',
              stageUpscaleMs > 0 ? `Upscale ${(stageUpscaleMs / 1000).toFixed(1)}s` : '',
            ].filter(Boolean);
            const diagLines: string[] = [];
            if (isDesktopApp()) {
              const desktopDiag = await getDesktopBridge()?.getDiagnosticLogs?.().catch(() => []);
              if (Array.isArray(desktopDiag) && desktopDiag.length > 0) {
                diagLines.push(...desktopDiag.slice(-maxLogLines));
              }
            }
            if (hasPcServerConfigured(curSettings)) {
              try {
                const base = resolvePcServerBase(curSettings);
                const desktopBinding = isDesktopApp() ? getDesktopLoopbackServerBinding() : null;
                const token = (desktopBinding?.authToken || curSettings.pcServerAccessToken || '').trim();
                const logCtrl = new AbortController();
                const logTimer = setTimeout(() => logCtrl.abort(), 2500);
                try {
                  const logRes = await fetch(`${base}/api/sd/logs?limit=${maxLogLines}`, {
                    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
                    signal: logCtrl.signal,
                  });
                  if (logRes.ok) {
                    const logJson = (await logRes.json().catch(() => null)) as {
                      lines?: string[];
                      serverLogs?: string[];
                    } | null;
                    if (Array.isArray(logJson?.serverLogs)) {
                      diagLines.push(...logJson.serverLogs);
                    }
                    if (Array.isArray(logJson?.lines)) {
                      diagLines.push(...logJson.lines);
                    }
                  }
                } finally {
                  clearTimeout(logTimer);
                }
              } catch (logErr) {
                const errText = logErr instanceof Error ? logErr.message : String(logErr);
                diagLines.push(`[${new Date().toISOString()}] [sd-log-fetch] PC 서버 로그 조회 실패: ${errText}`);
              }
            }
            if (pcStatus?.error) {
              diagLines.push(`[${new Date().toISOString()}] [status-error] ${pcStatus.error}`);
            }
            if (activeJob?.error) {
              diagLines.push(`[${new Date().toISOString()}] [job-error] ${activeJob.error}`);
            }
            const uniqueDiagLines = Array.from(new Set(diagLines.filter((l) => typeof l === 'string' && l.trim()))).slice(
              -maxLogLines
            );
            const combinedLogs = uniqueDiagLines.join('\n');
            sendOk({
              alive: jobRunning,
              running: jobRunning,
              exitCode: 0,
              crashReason: activeJob?.error || '',
              backend: pcStatus?.gpu?.deviceName || 'CUDA',
              backendKind: (pcStatus?.gpu?.backend || 'cuda').toUpperCase(),
              cliArgsSummary: '',
              fallbackReason: typeof prog.fallbackReason === 'string' ? prog.fallbackReason : '',
              diagSummary: pcStatus?.stateLabel || '',
              modelName: activeJob?.modelName || curSettings.pcServerSdModelLabel || '',
              loadedComponents: '',
              stage: resolvedStage,
              stageStartedAtMs: jobRunning && resolvedStage !== 'error' ? activeJob?.startedAt || 0 : 0,
              stageElapsedMs: jobRunning && resolvedStage !== 'error' ? stageElapsedMs : 0,
              teStartedAtMs: 0,
              ditStartedAtMs: 0,
              hiresStartedAtMs: 0,
              vaeStartedAtMs: 0,
              upscaleStartedAtMs: 0,
              stageTeMs,
              stageDitMs,
              stageDitSteps: typeof prog.step === 'number' ? prog.step : 0,
              stageHiresMs,
              hiresMs: stageHiresMs,
              stageVaeMs,
              stageUpscaleMs,
              upscaleMs: stageUpscaleMs,
              lastLog: typeof prog.phase === 'string' ? prog.phase : uniqueDiagLines[uniqueDiagLines.length - 1] || '',
              lastLogAgeMs: activeJob?.active ? 0 : -1,
              lastPollHttpStatus: pcStatus?.ok ? 200 : 0,
              lastPollError: pcStatus?.error || '',
              timingSummary: pcTimingParts.join(' · '),
              recentLogs: combinedLogs,
              logTail: combinedLogs,
              fullLogs: combinedLogs,
              logFilePath: '',
            });
            return;
          }
          const st = isNativeAndroidApp()
            ? await KoraOnDevice.getSdServerStatus({
                includeLogs,
                maxLogLines,
                light: !includeLogs,
              }).catch(() => null)
            : null;
          const nativeHiresMs = st?.stageHiresMs ?? st?.hiresMs ?? 0;
          const nativeUpscaleMs = st?.stageUpscaleMs ?? st?.upscaleMs ?? 0;
          sendOk({
            alive: Boolean(st?.alive ?? st?.running),
            running: Boolean(st?.running),
            exitCode: st?.exitCode ?? -1,
            crashReason: st?.crashReason || '',
            backend: st?.backend || '',
            backendKind: st?.backendKind || '',
            cliArgsSummary: st?.cliArgsSummary || '',
            fallbackReason: st?.fallbackReason || '',
            diagSummary: st?.diagSummary || '',
            modelName: st?.modelName || '',
            loadedComponents: st?.loadedComponents || '',
            stage: st?.stage || 'idle',
            stageStartedAtMs: st?.stageStartedAtMs ?? 0,
            stageElapsedMs: st?.stageElapsedMs ?? 0,
            teStartedAtMs: st?.teStartedAtMs ?? 0,
            ditStartedAtMs: st?.ditStartedAtMs ?? 0,
            hiresStartedAtMs: st?.hiresStartedAtMs ?? 0,
            vaeStartedAtMs: st?.vaeStartedAtMs ?? 0,
            upscaleStartedAtMs: st?.upscaleStartedAtMs ?? 0,
            stageTeMs: st?.stageTeMs ?? 0,
            stageDitMs: st?.stageDitMs ?? 0,
            stageDitSteps: st?.stageDitSteps ?? 0,
            stageHiresMs: nativeHiresMs,
            hiresMs: nativeHiresMs,
            stageVaeMs: st?.stageVaeMs ?? 0,
            stageUpscaleMs: nativeUpscaleMs,
            upscaleMs: nativeUpscaleMs,
            lastLog: st?.lastLog || '',
            lastLogAgeMs: st?.lastLogAgeMs ?? -1,
            lastPollHttpStatus: st?.lastPollHttpStatus ?? 0,
            lastPollError: st?.lastPollError || '',
            timingSummary: st?.timingSummary || '',
            recentLogs: st?.recentLogs || '',
            logTail: st?.logTail || '',
            fullLogs: st?.fullLogs || '',
            logFilePath: st?.logFilePath || '',
          });
          return;
        }

        case 'models.readLastSdLog': {
          if (!isNativeAndroidApp()) {
            sendOk({ ok: true, exists: false, path: '', content: '' });
            return;
          }
          sendOk(await KoraOnDevice.readLastSdRunLog());
          return;
        }

        case 'models.openModelHub': {
          if (options.onOpenModelHub) {
            options.onOpenModelHub(parseModelHubLaunchParams(params));
          } else {
            options.onNavigate?.('model_hub');
          }
          sendOk(null);
          return;
        }

        case 'models.downloadUpscaler': {
          const specId = typeof params.id === 'string' ? params.id.trim() : '';
          const spec = RECOMMENDED_UPSCALER_SPECS.find((s) => s.id === specId);
          if (!spec) {
            sendOk({
              ok: false,
              message: '지원하는 추천 업스케일러를 찾지 못했습니다.',
            });
            return;
          }
          if (isNativeAndroidApp()) {
            const vaultRes = await KoraOnDevice.listSdVaultFiles().catch(() => null);
            const already = (vaultRes?.files || []).some(
              (f) =>
                f.category === 'upscalers' &&
                f.name.trim().toLowerCase() === spec.fileName.toLowerCase()
            );
            if (already) {
              sendOk({
                ok: true,
                alreadyInstalled: true,
                fileName: spec.fileName,
                message: `${spec.name} 업스케일러가 이미 설치되어 있습니다.`,
              });
              return;
            }
          }
          await enqueueOrStartHubDownload(buildRecommendedUpscalerDownloadItem(spec));
          invalidateSdStudioSnapshotCache();
          sendOk({
            ok: true,
            alreadyInstalled: false,
            fileName: spec.fileName,
            message: `${spec.name} (${spec.sizeLabel}) 다운로드를 시작했습니다.`,
          });
          return;
        }

        // ==================== FS & Encoding (언어 복구) Bridge ====================

        case 'fs.pickAndPreviewMojibake': {
          if (!isNativeAndroidApp()) {
            throw new Error('저장소 폴더 직접 복구는 Android APK 환경에서 동작합니다.');
          }
          const sourceCharset = typeof params.sourceCharset === 'string' ? params.sourceCharset : 'MS932';
          const res = await KoraOnDevice.pickAndRepairMojibakeFolder({
            sourceCharset,
            dryRun: true,
          });
          sendOk(res);
          return;
        }

        case 'fs.repairMojibakeFolder': {
          if (!isNativeAndroidApp()) {
            throw new Error('저장소 폴더 직접 복구는 Android APK 환경에서 동작합니다.');
          }
          const path = typeof params.path === 'string' ? params.path : '';
          const sourceCharset = typeof params.sourceCharset === 'string' ? params.sourceCharset : 'MS932';
          const dryRun = Boolean(params.dryRun);
          const res = await KoraOnDevice.repairMojibakeFolder({
            path,
            sourceCharset,
            dryRun,
          });
          sendOk(res);
          return;
        }

        case 'fs.requestStoragePermission': {
          if (!isNativeAndroidApp()) {
            sendOk({ granted: true });
            return;
          }
          sendOk(await KoraOnDevice.requestStoragePermission());
          return;
        }

        case 'fs.hasStoragePermission': {
          if (!isNativeAndroidApp()) {
            sendOk(true);
            return;
          }
          const st = await KoraOnDevice.getEngineStatus({ light: true }).catch(() => null);
          sendOk(Boolean(st?.hasAllFilesAccess));
          return;
        }

        case 'encoding.getConfig': {
          sendOk(await loadLocaleEmulatorConfig());
          return;
        }

        case 'encoding.saveConfig': {
          const cfg = params.config as LocaleEmulatorConfig | undefined;
          if (!cfg || typeof cfg !== 'object' || !Array.isArray(cfg.profiles)) {
            throw new Error('올바른 로케일 설정 객체가 아닙니다.');
          }
          saveLocaleEmulatorConfig(cfg);
          sendOk(cfg);
          return;
        }

        case 'encoding.repairText': {
          const text = typeof params.text === 'string' ? params.text : '';
          const sourceCharset =
            (typeof params.sourceCharset === 'string' ? params.sourceCharset : 'MS932') as LocaleCharset;
          sendOk(repairMojibakeString(text, sourceCharset));
          return;
        }

        case 'encoding.listGames': {
          sendOk(await loadMergedGamesLibrary());
          return;
        }

        // ==================== Games (게임 플레이어) Bridge ====================

        case 'games.list': {
          sendOk(await loadMergedGamesLibrary());
          return;
        }

        case 'games.saveLibrary': {
          const list = Array.isArray(params.games) ? (params.games as RpgMakerGameEntry[]) : [];
          saveRpgMakerLibrary(list);
          sendOk(null);
          return;
        }

        case 'games.getPrefs': {
          sendOk(await loadRpgMakerPrefs());
          return;
        }

        case 'games.savePrefs': {
          const cur = await loadRpgMakerPrefs();
          const patch = (params.patch && typeof params.patch === 'object'
            ? params.patch
            : {}) as Partial<RpgMakerPlayerPrefs>;
          const next = { ...cur, ...patch };
          saveRpgMakerPrefs(next);
          sendOk(next);
          return;
        }

        case 'games.pickFolder': {
          if (!isNativeAndroidApp()) {
            throw new Error('게임 폴더 직접 선택은 Android 앱 환경에서 지원됩니다.');
          }
          const g = await KoraOnDevice.pickRpgMakerFolder();
          const current = await loadMergedGamesLibrary();
          const entry = mapNativeGameToEntry(g, current.find((x) => x.id === g.id));
          const merged = [entry, ...current.filter((x) => x.id !== entry.id)];
          saveRpgMakerLibrary(merged);
          sendOk(entry);
          return;
        }

        case 'games.importZip': {
          if (!isNativeAndroidApp()) {
            throw new Error('네이티브 게임 ZIP 압축 해제는 Android 앱 환경에서 지원됩니다.');
          }
          const charset = typeof params.charset === 'string' ? params.charset : 'auto';
          const g = await KoraOnDevice.importRpgMakerZip({ charset });
          const current = await loadMergedGamesLibrary();
          const entry = mapNativeGameToEntry(g, current.find((x) => x.id === g.id));
          const merged = [entry, ...current.filter((x) => x.id !== entry.id)];
          saveRpgMakerLibrary(merged);
          sendOk(entry);
          return;
        }

        case 'games.scanDevice': {
          if (!isNativeAndroidApp()) {
            const cur = await loadRpgMakerLibrary();
            sendOk({ games: cur, addedCount: 0, hasAllFilesAccess: true });
            return;
          }
          const res = await KoraOnDevice.scanRpgMakerGames();
          const merged = await loadMergedGamesLibrary();
          saveRpgMakerLibrary(merged);
          sendOk({
            games: merged,
            addedCount: res.addedCount,
            hasAllFilesAccess: res.hasAllFilesAccess,
          });
          return;
        }

        case 'games.registerPath': {
          if (!isNativeAndroidApp()) {
            throw new Error('경로 직접 등록은 Android 앱 환경에서 지원됩니다.');
          }
          const path = typeof params.path === 'string' ? params.path.trim() : '';
          if (!path) throw new Error('등록할 폴더 경로를 입력해 주세요.');
          const g = await KoraOnDevice.registerRpgMakerGamePath({ path });
          const current = await loadMergedGamesLibrary();
          const entry = mapNativeGameToEntry(g, current.find((x) => x.id === g.id));
          const merged = [entry, ...current.filter((x) => x.id !== entry.id)];
          saveRpgMakerLibrary(merged);
          sendOk(entry);
          return;
        }

        case 'games.remove': {
          const id = typeof params.id === 'string' ? params.id : '';
          if (!id) throw new Error('삭제할 게임 ID가 필요합니다.');
          if (isNativeAndroidApp()) {
            await KoraOnDevice.deleteRpgMakerGame({ id }).catch(() => undefined);
          }
          await deleteWebRpgMakerGame(id).catch(() => undefined);
          const current = await loadRpgMakerLibrary();
          saveRpgMakerLibrary(current.filter((g) => g.id !== id));
          sendOk({ ok: true });
          return;
        }

        case 'games.getPcRuntimeStatus': {
          if (!isNativeAndroidApp()) {
            sendOk(null);
            return;
          }
          sendOk(await KoraOnDevice.getPcRuntimeStatus());
          return;
        }

        case 'games.installPcRuntime': {
          if (!isNativeAndroidApp()) {
            sendOk({ ok: false });
            return;
          }
          const rt = await KoraOnDevice.getPcRuntimeStatus();
          const downloadUrl = rt.downloadUrl || '';
          if (!downloadUrl.toLowerCase().endsWith('.apk')) {
            window.open(
              rt.releasesUrl || 'https://github.com/utkarshdalal/GameNative/releases',
              '_blank',
              'noopener,noreferrer'
            );
            sendOk({ ok: true, openedReleases: true });
            return;
          }
          const apkFileName =
            downloadUrl.split('/').pop()?.split('?')[0]?.trim() || 'gamenative-latest.apk';
          const res = await KoraOnDevice.downloadAndInstallApkUpdate({
            apkUrl: downloadUrl,
            fileName: apkFileName.endsWith('.apk') ? apkFileName : 'gamenative-latest.apk',
            componentName: rt.recommendedVersion || 'GameNative',
          });
          sendOk({ ok: res.ok, needsInstallPermission: res.needsInstallPermission });
          return;
        }

        case 'games.openPcRuntimeApp': {
          if (!isNativeAndroidApp()) {
            sendOk({ ok: false });
            return;
          }
          sendOk(
            await KoraOnDevice.openPcRuntimeApp({
              packageName: typeof params.packageName === 'string' ? params.packageName : undefined,
              startOverlay: params.startOverlay !== false,
            })
          );
          return;
        }

        case 'games.uninstallPcRuntime': {
          if (!isNativeAndroidApp()) {
            sendOk({ ok: false });
            return;
          }
          const packageName = typeof params.packageName === 'string' ? params.packageName : '';
          sendOk(await KoraOnDevice.uninstallPcRuntime({ packageName }));
          return;
        }

        case 'games.startPcImeOverlay': {
          if (!isNativeAndroidApp()) {
            sendOk({ ok: false, active: false });
            return;
          }
          sendOk(await KoraOnDevice.startPcImeOverlay({ stop: Boolean(params.stop) }));
          return;
        }

        case 'games.requestPcImeOverlayPermission': {
          if (!isNativeAndroidApp()) {
            sendOk({ granted: false });
            return;
          }
          sendOk(await KoraOnDevice.requestPcImeOverlayPermission());
          return;
        }

        case 'games.launchPcGame': {
          if (!isNativeAndroidApp()) {
            throw new Error('Windows PC 게임 실행은 Android GameNative 런타임 환경에서 지원됩니다.');
          }
          const res = await KoraOnDevice.launchPcGame({
            gameId: String(params.gameId || ''),
            title: String(params.title || 'PC Game'),
            exePath: String(params.exePath || ''),
            rootPath: typeof params.rootPath === 'string' ? params.rootPath : undefined,
            packageName: typeof params.packageName === 'string' ? params.packageName : undefined,
            containerId: typeof params.containerId === 'number' ? params.containerId : undefined,
            screenSize: typeof params.screenSize === 'string' ? params.screenSize : undefined,
            overrideContainerConfig: Boolean(params.overrideContainerConfig),
            locale: typeof params.locale === 'string' ? params.locale : undefined,
            execArgs: typeof params.execArgs === 'string' ? params.execArgs : undefined,
            launchMode: params.launchMode === 'direct_exe' ? 'direct_exe' : 'wrapper',
          });
          sendOk(res);
          return;
        }

        case 'games.updatePcGameConfig': {
          if (!isNativeAndroidApp()) {
            throw new Error('PC 게임 설정 변경은 Android 환경에서 지원됩니다.');
          }
          const updated = await KoraOnDevice.updatePcGameConfig({
            gameId: String(params.gameId || ''),
            exePath: typeof params.exePath === 'string' ? params.exePath : undefined,
            containerId: typeof params.containerId === 'number' ? params.containerId : undefined,
            screenSize: typeof params.screenSize === 'string' ? params.screenSize : undefined,
            overrideContainerConfig:
              typeof params.overrideContainerConfig === 'boolean'
                ? params.overrideContainerConfig
                : undefined,
            execArgs: typeof params.execArgs === 'string' ? params.execArgs : undefined,
            launchMode:
              params.launchMode === 'direct_exe' || params.launchMode === 'wrapper'
                ? params.launchMode
                : undefined,
          });
          const current = await loadMergedGamesLibrary();
          const entry = mapNativeGameToEntry(updated, current.find((x) => x.id === updated.id));
          saveRpgMakerLibrary(current.map((g) => (g.id === entry.id ? entry : g)));
          sendOk(entry as RonaGameEntry);
          return;
        }

        case 'games.readPcGameLaunchLog': {
          if (!isNativeAndroidApp()) {
            sendOk({ ok: false, exists: false, path: '', content: '' });
            return;
          }
          sendOk(
            await KoraOnDevice.readPcGameLaunchLog({
              exePath: typeof params.exePath === 'string' ? params.exePath : undefined,
              rootPath: typeof params.rootPath === 'string' ? params.rootPath : undefined,
            })
          );
          return;
        }

        case 'games.startSession': {
          const gameId = typeof params.gameId === 'string' ? params.gameId : '';
          const games = await loadMergedGamesLibrary();
          const game = games.find((g) => g.id === gameId);
          if (!game) throw new Error('실행할 게임을 찾을 수 없습니다.');
          if (!options.onStartGameSession) {
            throw new Error('호스트 게임 스테이지를 사용할 수 없습니다.');
          }
          const updatedList = games.map((g) =>
            g.id === gameId ? { ...g, lastPlayedAt: Date.now() } : g
          );
          saveRpgMakerLibrary(updatedList);
          const sessionRes = await options.onStartGameSession(game, {
            directTouch: Boolean(params.directTouch),
            orientation:
              params.orientation === 'landscape' || params.orientation === 'portrait'
                ? params.orientation
                : 'auto',
          });
          sendOk(sessionRes);
          return;
        }

        case 'games.stopSession': {
          await options.onStopGameSession?.();
          sendOk(null);
          return;
        }

        case 'games.setSessionLayout': {
          await options.onUpdateGameSessionLayout?.({
            directTouch:
              typeof params.directTouch === 'boolean' ? params.directTouch : undefined,
            topInsetPx:
              typeof params.topInsetPx === 'number' ? params.topInsetPx : undefined,
            bottomInsetPx:
              typeof params.bottomInsetPx === 'number' ? params.bottomInsetPx : undefined,
            orientation:
              params.orientation === 'landscape' ||
              params.orientation === 'portrait' ||
              params.orientation === 'auto'
                ? params.orientation
                : undefined,
            immersive:
              typeof params.immersive === 'boolean' ? params.immersive : undefined,
          });
          sendOk(null);
          return;
        }

        case 'games.sendSessionCommand': {
          const payload = (params.payload && typeof params.payload === 'object'
            ? params.payload
            : {}) as Record<string, unknown>;
          await options.onSendGameSessionCommand?.(payload);
          sendOk(null);
          return;
        }

        case 'games.translateDialogue': {
          const text = typeof params.text === 'string' ? params.text : '';
          const speaker = typeof params.speaker === 'string' ? params.speaker : '';
          const choices = Array.isArray(params.choices)
            ? params.choices.filter((c): c is string => typeof c === 'string')
            : [];
          const prefs = await loadRpgMakerPrefs();
          const s = options.getSettings();
          const targetLang =
            typeof params.targetLang === 'string' && params.targetLang.trim()
              ? params.targetLang.trim()
              : resolveTranslationTargetLang(prefs.translateTargetLang, s.language);
          const fullText = speaker ? `${speaker}: ${text}` : text;
          const res = await translateRpgMakerDialogue({
            cacheKey: `${fullText}||${choices.join('|')}`,
            text: fullText,
            choices,
            targetLang,
            settings: s,
            models: options.getModels(),
            translationEngine: prefs.translationEngine,
            translationLocalModelId: prefs.translationLocalModelId,
            fallbackToLocalOnRefusal: prefs.fallbackToLocalOnRefusal,
          });
          sendOk({
            translated: res.translated,
            choices: res.choices,
            usedEngine: res.usedEngine || s.activeLlmRuntime,
          });
          return;
        }

        case 'games.translateScreen': {
          const imageDataUrl = typeof params.imageDataUrl === 'string' ? params.imageDataUrl : '';
          if (!imageDataUrl) throw new Error('화면 캡처 이미지가 비어 있습니다.');
          const prefs = await loadRpgMakerPrefs();
          const s = options.getSettings();
          const targetLang =
            typeof params.targetLang === 'string' && params.targetLang.trim()
              ? params.targetLang.trim()
              : resolveTranslationTargetLang(prefs.translateTargetLang, s.language);
          const boxes = await translateRpgMakerScreenImage({
            imageDataUrl,
            targetLang,
            settings: s,
            models: options.getModels(),
            translationEngine: prefs.translationEngine,
            translationLocalModelId: prefs.translationLocalModelId,
            translationMmprojModelId: prefs.translationMmprojModelId,
            fallbackToLocalOnRefusal: prefs.fallbackToLocalOnRefusal,
          });
          sendOk({
            boxes,
            usedEngine: s.activeLlmRuntime,
          });
          return;
        }

        // ==================== Media Vault & LibVLC Player ====================

        case 'media.listVault': {
          if (!isNativeAndroidApp()) {
            sendOk({ items: [], vaultPath: 'rona_vault/media' });
            return;
          }
          sendOk(await KoraOnDevice.listMediaVault());
          return;
        }

        case 'media.importZip': {
          if (!isNativeAndroidApp()) {
            throw new Error('ZIP 미디어 가져오기는 Android 앱 환경에서 지원됩니다.');
          }
          const charset = typeof params.charset === 'string' ? params.charset : 'auto';
          const res = await KoraOnDevice.importMediaVaultZip({ charset });
          if (res?.cancelled) {
            sendOk(null);
            return;
          }
          sendOk(res);
          return;
        }

        case 'media.pickFiles': {
          if (!isNativeAndroidApp() && !isDesktopApp()) {
            throw new Error('미디어 파일 가져오기는 Android 또는 PC 데스크톱 앱 환경에서 지원됩니다.');
          }
          const res = await KoraOnDevice.pickMediaVaultFiles({
            multiple: params.multiple !== false,
            title: typeof params.title === 'string' ? params.title : undefined,
          });
          if (res?.cancelled) {
            sendOk(null);
            return;
          }
          sendOk(res);
          return;
        }

        case 'media.deleteItem': {
          const id = typeof params.id === 'string' ? params.id : '';
          if (!id) throw new Error('삭제할 미디어 항목 ID가 필요합니다.');
          if (!isNativeAndroidApp()) {
            sendOk({ ok: false });
            return;
          }
          sendOk(await KoraOnDevice.deleteMediaVaultItem({ id }));
          return;
        }

        case 'media.deleteSourceZip': {
          if (!isNativeAndroidApp()) {
            sendOk({ ok: false, deleted: false, message: 'Android 앱 환경에서만 지원됩니다.' });
            return;
          }
          sendOk(
            await KoraOnDevice.deleteMediaSourceZip({
              sourceZipToken:
                typeof params.sourceZipToken === 'string' ? params.sourceZipToken : undefined,
              sourceZipPath:
                typeof params.sourceZipPath === 'string' ? params.sourceZipPath : undefined,
            })
          );
          return;
        }

        case 'media.getStreamUrl': {
          if (!isNativeAndroidApp()) {
            throw new Error('HTTP Range 미디어 스트리밍은 Android 앱 환경에서 지원됩니다.');
          }
          sendOk(
            await KoraOnDevice.getMediaStreamUrl({
              itemId: String(params.itemId || ''),
              trackIndex: typeof params.trackIndex === 'number' ? params.trackIndex : 0,
              relPath: typeof params.relPath === 'string' ? params.relPath : undefined,
            })
          );
          return;
        }

        case 'media.openPlayer': {
          if (!isNativeAndroidApp()) {
            throw new Error('전용 LibVLC 미디어 플레이어는 Android 앱 환경에서 실행됩니다.');
          }
          sendOk(
            await KoraOnDevice.openMediaPlayer({
              itemId: typeof params.itemId === 'string' ? params.itemId : undefined,
              trackIndex: typeof params.trackIndex === 'number' ? params.trackIndex : undefined,
              playlistId: typeof params.playlistId === 'string' ? params.playlistId : undefined,
              startPositionMs:
                typeof params.startPositionMs === 'number' ? params.startPositionMs : undefined,
              backgroundPlay:
                typeof params.backgroundPlay === 'boolean' ? params.backgroundPlay : undefined,
              koSubtitle:
                typeof params.koSubtitle === 'boolean' ? params.koSubtitle : undefined,
            })
          );
          return;
        }

        case 'media.openExternalPlayer': {
          if (!isNativeAndroidApp()) {
            throw new Error('FileProvider 외부 플레이어 호출은 Android 앱 환경에서 지원됩니다.');
          }
          sendOk(
            await KoraOnDevice.openExternalMediaPlayer({
              itemId: String(params.itemId || ''),
              trackIndex: typeof params.trackIndex === 'number' ? params.trackIndex : 0,
              relPath: typeof params.relPath === 'string' ? params.relPath : undefined,
            })
          );
          return;
        }

        case 'media.getPlaybackState': {
          if (!isNativeAndroidApp()) {
            sendOk({ active: false, backgroundServiceRunning: false });
            return;
          }
          sendOk(await KoraOnDevice.getMediaPlaybackState());
          return;
        }

        case 'media.controlPlayback': {
          if (!isNativeAndroidApp()) {
            sendOk({ active: false, backgroundServiceRunning: false });
            return;
          }
          const action =
            params.action === 'play' ||
            params.action === 'pause' ||
            params.action === 'toggle' ||
            params.action === 'seek_delta' ||
            params.action === 'next' ||
            params.action === 'prev' ||
            params.action === 'stop'
              ? params.action
              : 'toggle';
          sendOk(
            await KoraOnDevice.controlMediaPlayback({
              action,
              deltaMs: typeof params.deltaMs === 'number' ? params.deltaMs : undefined,
            })
          );
          return;
        }

        case 'media.getPlaylists': {
          if (!isNativeAndroidApp()) {
            const webPl = (await ronaStorageGet(options.packId, '__media_playlists_v1', 'shared')) as unknown;
            sendOk(Array.isArray(webPl) ? webPl : []);
            return;
          }
          const res = await KoraOnDevice.getMediaPlaylists();
          sendOk(Array.isArray(res?.playlists) ? res.playlists : []);
          return;
        }

        case 'media.savePlaylists': {
          const playlists = Array.isArray(params.playlists)
            ? (params.playlists as Array<Record<string, unknown>>)
            : [];
          if (!isNativeAndroidApp()) {
            await ronaStorageSet(options.packId, '__media_playlists_v1', playlists, 'shared');
            sendOk(playlists);
            return;
          }
          const res = await KoraOnDevice.saveMediaPlaylists({ playlists });
          sendOk(Array.isArray(res?.playlists) ? res.playlists : playlists);
          return;
        }

        case 'media.getSettings': {
          const webFallbackSettings = {
            koSubtitleEnabled: false,
            sourceLanguage: 'auto',
            lookAheadSec: 12,
            translationEngine: 'translategemma',
            translationContextSize: 768,
            translateGemmaModelPath: '',
            uncensoredGgufModelPath: '',
            remoteApiBaseUrl: '',
            remoteApiKey: '',
            remoteApiModel: '',
            doubleTapSeekSec: 10,
            longPressSpeed: 2.0,
            seekSensitivity: 1.0,
            verticalSensitivity: 1.0,
            subtitleFontSizeSp: 18,
            subtitleBottomMarginDp: 48,
            backgroundPlayForAudio: true,
            backgroundPlayForVideo: false,
            autoRestoreMainLlmOnExit: false,
          };
          if (!isNativeAndroidApp()) {
            const isolated = (await ronaStorageGet(
              HOST_PRIVATE_MEDIA_SETTINGS_PACK,
              HOST_PRIVATE_MEDIA_SETTINGS_KEY,
              'app'
            )) as Record<string, unknown> | null;
            const legacyShared = isolated
              ? null
              : ((await ronaStorageGet(options.packId, '__media_settings_v1', 'shared')) as Record<string, unknown> | null);
            if (!isolated && legacyShared) {
              await ronaStorageSet(
                HOST_PRIVATE_MEDIA_SETTINGS_PACK,
                HOST_PRIVATE_MEDIA_SETTINGS_KEY,
                legacyShared,
                'app'
              ).catch(() => undefined);
              await ronaStorageRemove(options.packId, '__media_settings_v1', 'shared').catch(() => undefined);
            }
            sendOk({ ...webFallbackSettings, ...(isolated || legacyShared) });
            return;
          }
          sendOk(await KoraOnDevice.getMediaSettings());
          return;
        }

        case 'media.saveSettings': {
          const patch =
            params.patch && typeof params.patch === 'object'
              ? (params.patch as Record<string, unknown>)
              : {};
          if (!isNativeAndroidApp()) {
            const prev = (await ronaStorageGet(
              HOST_PRIVATE_MEDIA_SETTINGS_PACK,
              HOST_PRIVATE_MEDIA_SETTINGS_KEY,
              'app'
            )) as Record<string, unknown> | null;
            const merged = { ...prev, ...patch };
            await ronaStorageSet(
              HOST_PRIVATE_MEDIA_SETTINGS_PACK,
              HOST_PRIVATE_MEDIA_SETTINGS_KEY,
              merged,
              'app'
            );
            sendOk(merged);
            return;
          }
          sendOk(await KoraOnDevice.saveMediaSettings({ patch }));
          return;
        }

        case 'media.getSubtitleStatus': {
          if (!isNativeAndroidApp()) {
            sendOk({
              asrReady: false,
              asrModelDir: 'rona_vault/asr_models/sensevoice-small',
              asrModelName: 'SenseVoice-small (int8)',
              translateGemmaReady: false,
              translateGemmaCandidates: [],
              ggufCandidates: [],
              aiCoreAvailable: false,
            });
            return;
          }
          sendOk(await KoraOnDevice.getMediaSubtitleStatus());
          return;
        }

        case 'media.downloadAsrModel': {
          if (!isNativeAndroidApp()) {
            throw new Error('SenseVoice-small 온디바이스 모델 다운로드는 Android 앱 환경에서 지원됩니다.');
          }
          const controller = new AbortController();
          activeControllers.set(req.requestId, { controller, label: 'SenseVoice-small 다운로드 중…' });
          updateActivity();
          let listenerHandle: { remove: () => Promise<void> } | null = null;
          const onAbort = () => {
            void KoraOnDevice.cancelMediaAsrModelDownload().catch(() => undefined);
          };
          controller.signal.addEventListener('abort', onAbort, { once: true });
          try {
            if (typeof KoraOnDevice.addListener === 'function') {
              listenerHandle = await KoraOnDevice.addListener('mediaAsrDownloadProgress', (ev) => {
                postToIframe({
                  __ronaStreamChunk: true,
                  requestId: req.requestId,
                  chunk: ev,
                });
              });
            }
            const status = await KoraOnDevice.downloadMediaAsrModel();
            if (controller.signal.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            sendOk(status);
          } finally {
            controller.signal.removeEventListener('abort', onAbort);
            if (listenerHandle) {
              await listenerHandle.remove().catch(() => undefined);
            }
            activeControllers.delete(req.requestId);
            updateActivity();
          }
          return;
        }

        case 'media.clearSubtitleCache': {
          if (!isNativeAndroidApp()) {
            sendOk({ ok: false, deletedCount: 0 });
            return;
          }
          sendOk(
            await KoraOnDevice.clearMediaSubtitleCache({
              itemId: String(params.itemId || ''),
              trackIndex: typeof params.trackIndex === 'number' ? params.trackIndex : undefined,
            })
          );
          return;
        }

        case 'media.startSubtitleBatchTranslate': {
          if (!isNativeAndroidApp()) {
            throw new Error('폴더 자막 사전 번역은 Android 앱 환경에서 지원됩니다.');
          }
          sendOk(
            await KoraOnDevice.startMediaSubtitleBatchTranslate({
              itemId: String(params.itemId || ''),
              folderPrefix: typeof params.folderPrefix === 'string' ? params.folderPrefix : '',
              forceRetranslate: Boolean(params.forceRetranslate),
            })
          );
          return;
        }

        case 'media.getSubtitleBatchStatus': {
          if (!isNativeAndroidApp()) {
            sendOk({
              active: false,
              cancelled: false,
              done: false,
              error: '',
              itemId: '',
              folderPrefix: '',
              phase: '',
              engine: '',
              currentFileName: '',
              currentRelPath: '',
              totalTracks: 0,
              completedTracks: 0,
              failedTracks: 0,
              skippedAlreadyKorean: 0,
              skippedNoSubtitle: 0,
              currentTrackDoneCues: 0,
              currentTrackTotalCues: 0,
              percent: 0,
            });
            return;
          }
          sendOk(await KoraOnDevice.getMediaSubtitleBatchStatus());
          return;
        }

        case 'media.cancelSubtitleBatchTranslate': {
          if (!isNativeAndroidApp()) {
            sendOk({ ok: false, active: false, cancelled: true });
            return;
          }
          sendOk(await KoraOnDevice.cancelMediaSubtitleBatchTranslate());
          return;
        }

        case 'media.readTextFile': {
          if (!isNativeAndroidApp()) {
            throw new Error('앱 내 문서 읽기는 Android 앱 환경에서 지원됩니다.');
          }
          sendOk(
            await KoraOnDevice.readMediaVaultTextFile({
              itemId: String(params.itemId || ''),
              relPath: String(params.relPath || ''),
              charset: typeof params.charset === 'string' ? params.charset : 'auto',
              maxBytes: typeof params.maxBytes === 'number' ? params.maxBytes : undefined,
            })
          );
          return;
        }

        case 'media.getPdfInfo': {
          if (!isNativeAndroidApp()) {
            throw new Error('PDF 뷰어는 Android 앱 환경에서 지원됩니다.');
          }
          sendOk(
            await KoraOnDevice.getMediaPdfInfo({
              itemId: String(params.itemId || ''),
              relPath: String(params.relPath || ''),
            })
          );
          return;
        }

        case 'media.renderPdfPage': {
          if (!isNativeAndroidApp()) {
            throw new Error('PDF 뷰어는 Android 앱 환경에서 지원됩니다.');
          }
          sendOk(
            await KoraOnDevice.renderMediaPdfPage({
              itemId: String(params.itemId || ''),
              relPath: String(params.relPath || ''),
              pageIndex: typeof params.pageIndex === 'number' ? params.pageIndex : 0,
              maxWidth: typeof params.maxWidth === 'number' ? params.maxWidth : 1440,
            })
          );
          return;
        }

        case 'media.extractNestedZip': {
          if (!isNativeAndroidApp()) {
            throw new Error('중첩 압축 해제는 Android 앱 환경에서 지원됩니다.');
          }
          sendOk(
            await KoraOnDevice.extractNestedMediaZip({
              itemId: String(params.itemId || ''),
              relPath: String(params.relPath || ''),
              charset: typeof params.charset === 'string' ? params.charset : 'auto',
              deleteAfterExtract: Boolean(params.deleteAfterExtract),
            })
          );
          return;
        }

        case 'media.getEmbeddingStatus': {
          assertSlotModuleInstalled('media-player', '미디어');
          if (!isNativeAndroidApp()) {
            sendOk({
              available: false,
              loaded: false,
              loadedModel: '',
              backend: '',
              precision: 'float32',
              allowedPrecisions: ['bfloat16', 'float32'],
              float16Forbidden: true,
              models: [],
            });
            return;
          }
          sendOk(await KoraOnDevice.getEmbeddingGemmaStatus());
          return;
        }

        case 'media.searchScenes': {
          assertSlotModuleInstalled('media-player', '미디어');
          if (!isNativeAndroidApp()) {
            sendOk({
              hits: [],
              usedEmbedding: false,
              message: '장면 찾기는 Android 앱에서 사용할 수 있습니다.',
            });
            return;
          }
          const itemId = typeof params.itemId === 'string' ? params.itemId.trim() : '';
          const trackIndex =
            typeof params.trackIndex === 'number' && Number.isFinite(params.trackIndex)
              ? Math.floor(params.trackIndex)
              : 0;
          const query = typeof params.query === 'string' ? params.query.trim() : '';
          const topK =
            typeof params.topK === 'number' && params.topK > 0
              ? Math.min(30, Math.floor(params.topK))
              : 12;
          const res = await KoraOnDevice.searchMediaScenesWithEmbeddingGemma({
            itemId,
            trackIndex,
            query,
            topK,
            precision: 'auto',
          });
          sendOk({
            hits: res.hits || [],
            usedEmbedding: Boolean(res.usedEmbedding),
            precision: res.precision,
            message: res.message,
          });
          return;
        }

        // ==================== Audio ====================

        case 'audio.listVoices': {
          const locale = typeof params.locale === 'string' ? params.locale : undefined;
          const s = options.getSettings();
          if (isNativeAndroidApp() && isMlKitFeatureUsable('text_to_speech', s)) {
            const voices = await listMlKitTtsVoices(locale);
            sendOk(voices);
            return;
          }
          const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
          const voices = synth
            ? synth.getVoices().map((v) => ({
                voiceId: v.voiceURI || v.name,
                displayName: v.name,
                locale: v.lang,
              }))
            : [];
          sendOk(voices);
          return;
        }

        case 'audio.speak': {
          const text = typeof params.text === 'string' ? params.text : '';
          if (!text.trim()) {
            sendOk(null);
            return;
          }
          const s = options.getSettings();
          if (isNativeAndroidApp() && isMlKitFeatureUsable('text_to_speech', s)) {
            await speakWithMlKitTts({
              itemId: `rona-ext-${options.packId}`,
              text,
              settings: s,
              models: options.getModels(),
              locale: typeof params.locale === 'string' ? params.locale : undefined,
              voiceName: typeof params.voiceId === 'string' ? params.voiceId : undefined,
              speechRate: typeof params.rate === 'number' ? params.rate : undefined,
              pitch: typeof params.pitch === 'number' ? params.pitch : undefined,
            });
            sendOk(null);
            return;
          }
          const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
          if (synth && typeof SpeechSynthesisUtterance !== 'undefined') {
            await new Promise<void>((resolve) => {
              synth.cancel();
              const utt = new SpeechSynthesisUtterance(text);
              if (typeof params.locale === 'string') utt.lang = params.locale;
              if (typeof params.rate === 'number') utt.rate = params.rate;
              if (typeof params.pitch === 'number') utt.pitch = params.pitch;
              if (typeof params.voiceId === 'string') {
                const match = synth
                  .getVoices()
                  .find((v) => v.voiceURI === params.voiceId || v.name === params.voiceId);
                if (match) utt.voice = match;
              }
              utt.onend = () => resolve();
              utt.onerror = () => resolve();
              synth.speak(utt);
            });
          }
          sendOk(null);
          return;
        }

        case 'audio.stopSpeaking': {
          await stopMlKitTts().catch(() => undefined);
          if (typeof window !== 'undefined' && window.speechSynthesis) {
            window.speechSynthesis.cancel();
          }
          sendOk(null);
          return;
        }

        case 'audio.listen': {
          const locale = typeof params.locale === 'string' ? params.locale : 'ko-KR';
          const s = options.getSettings();
          const controller = new AbortController();
          activeControllers.set(req.requestId, { controller, label: '음성 인식 중…' });
          updateActivity();
          try {
            if (isNativeAndroidApp() && isMlKitFeatureUsable('speech_recognition', s)) {
              const transcript = await new Promise<string>((resolve, reject) => {
                let latest = '';
                const onAbort = () => {
                  void stopMlKitStt();
                  reject(new DOMException('Aborted', 'AbortError'));
                };
                controller.signal.addEventListener('abort', onAbort, { once: true });
                void startMlKitStt({
                  settings: s,
                  models: options.getModels(),
                  locale,
                  onPartial: (t) => {
                    latest = t;
                  },
                  onFinal: (t) => {
                    latest = t;
                  },
                  onCompleted: () => {
                    controller.signal.removeEventListener('abort', onAbort);
                    resolve(latest);
                  },
                  onError: (msg) => {
                    controller.signal.removeEventListener('abort', onAbort);
                    reject(new Error(msg));
                  },
                }).catch((e) => {
                  controller.signal.removeEventListener('abort', onAbort);
                  reject(e);
                });
              });
              sendOk({ text: transcript });
              return;
            }

            const w = window as unknown as {
              SpeechRecognition?: new () => {
                lang: string;
                interimResults: boolean;
                onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
                onerror: ((e: { error?: string }) => void) | null;
                onend: (() => void) | null;
                start: () => void;
                stop: () => void;
              };
              webkitSpeechRecognition?: new () => {
                lang: string;
                interimResults: boolean;
                onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
                onerror: ((e: { error?: string }) => void) | null;
                onend: (() => void) | null;
                start: () => void;
                stop: () => void;
              };
            };
            const RecCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
            if (!RecCtor) {
              throw new Error('이 환경에서 음성 인식을 사용할 수 없습니다.');
            }
            const transcript = await new Promise<string>((resolve, reject) => {
              const rec = new RecCtor();
              rec.lang = locale;
              rec.interimResults = false;
              let settled = false;
              const onAbort = () => {
                if (settled) return;
                settled = true;
                try {
                  rec.stop();
                } catch {
                  // Ignore
                }
                reject(new DOMException('Aborted', 'AbortError'));
              };
              controller.signal.addEventListener('abort', onAbort, { once: true });
              rec.onresult = (ev) => {
                if (settled) return;
                settled = true;
                controller.signal.removeEventListener('abort', onAbort);
                const text = ev.results?.[0]?.[0]?.transcript || '';
                resolve(text);
              };
              rec.onerror = (ev) => {
                if (settled) return;
                settled = true;
                controller.signal.removeEventListener('abort', onAbort);
                reject(new Error(ev.error || 'Speech recognition failed'));
              };
              rec.onend = () => {
                if (!settled) {
                  settled = true;
                  controller.signal.removeEventListener('abort', onAbort);
                  resolve('');
                }
              };
              rec.start();
            });
            sendOk({ text: transcript });
          } finally {
            activeControllers.delete(req.requestId);
            updateActivity();
          }
          return;
        }

        // ==================== Storage, UI, Bus, IPC, Registry ====================

        case 'storage.get': {
          const scope = params.scope === 'shared' ? 'shared' : 'app';
          const key = typeof params.key === 'string' ? params.key : '';
          sendOk(await ronaStorageGet(options.packId, key, scope));
          return;
        }
        case 'storage.set': {
          const scope = params.scope === 'shared' ? 'shared' : 'app';
          const key = typeof params.key === 'string' ? params.key : '';
          await ronaStorageSet(options.packId, key, params.value ?? null, scope);
          if (scope === 'app' && key.startsWith('companion:') && typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('kora:companion-storage-changed', {
                detail: { packId: options.packId, key },
              })
            );
          }
          sendOk(null);
          return;
        }
        case 'storage.remove': {
          const scope = params.scope === 'shared' ? 'shared' : 'app';
          const key = typeof params.key === 'string' ? params.key : '';
          await ronaStorageRemove(options.packId, key, scope);
          if (scope === 'app' && key.startsWith('companion:') && typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('kora:companion-storage-changed', {
                detail: { packId: options.packId, key },
              })
            );
          }
          sendOk(null);
          return;
        }
        case 'storage.keys': {
          const scope = params.scope === 'shared' ? 'shared' : 'app';
          sendOk(await ronaStorageKeys(options.packId, scope));
          return;
        }
        case 'storage.queryPrefix': {
          const scope = params.scope === 'shared' ? 'shared' : 'app';
          const prefix = typeof params.prefix === 'string' ? params.prefix : '';
          const limit = typeof params.limit === 'number' ? params.limit : undefined;
          const offset = typeof params.offset === 'number' ? params.offset : undefined;
          sendOk(await ronaStorageQueryPrefix(options.packId, prefix, { limit, offset, scope }));
          return;
        }
        case 'storage.getBlob': {
          const scope = params.scope === 'shared' ? 'shared' : 'app';
          const key = typeof params.key === 'string' ? params.key : '';
          const binRec = await ronaStorageGetBlobBinary(options.packId, key, scope);
          if (!binRec) {
            sendOk(null);
            return;
          }
          const transferCopy = binRec.buffer.slice(0);
          postToIframe(
            {
              __ronaRpcRes: true,
              requestId: req.requestId,
              ok: true,
              result: {
                __ronaBlobBuffer: transferCopy,
                mimeType: binRec.mimeType,
              },
            },
            [transferCopy]
          );
          return;
        }
        case 'storage.setBlob': {
          const scope = params.scope === 'shared' ? 'shared' : 'app';
          const key = typeof params.key === 'string' ? params.key : '';
          const rawData: ArrayBuffer | Uint8Array | Blob | string =
            params.dataBuffer instanceof ArrayBuffer
              ? params.dataBuffer
              : ArrayBuffer.isView(params.dataBuffer)
                ? new Uint8Array(
                    params.dataBuffer.buffer,
                    params.dataBuffer.byteOffset,
                    params.dataBuffer.byteLength
                  )
                : typeof Blob !== 'undefined' && params.dataBuffer instanceof Blob
                  ? params.dataBuffer
                  : typeof params.dataBase64 === 'string'
                    ? params.dataBase64
                    : '';
          const mimeType = typeof params.mimeType === 'string' ? params.mimeType : 'application/octet-stream';
          await ronaStorageSetBlob(options.packId, key, rawData, mimeType, scope);
          if (scope === 'app' && key.startsWith('companion:') && typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('kora:companion-storage-changed', {
                detail: { packId: options.packId, key },
              })
            );
          }
          sendOk(null);
          return;
        }

        case 'ui.toast': {
          const message = typeof params.message === 'string' ? params.message : '';
          if (message) {
            options.onToast?.(message, {
              tone:
                params.tone === 'success' || params.tone === 'warning' || params.tone === 'error'
                  ? params.tone
                  : 'info',
              durationMs: typeof params.durationMs === 'number' ? params.durationMs : undefined,
            });
          }
          sendOk(null);
          return;
        }

        case 'ui.navigate': {
          const target = typeof params.target === 'string' ? (params.target as RonaNavigationTarget) : null;
          if (target) options.onNavigate?.(target);
          sendOk(null);
          return;
        }

        case 'ui.openMiniApp': {
          const extId = typeof params.extensionId === 'string' ? params.extensionId : '';
          if (!extId) {
            sendOk(false);
            return;
          }
          setPendingMiniAppLaunchPayload(extId, params.launchPayload);
          const opened = options.onOpenMiniApp ? options.onOpenMiniApp(extId) : false;
          sendOk(opened);
          return;
        }

        case 'ui.useBuiltinFallback': {
          options.onUseBuiltinFallback?.();
          sendOk(null);
          return;
        }

        case 'bus.emit': {
          const topic = typeof params.topic === 'string' ? params.topic : '';
          if (topic) emitBus(options.packId, topic, params.payload);
          sendOk(null);
          return;
        }

        case 'ipc.call': {
          const targetExtensionId =
            typeof params.targetExtensionId === 'string' ? params.targetExtensionId : '';
          const method = typeof params.method === 'string' ? params.method : '';
          const timeoutMs = typeof params.timeoutMs === 'number' ? params.timeoutMs : 15000;
          const res = await callIpc(options.packId, targetExtensionId, method, params.params, timeoutMs);
          sendOk(res);
          return;
        }

        case 'registry.registerProvider': {
          const svc = params as unknown as Omit<RonaServiceDescriptor, 'extensionId'>;
          if (!svc?.id || !svc?.capability || !svc?.name) {
            throw new Error('registry.registerProvider requires id, capability, and name.');
          }
          registerServiceProvider(options.packId, svc);
          sendOk(null);
          return;
        }

        case 'registry.unregisterProvider': {
          const id = typeof params.id === 'string' ? params.id : '';
          if (id) unregisterServiceProvider(options.packId, id);
          sendOk(null);
          return;
        }

        case 'registry.listProviders': {
          const cap = typeof params.capability === 'string' && params.capability ? params.capability : undefined;
          sendOk(listServiceProviders(cap));
          return;
        }

        case 'registry.invokeProvider': {
          const providerId = typeof params.providerId === 'string' ? params.providerId : '';
          const timeoutMs = typeof params.timeoutMs === 'number' ? params.timeoutMs : 15000;
          const res = await invokeServiceProvider(options.packId, providerId, params.params, timeoutMs);
          sendOk(res);
          return;
        }

        default: {
          if (
            req.method.startsWith('voice.') ||
            req.method.startsWith('aicore.') ||
            req.method.startsWith('agents.') ||
            req.method.startsWith('webui.') ||
            req.method.startsWith('tags.') ||
            req.method.startsWith('workshop.') ||
            req.method.startsWith('modelHub.') ||
            req.method.startsWith('gallery.') ||
            req.method.startsWith('groupChat.') ||
            req.method.startsWith('memoryDocs.') ||
            req.method.startsWith('presets.') ||
            req.method.startsWith('deviceSync.')
          ) {
            if (req.method === 'voice.stopSpeak' && voiceControllerIds.size > 0) {
              for (const vid of Array.from(voiceControllerIds)) {
                activeControllers.get(vid)?.controller.abort();
                activeControllers.delete(vid);
                voiceControllerIds.delete(vid);
              }
              updateActivity();
            }
            const voiceController = VOICE_ABORTABLE_METHODS.has(req.method)
              ? new AbortController()
              : null;
            if (voiceController) {
              activeControllers.set(req.requestId, {
                controller: voiceController,
                label: '보이스 작업 진행 중…',
              });
              voiceControllerIds.add(req.requestId);
              updateActivity();
            }
            try {
              const domainRes = await handleDomainExtensionRpc(req.method, params, {
                getSettings: options.getSettings,
                getModels: options.getModels,
                getCharacters: options.getCharacters,
                getPresets: options.getPresets,
                getActivePresetId: options.getActivePresetId,
                onSelectPreset: options.onSelectPreset,
                onAddPreset: options.onAddPreset,
                onUpdatePreset: options.onUpdatePreset,
                onDeletePreset: options.onDeletePreset,
                getGroupSessions: options.getGroupSessions,
                onSaveGroupSession: options.onSaveGroupSession,
                onDeleteGroupSession: options.onDeleteGroupSession,
                getWorldviews: options.getWorldviews,
                onSaveWorldview: options.onSaveWorldview,
                onDeleteWorldview: options.onDeleteWorldview,
                getLtmMemories: options.getLtmMemories,
                onUpsertLtmMemories: options.onUpsertLtmMemories,
                onDeleteLtmMemories: options.onDeleteLtmMemories,
                getLtmSettings: options.getLtmSettings,
                onUpdateLtmSettings: options.onUpdateLtmSettings,
                getModelHubLaunchContext: options.getModelHubLaunchContext,
                onUpdateSettings: options.onUpdateSettings,
                onAddCharacter: options.onAddCharacter,
                onUpdateCharacter: options.onUpdateCharacter,
                onDeleteCharacter: options.onDeleteCharacter,
                onAddModel: options.onAddModel,
                onDeleteModel: options.onDeleteModel,
                onNavigate: options.onNavigate,
                onOpenMiniApp: options.onOpenMiniApp,
                ...(voiceController ? { signal: voiceController.signal } : {}),
              });
              if (domainRes.handled) {
                if (
                  req.method.startsWith('voice.') &&
                  domainRes.result &&
                  typeof domainRes.result === 'object'
                ) {
                  const voiceObj = domainRes.result as Record<string, unknown>;
                  if (typeof voiceObj.audioDataUrl === 'string' && voiceObj.audioDataUrl.startsWith('data:audio/')) {
                    const decoded = decodeDataUrlToTransferBuffer(voiceObj.audioDataUrl);
                    if (decoded) {
                      const transferPayload: Record<string, unknown> = { ...voiceObj };
                      delete transferPayload.audioDataUrl;
                      transferPayload.__ronaAudioBuffer = decoded.buffer;
                      transferPayload.__ronaAudioMime = decoded.mime;
                      transferPayload.__ronaAudioField = 'audioDataUrl';
                      postToIframe(
                        { __ronaRpcRes: true, requestId: req.requestId, ok: true, result: transferPayload },
                        [decoded.buffer]
                      );
                      return;
                    }
                  } else if (typeof voiceObj.audioBase64 === 'string' && voiceObj.audioBase64.length > 65536) {
                    const buf = decodeBase64ToArrayBuffer(voiceObj.audioBase64);
                    if (buf) {
                      const transferPayload: Record<string, unknown> = { ...voiceObj };
                      delete transferPayload.audioBase64;
                      transferPayload.__ronaAudioBuffer = buf;
                      transferPayload.__ronaAudioMime =
                        typeof voiceObj.mimeType === 'string' ? voiceObj.mimeType : 'audio/wav';
                      transferPayload.__ronaAudioField = 'audioBase64';
                      postToIframe(
                        { __ronaRpcRes: true, requestId: req.requestId, ok: true, result: transferPayload },
                        [buf]
                      );
                      return;
                    }
                  }
                }
                sendOk(domainRes.result);
                return;
              }
            } finally {
              if (voiceController) {
                activeControllers.delete(req.requestId);
                voiceControllerIds.delete(req.requestId);
                updateActivity();
              }
            }
          }
          throw new Error(`Unsupported RONA SDK method: ${req.method}`);
        }
      }
    } catch (err) {
      sendErr(err);
    }
  };

  return {
    handleMessage: (event: MessageEvent) => {
      if (disposed) return;
      const expectedWin = options.getIframeWindow();
      if (!expectedWin || event.source !== expectedWin) return;
      const data = event.data as Record<string, unknown> | undefined;
      if (!data || typeof data !== 'object') return;

      if (data.__ronaModuleRuntimeError === true && typeof data.message === 'string') {
        options.onModuleRuntimeError?.(data.message);
        return;
      }

      if (data.__ronaAbort === true) {
        const reqId = typeof data.requestId === 'string' ? data.requestId : '';
        if (reqId && activeControllers.has(reqId)) {
          voiceControllerIds.delete(reqId);
          activeControllers.get(reqId)?.controller.abort();
          activeControllers.delete(reqId);
        } else if (reqId && hostBridgeImageJob?.active && hostBridgeImageJob.requestId === reqId) {
          cancelHostBridgeImageGeneration(options.packId);
        } else if (!reqId) {
          voiceControllerIds.clear();
          for (const entry of activeControllers.values()) entry.controller.abort();
          activeControllers.clear();
          cancelHostBridgeImageGeneration(options.packId);
        }
        updateActivity();
        return;
      }

      if (data.__ronaBackRes === true && typeof data.requestId === 'string') {
        const pending = pendingBackReqs.get(data.requestId);
        if (pending) {
          window.clearTimeout(pending.timer);
          pendingBackReqs.delete(data.requestId);
          pending.resolve(Boolean(data.handled));
        }
        return;
      }

      if (data.__ronaIpcReply === true && typeof data.callId === 'string') {
        resolvePendingIpcReply(
          data.callId,
          Boolean(data.ok),
          data.result,
          typeof data.error === 'string' ? data.error : undefined
        );
        return;
      }

      if (
        data.__ronaAssetReq === true &&
        typeof data.requestId === 'string' &&
        typeof data.path === 'string'
      ) {
        void handleAssetRequest(data as unknown as RonaWireAssetReq);
        return;
      }

      if (
        data.__ronaRpc === true &&
        typeof data.requestId === 'string' &&
        typeof data.method === 'string'
      ) {
        void executeRpc(data as unknown as RonaWireRpcRequest);
      }
    },
    notifyThemeChanged: (
      theme: 'light' | 'dark',
      palette?: 'arona' | 'plana',
      glassOpts?: { glassMode?: 'crystal' | 'balanced' | 'solid'; liquidGlass?: 'on' | 'off' }
    ) => {
      postToIframe({
        __ronaEvent: true,
        kind: 'theme',
        payload: theme,
        palette,
        ...(glassOpts?.glassMode ? { glassMode: glassOpts.glassMode } : {}),
        ...(glassOpts?.liquidGlass ? { liquidGlass: glassOpts.liquidGlass } : {}),
      });
    },
    notifyNetworkPolicyChanged: (allowAllOrigins: boolean, allowedOrigins: string[]) => {
      postToIframe({
        __ronaEvent: true,
        kind: 'network_policy',
        payload: { allowAllOrigins, allowedOrigins },
      });
    },
    syncManifestProviders,
    emitGameEvent: (payload: unknown) => {
      postToIframe({
        __ronaEvent: true,
        kind: 'bus',
        topic: 'games.event',
        senderId: 'host',
        payload,
      });
    },
    handleBack: (timeoutMs = 120) => {
      if (disposed || !options.getIframeWindow()) {
        return Promise.resolve(false);
      }
      const requestId = `back-${Date.now()}-${++backSeq}`;
      return new Promise<boolean>((resolve) => {
        const timer = window.setTimeout(() => {
          pendingBackReqs.delete(requestId);
          resolve(false);
        }, Math.max(30, timeoutMs));
        pendingBackReqs.set(requestId, { resolve, timer });
        postToIframe({ __ronaBackReq: true, requestId });
      });
    },
    abortAll: () => {
      voiceControllerIds.clear();
      cancelSdStudioGeneration();
      cancelHostBridgeImageGeneration(options.packId);
      for (const entry of activeControllers.values()) {
        entry.controller.abort();
      }
      activeControllers.clear();
      updateActivity();
    },
    dispose: () => {
      // Detach iframe bridge without aborting host-global detached image generations.
      disposed = true;
      unsubscribeImageGen();
      voiceControllerIds.clear();
      for (const entry of activeControllers.values()) {
        entry.controller.abort();
      }
      activeControllers.clear();
      for (const pending of pendingBackReqs.values()) {
        window.clearTimeout(pending.timer);
        pending.resolve(false);
      }
      pendingBackReqs.clear();
      unregisterIpc();
      unsubscribeWildcardBus();
      unregisterExtensionEndpoints(options.packId);
    },
  };
}
