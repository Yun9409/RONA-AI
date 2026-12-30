import {
  DEFAULT_KOREAN_VOICE_ROUTING,
} from '@rona/core-ai';
import { DEFAULT_MLKIT_GENAI_SETTINGS } from '../data/defaults';
import {
  clearKoreanTagBaseDictionary,
  deleteUserCustomTag,
  exportActiveKoreanTagCsv,
  getKoreanTagDictionaryStatus,
  importKoreanTagDictionaryCsv,
  listUserCustomTags,
  loadActiveKoreanTagDictionaryAsync,
  searchKoreanTagsWithFilters,
  upsertUserCustomTag,
} from '../data/koreanTagCsv';
import type {
  CharacterCard,
  CharacterVoiceProfile,
  EngineSettings,
  GroupWorldview,
  KoraCustomAgent,
  KoraCustomSkill,
  LocalModel,
  MlKitAgentToolId,
  MlKitGenAiFeatureId,
  MlKitGenAiSettings,
  MlKitRewriteTone,
  RisuPreset,
  VoiceRoutingConfig,
} from '../types/studio';
import {
  ensureIndependentImageDataUrl,
  loadSingleCharAssetsFromIdb,
  sanitizeExpressionMap,
  saveCharExpressionImagesToIdb,
  updateCharAvatarInIdb,
} from '../utils/assetStore';
import {
  exportCharacterCardCharx,
  exportCharacterCardJson,
  exportCharacterCardPng,
} from '../utils/cardExport';
import { parseCharacterFile } from '../utils/fileParsers';
import { downloadBlobCrossPlatform } from '../utils/nativeFileDownload';
import { applyPresetSampling, extractJsonFromLlm } from '../utils/presetUtils';
import { KOREAN_NATURAL_PROSE_GUIDELINE } from '../utils/koreanProseGuidelines';
import {
  buildCopilotSystemPrompt,
  buildCopilotUserPrompt,
  detectCopilotResponseIssue,
  detectProposalConflicts,
  mergeCopilotProposal,
  parseCopilotResponseSafe,
  type CopilotMessage,
  type WorkshopCopilotProposal,
} from '../utils/workshopCopilot';
import { getUnifiedRagEngine, syncUnifiedRagIndex } from '../utils/unifiedRagEngine';
import { loadTokensFromDevice, saveTokensToDevice } from '../utils/tokenVault';
import {
  composeAgentSystemPrompt,
  hydrateAgentHubFromIdb,
  loadActiveChatAgentId,
  loadActiveWorkshopAgentId,
  loadCustomAgents,
  loadCustomSkills,
  parseSkillMarkdown,
  resolveEffectiveSettingsForCustomAgent,
  saveActiveChatAgentId,
  saveActiveWorkshopAgentId,
  saveCustomAgents,
  saveCustomSkills,
} from '../utils/agentHubStore';
import {
  base64ToArrayBuffer,
  clearVoiceBankDeletion,
  conditionAudioArrayBuffer,
  deleteLocalVoiceBlob,
  findMatchingServerVoiceTombstone,
  getLocalVoiceBlob,
  listLocalVoiceBlobs,
  reconcileVoiceBankWithPcServer,
  recordVoiceBankDeletion,
  registerConditionedVoice,
  renameLocalVoiceBlob,
  saveLocalVoiceBlob,
  syncLocalVoiceBlobToPcServer,
  type ConditionedReferenceAudio,
} from '../utils/elevenLabsAudioConditioner';
import { fetchElevenLabsAccountVoices } from '../utils/elevenLabsVoicesClient';
import {
  fetchElevenLabsModels,
  normalizeElevenLabsModelIdV4,
} from '../utils/elevenLabsV4';
import {
  deleteGalleryItemsCompletely,
  loadFullGalleryImageById,
  loadGalleryImagesFromIdb,
  resolveFullGalleryItem,
  saveGalleryImageToIdb,
  syncUnifiedGalleryFromNative,
} from '../utils/imageGalleryIdb';
import { normalizeUrl, sendLocalLlmChat } from '../utils/localBackends';
import {
  cancelMlKitFeatureDownload,
  checkMlKitFeatureReadyOrExplain,
  clearMlKitFeatureDownloadError,
  cosineSimilarity,
  describeImageWithMlKit,
  downloadMlKitFeature,
  embedWithMlKit,
  formatMlKitError,
  getMlKitCapabilitiesSnapshot,
  getMlKitDownloadStates,
  getMlKitTtsState,
  listMlKitTtsVoices,
  MLKIT_AGENT_TOOLS,
  proofreadWithMlKit,
  refreshMlKitCapabilities,
  releaseMlKitFeature,
  rewriteWithMlKit,
  runMlKitAgentWithTools,
  speakWithMlKitTts,
  startMlKitSpeechTranslation,
  startMlKitStt,
  stopMlKitSpeechTranslation,
  stopMlKitStt,
  stopMlKitTts,
  summarizeWithMlKit,
  type MlKitRegisteredTool,
} from '../utils/mlKitGenAiService';
import {
  cancelPcAudioInstall,
  deletePcVoiceBankEntry,
  designVoiceViaPcServer,
  renamePcVoiceBankEntry,
  fetchPcAudioCatalog,
  synthesizeCustomVoiceViaPcServer,
  fetchPcAudioInstallStatus,
  fetchPcAudioStatus,
  fetchPcVoiceBank,
  fetchPcVoiceBankAudioBase64,
  getPcVoiceBankAudioUrl,
  openPcVoicesFolder,
  pullElevenLabsVoiceToPcServer,
  startPcAudioInstall,
  uninstallPcAudioArtifact,
} from '../utils/mobileNodeClient';
import { getDesktopBridge, isDesktopApp } from '../utils/desktopBridgeAdapter';
import {
  handleDomainV15ExtensionRpc,
  type DomainRpcV15Deps,
} from './ronaDomainRpcV15Handlers';
import {
  CURATED_ONDEVICE_PACKAGES,
  fetchHuggingFaceRepoFiles,
  formatHubBytesLabel,
  searchHuggingFaceModelsPage,
  type HubDownloadItem,
  type HuggingFaceSearchFilter,
  type HuggingFaceSortOption,
  type ModelHubLaunchContext,
} from '../utils/modelHubAndComfy';
import {
  cancelActiveHubDownload,
  enqueueOrStartHubDownload,
  getHubDownloadManagerSnapshot,
  removeQueuedHubDownload,
} from '../utils/modelHubDownloader';
import { setPendingMiniAppLaunchPayload } from './ronaEventBus';
import {
  cancelQwen3TtsDownload,
  cancelSherpaVoiceDownload,
  cancelZonosVoiceDownload,
  deleteNativeVoiceModel,
  deleteQwen3TtsModel,
  designOnDeviceQwen3Voice,
  downloadQwen3TtsModel,
  downloadSherpaVoiceModel,
  downloadZonosVoiceModel,
  getQwen3TtsStatus,
  getSherpaVoiceStatus,
  getZonosVoiceStatus,
  isNativeAndroidApp,
  KoraOnDevice,
  KoraQwen3Tts,
  stopQwen3Tts,
  synthesizeOnDeviceQwen3CustomVoice,
  type PickedSdVaultFile,
  type Qwen3TtsStatusResult,
  type SdVaultFileEntry,
} from '../utils/nativeBridge';
import {
  getActiveAiCoreRuntimeInfo,
  refreshAiCoreStatus,
  registerBackgroundLlmController,
  runWithLocalLlmLifecycle,
  unregisterBackgroundLlmController,
} from '../utils/onDeviceLifecycle';
import { fetchPcServerStatus, hasPcServerConfigured } from '../utils/pcServerClient';
import { canAccessPcVoiceStudio, isExternalCloudApiLlm } from '../utils/pcServerRouting';
import { recordSyncDeletion } from '../utils/ronaSyncClient';
import {
  flushAllPendingPersistedWrites,
  idbGetMany,
  PERSIST_KEYS,
  schedulePersistedWrite,
} from '../utils/studioPersistenceIdb';
import {
  getEffectiveVoiceRouting,
  getUnifiedTtsState,
  speakWithUnifiedTts,
  stopUnifiedTts,
} from '../utils/unifiedVoiceRouter';
import type {
  RonaAiCoreStateSnapshot,
  RonaAgentsStateSnapshot,
  RonaAndroidQwen3TtsStatus,
  RonaGalleryItem,
  RonaGalleryListResult,
  RonaModelHubDownloadItem,
  RonaModelHubIntegrityResult,
  RonaModelHubLocalModelItem,
  RonaModelHubStateSnapshot,
  RonaModelHubVoiceModelItem,
  RonaNavigationTarget,
  RonaVoiceBankEntry,
  RonaVoiceCatalogSnapshot,
  RonaVoiceStatusSnapshot,
  RonaWebUiBookmark,
  RonaWebUiStateSnapshot,
  RonaWorkshopCharacterRecord,
} from './ronaSdkTypes';

export interface DomainRpcHostDeps extends DomainRpcV15Deps {
  getSettings: () => EngineSettings;
  getModels: () => LocalModel[];
  getCharacters: () => CharacterCard[];
  getPresets?: () => RisuPreset[];
  getActivePresetId?: () => string;
  getModelHubLaunchContext?: () => ModelHubLaunchContext | null;
  onUpdateSettings?: (patch: Partial<EngineSettings>) => void;
  onAddCharacter?: (character: CharacterCard) => void;
  onUpdateCharacter?: (character: CharacterCard) => void;
  onDeleteCharacter?: (id: string) => void;
  onAddModel?: (model: LocalModel) => void;
  onDeleteModel?: (id: string) => void;
  onNavigate?: (target: RonaNavigationTarget) => void;
  onOpenMiniApp?: (extensionId: string) => boolean;
  signal?: AbortSignal;
  isNativeAndroidOverride?: boolean;
  onDeviceQwen3VoiceOverride?: {
    designVoice?: (options: {
      description: string;
      text: string;
      speed?: number;
      pitch?: number;
      language?: string;
      modelId?: string;
    }) => Promise<{
      ok: boolean;
      audioBase64?: string;
      mimeType?: string;
      durationSec?: number;
      sampleRate?: number;
      error?: string;
    }>;
    synthesizeCustomVoice?: (options: {
      speaker: string;
      instruction?: string;
      text: string;
      speed?: number;
      pitch?: number;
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
  };
}

const GALLERY_FAVORITES_LS_KEY = 'rona_gallery_favorites_v1';
const pausedHubDownloadsMap = new Map<string, HubDownloadItem>();
let activeWorkshopCopilotAbort: AbortController | null = null;

function readGalleryFavorites(): Set<string> {
  try {
    if (typeof localStorage === 'undefined') return new Set();
    const raw = localStorage.getItem(GALLERY_FAVORITES_LS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.map((x) => String(x)) : []);
  } catch {
    return new Set();
  }
}

function writeGalleryFavorites(set: Set<string>): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(GALLERY_FAVORITES_LS_KEY, JSON.stringify(Array.from(set)));
    }
  } catch {
    // Ignore storage errors
  }
}

function maskToken(token?: string): string | undefined {
  const clean = (token || '').trim();
  if (!clean) return undefined;
  if (clean.length <= 8) return '••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

function mapHubItemToBridge(
  item: HubDownloadItem,
  status: RonaModelHubDownloadItem['status'],
  nativeStatus?: { percent?: number; downloadedBytes?: number; totalBytes?: number; speedBytesPerSec?: number; phase?: string; error?: string } | null
): RonaModelHubDownloadItem {
  return {
    id: item.id,
    title: item.name,
    fileName: item.fileName,
    url: item.downloadUrl,
    targetKind: item.category,
    sizeBytes: item.sizeMB ? Math.round(item.sizeMB * 1024 * 1024) : undefined,
    repoId: item.repoId,
    status,
    percent: nativeStatus?.percent,
    downloadedBytes: nativeStatus?.downloadedBytes,
    totalBytes: nativeStatus?.totalBytes,
    speedBytesPerSec: nativeStatus?.speedBytesPerSec,
    phase: nativeStatus?.phase,
    error: nativeStatus?.error,
  };
}

function toWorkshopCharacter(card: CharacterCard): RonaWorkshopCharacterRecord {
  return {
    ...(card as unknown as Record<string, unknown>),
    id: card.id,
    name: card.name,
    subtitle: card.subtitle,
    description: card.description,
    personality: card.personality,
    scenario: card.scenario,
    firstMessage: card.firstMessage,
    alternateGreetings: card.alternateGreetings,
    mesExample: card.mesExample,
    systemPrompt: card.systemPrompt,
    postHistoryInstructions: card.postHistoryInstructions,
    creatorNotes: card.creatorNotes,
    creator: card.creator,
    tags: card.tags,
    avatar: card.avatar,
    avatarPosition: card.avatarPosition,
    visualAppearance: card.visualAppearance,
    visualOutfits: card.visualOutfits,
    lorebook: (card.lorebook || []).map((entry, idx) => ({
      id: entry.id || `lore-${idx}`,
      name: entry.name || '',
      keys: Array.isArray(entry.keys) ? entry.keys : [],
      content: entry.content || '',
      enabled: entry.enabled !== false,
      alwaysActive: Boolean(entry.alwaysActive),
      insertionOrder: entry.insertionOrder ?? 100,
      priority: entry.insertionOrder ?? 100,
      selective: entry.selective,
      secondaryKeys: entry.secondaryKeys,
    })),
    assets: (card.assets || []).map((a) => ({
      name: a.name,
      type: a.type,
      ext: a.ext,
      dataUrl: a.dataUrl,
    })),
    ...(card.expressionImages && Object.keys(card.expressionImages).length > 0
      ? { expressionImages: sanitizeExpressionMap(card.expressionImages) }
      : {}),
    voiceProfile: card.voiceProfile,
    responseLang: card.responseLang,
    updatedAt: card.updatedAt,
  };
}

async function buildModelHubState(deps: DomainRpcHostDeps): Promise<RonaModelHubStateSnapshot> {
  const settings = deps.getSettings();
  const isAndroid = isNativeAndroidApp();
  const localModelsList = deps.getModels();
  const snap = getHubDownloadManagerSnapshot();

  let vaultFiles: RonaModelHubStateSnapshot['vaultFiles'] = [];
  let freeStorageGB: number | undefined;
  let totalRamGB: number | undefined;

  if (isAndroid) {
    const [vaultRes, devInfo] = await Promise.all([
      KoraOnDevice.listSdVaultFiles?.().catch(() => null) ?? Promise.resolve(null),
      KoraOnDevice.getHardwareMetrics?.().catch(() => null) ?? Promise.resolve(null),
    ]);
    if (vaultRes && Array.isArray(vaultRes.files)) {
      vaultFiles = vaultRes.files.map((f: SdVaultFileEntry) => ({
        id: `vault:${f.path}`,
        path: f.path,
        name: f.name,
        sizeBytes: Number(f.sizeBytes) || 0,
        category: f.category || 'checkpoints',
      }));
    }
    if (devInfo) {
      if (typeof devInfo.totalRamGB === 'number') totalRamGB = devInfo.totalRamGB;
    }
  }

  const mappedModels: RonaModelHubLocalModelItem[] = [
    ...localModelsList.map((m) => ({
      id: m.id,
      name: m.name,
      category: m.category || 'llm',
      format: m.format,
      fileName: m.fileName,
      filePath: m.filePath,
      sizeBytes: Math.round((m.sizeMB || 0) * 1024 * 1024),
      sizeMB: m.sizeMB,
      tags: m.notes ? [m.notes] : undefined,
      active: m.id === settings.activeLocalModelId,
      downloaded: true,
    })),
    ...vaultFiles
      .filter((vf) => !localModelsList.some((m) => m.filePath === vf.path || m.fileName === vf.name))
      .map((vf) => ({
        id: vf.id || `vault:${vf.path}`,
        name: vf.name,
        category:
          vf.category === 'loras'
            ? 'lora'
            : vf.category === 'vae'
              ? 'vae'
              : vf.category === 'encoders'
                ? 'encoder'
                : vf.category === 'upscalers'
                  ? 'upscaler'
                  : 'sd',
        format: vf.name.split('.').pop()?.toUpperCase(),
        fileName: vf.name,
        filePath: vf.path,
        sizeBytes: vf.sizeBytes,
        sizeMB: Math.round((vf.sizeBytes / (1024 * 1024)) * 10) / 10,
        downloaded: true,
      })),
  ];

  const installedNames = new Set(
    mappedModels.map((m) => (m.fileName || m.name || '').toLowerCase()).filter(Boolean)
  );
  const curatedPackages = CURATED_ONDEVICE_PACKAGES.map((pkg) => ({
    id: pkg.id,
    name: pkg.name,
    subtitle: pkg.subtitle,
    category: pkg.category,
    fileName: pkg.fileName,
    repoId: pkg.repoId,
    downloadUrl: pkg.downloadUrl,
    sizeLabel: pkg.sizeLabel,
    sizeBytes: pkg.sizeMB ? Math.round(pkg.sizeMB * 1024 * 1024) : undefined,
    recommended: true,
    installed: installedNames.has(pkg.fileName.toLowerCase()),
    targetKind: pkg.category,
  }));

  const pcAllowed = canAccessPcVoiceStudio(settings);
  const voiceModels: RonaModelHubVoiceModelItem[] = [];
  let pcVoiceInstallStatus: RonaModelHubStateSnapshot['pcVoiceInstallStatus'] = null;

  const [pcAudioCat, pcAudioSt, zonosSt, sherpaSt] = await Promise.all([
    pcAllowed ? fetchPcAudioCatalog(settings).catch(() => null) : Promise.resolve(null),
    pcAllowed ? fetchPcAudioStatus(settings).catch(() => null) : Promise.resolve(null),
    isAndroid ? getZonosVoiceStatus().catch(() => null) : Promise.resolve(null),
    isAndroid ? getSherpaVoiceStatus().catch(() => null) : Promise.resolve(null),
  ]);

  if (pcAudioCat?.installStatus) {
    pcVoiceInstallStatus = {
      running: Boolean(pcAudioCat.installStatus.running),
      artifactId: pcAudioCat.installStatus.artifactId,
      artifactName: pcAudioCat.installStatus.artifactName,
      percent: Number(pcAudioCat.installStatus.percent) || 0,
      message: pcAudioCat.installStatus.message,
      error: pcAudioCat.installStatus.error ?? undefined,
      completedIds: Array.isArray(pcAudioCat.installStatus.completed)
        ? pcAudioCat.installStatus.completed
        : undefined,
      cancelled: Boolean(pcAudioCat.installStatus.cancelled),
      finishedAt: pcAudioCat.installStatus.finishedAt ?? null,
    };
  }
  if (pcAudioCat?.ok && Array.isArray(pcAudioCat.artifacts)) {
    const zonosRunning = Boolean((pcAudioSt as unknown as { zonosServerRunning?: boolean } | null)?.zonosServerRunning);
    for (const a of pcAudioCat.artifacts) {
      const sizeBytes = Number((a as unknown as { sizeBytes?: number }).sizeBytes) || 0;
      voiceModels.push({
        id: a.id,
        name: a.name,
        target: 'pc',
        kind: a.category || 'tts',
        description: a.description,
        sizeHint: a.sizeHint,
        sizeBytes: sizeBytes > 0 ? sizeBytes : undefined,
        recommended: Boolean(a.recommended),
        installed: Boolean(a.installed),
        running:
          zonosRunning && (a.id === 'tts-zonos3-mini' || a.id === 'runtime-audiocpp'),
        path: a.targetPath,
      });
    }
  }
  if (isAndroid) {
    voiceModels.push({
      id: 'zonos3-mini',
      name: 'ZONOS3-Mini',
      target: 'android',
      kind: 'tts',
      description: '오프라인 목소리 복제 및 감정 한국어 음성 합성 모델',
      sizeHint: '약 540 MB',
      sizeBytes: typeof zonosSt?.totalBytes === 'number' && zonosSt.totalBytes > 0 ? zonosSt.totalBytes : undefined,
      recommended: true,
      installed: Boolean(zonosSt?.installed),
      running: Boolean(zonosSt?.ready),
      path: zonosSt?.modelDir,
    });
    for (const m of sherpaSt?.models || []) {
      voiceModels.push({
        id: m.id,
        name: m.name,
        target: 'android',
        kind: m.kind || 'stt',
        description: m.description,
        sizeHint: m.sizeHint,
        sizeBytes: typeof m.sizeBytes === 'number' && m.sizeBytes > 0 ? m.sizeBytes : undefined,
        recommended: Boolean(m.recommended),
        installed: Boolean(m.installed),
      });
    }
  }

  const installedVoiceBytes = voiceModels
    .filter((vm) => vm.installed)
    .reduce((acc, vm) => acc + (vm.sizeBytes || 0), 0);
  const totalModelBytes =
    mappedModels.reduce((acc, m) => acc + (m.sizeBytes || 0), 0) + installedVoiceBytes;
  const activeBridge = snap.activeItem
    ? mapHubItemToBridge(snap.activeItem, 'downloading', {
        percent: snap.nativeStatus?.percent,
        downloadedBytes: snap.nativeStatus?.downloadedBytes,
        totalBytes: snap.nativeStatus?.totalBytes,
        phase: snap.nativeStatus?.status,
      })
    : null;

  return {
    isAndroid,
    hfTokenConfigured: Boolean((settings.hfToken || '').trim()),
    hfTokenMasked: maskToken(settings.hfToken),
    civitaiTokenConfigured: Boolean((settings.civitaiToken || '').trim()),
    localModels: mappedModels,
    voiceModels,
    pcVoiceInstallStatus,
    vaultFiles,
    curatedPackages,
    downloads: {
      active: activeBridge,
      queue: snap.queue.map((q) => mapHubItemToBridge(q, 'queued')),
      paused: Array.from(pausedHubDownloadsMap.values()).map((p) => mapHubItemToBridge(p, 'paused')),
      lastCompleted: snap.notice,
      lastError: snap.error?.message || null,
    },
    storageSummary: {
      totalModelBytes,
      modelCount: mappedModels.length,
      freeStorageGB,
      totalRamGB,
    },
    launchContext: (deps.getModelHubLaunchContext?.() as unknown as Record<string, unknown>) || null,
  };
}

const androidVoiceDownloadState = {
  active: false,
  modelId: null as string | null,
  percent: 0,
  phase: '',
};

const androidZonosDownloadState = {
  active: false,
  percent: 0,
  phase: '',
};

const androidQwen3DownloadState = {
  active: false,
  modelId: '' as string,
  percent: 0,
  phase: '',
  downloadedMB: 0,
  totalMB: 0,
};

const CANCEL_GRACE_WINDOW_MS = 3000;
let sherpaCancelledAt = 0;
let sherpaDownloadStartedAt = 0;
let zonosCancelledAt = 0;
let zonosDownloadStartedAt = 0;
let qwen3CancelledAt = 0;
let qwen3DownloadStartedAt = 0;
let androidQwen3DownloadGen = 0;
let androidQwen3DownloadInFlight: Promise<void> | null = null;

function isStaleProgressAfterCancel(cancelledAt: number, startedAt: number, currentlyActive: boolean): boolean {
  if (cancelledAt <= 0 || startedAt > cancelledAt) return false;
  if (!currentlyActive && Date.now() - cancelledAt < CANCEL_GRACE_WINDOW_MS) return true;
  return false;
}

function arrayBufferToBase64Chunked(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const chunks: string[] = [];
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let part = '';
    for (let j = 0; j < slice.length; j += 1) {
      part += String.fromCharCode(slice[j]);
    }
    chunks.push(part);
  }
  return btoa(chunks.join(''));
}

function toSafeIsoTimestamp(raw: unknown): string {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return new Date(0).toISOString();
    const d = new Date(raw);
    return Number.isFinite(d.getTime()) ? d.toISOString() : new Date(0).toISOString();
  }
  if (typeof raw === 'string' && raw.trim()) {
    const asNum = Number(raw);
    const d = Number.isFinite(asNum) ? new Date(asNum) : new Date(raw);
    return Number.isFinite(d.getTime()) ? d.toISOString() : new Date(0).toISOString();
  }
  if (raw instanceof Date) {
    return Number.isFinite(raw.getTime()) ? raw.toISOString() : new Date(0).toISOString();
  }
  return new Date(0).toISOString();
}

function buildPreconditionedReferenceFromWav(
  wavBuf: ArrayBuffer,
  wavBase64: string,
  hint: { durationSec?: number; sampleRate?: number; waveformPeaks?: number[] }
): ConditionedReferenceAudio | null {
  if (wavBuf.byteLength < 44) return null;
  const view = new DataView(wavBuf);
  const tag = (off: number) =>
    String.fromCharCode(
      view.getUint8(off),
      view.getUint8(off + 1),
      view.getUint8(off + 2),
      view.getUint8(off + 3)
    );
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;

  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= wavBuf.byteLength) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = Math.min(wavBuf.byteLength, start + size);
    if (id === 'fmt ' && size >= 16 && start + 16 <= wavBuf.byteLength) {
      audioFormat = view.getUint16(start, true);
      numChannels = view.getUint16(start + 2, true);
      sampleRate = view.getUint32(start + 4, true);
      bitsPerSample = view.getUint16(start + 14, true);
      if (audioFormat === 0xfffe && size >= 40 && start + 40 <= wavBuf.byteLength) {
        audioFormat = view.getUint16(start + 24, true);
      }
    } else if (id === 'data') {
      dataOffset = start;
      dataSize = end - start;
      break;
    }
    offset = start + size + (size % 2);
  }

  if (dataOffset < 0 || dataSize <= 0 || numChannels <= 0 || sampleRate <= 0 || bitsPerSample <= 0) {
    return null;
  }

  const bytesPerSample = Math.max(1, Math.floor(bitsPerSample / 8));
  const frameStride = bytesPerSample * numChannels;
  const totalFrames = Math.floor(dataSize / frameStride);
  const parsedDurationSec = totalFrames / sampleRate;
  const resolvedDurationSec =
    typeof hint.durationSec === 'number' && Number.isFinite(hint.durationSec) && hint.durationSec > 0
      ? Number(hint.durationSec.toFixed(3))
      : Number(parsedDurationSec.toFixed(3));
  const resolvedSampleRate =
    sampleRate || (typeof hint.sampleRate === 'number' && Number.isFinite(hint.sampleRate) ? hint.sampleRate : 24000);

  let waveformPeaks: number[] =
    Array.isArray(hint.waveformPeaks) && hint.waveformPeaks.length > 0
      ? hint.waveformPeaks.filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
      : [];

  if (waveformPeaks.length === 0 && audioFormat === 1 && bitsPerSample === 16 && totalFrames > 0) {
    const bins = Math.min(64, totalFrames);
    const step = totalFrames / bins;
    waveformPeaks = [];
    for (let i = 0; i < bins; i += 1) {
      const s = Math.floor(i * step);
      const e = Math.min(totalFrames, Math.max(s + 1, Math.floor((i + 1) * step)));
      let maxAbs = 0;
      const sampleStride = Math.max(1, Math.floor((e - s) / 128));
      for (let j = s; j < e; j += sampleStride) {
        const pos = dataOffset + j * frameStride;
        if (pos + 2 <= wavBuf.byteLength) {
          const v = Math.abs(view.getInt16(pos, true) / 32768);
          if (v > maxAbs) maxAbs = v;
        }
      }
      waveformPeaks.push(Number(maxAbs.toFixed(4)));
    }
  }

  return {
    wavBuffer: wavBuf,
    wavBase64,
    wav16kBase64: '',
    blobUrl: '',
    sampleRate: resolvedSampleRate,
    durationSec: resolvedDurationSec,
    originalDurationSec: resolvedDurationSec,
    trimmedLeadingSec: 0,
    trimmedTrailingSec: 0,
    gainDb: 0,
    peakLinear: 0.7,
    waveformPeaks,
  };
}

function bindAndroidQwen3Abort(signal: AbortSignal | undefined, isAndroid: boolean): () => void {
  if (!signal || !isAndroid) return () => undefined;
  const onAbort = () => {
    void stopQwen3Tts();
  };
  if (signal.aborted) {
    onAbort();
    return () => undefined;
  }
  signal.addEventListener('abort', onAbort, { once: true });
  return () => {
    signal.removeEventListener('abort', onAbort);
  };
}

function startAndroidQwen3DownloadAsync(modelId: string): { started: boolean; modelId: string } {
  if (androidQwen3DownloadInFlight && androidQwen3DownloadState.active) {
    return {
      started: false,
      modelId: androidQwen3DownloadState.modelId || modelId,
    };
  }
  const gen = ++androidQwen3DownloadGen;
  qwen3DownloadStartedAt = Date.now();
  qwen3CancelledAt = 0;
  androidQwen3DownloadState.active = true;
  androidQwen3DownloadState.modelId = modelId;
  androidQwen3DownloadState.percent = 0;
  androidQwen3DownloadState.downloadedMB = 0;
  androidQwen3DownloadState.totalMB = 0;
  androidQwen3DownloadState.phase = 'Qwen3-TTS 모델 다운로드 준비 중';

  const task = Promise.resolve()
    .then(() => downloadQwen3TtsModel(modelId))
    .then(() => {
      if (gen !== androidQwen3DownloadGen) return;
      androidQwen3DownloadState.active = false;
      androidQwen3DownloadState.percent = 100;
      androidQwen3DownloadState.phase = '';
    })
    .catch((err) => {
      if (gen !== androidQwen3DownloadGen) return;
      androidQwen3DownloadState.active = false;
      const msg =
        err instanceof Error ? err.message : '온디바이스 Qwen3-TTS 모델 설치에 실패했습니다.';
      androidQwen3DownloadState.phase = msg;
    })
    .finally(() => {
      if (androidQwen3DownloadInFlight === task) {
        androidQwen3DownloadInFlight = null;
      }
    });
  androidQwen3DownloadInFlight = task;
  return { started: true, modelId };
}

function isAndroidQwen3ModelId(rawId: string): boolean {
  const clean = (rawId || '').trim().toLowerCase();
  return (
    clean.startsWith('voxcpm2') ||
    clean.startsWith('tts-voxcpm2') ||
    clean === 'ondevice_voxcpm2_tts' ||
    clean.startsWith('qwen3-tts') ||
    clean.startsWith('tts-qwen3') ||
    clean === 'ondevice_qwen3_tts_clone' ||
    clean === 'voicedesign' ||
    clean === 'customvoice'
  );
}

function toRonaAndroidQwen3Status(raw: Qwen3TtsStatusResult | null): RonaAndroidQwen3TtsStatus | null {
  if (!raw) return null;
  const suppressNativeGhost =
    qwen3CancelledAt > 0 &&
    qwen3DownloadStartedAt <= qwen3CancelledAt &&
    Date.now() - qwen3CancelledAt < CANCEL_GRACE_WINDOW_MS;
  const activeDl =
    raw.activeDownload?.active && !suppressNativeGhost
      ? {
          active: true,
          modelId: raw.activeDownload.modelId || androidQwen3DownloadState.modelId,
          percent: Number(raw.activeDownload.percent) || 0,
          phase: raw.activeDownload.phase || '',
          downloadedMB: Number(raw.activeDownload.downloadedMB) || 0,
          totalMB: Number(raw.activeDownload.totalMB) || 0,
        }
      : { ...androidQwen3DownloadState };
  return {
    available: Boolean(raw.available),
    binaryReady: Boolean(raw.binaryReady),
    modelsDir: raw.modelsDir,
    voxcpm2Installed: Boolean(raw.voxcpm2Installed),
    baseInstalled: Boolean(raw.baseInstalled || raw.base06bInstalled || raw.base17bInstalled),
    base06bInstalled: Boolean(raw.base06bInstalled),
    base17bInstalled: Boolean(raw.base17bInstalled),
    voiceDesignInstalled: Boolean(raw.voiceDesignInstalled),
    customVoiceInstalled: Boolean(raw.customVoiceInstalled),
    ready: Boolean(raw.ready),
    activeModelId: raw.activeModelId ?? null,
    models: Array.isArray(raw.models)
      ? raw.models.map((m) => ({
          id: m.id,
          name: m.name,
          kind: m.kind || 'tts',
          uiScope: (m.uiScope === 'voice_create' || m.uiScope === 'runtime' ? m.uiScope : 'main') as
            | 'main'
            | 'voice_create'
            | 'runtime',
          description: m.description,
          sizeHint: m.sizeHint,
          sizeBytes: m.sizeBytes,
          recommended: m.recommended,
          installed: Boolean(m.installed),
          path: m.path,
        }))
      : [],
    activeDownload: activeDl,
  };
}

let sherpaListenerState: 'idle' | 'attaching' | 'attached' = 'idle';
let zonosListenerState: 'idle' | 'attaching' | 'attached' = 'idle';
let qwen3ListenerState: 'idle' | 'attaching' | 'attached' = 'idle';

function ensureSherpaProgressListener(): void {
  if (!isNativeAndroidApp()) return;

  if (typeof KoraOnDevice.addListener === 'function') {
    if (sherpaListenerState === 'idle') {
      sherpaListenerState = 'attaching';
      try {
        void Promise.resolve(
          KoraOnDevice.addListener('sherpaVoiceDownloadProgress', (ev) => {
            if (isStaleProgressAfterCancel(sherpaCancelledAt, sherpaDownloadStartedAt, androidVoiceDownloadState.active)) {
              return;
            }
            const phase = ev.phase || '';
            const isTerminal = phase === 'completed' || phase === 'cancelled' || phase === 'error';
            androidVoiceDownloadState.modelId = ev.modelId || null;
            androidVoiceDownloadState.percent = Number(ev.percent) || 0;
            androidVoiceDownloadState.phase = phase;
            androidVoiceDownloadState.active = !isTerminal;
          })
        )
          .then(() => {
            sherpaListenerState = 'attached';
          })
          .catch(() => {
            sherpaListenerState = 'idle';
          });
      } catch {
        sherpaListenerState = 'idle';
      }
    }

    if (zonosListenerState === 'idle') {
      zonosListenerState = 'attaching';
      try {
        void Promise.resolve(
          KoraOnDevice.addListener('zonosVoiceDownloadProgress', (ev) => {
            if (isStaleProgressAfterCancel(zonosCancelledAt, zonosDownloadStartedAt, androidZonosDownloadState.active)) {
              return;
            }
            const phase = ev.phase || '';
            const pct = Number(ev.percent) || 0;
            const isTerminal =
              pct >= 100 ||
              phase === 'completed' ||
              phase === 'cancelled' ||
              phase === 'error' ||
              String(phase).includes('완료');
            androidZonosDownloadState.percent = pct;
            androidZonosDownloadState.phase = phase;
            androidZonosDownloadState.active = !isTerminal;
          })
        )
          .then(() => {
            zonosListenerState = 'attached';
          })
          .catch(() => {
            zonosListenerState = 'idle';
          });
      } catch {
        zonosListenerState = 'idle';
      }
    }
  }

  if (typeof KoraQwen3Tts.addListener === 'function' && qwen3ListenerState === 'idle') {
    qwen3ListenerState = 'attaching';
    try {
      void Promise.resolve(
        KoraQwen3Tts.addListener('qwen3TtsDownloadProgress', (ev) => {
          if (isStaleProgressAfterCancel(qwen3CancelledAt, qwen3DownloadStartedAt, androidQwen3DownloadState.active)) {
            return;
          }
          const phase = ev.phase || '';
          const pct = Number(ev.percent) || 0;
          const isTerminal =
            pct >= 100 ||
            phase === 'completed' ||
            phase === 'cancelled' ||
            phase === 'error' ||
            String(phase).includes('완료');
          androidQwen3DownloadState.modelId = ev.modelId || '';
          androidQwen3DownloadState.percent = pct;
          androidQwen3DownloadState.phase = phase;
          androidQwen3DownloadState.downloadedMB = Number(ev.downloadedMB) || 0;
          androidQwen3DownloadState.totalMB = Number(ev.totalMB) || 0;
          androidQwen3DownloadState.active = !isTerminal;
        })
      )
        .then(() => {
          qwen3ListenerState = 'attached';
        })
        .catch(() => {
          qwen3ListenerState = 'idle';
        });
    } catch {
      qwen3ListenerState = 'idle';
    }
  }
}

const WEBUI_BOOKMARKS_LS_KEY = 'kora_webui_bookmarks_v1';

async function loadWebUiPrefsAndBookmarks(): Promise<{
  bookmarks: RonaWebUiBookmark[];
  desktopMode: boolean;
  autoDownloadGallery: boolean;
}> {
  let bookmarks: RonaWebUiBookmark[] = [];
  let desktopMode = true;
  let autoDownloadGallery = true;
  try {
    const raw = localStorage.getItem(WEBUI_BOOKMARKS_LS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) bookmarks = parsed;
    }
  } catch {}
  try {
    const stored = await idbGetMany([PERSIST_KEYS.WEBUI_BOOKMARKS, PERSIST_KEYS.WEBUI_PREFS]);
    const idbBm = stored[PERSIST_KEYS.WEBUI_BOOKMARKS];
    if (Array.isArray(idbBm) && idbBm.length > 0) {
      bookmarks = idbBm as RonaWebUiBookmark[];
    }
    const prefs = stored[PERSIST_KEYS.WEBUI_PREFS] as
      | { desktopMode?: boolean; autoDownloadGallery?: boolean }
      | undefined;
    if (prefs) {
      if (typeof prefs.desktopMode === 'boolean') desktopMode = prefs.desktopMode;
      if (typeof prefs.autoDownloadGallery === 'boolean') autoDownloadGallery = prefs.autoDownloadGallery;
    }
  } catch {}
  return { bookmarks, desktopMode, autoDownloadGallery };
}

function mapGalleryItemsForBridge(items: Array<Record<string, unknown>>): RonaGalleryItem[] {
  return items.slice(0, 60).map((it) => ({
    id: String(it.id || ''),
    dataUrl: String(it.dataUrl || ''),
    thumbnailDataUrl: typeof it.thumbnailDataUrl === 'string' ? it.thumbnailDataUrl : undefined,
    mediaType: it.mediaType === 'video' ? 'video' : 'image',
    prompt: String(it.prompt || ''),
    negativePrompt: typeof it.negativePrompt === 'string' ? it.negativePrompt : undefined,
    width: Number(it.width) || 0,
    height: Number(it.height) || 0,
    model: typeof it.model === 'string' ? it.model : undefined,
    backend: typeof it.backend === 'string' ? it.backend : undefined,
    seed: typeof it.seed === 'number' ? it.seed : undefined,
    createdAt: String(it.createdAt || ''),
    fileName: typeof it.fileName === 'string' ? it.fileName : undefined,
    mimeType: typeof it.mimeType === 'string' ? it.mimeType : undefined,
  }));
}

async function buildAiCoreState(deps: DomainRpcHostDeps, forceRefresh = false): Promise<RonaAiCoreStateSnapshot> {
  const isAndroid = isNativeAndroidApp();
  const settings = deps.getSettings();
  const models = deps.getModels();
  const cfg: MlKitGenAiSettings = settings.mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;

  if (forceRefresh && isAndroid) {
    await Promise.all([
      refreshAiCoreStatus().catch(() => null),
      refreshMlKitCapabilities(true).catch(() => null),
    ]);
  }

  const aiCoreInfo = getActiveAiCoreRuntimeInfo();
  const capSnap = getMlKitCapabilitiesSnapshot();
  const downloadStates = getMlKitDownloadStates();
  const ttsState = getMlKitTtsState();
  const ttsVoices = isAndroid
    ? await listMlKitTtsVoices(cfg.preferredSpeechLocale || 'ko-KR').catch(() => [])
    : [];

  const installedFileNames = new Set(
    models.map((m) => (m.fileName || '').toLowerCase()).filter(Boolean)
  );
  const curatedPackages = CURATED_ONDEVICE_PACKAGES.filter(
    (pkg) => !installedFileNames.has(pkg.fileName.toLowerCase())
  )
    .slice(0, 4)
    .map((pkg) => ({
      id: pkg.id,
      name: pkg.name,
      subtitle: pkg.subtitle,
      fileName: pkg.fileName,
      sizeLabel: pkg.sizeLabel,
    }));

  return {
    isAndroid,
    aiCoreRuntime: {
      available: aiCoreInfo?.status === 'available',
      status: aiCoreInfo?.status || (isAndroid ? 'unavailable' : 'unsupported'),
      modelName: aiCoreInfo?.baseModelName || capSnap?.baseModelName || 'Gemini Nano',
      tokenLimit: aiCoreInfo?.tokenLimit || capSnap?.tokenLimit || null,
      checkedAt: Date.now(),
    },
    capabilities: (capSnap || {}) as unknown as Record<string, unknown>,
    downloadStates: downloadStates as unknown as RonaAiCoreStateSnapshot['downloadStates'],
    settings: cfg as unknown as Record<string, unknown>,
    engineSettings: {
      activeLlmRuntime: settings.activeLlmRuntime,
    },
    models: models.map((m) => ({
      id: m.id,
      name: m.name,
      fileName: m.fileName,
      filePath: m.filePath,
      runtime: m.format,
      sizeBytes: Math.round((m.sizeMB || 0) * 1024 * 1024),
      downloaded: true,
    })),
    ttsVoices: ttsVoices.map((v) => ({
      voiceId: v.voiceId,
      displayName: v.displayName,
      locale: v.locale,
      gender: v.gender,
      quality: v.quality,
    })),
    ttsState: {
      speaking: ttsState.speaking,
      activeItemId: ttsState.activeItemId,
    },
    curatedPackages,
    agentTools: MLKIT_AGENT_TOOLS.map((t) => ({
      id: t.id,
      name: t.label.replace(/\s*\([a-z0-9_]+\)\s*$/i, ''),
      description: t.description,
      surface: t.surface,
    })),
  };
}

function buildAgentsState(deps: DomainRpcHostDeps): RonaAgentsStateSnapshot {
  const settings = deps.getSettings();
  const models = deps.getModels();
  return {
    isAndroid: isNativeAndroidApp(),
    agents: loadCustomAgents(),
    skills: loadCustomSkills(),
    activeChatAgentId: loadActiveChatAgentId(),
    activeWorkshopAgentId: loadActiveWorkshopAgentId(),
    models: models
      .filter((m) => m.category === 'llm')
      .map((m) => ({
        id: m.id,
        name: m.name,
        runtime: m.format,
        downloaded: true,
      })),
    availableTools: MLKIT_AGENT_TOOLS.map((t) => ({
      id: t.id,
      name: t.label.replace(/\s*\([a-z0-9_]+\)\s*$/i, ''),
      description: t.description,
    })),
    activeLlmSummary: {
      mode: settings.activeLlmRuntime || 'auto',
      label: settings.activeLlmRuntime || 'auto',
      externalCloudApi: isExternalCloudApiLlm(settings),
    },
  };
}

async function buildWebUiState(deps: DomainRpcHostDeps): Promise<RonaWebUiStateSnapshot> {
  const settings = deps.getSettings();
  const isNative = isNativeAndroidApp();
  const prefs = await loadWebUiPrefsAndBookmarks();
  const galleryRaw = await loadGalleryImagesFromIdb().catch(() => []);
  return {
    isNative,
    comfyBaseUrl: settings.comfyBaseUrl || 'http://127.0.0.1:8188',
    forgeBaseUrl: settings.forgeBaseUrl || 'http://127.0.0.1:7860',
    customImageApiUrl: settings.customImageApiUrl || '',
    imageBackend: settings.imageBackend || 'sd',
    bookmarks: prefs.bookmarks,
    desktopMode: prefs.desktopMode,
    autoDownloadGallery: prefs.autoDownloadGallery,
    gallery: mapGalleryItemsForBridge(galleryRaw as unknown as Array<Record<string, unknown>>),
  };
}

/**
 * Handles v1.3.0 domain RPCs (`voice.*`, `aicore.*`, `agents.*`, `webui.*`).
 * Returns `{ handled: true, result }` when the method belongs to these domains,
 * or `{ handled: false }` so `ronaHostBridge` continues normal dispatch.
 */
export async function handleDomainExtensionRpc(
  method: string,
  params: Record<string, unknown>,
  deps: DomainRpcHostDeps
): Promise<{ handled: boolean; result?: unknown }> {
  // ==================== VOICE STUDIO RPCs ====================
  if (method.startsWith('voice.')) {
    ensureSherpaProgressListener();
    const signal = deps.signal;
    const settings = deps.getSettings();
    const isAndroid = deps.isNativeAndroidOverride ?? isNativeAndroidApp();
    const pcConfigured = hasPcServerConfigured(settings);
    const externalIsolated = isExternalCloudApiLlm(settings);
    const pcAllowed = canAccessPcVoiceStudio(settings);

    switch (method) {
      case 'voice.getStatus': {
        const desktopEnv = isDesktopApp();
        const desktopBridge = desktopEnv ? getDesktopBridge() : null;
        const [pcAudioStatus, pcInstallStatus, pcServerRaw, desktopServerInfo, sherpaStatus, zonosStatus, qwen3Raw] =
          await Promise.all([
            pcAllowed ? fetchPcAudioStatus(settings).catch(() => null) : Promise.resolve(null),
            pcAllowed ? fetchPcAudioInstallStatus(settings).catch(() => null) : Promise.resolve(null),
            pcAllowed ? fetchPcServerStatus(settings).catch(() => null) : Promise.resolve(null),
            desktopBridge && pcAllowed
              ? desktopBridge.getServerInfo().catch(() => null)
              : Promise.resolve(null),
            isAndroid ? getSherpaVoiceStatus().catch(() => null) : Promise.resolve(null),
            isAndroid ? getZonosVoiceStatus().catch(() => null) : Promise.resolve(null),
            isAndroid ? getQwen3TtsStatus().catch(() => null) : Promise.resolve(null),
          ]);
        const androidQwen3Tts = toRonaAndroidQwen3Status(qwen3Raw);
        const zonosDl = zonosStatus?.activeDownload?.active
          ? zonosStatus.activeDownload
          : { ...androidZonosDownloadState };
        const pcAudioExt = pcAudioStatus as unknown as Record<string, unknown> | null;
        const pcServerStatus = pcServerRaw
          ? {
              version: pcServerRaw.version,
              state: pcServerRaw.state,
              stateLabel: pcServerRaw.stateLabel,
              gpu: pcServerRaw.gpu
                ? {
                    backend: pcServerRaw.gpu.backend,
                    deviceName: pcServerRaw.gpu.deviceName,
                    vramTotalMb: pcServerRaw.gpu.vramTotalMb,
                    vramUsedMb: pcServerRaw.gpu.vramUsedMb,
                    vramFreeMb: pcServerRaw.gpu.vramFreeMb,
                    driverVersion: pcServerRaw.gpu.driverVersion,
                  }
                : undefined,
              cuda: pcServerRaw.cuda
                ? {
                    source: pcServerRaw.cuda.source,
                    version: pcServerRaw.cuda.version,
                    path: pcServerRaw.cuda.path,
                  }
                : undefined,
              cpu: (() => {
                const rawCpu = (
                  pcServerRaw as unknown as {
                    cpu?: { model?: string; cores?: number; logicalCores?: number };
                  }
                ).cpu;
                if (!rawCpu) return undefined;
                return {
                  model: rawCpu.model,
                  cores: rawCpu.logicalCores ?? rawCpu.cores,
                };
              })(),
            }
          : desktopServerInfo?.gpu
            ? {
                version: desktopServerInfo.version,
                state: desktopServerInfo.state,
                stateLabel: desktopServerInfo.stateLabel,
                gpu: desktopServerInfo.gpu,
              }
            : null;
        const pcVoiceBankFolder =
          typeof pcAudioExt?.voiceBankDir === 'string' ? pcAudioExt.voiceBankDir : undefined;
        const snap: RonaVoiceStatusSnapshot = {
          isNativeAndroid: isAndroid,
          isDesktopApp: desktopEnv,
          pcConfigured,
          pcAllowed,
          externalCloudIsolated: externalIsolated,
          pcServerBaseUrl: pcAllowed ? settings.pcServerBaseUrl : undefined,
          pcVoiceBankFolder,
          pcServerStatus,
          pcAudioStatus: pcAudioExt,
          pcInstallStatus: pcInstallStatus
            ? {
                running: Boolean(pcInstallStatus.running),
                artifactId: pcInstallStatus.artifactId,
                artifactName: pcInstallStatus.artifactName,
                percent: Number(pcInstallStatus.percent) || 0,
                message: pcInstallStatus.message,
                error: pcInstallStatus.error ?? undefined,
                completedIds: Array.isArray(pcInstallStatus.completed)
                  ? pcInstallStatus.completed
                  : undefined,
                cancelled: Boolean(pcInstallStatus.cancelled),
                finishedAt: pcInstallStatus.finishedAt ?? null,
              }
            : null,
          androidDownload: { ...androidVoiceDownloadState },
          androidZonosReady: Boolean(zonosStatus?.ready),
          androidZonosInstalled: Boolean(zonosStatus?.installed),
          androidZonosDownload: zonosDl,
          androidQwen3Tts,
          sherpaStatus: sherpaStatus
            ? {
                available: true,
                ready: Boolean(sherpaStatus.sttReady || sherpaStatus.ttsReady),
                activeSttModelId: sherpaStatus.recommendedSttModel,
                activeTtsModelId: sherpaStatus.recommendedTtsModel,
                models: (sherpaStatus.models || []).map((m) => ({
                  id: m.id,
                  name: m.name,
                  kind: m.kind,
                  description: m.description,
                  sizeHint: m.sizeHint,
                  sizeBytes: m.sizeBytes,
                  recommended: m.recommended,
                  installed: Boolean(m.installed),
                })),
              }
            : null,
          ttsState: getUnifiedTtsState(),
          routing: getEffectiveVoiceRouting(settings),
          showSensitiveContent: Boolean(settings.showSensitiveContent),
        };
        return { handled: true, result: snap };
      }

      case 'voice.getCatalog': {
        const [pcCat, sherpaStatus, qwen3Raw] = await Promise.all([
          pcAllowed ? fetchPcAudioCatalog(settings).catch(() => null) : Promise.resolve(null),
          isAndroid ? getSherpaVoiceStatus().catch(() => null) : Promise.resolve(null),
          isAndroid ? getQwen3TtsStatus().catch(() => null) : Promise.resolve(null),
        ]);
        const androidQwen3Tts = toRonaAndroidQwen3Status(qwen3Raw);
        const catalog: RonaVoiceCatalogSnapshot = {
          pcAllowed,
          pcArtifacts: pcCat?.ok
            ? (pcCat.artifacts || []).map((a) => ({
                id: a.id,
                name: a.name,
                kind: a.category,
                hiddenInUi: Boolean(a.hiddenInUi),
                uiScope: a.uiScope,
                description: a.description,
                sizeHint: a.sizeHint,
                sizeBytes: (a as unknown as { sizeBytes?: number }).sizeBytes,
                recommended: a.recommended,
                installed: Boolean(a.installed),
                path: a.targetPath,
              }))
            : [],
          pcInstallStatus: pcCat?.installStatus
            ? {
                running: Boolean(pcCat.installStatus.running),
                artifactId: pcCat.installStatus.artifactId,
                artifactName: pcCat.installStatus.artifactName,
                percent: Number(pcCat.installStatus.percent) || 0,
                message: pcCat.installStatus.message,
                error: pcCat.installStatus.error ?? undefined,
                completedIds: Array.isArray(pcCat.installStatus.completed)
                  ? pcCat.installStatus.completed
                  : undefined,
                cancelled: Boolean(pcCat.installStatus.cancelled),
                finishedAt: pcCat.installStatus.finishedAt ?? null,
              }
            : null,
          androidAllowed: isAndroid,
          androidQwen3Tts,
          androidModels: [
            ...(androidQwen3Tts?.models || []),
            ...(sherpaStatus?.models || []).map((m) => ({
              id: m.id,
              name: m.name,
              kind: m.kind,
              description: m.description,
              sizeHint: m.sizeHint,
              sizeBytes: m.sizeBytes,
              recommended: m.recommended,
              installed: Boolean(m.installed),
            })),
          ],
        };
        return { handled: true, result: catalog };
      }

      case 'voice.getAndroidQwen3Status': {
        if (!isAndroid) {
          return { handled: true, result: null };
        }
        const qwen3Raw = await getQwen3TtsStatus().catch(() => null);
        return { handled: true, result: toRonaAndroidQwen3Status(qwen3Raw) };
      }

      case 'voice.downloadAndroidQwen3Model': {
        if (!isAndroid) {
          return {
            handled: true,
            result: { ok: false, error: '안드로이드 앱에서만 온디바이스 Qwen3-TTS 모델을 설치할 수 있습니다.' },
          };
        }
        if (typeof KoraQwen3Tts.downloadModel !== 'function') {
          return {
            handled: true,
            result: { ok: false, error: '안드로이드 기기에서만 온디바이스 Qwen3-TTS 모델을 설치할 수 있습니다.' },
          };
        }
        const modelId = String(params.modelId || 'qwen3-tts-0.6b-base').trim();
        const { started, modelId: activeModelId } = startAndroidQwen3DownloadAsync(modelId);
        const qwen3Snap = toRonaAndroidQwen3Status(await getQwen3TtsStatus().catch(() => null));
        return {
          handled: true,
          result: {
            ok: true,
            accepted: true,
            started,
            modelId: activeModelId,
            status: qwen3Snap,
          },
        };
      }

      case 'voice.deleteAndroidQwen3Model': {
        if (!isAndroid) {
          return {
            handled: true,
            result: { ok: false, error: '안드로이드 앱에서만 온디바이스 Qwen3-TTS 모델을 삭제할 수 있습니다.' },
          };
        }
        const modelId = String(params.modelId || '').trim();
        if (!modelId) {
          return { handled: true, result: { ok: false, error: '삭제할 모델 ID가 필요합니다.' } };
        }
        try {
          const del = await deleteQwen3TtsModel(modelId);
          return {
            handled: true,
            result: {
              ok: Boolean(del.ok),
              id: del.modelId || modelId,
              deleted: Boolean(del.deleted),
              freedBytes: Number(del.freedBytes) || 0,
              status: toRonaAndroidQwen3Status(del.status ?? null),
            },
          };
        } catch (err) {
          return {
            handled: true,
            result: {
              ok: false,
              error: err instanceof Error ? err.message : '온디바이스 Qwen3-TTS 모델 삭제에 실패했습니다.',
            },
          };
        }
      }

      case 'voice.installModel': {
        const target = params.target === 'android' ? 'android' : 'pc';
        if (target === 'pc') {
          if (!pcAllowed) {
            return {
              handled: true,
              result: { ok: false, error: 'PC 서버가 연결되어 있지 않거나 외부 클라우드 API 격리 모드입니다.' },
            };
          }
          const ids = Array.isArray(params.ids)
            ? params.ids.map((x) => String(x)).filter(Boolean)
            : typeof params.modelId === 'string' && params.modelId
              ? [params.modelId]
              : [];
          const res = await startPcAudioInstall(settings, ids);
          return {
            handled: true,
            result: {
              ok: Boolean(res.accepted),
              accepted: res.accepted,
              status: res.status,
              error: res.error,
            },
          };
        }
        if (!isAndroid) {
          return { handled: true, result: { ok: false, error: '안드로이드 앱에서만 온디바이스 모델을 설치할 수 있습니다.' } };
        }
        const modelId = String(params.modelId || '');
        if (!modelId) {
          return { handled: true, result: { ok: false, error: '설치할 모델 ID가 필요합니다.' } };
        }
        if (isAndroidQwen3ModelId(modelId)) {
          if (typeof KoraQwen3Tts.downloadModel !== 'function') {
            return {
              handled: true,
              result: { ok: false, error: '안드로이드 기기에서만 온디바이스 Qwen3-TTS 모델을 설치할 수 있습니다.' },
            };
          }
          const { started, modelId: activeModelId } = startAndroidQwen3DownloadAsync(modelId);
          const qwen3Snap = toRonaAndroidQwen3Status(await getQwen3TtsStatus().catch(() => null));
          return {
            handled: true,
            result: {
              ok: true,
              accepted: true,
              started,
              modelId: activeModelId,
              androidQwen3Tts: qwen3Snap,
              status: qwen3Snap,
            },
          };
        }
        if (modelId === 'zonos3-mini' || modelId === 'tts-zonos3-mini') {
          zonosDownloadStartedAt = Date.now();
          zonosCancelledAt = 0;
          androidZonosDownloadState.active = true;
          androidZonosDownloadState.percent = 0;
          androidZonosDownloadState.phase = 'ZONOS3-Mini 모델 다운로드 준비 중...';
          try {
            const zSt = await downloadZonosVoiceModel();
            return { handled: true, result: { ok: Boolean(zSt?.installed), zonosStatus: zSt } };
          } catch (err) {
            return {
              handled: true,
              result: {
                ok: false,
                error: err instanceof Error ? err.message : '모바일 ZONOS3-Mini 모델 설치에 실패했습니다.',
              },
            };
          } finally {
            androidZonosDownloadState.active = false;
            androidZonosDownloadState.phase = '';
          }
        }
        sherpaDownloadStartedAt = Date.now();
        sherpaCancelledAt = 0;
        androidVoiceDownloadState.active = true;
        androidVoiceDownloadState.modelId = modelId;
        androidVoiceDownloadState.percent = 0;
        try {
          const st = await downloadSherpaVoiceModel(modelId);
          return { handled: true, result: { ok: true, sherpaStatus: st } };
        } finally {
          androidVoiceDownloadState.active = false;
          androidVoiceDownloadState.modelId = null;
        }
      }

      case 'voice.deleteModel': {
        const target = params.target === 'android' ? 'android' : 'pc';
        const modelId = String(params.modelId || params.id || '').trim();
        if (!modelId) {
          return { handled: true, result: { ok: false, error: '삭제할 음성 모델 ID가 필요합니다.' } };
        }
        if (target === 'pc') {
          if (!pcAllowed) {
            return {
              handled: true,
              result: { ok: false, error: 'PC 서버가 연결되어 있지 않거나 외부 클라우드 API 격리 모드입니다.' },
            };
          }
          const res = await uninstallPcAudioArtifact(settings, modelId);
          return {
            handled: true,
            result: {
              ok: Boolean(res.ok),
              id: res.id || modelId,
              deleted: Boolean(res.deleted),
              freedBytes: Number(res.freedBytes) || 0,
              stoppedProcess: Boolean(res.stoppedProcess),
              message: res.message,
              error: res.error,
            },
          };
        }
        if (!isAndroid) {
          return {
            handled: true,
            result: { ok: false, error: '안드로이드 앱에서만 기기 음성 모델을 삭제할 수 있습니다.' },
          };
        }
        if (isAndroidQwen3ModelId(modelId)) {
          try {
            const qDel = await deleteQwen3TtsModel(modelId);
            return {
              handled: true,
              result: {
                ok: Boolean(qDel.ok),
                id: qDel.modelId || modelId,
                deleted: Boolean(qDel.deleted),
                freedBytes: Number(qDel.freedBytes) || 0,
                androidQwen3Tts: toRonaAndroidQwen3Status(qDel.status ?? null),
              },
            };
          } catch (err) {
            return {
              handled: true,
              result: {
                ok: false,
                error: err instanceof Error ? err.message : '온디바이스 Qwen3-TTS 모델 삭제에 실패했습니다.',
              },
            };
          }
        }
        const delRes = await deleteNativeVoiceModel(modelId);
        return {
          handled: true,
          result: {
            ok: Boolean(delRes.ok),
            id: delRes.modelId || modelId,
            deleted: Boolean(delRes.deleted),
            freedBytes: Number(delRes.freedBytes) || 0,
            message: delRes.message,
            error: delRes.error,
          },
        };
      }

      case 'voice.cancelInstall': {
        const target = params.target === 'android' ? 'android' : 'pc';
        if (target === 'pc') {
          if (!pcAllowed) return { handled: true, result: { ok: false, status: null } };
          const st = await cancelPcAudioInstall(settings);
          return { handled: true, result: { ok: true, status: st } };
        }
        if (isAndroid) {
          androidQwen3DownloadGen += 1;
          const cancelledAt = Date.now();
          sherpaCancelledAt = cancelledAt;
          zonosCancelledAt = cancelledAt;
          qwen3CancelledAt = cancelledAt;
          androidVoiceDownloadState.active = false;
          androidVoiceDownloadState.modelId = null;
          androidVoiceDownloadState.percent = 0;
          androidVoiceDownloadState.phase = '';
          androidZonosDownloadState.active = false;
          androidZonosDownloadState.percent = 0;
          androidZonosDownloadState.phase = '';
          androidQwen3DownloadState.active = false;
          androidQwen3DownloadState.modelId = '';
          androidQwen3DownloadState.percent = 0;
          androidQwen3DownloadState.downloadedMB = 0;
          androidQwen3DownloadState.totalMB = 0;
          androidQwen3DownloadState.phase = '';
          await Promise.all([
            cancelSherpaVoiceDownload().catch(() => undefined),
            cancelZonosVoiceDownload().catch(() => undefined),
            cancelQwen3TtsDownload().catch(() => undefined),
          ]);
          const postCancelledAt = Date.now();
          sherpaCancelledAt = postCancelledAt;
          zonosCancelledAt = postCancelledAt;
          qwen3CancelledAt = postCancelledAt;
          androidVoiceDownloadState.active = false;
          androidVoiceDownloadState.modelId = null;
          androidVoiceDownloadState.phase = '';
          androidZonosDownloadState.active = false;
          androidZonosDownloadState.phase = '';
          androidQwen3DownloadState.active = false;
          androidQwen3DownloadState.modelId = '';
          androidQwen3DownloadState.phase = '';
        }
        return { handled: true, result: { ok: true } };
      }

      case 'voice.listVoiceBank': {
        const reconciled = pcAllowed
          ? await reconcileVoiceBankWithPcServer(settings).catch(() => null)
          : null;
        const [rawLocals, pcRes] = reconciled
          ? [
              reconciled.locals,
              {
                ok: true as const,
                voices: reconciled.pcVoices,
                deletedVoices: [] as Array<{ id: string; deletedAt: number; name?: string; elevenLabsVoiceId?: string }>,
                folderPath: reconciled.folderPath,
              },
            ]
          : await Promise.all([
              listLocalVoiceBlobs().catch(() => []),
              pcAllowed ? fetchPcVoiceBank(settings).catch(() => null) : Promise.resolve(null),
            ]);
        const serverTombstones =
          pcRes?.ok && Array.isArray(pcRes.deletedVoices) ? pcRes.deletedVoices : [];
        const locals =
          serverTombstones.length > 0
            ? rawLocals.filter((lv) => !findMatchingServerVoiceTombstone(lv, serverTombstones))
            : rawLocals;
        const pcVoices: RonaVoiceBankEntry[] = (pcRes?.ok && Array.isArray(pcRes.voices) ? pcRes.voices : []).map((v) => ({
          id: v.id,
          name: v.name,
          source: 'pc',
          promptText: v.promptText,
          durationSec: v.durationSec,
          sampleRate: v.sampleRate,
          savedFilePath: v.savedFilePath || v.wavFile || undefined,
          audioUrl: getPcVoiceBankAudioUrl(settings, v.id) || undefined,
          syncedToPc: true,
          pcVoiceId: v.id,
          elevenLabsVoiceId: v.elevenLabsVoiceId,
        }));
        const localVoices: RonaVoiceBankEntry[] = locals.map((lv) => ({
          id: lv.id,
          name: lv.name,
          source: 'local',
          promptText: lv.promptText,
          durationSec: lv.durationSec,
          sampleRate: lv.sampleRate,
          sourceFileName: lv.fileName,
          savedFilePath: lv.savedFilePath,
          createdAt: toSafeIsoTimestamp(lv.createdAt),
          syncedToPc: Boolean(lv.pcVoiceBankId),
          pcVoiceId: lv.pcVoiceBankId,
          elevenLabsVoiceId: lv.elevenLabsVoiceId,
        }));
        const folderPath =
          pcRes && typeof (pcRes as unknown as { folderPath?: unknown }).folderPath === 'string'
            ? (pcRes as unknown as { folderPath: string }).folderPath
            : undefined;
        return {
          handled: true,
          result: { pcReady: pcAllowed, pcVoices, localVoices, ...(folderPath ? { folderPath } : {}) },
        };
      }

      case 'voice.listElevenLabsVoices': {
        const routing = getEffectiveVoiceRouting(settings);
        const apiKey = String(params.apiKey || routing.elevenLabsApiKey || '').trim();
        const res = await fetchElevenLabsAccountVoices(apiKey, {
          forceRefresh: params.forceRefresh === true,
        });
        return { handled: true, result: res };
      }

      case 'voice.listElevenLabsModels': {
        const routing = getEffectiveVoiceRouting(settings);
        const apiKey = String(params.apiKey || routing.elevenLabsApiKey || '').trim();
        const res = await fetchElevenLabsModels(apiKey, {
          forceRefresh: params.forceRefresh === true,
        });
        return { handled: true, result: res };
      }

      case 'voice.importVoice': {
        if (signal?.aborted) {
          return { handled: true, result: { ok: false, cancelled: true, error: '보이스 등록이 취소되었습니다.' } };
        }
        if (typeof params.localVoiceId === 'string' && params.localVoiceId && params.syncToPc) {
          if (!pcAllowed) {
            return { handled: true, result: { ok: false, error: 'PC 서버에 연결되어 있지 않습니다.' } };
          }
          const synced = await syncLocalVoiceBlobToPcServer(settings, params.localVoiceId);
          return {
            handled: true,
            result: {
              ok: true,
              localId: synced.localRecord.id,
              pcVoiceId: synced.pcEntry.id,
              savedFilePath: synced.pcEntry.savedFilePath || synced.pcEntry.wavFile || synced.localRecord.savedFilePath,
              entry: {
                id: synced.pcEntry.id,
                name: synced.pcEntry.name,
                source: 'pc',
                durationSec: synced.pcEntry.durationSec,
                promptText: synced.pcEntry.promptText,
                savedFilePath: synced.pcEntry.savedFilePath || synced.pcEntry.wavFile || synced.localRecord.savedFilePath,
              },
            },
          };
        }

        const incomingBuffer = params.wavBuffer instanceof ArrayBuffer ? params.wavBuffer : null;
        const incomingBase64 = typeof params.wavBase64 === 'string' ? params.wavBase64 : '';
        if (!incomingBuffer && !incomingBase64) {
          return { handled: true, result: { ok: false, error: '등록할 WAV 오디오 데이터가 없습니다.' } };
        }
        const wavBuf = incomingBuffer ?? base64ToArrayBuffer(incomingBase64);
        const cleanInputBase64 = incomingBase64
          ? (incomingBase64.includes(',') ? incomingBase64.slice(incomingBase64.indexOf(',') + 1) : incomingBase64)
          : '';
        const rawSourceName = String(params.sourceFileName || params.name || 'voice.wav');
        const alreadyConditioned =
          params.alreadyConditioned === true || params.skipConditioning === true;
        let conditioned: ConditionedReferenceAudio | null = null;
        if (alreadyConditioned) {
          const b64ForPreconditioned = cleanInputBase64 || arrayBufferToBase64Chunked(wavBuf);
          conditioned = buildPreconditionedReferenceFromWav(wavBuf, b64ForPreconditioned, {
            durationSec: typeof params.durationSec === 'number' ? params.durationSec : undefined,
            sampleRate: typeof params.sampleRate === 'number' ? params.sampleRate : undefined,
            waveformPeaks: Array.isArray(params.waveformPeaks)
              ? (params.waveformPeaks as number[])
              : undefined,
          });
        }
        if (!conditioned) {
          conditioned = await conditionAudioArrayBuffer(wavBuf, {
            fileName: rawSourceName,
            mimeType: 'audio/wav',
          });
        }
        if (signal?.aborted) {
          if (conditioned.blobUrl) {
            try {
              URL.revokeObjectURL(conditioned.blobUrl);
            } catch {}
          }
          return { handled: true, result: { ok: false, cancelled: true, error: '보이스 등록이 취소되었습니다.' } };
        }
        const safeWavName = `${rawSourceName.replace(/\.[^.]+$/, '').replace(/[^\w\uAC00-\uD7A3.-]+/g, '_') || 'voice'}.wav`;
        const preassignedVoiceId =
          typeof params.voiceId === 'string' && params.voiceId.trim()
            ? params.voiceId.trim()
            : `lv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        let visibleSavedPath: string | undefined;
        let vaultPath: string | undefined;
        let registered: Awaited<ReturnType<typeof registerConditionedVoice>>;
        try {
          if (isAndroid && typeof KoraOnDevice.saveVoiceWavToVisibleStorage === 'function') {
            const savedRes = await KoraOnDevice.saveVoiceWavToVisibleStorage({
              wavBase64: conditioned.wavBase64,
              fileName: safeWavName,
              voiceId: preassignedVoiceId,
            }).catch(() => null);
            if (savedRes?.ok) {
              if (savedRes.vaultPath) vaultPath = savedRes.vaultPath;
              if (savedRes.savedFilePath) visibleSavedPath = savedRes.savedFilePath;
            }
          }
          const effectiveLocalPath = vaultPath || visibleSavedPath;
          registered = await registerConditionedVoice({
            settings,
            conditioned,
            localId: preassignedVoiceId,
            name: String(params.name || '새 보이스'),
            fileName: safeWavName,
            promptText: typeof params.promptText === 'string' ? params.promptText : '',
            savedFilePath: effectiveLocalPath,
            ...(vaultPath ? { vaultPath } : {}),
            ...(alreadyConditioned ? { alreadyConditioned: true } : {}),
            syncToPcIfConnected: typeof params.syncToPc === 'boolean' ? params.syncToPc : undefined,
          });
        } finally {
          if (conditioned.blobUrl) {
            try {
              URL.revokeObjectURL(conditioned.blobUrl);
            } catch {}
          }
        }
        const resolvedSavedPath =
          registered.pcEntry?.savedFilePath ||
          registered.pcEntry?.wavFile ||
          vaultPath ||
          visibleSavedPath ||
          registered.localRecord.savedFilePath;
        return {
          handled: true,
          result: {
            ok: true,
            localId: registered.localRecord.id,
            pcVoiceId: registered.pcEntry?.id,
            savedFilePath: resolvedSavedPath,
            ...(vaultPath ? { vaultPath } : {}),
            entry: {
              id: registered.pcEntry?.id || registered.localRecord.id,
              name: registered.pcEntry?.name || registered.localRecord.name,
              source: registered.pcEntry ? 'pc' : 'local',
              durationSec: registered.localRecord.durationSec,
              promptText: registered.pcEntry?.promptText || registered.localRecord.promptText,
              savedFilePath: resolvedSavedPath,
            },
          },
        };
      }

      case 'voice.deleteVoice': {
        const voiceId = String(params.voiceId || '');
        const target = String(params.target || 'both');
        if (!voiceId) return { handled: true, result: { ok: false, error: 'voiceId가 필요합니다.' } };
        const localsBefore = await listLocalVoiceBlobs().catch(() => []);
        const matchedLocal = localsBefore.find((lv) => lv.id === voiceId || lv.pcVoiceBankId === voiceId);
        const effectivePcVoiceId = matchedLocal?.pcVoiceBankId || voiceId;
        let pcDeleted = false;
        let pcDeleteError = '';
        let localDeleted = false;
        const deletedLocalIds = new Set<string>();

        if (target === 'pc' || target === 'both') {
          if (!pcAllowed || !hasPcServerConfigured(settings)) {
            if (target === 'pc') {
              return {
                handled: true,
                result: { ok: false, error: 'PC 서버에 연결되어 있지 않아 삭제할 수 없습니다.' },
              };
            }
            pcDeleteError = 'PC 서버에 연결되어 있지 않아 기기 사본만 삭제했습니다.';
          } else {
            try {
              const delRes = await deletePcVoiceBankEntry(settings, effectivePcVoiceId);
              if (delRes?.ok) {
                pcDeleted = true;
              } else if (target === 'pc') {
                return {
                  handled: true,
                  result: { ok: false, error: 'PC 서버에서 목소리를 삭제하지 못했습니다.' },
                };
              } else {
                pcDeleteError = 'PC 서버에서 목소리를 삭제하지 못했습니다.';
              }
            } catch (err) {
              const raw = err instanceof Error ? err.message : String(err);
              const isNotFound = /404|not\s*found|찾을 수 없|존재하지/i.test(raw);
              const isConnErr =
                /연결|초과|timeout|fetch|network|abort|failed to fetch|econn/i.test(raw);
              const friendlyErr = isConnErr
                ? 'PC 서버에 연결되어 있지 않아 삭제할 수 없습니다.'
                : raw || 'PC 서버 목소리 삭제에 실패했습니다.';
              if (isNotFound && target === 'both') {
                pcDeleted = true;
              } else if (target === 'pc') {
                return {
                  handled: true,
                  result: { ok: false, error: friendlyErr },
                };
              } else {
                // target === 'both': do NOT abort before deleting the local device copy
                pcDeleteError = friendlyErr;
              }
            }
          }
        }

        if (target === 'local' || target === 'both') {
          try {
            if (matchedLocal) {
              await deleteLocalVoiceBlob(matchedLocal.id);
              deletedLocalIds.add(matchedLocal.id);
              localDeleted = true;
            } else if (target === 'local') {
              await deleteLocalVoiceBlob(voiceId);
              deletedLocalIds.add(voiceId);
              localDeleted = true;
            }
          } catch (err) {
            return {
              handled: true,
              result: {
                ok: false,
                error:
                  err instanceof Error && err.message
                    ? err.message
                    : '기기 저장 목소리 삭제에 실패했습니다.',
              },
            };
          }
        }

        // PC 보이스 삭제 시 동일 PC ID에 연결된 로컬 복사본도 함께 정리해 reconcile 시 좀비 부활 방지
        if (target === 'pc' || target === 'both') {
          try {
            const locals = await listLocalVoiceBlobs().catch(() => []);
            for (const lv of locals) {
              if (
                lv.id === voiceId ||
                lv.pcVoiceBankId === voiceId ||
                lv.pcVoiceBankId === effectivePcVoiceId
              ) {
                await deleteLocalVoiceBlob(lv.id).catch(() => undefined);
                deletedLocalIds.add(lv.id);
                localDeleted = true;
              }
            }
          } catch {
            // ignore secondary local cleanup errors
          }
        }

        // If target === 'both' had NO local copy at all and PC deletion failed, report explicit failure.
        if (target === 'both' && !pcDeleted && !localDeleted && pcDeleteError) {
          return {
            handled: true,
            result: {
              ok: false,
              localDeleted: false,
              pcDeleted: false,
              error: pcDeleteError,
            },
          };
        }

        // Record tombstones so deleted voices cannot revive during PC/device reconciliation
        const tombstoneIds = new Set<string>([voiceId]);
        if (matchedLocal?.id) tombstoneIds.add(matchedLocal.id);
        if (effectivePcVoiceId && (target === 'pc' || target === 'both')) {
          tombstoneIds.add(effectivePcVoiceId);
        }
        for (const id of deletedLocalIds) tombstoneIds.add(id);
        for (const id of tombstoneIds) {
          if (id) {
            try {
              recordVoiceBankDeletion(id);
            } catch {
              // Ignore tombstone persistence errors
            }
          }
        }

        // Clear dangling voice references across ALL characters (not just the currently selected character)
        if (deps.onUpdateCharacter) {
          for (const ch of deps.getCharacters()) {
            const vp = ch.voiceProfile;
            if (!vp) continue;
            const matchesPc =
              Boolean(vp.voiceBankId) &&
              (vp.voiceBankId === voiceId ||
                vp.voiceBankId === effectivePcVoiceId ||
                (matchedLocal?.pcVoiceBankId ? vp.voiceBankId === matchedLocal.pcVoiceBankId : false));
            const localBlobId = vp.localVoiceBlobId;
            const matchesLocal =
              typeof localBlobId === 'string' &&
              localBlobId.length > 0 &&
              (localBlobId === voiceId ||
                (matchedLocal?.id ? localBlobId === matchedLocal.id : false) ||
                deletedLocalIds.has(localBlobId));
            if (!matchesPc && !matchesLocal) continue;

            const nextVp: CharacterVoiceProfile = { ...vp };
            let changed = false;
            if (target === 'both') {
              if (nextVp.voiceBankId !== undefined) {
                nextVp.voiceBankId = undefined;
                changed = true;
              }
              if (nextVp.localVoiceBlobId !== undefined) {
                nextVp.localVoiceBlobId = undefined;
                changed = true;
              }
            } else if (target === 'local') {
              if (matchesLocal && nextVp.localVoiceBlobId !== undefined) {
                nextVp.localVoiceBlobId = undefined;
                changed = true;
              }
            } else if (target === 'pc') {
              if (matchesPc && nextVp.voiceBankId !== undefined) {
                nextVp.voiceBankId = undefined;
                changed = true;
              }
            }
            if (changed) {
              if (!nextVp.voiceBankId && !nextVp.localVoiceBlobId && nextVp.mode === 'cloned_voice') {
                nextVp.sampleLabel = undefined;
              }
              deps.onUpdateCharacter({
                ...ch,
                voiceProfile: nextVp,
                updatedAt: new Date().toISOString(),
              });
            }
          }
        }

        if (target === 'both' && pcDeleteError && localDeleted) {
          return {
            handled: true,
            result: {
              ok: true,
              partial: true,
              localDeleted: true,
              pcDeleted: false,
              pcError: pcDeleteError,
              message: '기기 저장 목소리를 삭제했습니다. PC 서버 연결 시 동기화됩니다.',
            },
          };
        }
        return { handled: true, result: { ok: true, localDeleted, pcDeleted } };
      }

      case 'voice.renameVoice': {
        const voiceId = String(params.voiceId || '').trim();
        const newName = String(params.name || '').trim();
        if (!voiceId || !newName) {
          return { handled: true, result: { ok: false, error: '변경할 목소리 이름을 입력해 주세요.' } };
        }
        const localsBefore = await listLocalVoiceBlobs().catch(() => []);
        const matchedLocal = localsBefore.find((lv) => lv.id === voiceId || lv.pcVoiceBankId === voiceId);
        const updatedLocal = matchedLocal ? await renameLocalVoiceBlob(matchedLocal.id, newName) : null;
        let pcRenamed = false;
        const pcTargetId = matchedLocal?.pcVoiceBankId || voiceId;
        if (pcAllowed && hasPcServerConfigured(settings) && pcTargetId) {
          try {
            const pcRes = await renamePcVoiceBankEntry(settings, pcTargetId, newName);
            if (pcRes?.ok) pcRenamed = true;
          } catch {
            // Local-only voice may not exist on PC server
          }
        }
        if (!updatedLocal && !pcRenamed) {
          return { handled: true, result: { ok: false, error: '이름을 변경할 목소리를 찾지 못했습니다.' } };
        }
        const finalName = updatedLocal?.name || newName;
        // Keep character voiceProfile sampleLabel synchronized for both local and PC voice bindings
        for (const ch of deps.getCharacters()) {
          if (
            ch.voiceProfile?.localVoiceBlobId === voiceId ||
            (matchedLocal && ch.voiceProfile?.localVoiceBlobId === matchedLocal.id) ||
            ch.voiceProfile?.voiceBankId === voiceId ||
            ch.voiceProfile?.voiceBankId === pcTargetId
          ) {
            deps.onUpdateCharacter?.({
              ...ch,
              voiceProfile: {
                ...ch.voiceProfile,
                sampleLabel: finalName,
              },
              updatedAt: new Date().toISOString(),
            });
          }
        }
        return { handled: true, result: { ok: true, voiceId: updatedLocal?.id || voiceId, name: finalName } };
      }

      case 'voice.pullElevenLabs': {
        if (signal?.aborted) {
          return { handled: true, result: { ok: false, cancelled: true, error: '보이스 가져오기가 취소되었습니다.' } };
        }
        const routing = getEffectiveVoiceRouting(settings);
        const apiKey = String(params.apiKey || routing.elevenLabsApiKey || '').trim();
        const historyItemId = typeof params.historyItemId === 'string' ? params.historyItemId.trim() : '';
        const voiceId = typeof params.voiceId === 'string' ? params.voiceId.trim() : '';
        const requestedSampleId = typeof params.sampleId === 'string' ? params.sampleId.trim() : '';
        const name = typeof params.name === 'string' && params.name.trim() ? params.name.trim() : 'ElevenLabs 보이스';
        if (!apiKey) {
          return { handled: true, result: { ok: false, error: 'ElevenLabs API 키가 필요합니다.' } };
        }
        if (!historyItemId && !voiceId) {
          return { handled: true, result: { ok: false, error: '기록 ID 또는 보이스 ID가 필요합니다.' } };
        }
        if (pcAllowed) {
          try {
            const res = await pullElevenLabsVoiceToPcServer(
              settings,
              {
                apiKey,
                historyItemId: historyItemId || undefined,
                voiceId: voiceId || undefined,
                sampleId: requestedSampleId || undefined,
                name,
                promptText: typeof params.promptText === 'string' && params.promptText.trim() ? params.promptText.trim() : undefined,
                language: 'ko',
              },
              signal
            );
            if (res.ok && res.voice) {
              const pcVoice = res.voice;
              const pcSavedPath = pcVoice.savedFilePath || pcVoice.wavFile || undefined;
              let localId: string | undefined;
              let localVaultPath: string | undefined;
              let localVisiblePath: string | undefined;
              try {
                const fetched = await fetchPcVoiceBankAudioBase64(settings, pcVoice.id, signal).catch(() => null);
                if (fetched?.base64 && !signal?.aborted) {
                  const safePullName = `${(pcVoice.name || pcVoice.id).replace(/[^\w\uAC00-\uD7A3.-]+/g, '_') || 'voice'}.wav`;
                  const localRecordId = `pc_${pcVoice.id}`;
                  if (isAndroid && typeof KoraOnDevice.saveVoiceWavToVisibleStorage === 'function') {
                    const savedRes = await KoraOnDevice.saveVoiceWavToVisibleStorage({
                      wavBase64: fetched.base64,
                      fileName: safePullName,
                      voiceId: localRecordId,
                    }).catch(() => null);
                    if (savedRes?.ok) {
                      if (savedRes.vaultPath) localVaultPath = savedRes.vaultPath;
                      if (savedRes.savedFilePath) localVisiblePath = savedRes.savedFilePath;
                    }
                  }
                  const now = Date.now();
                  clearVoiceBankDeletion(pcVoice.id);
                  clearVoiceBankDeletion(localRecordId);
                  const savedLocal = await saveLocalVoiceBlob({
                    id: localRecordId,
                    name: pcVoice.name || name,
                    characterId: pcVoice.characterId,
                    fileName: pcVoice.sourceFileName || safePullName,
                    promptText:
                      pcVoice.promptText ||
                      (typeof params.promptText === 'string' ? params.promptText.trim() : ''),
                    language: pcVoice.language || 'ko',
                    durationSec: Number(pcVoice.durationSec) || 0,
                    sampleRate: Number(pcVoice.sampleRate) || 24000,
                    wavBase64: fetched.base64,
                    waveformPeaks: Array.isArray(pcVoice.peaks) ? pcVoice.peaks : [],
                    pcVoiceBankId: pcVoice.id,
                    savedFilePath: localVaultPath || localVisiblePath || pcSavedPath,
                    ...(localVaultPath ? { vaultPath: localVaultPath } : {}),
                    elevenLabsVoiceId: pcVoice.elevenLabsVoiceId || voiceId || undefined,
                    elevenLabsHistoryItemId: pcVoice.elevenLabsHistoryItemId || historyItemId || undefined,
                    createdAt: Number.isFinite(pcVoice.createdAt) ? pcVoice.createdAt : now,
                    updatedAt: Number.isFinite(pcVoice.updatedAt) ? pcVoice.updatedAt : now,
                  });
                  localId = savedLocal.id;
                }
              } catch {
                /* PC pull succeeded; local offline copy failure must not fail the pull */
              }
              return {
                handled: true,
                result: {
                  ok: true,
                  voiceId: pcVoice.id,
                  localId,
                  pcVoiceId: pcVoice.id,
                  elevenLabsVoiceId: pcVoice.elevenLabsVoiceId || voiceId || undefined,
                  savedFilePath: pcSavedPath || localVaultPath || localVisiblePath,
                  ...(localVaultPath ? { vaultPath: localVaultPath } : {}),
                  name: pcVoice.name,
                  message: localId
                    ? '샘플을 PC와 기기 보이스 보관함에 저장했습니다.'
                    : '샘플을 PC 보이스 보관함에 저장했습니다.',
                },
              };
            }
          } catch {
            if (signal?.aborted) {
              return { handled: true, result: { ok: false, cancelled: true, error: '보이스 가져오기가 취소되었습니다.' } };
            }
            /* PC 서버 404 또는 미연결 시 절대 멈추지 않고 즉시 클라이언트 직접 다운로드로 폴백 */
          }
        }
        let audioBuf: ArrayBuffer;
        let promptText = typeof params.promptText === 'string' ? params.promptText : '';
        let fetchedName = name;
        let resolvedElevenLabsVoiceId = voiceId || '';
        if (historyItemId) {
          const safeId = encodeURIComponent(historyItemId);
          const metaRes = await fetch(`https://api.elevenlabs.io/v1/history/${safeId}`, {
            headers: { 'xi-api-key': apiKey },
            ...(signal ? { signal } : {}),
          });
          if (!metaRes.ok) throw new Error('일레븐랩스 기록 정보를 불러오지 못했습니다.');
          const meta = (await metaRes.json()) as { text?: string; voice_name?: string; voice_id?: string };
          if (meta.text) promptText = meta.text.trim();
          if (meta.voice_name) fetchedName = meta.voice_name;
          if (meta.voice_id && !resolvedElevenLabsVoiceId) {
            resolvedElevenLabsVoiceId = meta.voice_id.trim();
          }
          const audioRes = await fetch(`https://api.elevenlabs.io/v1/history/${safeId}/audio`, {
            headers: { 'xi-api-key': apiKey },
            ...(signal ? { signal } : {}),
          });
          if (!audioRes.ok) throw new Error('일레븐랩스 기록 오디오를 불러오지 못했습니다.');
          audioBuf = await audioRes.arrayBuffer();
        } else {
          const safeId = encodeURIComponent(voiceId);
          const metaRes = await fetch(`https://api.elevenlabs.io/v1/voices/${safeId}`, {
            headers: { 'xi-api-key': apiKey },
            ...(signal ? { signal } : {}),
          });
          if (!metaRes.ok) throw new Error('일레븐랩스 보이스 정보를 불러오지 못했습니다.');
          const meta = (await metaRes.json()) as {
            name?: string;
            preview_url?: string;
            samples?: Array<{ sample_id?: string }>;
          };
          if (meta.name) fetchedName = meta.name;
          const candidateSampleId =
            requestedSampleId ||
            (Array.isArray(meta.samples)
              ? meta.samples.find((s) => typeof s?.sample_id === 'string' && s.sample_id.trim())?.sample_id?.trim() || ''
              : '');
          let sampleBuf: ArrayBuffer | null = null;
          if (candidateSampleId) {
            try {
              const sampleRes = await fetch(
                `https://api.elevenlabs.io/v1/voices/${safeId}/samples/${encodeURIComponent(candidateSampleId)}/audio`,
                { headers: { 'xi-api-key': apiKey }, ...(signal ? { signal } : {}) }
              );
              if (sampleRes.ok) {
                const buf = await sampleRes.arrayBuffer();
                if (buf.byteLength > 0) sampleBuf = buf;
              }
            } catch {
              if (signal?.aborted) {
                return { handled: true, result: { ok: false, cancelled: true, error: '보이스 가져오기가 취소되었습니다.' } };
              }
              /* 클론 원본 샘플 실패 시 preview_url 폴백 */
            }
          }
          if (sampleBuf) {
            audioBuf = sampleBuf;
          } else {
            if (!meta.preview_url) throw new Error('해당 보이스에 원본 샘플 또는 미리듣기 오디오가 없습니다.');
            const audioRes = await fetch(meta.preview_url, signal ? { signal } : undefined);
            if (!audioRes.ok) throw new Error('미리듣기 오디오를 불러오지 못했습니다.');
            audioBuf = await audioRes.arrayBuffer();
          }
        }
        const safeWavName = `${(fetchedName || historyItemId || voiceId).replace(/[^\w\uAC00-\uD7A3.-]+/g, '_') || 'voice'}.wav`;
        const conditioned = await conditionAudioArrayBuffer(audioBuf, {
          fileName: `${historyItemId || voiceId}.mp3`,
          mimeType: 'audio/mpeg',
        });
        const preassignedVoiceId = `el_${(resolvedElevenLabsVoiceId || historyItemId || Date.now().toString(36)).replace(/[^\w-]+/g, '_')}`;
        let visibleSavedPath: string | undefined;
        let vaultPath: string | undefined;
        let reg: Awaited<ReturnType<typeof registerConditionedVoice>>;
        try {
          if (isAndroid && typeof KoraOnDevice.saveVoiceWavToVisibleStorage === 'function') {
            const savedRes = await KoraOnDevice.saveVoiceWavToVisibleStorage({
              wavBase64: conditioned.wavBase64,
              fileName: safeWavName,
              voiceId: preassignedVoiceId,
            }).catch(() => null);
            if (savedRes?.ok) {
              if (savedRes.vaultPath) vaultPath = savedRes.vaultPath;
              if (savedRes.savedFilePath) visibleSavedPath = savedRes.savedFilePath;
            }
          }
          const effectiveLocalPath = vaultPath || visibleSavedPath;
          reg = await registerConditionedVoice({
            settings,
            conditioned,
            name: fetchedName,
            fileName: safeWavName,
            promptText,
            savedFilePath: effectiveLocalPath,
            ...(vaultPath ? { vaultPath } : {}),
            elevenLabsVoiceId: resolvedElevenLabsVoiceId || undefined,
            elevenLabsHistoryItemId: historyItemId || undefined,
            syncToPcIfConnected: false,
          });
        } finally {
          if (conditioned.blobUrl) {
            try {
              URL.revokeObjectURL(conditioned.blobUrl);
            } catch {}
          }
        }
        const resolvedSavedPath = vaultPath || visibleSavedPath || reg.localRecord.savedFilePath;
        return {
          handled: true,
          result: {
            ok: true,
            voiceId: reg.localRecord.id,
            localId: reg.localRecord.id,
            pcVoiceId: reg.pcEntry?.id,
            elevenLabsVoiceId: resolvedElevenLabsVoiceId || undefined,
            savedFilePath: resolvedSavedPath,
            ...(vaultPath ? { vaultPath } : {}),
            name: reg.localRecord.name,
            message: '샘플을 기기 보이스 보관함에 저장했습니다.',
          },
        };
      }

      case 'voice.exportVoiceToDownloads': {
        const voiceId = String(params.voiceId || '').trim();
        const source = params.source === 'pc' ? 'pc' : 'local';
        if (!voiceId) {
          return { handled: true, result: { ok: false, error: '저장할 보이스 ID가 필요합니다.' } };
        }
        let wavBase64 = '';
        let fileName = `${voiceId}.wav`;
        if (source === 'local') {
          const rec = await getLocalVoiceBlob(voiceId).catch(() => null);
          if (!rec?.wavBase64) {
            return { handled: true, result: { ok: false, error: '로컬 보이스 WAV 데이터를 찾지 못했습니다.' } };
          }
          wavBase64 = rec.wavBase64;
          const clean = (rec.name || rec.fileName || voiceId).replace(/\.[^.]+$/, '').replace(/[^\w\uAC00-\uD7A3.-]+/g, '_');
          fileName = `${clean || voiceId}.wav`;
        } else {
          const fetched = await fetchPcVoiceBankAudioBase64(settings, voiceId, signal).catch(() => null);
          if (!fetched?.base64) {
            return { handled: true, result: { ok: false, error: 'PC 서버에서 WAV 파일을 내려받지 못했습니다.' } };
          }
          wavBase64 = fetched.base64;
          fileName = `pc-${voiceId}.wav`;
        }

        if (isAndroid && typeof KoraOnDevice.saveVoiceWavToVisibleStorage === 'function') {
          const savedRes = await KoraOnDevice.saveVoiceWavToVisibleStorage({
            wavBase64,
            fileName,
            voiceId,
          });
          return {
            handled: true,
            result: {
              ok: Boolean(savedRes.ok),
              savedFilePath: savedRes.savedFilePath,
              ...(savedRes.vaultPath ? { vaultPath: savedRes.vaultPath } : {}),
            },
          };
        }
        const wavBytes = new Uint8Array(base64ToArrayBuffer(wavBase64));
        const blob = new Blob([wavBytes], { type: 'audio/wav' });
        await downloadBlobCrossPlatform(blob, fileName, 'RonaVoices');
        return {
          handled: true,
          result: { ok: true, savedFilePath: `Download/RONA/voices/${fileName}` },
        };
      }

      case 'voice.openVoicesFolder': {
        const desktopBridge = getDesktopBridge() as unknown as {
          openVoicesFolder?: () => Promise<{ ok: boolean; folderPath?: string; error?: string }>;
        } | null;
        if (desktopBridge && typeof desktopBridge.openVoicesFolder === 'function') {
          const res = await desktopBridge.openVoicesFolder();
          return { handled: true, result: res };
        }
        if (pcAllowed) {
          const res = await openPcVoicesFolder(settings).catch((err) => ({
            ok: false,
            error: err instanceof Error ? err.message : 'PC 보이스 폴더를 열지 못했습니다.',
          }));
          return { handled: true, result: res };
        }
        return {
          handled: true,
          result: { ok: false, error: '저장 폴더 열기는 PC 데스크톱 또는 PC 서버 연결 상태에서 지원됩니다.' },
        };
      }

      case 'voice.getRouting': {
        const eff = getEffectiveVoiceRouting(settings);
        return {
          handled: true,
          result: {
            ...eff,
            defaultClonedVoiceBankId: eff.defaultClonedVoiceBankId || '',
            defaultClonedLocalVoiceBlobId: eff.defaultClonedLocalVoiceBlobId || '',
            defaultClonedVoiceName: eff.defaultClonedVoiceName || '',
            defaultClonedPromptText: eff.defaultClonedPromptText || '',
            elevenLabsAudioTagsEnabled: settings.elevenLabsAudioTagsEnabled !== false,
            ...(typeof settings.elevenLabsStability === 'number'
              ? { elevenLabsStability: settings.elevenLabsStability }
              : {}),
            ...(typeof settings.elevenLabsSimilarityBoost === 'number'
              ? { elevenLabsSimilarityBoost: settings.elevenLabsSimilarityBoost }
              : {}),
            ...(typeof settings.elevenLabsStyle === 'number'
              ? { elevenLabsStyle: settings.elevenLabsStyle }
              : {}),
          },
        };
      }

      case 'voice.updateRouting': {
        const cur = getEffectiveVoiceRouting(settings);
        const rawPatch = params as Record<string, unknown>;
        const merged: VoiceRoutingConfig = {
          ...DEFAULT_KOREAN_VOICE_ROUTING,
          ...cur,
          ...(params as Partial<VoiceRoutingConfig>),
          ...(rawPatch.defaultClonedVoiceBankId !== undefined
            ? {
                defaultClonedVoiceBankId:
                  typeof rawPatch.defaultClonedVoiceBankId === 'string'
                    ? rawPatch.defaultClonedVoiceBankId.trim()
                    : '',
              }
            : {}),
          ...(rawPatch.defaultClonedLocalVoiceBlobId !== undefined
            ? {
                defaultClonedLocalVoiceBlobId:
                  typeof rawPatch.defaultClonedLocalVoiceBlobId === 'string'
                    ? rawPatch.defaultClonedLocalVoiceBlobId.trim()
                    : '',
              }
            : {}),
          ...(rawPatch.defaultClonedVoiceName !== undefined
            ? {
                defaultClonedVoiceName:
                  typeof rawPatch.defaultClonedVoiceName === 'string'
                    ? rawPatch.defaultClonedVoiceName.trim()
                    : '',
              }
            : {}),
          ...(rawPatch.defaultClonedPromptText !== undefined
            ? {
                defaultClonedPromptText:
                  typeof rawPatch.defaultClonedPromptText === 'string'
                    ? rawPatch.defaultClonedPromptText.trim()
                    : '',
              }
            : {}),
          ...(rawPatch.elevenLabsModelId !== undefined
            ? {
                elevenLabsModelId: normalizeElevenLabsModelIdV4(
                  rawPatch.elevenLabsModelId
                ) as VoiceRoutingConfig['elevenLabsModelId'],
              }
            : {}),
        };
        const next: VoiceRoutingConfig = getEffectiveVoiceRouting({
          ...settings,
          voiceRouting: merged,
        });
        const extraSettingsPatch: Partial<EngineSettings> = {};
        if (typeof rawPatch.elevenLabsAudioTagsEnabled === 'boolean') {
          extraSettingsPatch.elevenLabsAudioTagsEnabled = rawPatch.elevenLabsAudioTagsEnabled;
        }
        if (typeof rawPatch.elevenLabsStability === 'number' && Number.isFinite(rawPatch.elevenLabsStability)) {
          extraSettingsPatch.elevenLabsStability = Math.max(0, Math.min(1, rawPatch.elevenLabsStability));
        }
        if (typeof rawPatch.elevenLabsSimilarityBoost === 'number' && Number.isFinite(rawPatch.elevenLabsSimilarityBoost)) {
          extraSettingsPatch.elevenLabsSimilarityBoost = Math.max(0, Math.min(1, rawPatch.elevenLabsSimilarityBoost));
        }
        if (typeof rawPatch.elevenLabsStyle === 'number' && Number.isFinite(rawPatch.elevenLabsStyle)) {
          extraSettingsPatch.elevenLabsStyle = Math.max(0, Math.min(1, rawPatch.elevenLabsStyle));
        }
        deps.onUpdateSettings?.({ voiceRouting: next, ...extraSettingsPatch });
        return {
          handled: true,
          result: {
            ...next,
            elevenLabsAudioTagsEnabled:
              extraSettingsPatch.elevenLabsAudioTagsEnabled ?? settings.elevenLabsAudioTagsEnabled !== false,
            ...(extraSettingsPatch.elevenLabsStability !== undefined || typeof settings.elevenLabsStability === 'number'
              ? { elevenLabsStability: extraSettingsPatch.elevenLabsStability ?? settings.elevenLabsStability }
              : {}),
            ...(extraSettingsPatch.elevenLabsSimilarityBoost !== undefined || typeof settings.elevenLabsSimilarityBoost === 'number'
              ? { elevenLabsSimilarityBoost: extraSettingsPatch.elevenLabsSimilarityBoost ?? settings.elevenLabsSimilarityBoost }
              : {}),
            ...(extraSettingsPatch.elevenLabsStyle !== undefined || typeof settings.elevenLabsStyle === 'number'
              ? { elevenLabsStyle: extraSettingsPatch.elevenLabsStyle ?? settings.elevenLabsStyle }
              : {}),
          },
        };
      }

      case 'voice.designVoice': {
        if (signal?.aborted) {
          return { handled: true, result: { ok: false, cancelled: true, error: '보이스 디자인 생성이 취소되었습니다.' } };
        }
        const description = String(params.description || '').trim();
        const text = String(params.text || '').trim();
        if (!description) {
          return { handled: true, result: { ok: false, error: '목소리 묘사를 입력해 주세요.' } };
        }
        if (!text) {
          return { handled: true, result: { ok: false, error: '생성할 샘플 대사를 입력해 주세요.' } };
        }
        const speed =
          typeof params.speed === 'number' && Number.isFinite(params.speed)
            ? Math.max(0.8, Math.min(1.2, params.speed))
            : 1.0;
        const pitch =
          typeof params.pitch === 'number' && Number.isFinite(params.pitch)
            ? Math.max(0.5, Math.min(2.0, params.pitch))
            : undefined;
        const language = typeof params.language === 'string' ? params.language : 'ko';
        const preferDevice = params.preferDevice === true;
        const provider = typeof params.provider === 'string' && params.provider.trim() ? params.provider.trim() : undefined;
        const modelId = typeof params.modelId === 'string' && params.modelId.trim() ? params.modelId.trim() : undefined;

        // preferDevice === true이고 안드로이드 기기면 PC 우선 분기를 건너뛰고 온디바이스 엔진을 직접 실행
        const tryPcFirst = pcAllowed && !(preferDevice && isAndroid);
        let pcError = '';
        if (tryPcFirst) {
          try {
            const res = await designVoiceViaPcServer(
              settings,
              {
                description,
                text,
                speed,
                ...(pitch !== undefined ? { pitch } : {}),
                language,
                ...(provider ? { provider } : {}),
              },
              signal
            );
            if (res?.ok && res.audioBase64) {
              return {
                handled: true,
                result: {
                  ok: true,
                  audioBase64: res.audioBase64,
                  mimeType: res.mimeType || 'audio/wav',
                  durationSec: res.durationSec,
                  sampleRate: res.sampleRate || 24000,
                },
              };
            }
            pcError = res?.error || res?.message || '';
          } catch (err) {
            if (signal?.aborted) {
              return {
                handled: true,
                result: { ok: false, cancelled: true, error: '보이스 디자인 생성이 취소되었습니다.' },
              };
            }
            pcError = err instanceof Error ? err.message : '보이스 디자인 생성에 실패했습니다.';
          }
        }

        if (signal?.aborted) {
          return {
            handled: true,
            result: { ok: false, cancelled: true, error: '보이스 디자인 생성이 취소되었습니다.' },
          };
        }

        if (isAndroid) {
          const unbindAbort = bindAndroidQwen3Abort(signal, isAndroid);
          try {
            const runOnDeviceDesign = deps.onDeviceQwen3VoiceOverride?.designVoice ?? designOnDeviceQwen3Voice;
            const onDeviceRes = await runOnDeviceDesign({
              description,
              text,
              speed,
              ...(pitch !== undefined ? { pitch } : {}),
              language,
              ...(modelId ? { modelId } : {}),
            });
            if (signal?.aborted) {
              return {
                handled: true,
                result: { ok: false, cancelled: true, error: '보이스 디자인 생성이 취소되었습니다.' },
              };
            }
            return {
              handled: true,
              result: {
                ok: Boolean(onDeviceRes?.ok && onDeviceRes.audioBase64),
                audioBase64: onDeviceRes?.audioBase64,
                mimeType: onDeviceRes?.mimeType || 'audio/wav',
                durationSec: onDeviceRes?.durationSec,
                sampleRate: onDeviceRes?.sampleRate || 24000,
                error: onDeviceRes?.error,
              },
            };
          } catch (err) {
            if (signal?.aborted) {
              return {
                handled: true,
                result: { ok: false, cancelled: true, error: '보이스 디자인 생성이 취소되었습니다.' },
              };
            }
            return {
              handled: true,
              result: {
                ok: false,
                error:
                  err instanceof Error
                    ? err.message
                    : pcError || '온디바이스 보이스 디자인 생성에 실패했습니다.',
              },
            };
          } finally {
            unbindAbort();
          }
        }

        return {
          handled: true,
          result: {
            ok: false,
            error: pcError || 'PC 서버가 연결되어 있지 않습니다.',
          },
        };
      }

      case 'voice.synthesizeCustomVoice': {
        if (signal?.aborted) {
          return { handled: true, result: { ok: false, cancelled: true, error: '커스텀 보이스 합성이 취소되었습니다.' } };
        }
        const speaker = String(params.speaker || '').trim();
        const text = String(params.text || '').trim();
        if (!speaker) {
          return { handled: true, result: { ok: false, error: '기본 화자를 선택해 주세요.' } };
        }
        if (!text) {
          return { handled: true, result: { ok: false, error: '미리듣기 대사를 입력해 주세요.' } };
        }
        const instruction =
          typeof params.instruction === 'string' && params.instruction.trim()
            ? params.instruction.trim()
            : undefined;
        const speed =
          typeof params.speed === 'number' && Number.isFinite(params.speed) ? params.speed : undefined;
        const pitch =
          typeof params.pitch === 'number' && Number.isFinite(params.pitch)
            ? Math.max(0.5, Math.min(2.0, params.pitch))
            : undefined;
        const language = typeof params.language === 'string' ? params.language : 'ko';
        const preferDevice = params.preferDevice === true;

        // preferDevice === true이고 안드로이드 기기면 PC 우선 분기를 건너뛰고 온디바이스 Qwen3-TTS를 직접 실행
        const tryPcFirst = pcAllowed && !(preferDevice && isAndroid);
        let pcError = '';
        if (tryPcFirst) {
          try {
            const res = await synthesizeCustomVoiceViaPcServer(
              settings,
              {
                speaker,
                instruction,
                text,
                speed,
                ...(pitch !== undefined ? { pitch } : {}),
                language,
              },
              signal
            );
            if (res?.ok && res.audioBase64) {
              return {
                handled: true,
                result: {
                  ok: true,
                  speaker: res.speaker || speaker,
                  audioBase64: res.audioBase64,
                  mimeType: res.mimeType || 'audio/wav',
                  durationSec: res.durationSec,
                  sampleRate: res.sampleRate || 24000,
                },
              };
            }
            pcError = res?.error || res?.message || '';
          } catch (err) {
            if (signal?.aborted) {
              return {
                handled: true,
                result: { ok: false, cancelled: true, error: '커스텀 보이스 합성이 취소되었습니다.' },
              };
            }
            pcError = err instanceof Error ? err.message : '커스텀 보이스 합성에 실패했습니다.';
          }
        }

        if (signal?.aborted) {
          return {
            handled: true,
            result: { ok: false, cancelled: true, error: '커스텀 보이스 합성이 취소되었습니다.' },
          };
        }

        if (isAndroid) {
          const unbindAbort = bindAndroidQwen3Abort(signal, isAndroid);
          try {
            const runOnDeviceCustom =
              deps.onDeviceQwen3VoiceOverride?.synthesizeCustomVoice ?? synthesizeOnDeviceQwen3CustomVoice;
            const onDeviceRes = await runOnDeviceCustom({
              speaker,
              instruction,
              text,
              speed,
              ...(pitch !== undefined ? { pitch } : {}),
              language,
            });
            if (signal?.aborted) {
              return {
                handled: true,
                result: { ok: false, cancelled: true, error: '커스텀 보이스 합성이 취소되었습니다.' },
              };
            }
            return {
              handled: true,
              result: {
                ok: Boolean(onDeviceRes?.ok && onDeviceRes.audioBase64),
                speaker: onDeviceRes?.speaker || speaker,
                audioBase64: onDeviceRes?.audioBase64,
                mimeType: onDeviceRes?.mimeType || 'audio/wav',
                durationSec: onDeviceRes?.durationSec,
                sampleRate: onDeviceRes?.sampleRate || 24000,
                error: onDeviceRes?.error,
              },
            };
          } catch (err) {
            if (signal?.aborted) {
              return {
                handled: true,
                result: { ok: false, cancelled: true, error: '커스텀 보이스 합성이 취소되었습니다.' },
              };
            }
            return {
              handled: true,
              result: {
                ok: false,
                error:
                  err instanceof Error
                    ? err.message
                    : pcError || '온디바이스 커스텀 보이스 합성에 실패했습니다.',
              },
            };
          } finally {
            unbindAbort();
          }
        }

        return {
          handled: true,
          result: {
            ok: false,
            error: pcError || 'PC 서버가 연결되어 있지 않습니다.',
          },
        };
      }

      case 'voice.speak':
      case 'voice.previewSpeak': {
        if (signal?.aborted) {
          return { handled: true, result: { ok: false, cancelled: true, error: '음성 재생이 취소되었습니다.' } };
        }
        if (!params.text && (typeof params.localVoiceBlobId === 'string' || typeof params.voiceBankId === 'string')) {
          const localId = typeof params.localVoiceBlobId === 'string' ? params.localVoiceBlobId.trim() : '';
          const pcVoiceId = typeof params.voiceBankId === 'string' ? params.voiceBankId.trim() : '';
          if (localId) {
            const rec = await getLocalVoiceBlob(localId);
            if (rec?.wavBase64) {
              return {
                handled: true,
                result: { ok: true, audioDataUrl: `data:audio/wav;base64,${rec.wavBase64}` },
              };
            }
          }
          if (pcVoiceId) {
            const locals = await listLocalVoiceBlobs().catch(() => []);
            const matchedLocal = locals.find((lv) => lv.id === pcVoiceId || lv.pcVoiceBankId === pcVoiceId);
            if (matchedLocal?.wavBase64) {
              return {
                handled: true,
                result: { ok: true, audioDataUrl: `data:audio/wav;base64,${matchedLocal.wavBase64}` },
              };
            }
            try {
              const fetched = await fetchPcVoiceBankAudioBase64(settings, pcVoiceId, signal);
              if (fetched?.base64) {
                return {
                  handled: true,
                  result: { ok: true, audioDataUrl: `data:${fetched.mimeType};base64,${fetched.base64}` },
                };
              }
            } catch {
              if (signal?.aborted) {
                return { handled: true, result: { ok: false, cancelled: true, error: '음성 재생이 취소되었습니다.' } };
              }
              // Fall through to error below
            }
          }
          return { handled: true, result: { ok: false, error: '원본 음성 샘플을 불러올 수 없습니다.' } };
        }
        const text = String(params.text || '').trim();
        if (!text) return { handled: true, result: { ok: false, error: '미리듣기 문장이 비어 있습니다.' } };
        const charId = typeof params.characterId === 'string' ? params.characterId : '';
        const baseChar = charId ? deps.getCharacters().find((c) => c.id === charId) : undefined;
        const overrideProfile = params.voiceProfile as CharacterVoiceProfile | undefined;
        const effectiveChar =
          baseChar && overrideProfile
            ? { ...baseChar, voiceProfile: overrideProfile }
            : baseChar
              ? baseChar
              : overrideProfile
                ? {
                    id: charId || 'voice-preview-override',
                    name: overrideProfile.sampleLabel || '미리듣기',
                    voiceProfile: overrideProfile,
                  }
                : undefined;
        const rawEmotionKey =
          typeof params.emotionKey === 'string' && params.emotionKey.trim()
            ? params.emotionKey.trim()
            : '';
        const rawEmotionIntensity =
          typeof params.emotionIntensity === 'number' && Number.isFinite(params.emotionIntensity)
            ? Math.max(0.1, Math.min(1.0, params.emotionIntensity))
            : 0.85;
        const onSpeakAbort = () => {
          void stopUnifiedTts();
          if (isAndroid) void stopQwen3Tts();
        };
        if (signal) {
          signal.addEventListener('abort', onSpeakAbort, { once: true });
        }
        try {
          await speakWithUnifiedTts({
            itemId: String(params.itemId || 'voice-studio-preview'),
            text,
            settings,
            character: effectiveChar,
            emotion: rawEmotionKey
              ? {
                  key: rawEmotionKey,
                  intensity: rawEmotionIntensity,
                  source: 'tag',
                  updatedAt: Date.now(),
                }
              : undefined,
            isPreviewSample: method === 'voice.previewSpeak',
          });
        } finally {
          if (signal) signal.removeEventListener('abort', onSpeakAbort);
        }
        if (signal?.aborted) {
          return { handled: true, result: { ok: false, cancelled: true, error: '음성 재생이 취소되었습니다.' } };
        }
        return { handled: true, result: { ok: true, engineLabel: getUnifiedTtsState().engineLabel } };
      }

      case 'voice.stopSpeak': {
        await stopUnifiedTts();
        if (isAndroid) {
          await stopQwen3Tts().catch(() => undefined);
        }
        return { handled: true, result: { ok: true } };
      }

      case 'voice.listCharacters': {
        const chars = deps.getCharacters().map((c) => ({
          id: c.id,
          name: c.name,
          subtitle: c.subtitle,
          avatar: c.avatar,
          voiceProfile: c.voiceProfile,
        }));
        return { handled: true, result: chars };
      }

      case 'voice.updateCharacterVoice': {
        const characterId = String(params.characterId || '');
        const target = deps.getCharacters().find((c) => c.id === characterId);
        if (!target) {
          return { handled: true, result: { ok: false } };
        }
        const voiceProfile = (params.voiceProfile ?? undefined) as CharacterVoiceProfile | undefined;
        const updated: CharacterCard = {
          ...target,
          voiceProfile,
          updatedAt: new Date().toISOString(),
        };
        deps.onUpdateCharacter?.(updated);
        return {
          handled: true,
          result: {
            ok: true,
            character: {
              id: updated.id,
              name: updated.name,
              subtitle: updated.subtitle,
              avatar: updated.avatar,
              voiceProfile: updated.voiceProfile,
            },
          },
        };
      }
    }
  }

  // ==================== AI CORE LAB RPCs ====================
  if (method.startsWith('aicore.')) {
    const isAndroid = isNativeAndroidApp();
    const settings = deps.getSettings();
    const models = deps.getModels();
    const cfg: MlKitGenAiSettings = settings.mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;

    switch (method) {
      case 'aicore.getState': {
        return { handled: true, result: await buildAiCoreState(deps, false) };
      }

      case 'aicore.checkCapabilities': {
        return { handled: true, result: await buildAiCoreState(deps, true) };
      }

      case 'aicore.downloadFeature': {
        if (params.action === 'clearError') {
          const fid = String(params.feature || '') as MlKitGenAiFeatureId;
          if (fid) clearMlKitFeatureDownloadError(fid);
          return {
            handled: true,
            result: {
              ok: true,
              message: '오류 상태를 초기화했습니다.',
              state: await buildAiCoreState(deps, false),
            },
          };
        }
        if (params.action === 'enqueueCuratedPackage' && typeof params.packageId === 'string') {
          const pkg = CURATED_ONDEVICE_PACKAGES.find((p) => p.id === params.packageId);
          if (!pkg) {
            return { handled: true, result: { ok: false, error: '추천 패키지를 찾을 수 없습니다.' } };
          }
          await enqueueOrStartHubDownload(pkg);
          return {
            handled: true,
            result: {
              ok: true,
              message: `${pkg.name} 다운로드를 대기열에 추가했습니다.`,
              state: await buildAiCoreState(deps, false),
            },
          };
        }

        const feature = String(params.feature || '');
        if (!isAndroid) {
          return { handled: true, result: { ok: false, error: '안드로이드 실기기에서만 다운로드할 수 있습니다.' } };
        }
        if (feature === 'base') {
          await KoraOnDevice.downloadAiCoreModel();
          return {
            handled: true,
            result: {
              ok: true,
              message: 'Gemini Nano 베이스 모델 준비가 완료되었습니다.',
              state: await buildAiCoreState(deps, true),
            },
          };
        }
        const fid = feature as MlKitGenAiFeatureId;
        clearMlKitFeatureDownloadError(fid);
        await downloadMlKitFeature(fid);
        return {
          handled: true,
          result: {
            ok: true,
            message: '온디바이스 모델 다운로드가 완료되었습니다.',
            state: await buildAiCoreState(deps, true),
          },
        };
      }

      case 'aicore.cancelDownload': {
        const fid = String(params.feature || '') as MlKitGenAiFeatureId;
        if (isAndroid && fid) {
          await cancelMlKitFeatureDownload(fid);
        }
        return { handled: true, result: { ok: true, state: await buildAiCoreState(deps, false) } };
      }

      case 'aicore.releaseFeature': {
        const fid = String(params.feature || 'all') as MlKitGenAiFeatureId | 'all';
        if (isAndroid) {
          await releaseMlKitFeature(fid);
          await refreshAiCoreStatus().catch(() => null);
        }
        return { handled: true, result: { ok: true, state: await buildAiCoreState(deps, false) } };
      }

      case 'aicore.updateSettings': {
        const nextEnginePatch: Partial<EngineSettings> = {};
        if (typeof params.activeLlmRuntime === 'string') {
          nextEnginePatch.activeLlmRuntime = params.activeLlmRuntime as EngineSettings['activeLlmRuntime'];
        }
        const mlKitKeys: Array<keyof MlKitGenAiSettings> = [
          'enabled',
          'disabledFeatures',
          'disabledAgentTools',
          'enableAgentToolsInChat',
          'enableSemanticGallerySearch',
          'enableSemanticRagRerank',
          'preferredSpeechLocale',
          'preferredTtsVoice',
          'preferredTtsRate',
          'preferredTtsPitch',
          'customFeatureModels',
        ];
        const mlKitPatch: Partial<MlKitGenAiSettings> = {};
        let hasMlKitPatch = false;
        for (const k of mlKitKeys) {
          if (k in params) {
            (mlKitPatch as Record<string, unknown>)[k] = params[k];
            hasMlKitPatch = true;
          }
        }
        if (hasMlKitPatch) {
          nextEnginePatch.mlKitGenAi = { ...cfg, ...mlKitPatch };
        }
        if (Object.keys(nextEnginePatch).length > 0) {
          deps.onUpdateSettings?.(nextEnginePatch);
        }
        if (
          isAndroid &&
          typeof params.slotBindFeature === 'string' &&
          typeof KoraOnDevice.setMlKitFeatureModelSlot === 'function'
        ) {
          await KoraOnDevice.setMlKitFeatureModelSlot({
            feature: params.slotBindFeature as MlKitGenAiFeatureId,
            path: typeof params.slotBindPath === 'string' ? params.slotBindPath : '',
          }).catch(() => undefined);
        }
        return { handled: true, result: await buildAiCoreState(deps, false) };
      }

      case 'aicore.runPlayground': {
        const mode = String(params.mode || '');
        if (mode === 'pick_model_file') {
          if (!isAndroid || typeof KoraOnDevice.pickModelFile !== 'function') {
            return { handled: true, result: { ok: false, error: '안드로이드 기기에서만 파일 선택을 지원합니다.' } };
          }
          const picked = await KoraOnDevice.pickModelFile({ strictModelExt: true });
          if (!picked?.path) {
            return { handled: true, result: { ok: false } };
          }
          return {
            handled: true,
            result: {
              ok: true,
              data: {
                name: picked.name || picked.path.split(/[/\\]/).pop() || '로컬 모델',
                path: picked.path,
                sizeBytes: picked.sizeBytes,
              },
            },
          };
        }

        if (mode === 'prompt') {
          const prompt = String(params.prompt || '').trim();
          const gate = await checkMlKitFeatureReadyOrExplain('prompt');
          if (!gate.ready) {
            return { handled: true, result: { ok: false, error: gate.message || '프롬프트 기능을 사용할 수 없습니다.' } };
          }
          const res = await KoraOnDevice.generateAiCoreStream({
            systemInstruction: 'Respond concisely and helpfully.',
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.4,
            maxOutputTokens: 512,
            requestId: `aicore-mod-${Date.now()}`,
          });
          return { handled: true, result: { ok: true, text: res.text || '' } };
        }

        if (mode === 'proofread') {
          const gate = await checkMlKitFeatureReadyOrExplain('proofreading');
          if (!gate.ready) return { handled: true, result: { ok: false, error: gate.message } };
          const res = await proofreadWithMlKit({ text: String(params.text || ''), settings, models });
          return { handled: true, result: { ok: true, text: res.text } };
        }

        if (mode === 'rewrite') {
          const gate = await checkMlKitFeatureReadyOrExplain('rewriting');
          if (!gate.ready) return { handled: true, result: { ok: false, error: gate.message } };
          const res = await rewriteWithMlKit({
            text: String(params.text || ''),
            tone: (params.tone as MlKitRewriteTone) || 'friendly',
            settings,
            models,
          });
          return { handled: true, result: { ok: true, text: res.text } };
        }

        if (mode === 'summarize') {
          const gate = await checkMlKitFeatureReadyOrExplain('summarization');
          if (!gate.ready) return { handled: true, result: { ok: false, error: gate.message } };
          const summary = await summarizeWithMlKit({
            text: String(params.text || ''),
            settings,
            models,
            inputType: 'article',
            outputType: 'three_bullets',
          });
          return { handled: true, result: { ok: true, text: summary } };
        }

        if (mode === 'image_description') {
          const gate = await checkMlKitFeatureReadyOrExplain('image_description');
          if (!gate.ready) return { handled: true, result: { ok: false, error: gate.message } };
          const res = await describeImageWithMlKit({
            imageDataUrl: String(params.imageDataUrl || ''),
            settings,
            models,
          });
          return { handled: true, result: { ok: true, text: res } };
        }

        if (mode === 'speech_recognition_start') {
          const gate = await checkMlKitFeatureReadyOrExplain('speech_recognition');
          if (!gate.ready) return { handled: true, result: { ok: false, error: gate.message } };
          const text = await new Promise<string>((resolve, reject) => {
            let latest = '';
            void startMlKitStt({
              settings,
              models,
              onPartial: (t) => { latest = t; },
              onFinal: (t) => { latest = t; },
              onCompleted: () => resolve(latest),
              onError: (msg) => reject(new Error(msg)),
            }).catch(reject);
          });
          return { handled: true, result: { ok: true, text } };
        }

        if (mode === 'speech_recognition_stop') {
          await stopMlKitStt();
          return { handled: true, result: { ok: true } };
        }

        if (mode === 'speech_translation_start') {
          const gate = await checkMlKitFeatureReadyOrExplain('speech_translation');
          if (!gate.ready) return { handled: true, result: { ok: false, error: gate.message } };
          const text = await new Promise<string>((resolve, reject) => {
            let latest = '';
            void startMlKitSpeechTranslation({
              settings,
              models,
              sourceLocale: String(params.sourceLocale || cfg.preferredSpeechLocale || 'ko-KR'),
              targetLocale: String(params.targetLocale || 'en-US'),
              onText: (t) => { latest = t; },
              onCompleted: () => resolve(latest),
              onError: (msg) => reject(new Error(msg)),
            }).catch(reject);
          });
          return { handled: true, result: { ok: true, text } };
        }

        if (mode === 'speech_translation_stop') {
          await stopMlKitSpeechTranslation();
          return { handled: true, result: { ok: true } };
        }

        if (mode === 'tts_speak') {
          if (!isAndroid) {
            if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
              window.speechSynthesis.cancel();
              const u = new SpeechSynthesisUtterance(String(params.text || ''));
              u.lang = String(params.locale || cfg.preferredSpeechLocale || 'ko-KR');
              u.rate = Number(params.speechRate) || 1.0;
              u.pitch = Number(params.pitch) || 1.0;
              window.speechSynthesis.speak(u);
              return { handled: true, result: { ok: true } };
            }
            return { handled: true, result: { ok: false, error: '안드로이드 기기에서 음성 합성을 지원합니다.' } };
          }
          const gate = await checkMlKitFeatureReadyOrExplain('text_to_speech');
          if (!gate.ready) return { handled: true, result: { ok: false, error: gate.message } };
          await speakWithMlKitTts({
            itemId: String(params.itemId || 'aicore-mod-tts'),
            text: String(params.text || ''),
            settings,
            models,
            locale: typeof params.locale === 'string' ? params.locale : undefined,
            voiceName: typeof params.voiceName === 'string' ? params.voiceName : undefined,
            speechRate: typeof params.speechRate === 'number' ? params.speechRate : undefined,
            pitch: typeof params.pitch === 'number' ? params.pitch : undefined,
          });
          return { handled: true, result: { ok: true } };
        }

        if (mode === 'tts_stop') {
          await stopMlKitTts();
          return { handled: true, result: { ok: true } };
        }

        if (mode === 'embedding') {
          const gate = await checkMlKitFeatureReadyOrExplain('embedding');
          if (!gate.ready) return { handled: true, result: { ok: false, error: gate.message } };
          const [a, b] = await Promise.all([
            embedWithMlKit({
              text: String(params.textA || ''),
              taskType: 'semantic_similarity',
              settings,
              models,
              isBackground: false,
            }),
            embedWithMlKit({
              text: String(params.textB || ''),
              taskType: 'semantic_similarity',
              settings,
              models,
              isBackground: false,
            }),
          ]);
          return {
            handled: true,
            result: {
              ok: true,
              similarity: cosineSimilarity(a.vector, b.vector),
              data: { dim: a.dimension, sig: a.modelSignature || b.modelSignature || '온디바이스' },
            },
          };
        }

        return { handled: true, result: { ok: false, error: `지원하지 않는 테스트 모드입니다: ${mode}` } };
      }
    }
  }

  // ==================== AGENT HUB RPCs ====================
  if (method.startsWith('agents.')) {
    await hydrateAgentHubFromIdb().catch(() => undefined);
    const settings = deps.getSettings();
    const models = deps.getModels();

    switch (method) {
      case 'agents.getState': {
        return { handled: true, result: buildAgentsState(deps) };
      }

      case 'agents.saveAgent': {
        const raw = (params.agent || params) as Partial<KoraCustomAgent>;
        const name = String(raw.name || '').trim();
        if (!name) throw new Error('에이전트 이름이 필요합니다.');
        const current = loadCustomAgents();
        const now = new Date().toISOString();
        let saved: KoraCustomAgent;
        let next: KoraCustomAgent[];
        if (raw.id && current.some((a) => a.id === raw.id)) {
          saved = {
            ...current.find((a) => a.id === raw.id)!,
            ...raw,
            id: raw.id,
            name,
            toolIds: Array.isArray(raw.toolIds) ? (raw.toolIds as MlKitAgentToolId[]) : [],
            skillIds: Array.isArray(raw.skillIds) ? raw.skillIds.map(String) : [],
            updatedAt: now,
          };
          next = current.map((a) => (a.id === raw.id ? saved : a));
        } else {
          saved = {
            id: raw.id || `agent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name,
            icon: raw.icon || '🤖',
            description: raw.description || '',
            systemPrompt: raw.systemPrompt || '',
            engineMode: raw.engineMode || 'inherit',
            localModelId: raw.localModelId || '',
            toolIds: Array.isArray(raw.toolIds) ? (raw.toolIds as MlKitAgentToolId[]) : [],
            skillIds: Array.isArray(raw.skillIds) ? raw.skillIds.map(String) : [],
            temperature: typeof raw.temperature === 'number' ? raw.temperature : 0.7,
            updatedAt: now,
          };
          next = [saved, ...current];
        }
        saveCustomAgents(next);
        return { handled: true, result: { ok: true, agent: saved, state: buildAgentsState(deps) } };
      }

      case 'agents.deleteAgent': {
        const agentId = String(params.agentId || '');
        const next = loadCustomAgents().filter((a) => a.id !== agentId);
        saveCustomAgents(next);
        if (agentId) {
          recordSyncDeletion('presets', `agent:${agentId}`);
          flushAllPendingPersistedWrites();
          if (loadActiveChatAgentId() === agentId) saveActiveChatAgentId('');
          if (loadActiveWorkshopAgentId() === agentId) saveActiveWorkshopAgentId('');
        }
        return { handled: true, result: { ok: true, state: buildAgentsState(deps) } };
      }

      case 'agents.setActiveAgents': {
        if ('chatAgentId' in params) {
          saveActiveChatAgentId(String(params.chatAgentId || ''));
        }
        if ('workshopAgentId' in params) {
          saveActiveWorkshopAgentId(String(params.workshopAgentId || ''));
        }
        return { handled: true, result: { ok: true, state: buildAgentsState(deps) } };
      }

      case 'agents.saveSkill': {
        const raw = (params.skill || params) as Partial<KoraCustomSkill> & { markdown?: string };
        const current = loadCustomSkills();
        const now = new Date().toISOString();
        let saved: KoraCustomSkill;
        let next: KoraCustomSkill[];

        if (typeof raw.markdown === 'string' && raw.markdown.trim()) {
          const parsed = parseSkillMarkdown(raw.markdown, String(raw.name || 'SKILL.md'));
          saved = {
            ...parsed,
            id: `skill-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            enabled: true,
            updatedAt: now,
          };
          next = [saved, ...current];
        } else {
          const name = String(raw.name || '').trim();
          if (!name) throw new Error('스킬 이름이 필요합니다.');
          if (raw.id && current.some((s) => s.id === raw.id)) {
            saved = {
              ...current.find((s) => s.id === raw.id)!,
              ...raw,
              id: raw.id,
              name,
              updatedAt: now,
            };
            next = current.map((s) => (s.id === raw.id ? saved : s));
          } else {
            saved = {
              id: raw.id || `skill-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name,
              ...(raw.category ? { category: String(raw.category).trim() } : {}),
              description: raw.description || '',
              trigger: raw.trigger || '',
              instructions: raw.instructions || '',
              enabled: raw.enabled !== false,
              sourceFileName: raw.sourceFileName,
              updatedAt: now,
            };
            next = [saved, ...current];
          }
        }
        saveCustomSkills(next);
        return { handled: true, result: { ok: true, skill: saved, state: buildAgentsState(deps) } };
      }

      case 'agents.deleteSkill': {
        const skillId = String(params.skillId || '');
        const nextSkills = loadCustomSkills().filter((s) => s.id !== skillId);
        saveCustomSkills(nextSkills);
        if (skillId) {
          recordSyncDeletion('presets', `skill:${skillId}`);
          const cleanedAgents = loadCustomAgents().map((a) => ({
            ...a,
            skillIds: a.skillIds.filter((id) => id !== skillId),
          }));
          saveCustomAgents(cleanedAgents);
          flushAllPendingPersistedWrites();
        }
        return { handled: true, result: { ok: true, state: buildAgentsState(deps) } };
      }

      case 'agents.updateRouting': {
        if (params.action === 'importBundle') {
          const incomingAgents = Array.isArray(params.agents) ? (params.agents as KoraCustomAgent[]) : [];
          const incomingSkills = Array.isArray(params.skills) ? (params.skills as KoraCustomSkill[]) : [];
          if (incomingSkills.length > 0) {
            const byId = new Map(loadCustomSkills().map((s) => [s.id, s]));
            for (const s of incomingSkills) if (s?.id && s?.name) byId.set(s.id, s);
            saveCustomSkills(Array.from(byId.values()));
          }
          if (incomingAgents.length > 0) {
            const byId = new Map(loadCustomAgents().map((a) => [a.id, a]));
            for (const a of incomingAgents) if (a?.id && a?.name) byId.set(a.id, a);
            saveCustomAgents(Array.from(byId.values()));
          }
          return { handled: true, result: { ok: true, state: buildAgentsState(deps) } };
        }

        if (params.action === 'testAgent') {
          const agents = loadCustomAgents();
          const skills = loadCustomSkills();
          const agent =
            (params.agent as KoraCustomAgent | undefined) ||
            agents.find((a) => a.id === String(params.agentId || ''));
          const prompt = String(params.prompt || '').trim();
          if (!agent || !prompt) {
            return { handled: true, result: { ok: false, error: '테스트할 에이전트와 프롬프트가 필요합니다.' } };
          }
          const composedSystem = composeAgentSystemPrompt(agent, skills);
          const logs: string[] = [
            `장착 도구: ${agent.toolIds.length > 0 ? agent.toolIds.join(', ') : '없음'}`,
            `활성 스킬: ${skills.filter((s) => agent.skillIds.includes(s.id) && s.enabled).map((s) => s.name).join(', ') || '없음'}`,
          ];
          try {
            const overrideSettings = resolveEffectiveSettingsForCustomAgent(settings, agent, models);
            if (overrideSettings.activeLlmRuntime === 'aicore') {
              if (!isNativeAndroidApp()) {
                return {
                  handled: true,
                  result: {
                    ok: true,
                    logs,
                    output: `에이전트 "${agent.name}" 구성 검증 완료.\n\n적용 지침:\n${composedSystem.slice(0, 600)}`,
                  },
                };
              }
              const sandboxTools: MlKitRegisteredTool[] = [
                {
                  definition: {
                    name: 'search_lorebook',
                    description: '로어북 검색',
                    parameters: { query: { type: 'string', description: '검색어' } },
                  },
                  execute: async (args: Record<string, unknown>) => {
                    logs.push(`도구 호출 · 로어북 검색: ${String(args.query || '')}`);
                    return { query: String(args.query || ''), matches: [] };
                  },
                },
                {
                  definition: {
                    name: 'search_ltm',
                    description: '장기 기억 검색',
                    parameters: { query: { type: 'string', description: '검색어' } },
                  },
                  execute: async (args: Record<string, unknown>) => {
                    logs.push(`도구 호출 · 장기 기억 검색: ${String(args.query || '')}`);
                    return { query: String(args.query || ''), matches: [] };
                  },
                },
              ].filter((t) => agent.toolIds.includes(t.definition.name as MlKitAgentToolId));

              const res = await runMlKitAgentWithTools({
                sessionId: `agent-mod-test-${agent.id}`,
                systemInstruction: composedSystem,
                userMessage: prompt,
                settings,
                models,
                temperature: agent.temperature ?? 0.7,
                tools: sandboxTools,
              });
              return { handled: true, result: { ok: true, logs, output: res.text || '' } };
            }

            const res = await sendLocalLlmChat(
              overrideSettings,
              composedSystem,
              [{ role: 'user', content: prompt }],
              undefined,
              settings.userPersonaName || '사용자'
            );
            return { handled: true, result: { ok: true, logs, output: res.text || '' } };
          } catch (err) {
            return { handled: true, result: { ok: false, logs, error: formatMlKitError(err) } };
          }
        }

        return { handled: true, result: { ok: true, state: buildAgentsState(deps) } };
      }
    }
  }

  // ==================== WEBUI STUDIO RPCs ====================
  if (method.startsWith('webui.')) {
    const settings = deps.getSettings();
    const isNative = isNativeAndroidApp();

    switch (method) {
      case 'webui.getState': {
        return { handled: true, result: await buildWebUiState(deps) };
      }

      case 'webui.saveState': {
        const settingsPatch: Partial<EngineSettings> = {};
        if (typeof params.comfyBaseUrl === 'string') settingsPatch.comfyBaseUrl = normalizeUrl(params.comfyBaseUrl);
        if (typeof params.forgeBaseUrl === 'string') settingsPatch.forgeBaseUrl = normalizeUrl(params.forgeBaseUrl);
        if (typeof params.customImageApiUrl === 'string') {
          settingsPatch.customImageApiUrl = normalizeUrl(params.customImageApiUrl);
        }
        if (Object.keys(settingsPatch).length > 0) {
          deps.onUpdateSettings?.(settingsPatch);
        }
        if (Array.isArray(params.bookmarks)) {
          const cleanBm = params.bookmarks as RonaWebUiBookmark[];
          schedulePersistedWrite(PERSIST_KEYS.WEBUI_BOOKMARKS, cleanBm);
          try {
            localStorage.setItem(WEBUI_BOOKMARKS_LS_KEY, JSON.stringify(cleanBm));
          } catch {}
        }
        if (typeof params.desktopMode === 'boolean' || typeof params.autoDownloadGallery === 'boolean') {
          const prev = await loadWebUiPrefsAndBookmarks();
          schedulePersistedWrite(PERSIST_KEYS.WEBUI_PREFS, {
            desktopMode: typeof params.desktopMode === 'boolean' ? params.desktopMode : prev.desktopMode,
            autoDownloadGallery:
              typeof params.autoDownloadGallery === 'boolean'
                ? params.autoDownloadGallery
                : prev.autoDownloadGallery,
          });
        }
        return { handled: true, result: await buildWebUiState(deps) };
      }

      case 'webui.openNativeBrowser': {
        const targetUrl = normalizeUrl(String(params.url || ''));
        if (!targetUrl) {
          return { handled: true, result: { ok: false, error: '올바른 WebUI 주소가 필요합니다.' } };
        }
        if (!isNative) {
          return { handled: true, result: { ok: false, error: '안드로이드 앱에서만 네이티브 브라우저를 실행할 수 있습니다.' } };
        }
        let csvText = '';
        if (params.includeKoreanCsv !== false) {
          try {
            const loaded = await loadActiveKoreanTagDictionaryAsync();
            csvText = exportActiveKoreanTagCsv(loaded.entries, 10000);
          } catch {}
        }
        await KoraOnDevice.openWebUiBrowser({
          url: targetUrl,
          title: typeof params.title === 'string' ? params.title : '웹 스튜디오',
          desktopMode: params.desktopMode !== false,
          autoCapture: params.autoCapture !== false,
          comfyUrl: normalizeUrl(String(params.comfyUrl || settings.comfyBaseUrl || 'http://127.0.0.1:8188')),
          forgeUrl: normalizeUrl(String(params.forgeUrl || settings.forgeBaseUrl || 'http://127.0.0.1:7860')),
          customUrl: normalizeUrl(String(params.customUrl || settings.customImageApiUrl || '')),
          koreanCsv: csvText,
        });
        return { handled: true, result: { ok: true } };
      }

      case 'webui.drainCapturedImages': {
        const stored = await loadGalleryImagesFromIdb().catch(() => []);
        if (!isNative) {
          return {
            handled: true,
            result: {
              ok: true,
              addedCount: 0,
              captured: [],
              gallery: mapGalleryItemsForBridge(stored as unknown as Array<Record<string, unknown>>),
            },
          };
        }
        const synced = await syncUnifiedGalleryFromNative(stored);
        return {
          handled: true,
          result: {
            ok: true,
            addedCount: synced.addedCount,
            captured: [],
            gallery: mapGalleryItemsForBridge(synced.items as unknown as Array<Record<string, unknown>>),
          },
        };
      }

      case 'webui.importCapturedToGallery': {
        let addedCount = 0;
        const incoming = Array.isArray(params.items)
          ? (params.items as Array<{ dataUrl: string; prompt?: string; model?: string; width?: number; height?: number }>)
          : [];
        for (const item of incoming) {
          if (!item?.dataUrl) continue;
          await saveGalleryImageToIdb({
            id: `webui-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            dataUrl: item.dataUrl,
            prompt: item.prompt || '',
            negativePrompt: '',
            width: item.width || 0,
            height: item.height || 0,
            model: item.model || 'WebUI',
            backend: 'comfyui',
            seed: 0,
            steps: 0,
            cfgScale: 0,
            sampler: '',
            createdAt: new Date().toISOString(),
          });
          addedCount += 1;
        }
        let gallery = await loadGalleryImagesFromIdb().catch(() => []);
        if (isNative && params.syncNative !== false) {
          const synced = await syncUnifiedGalleryFromNative(gallery);
          gallery = synced.items;
          addedCount += synced.addedCount;
        }
        return {
          handled: true,
          result: {
            ok: true,
            addedCount,
            gallery: mapGalleryItemsForBridge(gallery as unknown as Array<Record<string, unknown>>),
          },
        };
      }
    }
  }

  // ==================== TAG DICTIONARY RPCs (v1.4.0) ====================
  if (method.startsWith('tags.')) {
    switch (method) {
      case 'tags.getStatus': {
        return { handled: true, result: await getKoreanTagDictionaryStatus() };
      }
      case 'tags.search': {
        const query = typeof params.query === 'string' ? params.query : '';
        const category = typeof params.category === 'string' ? params.category : undefined;
        const limit = typeof params.limit === 'number' ? params.limit : 60;
        const found = await searchKoreanTagsWithFilters({ query, category, limit });
        return {
          handled: true,
          result: {
            items: found.items.map((item) => ({
              tag: item.tag,
              rawTag: item.rawTag,
              ko: item.ko,
              category: item.category,
              keywords: item.keywords,
              description: item.description,
              tagCategory: item.tagCategory,
              postCount: item.postCount,
              isCustom: item.isCustom,
            })),
            total: found.total,
            query,
            category,
          },
        };
      }
      case 'tags.importCsv': {
        const csvText = typeof params.csvText === 'string' ? params.csvText : '';
        if (!csvText.trim()) {
          return { handled: true, result: { ok: false, count: 0, sizeBytes: 0, error: 'CSV 내용이 비어 있습니다.' } };
        }
        const imported = await importKoreanTagDictionaryCsv(csvText, {
          sourceVersion: typeof params.sourceVersion === 'string' ? params.sourceVersion : undefined,
          fileName: typeof params.fileName === 'string' ? params.fileName : 'korean-tags.csv',
        });
        return { handled: true, result: imported };
      }
      case 'tags.clearDictionary': {
        return { handled: true, result: await clearKoreanTagBaseDictionary() };
      }
      case 'tags.listCustomTags': {
        return { handled: true, result: await listUserCustomTags() };
      }
      case 'tags.upsertCustomTag': {
        const saved = await upsertUserCustomTag({
          tag: String(params.tag || ''),
          ko: String(params.ko || ''),
          category: typeof params.category === 'string' ? params.category : undefined,
          keywords: typeof params.keywords === 'string' ? params.keywords : undefined,
          description: typeof params.description === 'string' ? params.description : undefined,
        });
        return { handled: true, result: { ok: true, ...saved } };
      }
      case 'tags.deleteCustomTag': {
        const tag = String(params.tag || '');
        const res = await deleteUserCustomTag(tag);
        return { handled: true, result: { ok: true, ...res } };
      }
    }
  }

  // ==================== CHARACTER WORKSHOP RPCs (v1.4.0) ====================
  if (method.startsWith('workshop.')) {
    const settings = deps.getSettings();
    switch (method) {
      case 'workshop.listCharacters': {
        return {
          handled: true,
          result: deps.getCharacters().map(toWorkshopCharacter),
        };
      }
      case 'workshop.getCharacter': {
        const id = String(params.id || '');
        const found = deps.getCharacters().find((c) => c.id === id);
        if (!found) return { handled: true, result: null };
        const loadedMedia = await loadSingleCharAssetsFromIdb(found.id).catch(() => null);
        const resolvedAssets =
          loadedMedia && loadedMedia.assets.length > 0 ? loadedMedia.assets : found.assets;
        const resolvedExpressions =
          loadedMedia?.expressionImages && Object.keys(loadedMedia.expressionImages).length > 0
            ? loadedMedia.expressionImages
            : found.expressionImages;
        return {
          handled: true,
          result: toWorkshopCharacter({
            ...found,
            avatar: loadedMedia?.avatar || found.avatar,
            assets: resolvedAssets,
            ...(resolvedExpressions ? { expressionImages: resolvedExpressions } : {}),
          }),
        };
      }
      case 'workshop.saveCharacter': {
        const raw = (params.character || params) as Partial<RonaWorkshopCharacterRecord>;
        const name = String(raw?.name || '').trim();
        if (!name) throw new Error('캐릭터 이름이 필요합니다.');
        const existing = raw.id ? deps.getCharacters().find((c) => c.id === raw.id) : undefined;
        const nowIso = new Date().toISOString();
        const nextCard: CharacterCard = {
          ...(existing || {
            id: raw.id || `char-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            spec: 'charx' as const,
            name,
            subtitle: '',
            creator: '사용자',
            version: '1.0',
            avatar: '',
            description: '',
            personality: '',
            scenario: '',
            firstMessage: '',
            alternateGreetings: [],
            mesExample: '',
            systemPrompt: '',
            postHistoryInstructions: '',
            tags: [],
            lorebook: [],
            loreSettings: {
              scanDepth: 6,
              tokenBudget: 1500,
              recursiveScanning: true,
              fullWordMatching: false,
            },
            regexScripts: [],
            assets: [],
            responseLang: '한국어' as const,
            auxStatusMode: 'off' as const,
          }),
          name,
          subtitle: typeof raw.subtitle === 'string' ? raw.subtitle : existing?.subtitle || '',
          description: typeof raw.description === 'string' ? raw.description : existing?.description || '',
          personality: typeof raw.personality === 'string' ? raw.personality : existing?.personality || '',
          scenario: typeof raw.scenario === 'string' ? raw.scenario : existing?.scenario || '',
          firstMessage: typeof raw.firstMessage === 'string' ? raw.firstMessage : existing?.firstMessage || '',
          alternateGreetings: Array.isArray(raw.alternateGreetings)
            ? raw.alternateGreetings.map((s) => String(s))
            : existing?.alternateGreetings || [],
          mesExample: typeof raw.mesExample === 'string' ? raw.mesExample : existing?.mesExample || '',
          systemPrompt: typeof raw.systemPrompt === 'string' ? raw.systemPrompt : existing?.systemPrompt || '',
          postHistoryInstructions:
            typeof raw.postHistoryInstructions === 'string'
              ? raw.postHistoryInstructions
              : existing?.postHistoryInstructions || '',
          creatorNotes: typeof raw.creatorNotes === 'string' ? raw.creatorNotes : existing?.creatorNotes,
          tags: Array.isArray(raw.tags) ? raw.tags.map((s) => String(s)) : existing?.tags || [],
          avatar: typeof raw.avatar === 'string' ? raw.avatar : existing?.avatar || '',
          visualAppearance:
            typeof raw.visualAppearance === 'string' ? raw.visualAppearance : existing?.visualAppearance,
          visualOutfits: Array.isArray(raw.visualOutfits)
            ? raw.visualOutfits.map((o, idx) => ({
                id: o.id || `outfit-${idx}`,
                name: String(o.name || ''),
                prompt: String(o.prompt || ''),
              }))
            : existing?.visualOutfits,
          lorebook: Array.isArray(raw.lorebook)
            ? raw.lorebook.map((l, idx) => ({
                id: l.id || `lore-${Date.now()}-${idx}`,
                name: l.name || '',
                keys: Array.isArray(l.keys) ? l.keys.map((k) => String(k)) : [],
                content: String(l.content || ''),
                enabled: l.enabled !== false,
                alwaysActive: Boolean(l.alwaysActive),
                insertionOrder: Number(l.priority ?? l.insertionOrder ?? 100) || 100,
                selective: Boolean(l.selective),
                secondaryKeys: Array.isArray(l.secondaryKeys) ? l.secondaryKeys.map((k) => String(k)) : [],
              }))
            : existing?.lorebook || [],
          assets: Array.isArray(raw.assets)
            ? raw.assets.map((a) => ({
                name: String(a.name || 'asset'),
                type: String(a.type || 'image/png'),
                ext: String(a.ext || 'png'),
                dataUrl: String(a.dataUrl || a.url || ''),
              }))
            : existing?.assets || [],
          ...(raw.expressionImages !== undefined
            ? { expressionImages: sanitizeExpressionMap(raw.expressionImages) }
            : existing?.expressionImages
              ? { expressionImages: existing.expressionImages }
              : {}),
          voiceProfile: (raw.voiceProfile as CharacterVoiceProfile | undefined) ?? existing?.voiceProfile,
          worldviewId:
            typeof (raw as { worldviewId?: string }).worldviewId === 'string'
              ? (raw as { worldviewId?: string }).worldviewId
              : existing?.worldviewId,
          updatedAt: nowIso,
        };
        if (existing) {
          deps.onUpdateCharacter?.(nextCard);
        } else {
          deps.onAddCharacter?.(nextCard);
        }
        if (raw.expressionImages !== undefined) {
          await saveCharExpressionImagesToIdb(
            nextCard.id,
            sanitizeExpressionMap(raw.expressionImages)
          ).catch(() => undefined);
        }
        return {
          handled: true,
          result: { ok: true, character: toWorkshopCharacter(nextCard), isNew: !existing },
        };
      }
      case 'workshop.deleteCharacter': {
        const id = String(params.id || '');
        if (!id) throw new Error('삭제할 캐릭터 ID가 필요합니다.');
        deps.onDeleteCharacter?.(id);
        return { handled: true, result: { ok: true, deletedId: id } };
      }
      case 'workshop.importCharacterFile': {
        const fileName = String(params.fileName || 'character.json');
        const mimeType = String(params.mimeType || 'application/octet-stream');
        const base64Data = String(params.base64Data || '');
        if (!base64Data) {
          return { handled: true, result: { ok: false, error: '파일 데이터가 비어 있습니다.' } };
        }
        const buf = base64ToArrayBuffer(base64Data);
        const file = new File([buf], fileName, { type: mimeType });
        const parsed = await parseCharacterFile(file);
        deps.onAddCharacter?.(parsed);
        return {
          handled: true,
          result: { ok: true, character: toWorkshopCharacter(parsed) },
        };
      }
      case 'workshop.exportCharacterCard': {
        const characterId = String(params.characterId || '');
        const format = params.format === 'png' || params.format === 'charx' ? params.format : 'json';
        const found = deps.getCharacters().find((c) => c.id === characterId);
        if (!found) {
          return { handled: true, result: { ok: false, error: '내보낼 캐릭터를 찾을 수 없습니다.' } };
        }
        const loadedMedia = await loadSingleCharAssetsFromIdb(found.id).catch(() => null);
        const fullCard: CharacterCard = {
          ...found,
          avatar: loadedMedia?.avatar || found.avatar,
          assets: loadedMedia && loadedMedia.assets.length > 0 ? loadedMedia.assets : found.assets,
          ...(loadedMedia?.expressionImages || found.expressionImages
            ? { expressionImages: loadedMedia?.expressionImages || found.expressionImages }
            : {}),
        };
        if (format === 'png') {
          await exportCharacterCardPng(fullCard);
        } else if (format === 'charx') {
          await exportCharacterCardCharx(fullCard);
        } else {
          await exportCharacterCardJson(fullCard);
        }
        return { handled: true, result: { ok: true, downloaded: true, fileName: `${found.name}.${format}` } };
      }
      case 'workshop.listWorldviews': {
        return {
          handled: true,
          result: deps.getWorldviews?.() || [],
        };
      }
      case 'workshop.saveWorldview': {
        const raw = (params.worldview || params) as Partial<GroupWorldview>;
        const name = String(raw?.name || '').trim();
        if (!name) throw new Error('세계관 이름이 필요합니다.');
        const existingList = deps.getWorldviews?.() || [];
        const existing = raw.id ? existingList.find((w) => w.id === raw.id) : undefined;
        const nowIso = new Date().toISOString();
        const nextWv: GroupWorldview = {
          ...(existing || {
            id: raw.id || `wv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name,
            description: '',
            scenario: '',
            lorebook: [],
            loreSettings: {
              scanDepth: 6,
              tokenBudget: 1500,
              recursiveScanning: true,
              fullWordMatching: false,
            },
            updatedAt: nowIso,
          }),
          name,
          description: typeof raw.description === 'string' ? raw.description : existing?.description || '',
          scenario: typeof raw.scenario === 'string' ? raw.scenario : existing?.scenario || '',
          lorebook: Array.isArray(raw.lorebook) ? raw.lorebook : existing?.lorebook || [],
          updatedAt: nowIso,
        };
        deps.onSaveWorldview?.(nextWv);
        return { handled: true, result: { ok: true, worldview: nextWv, isNew: !existing } };
      }
      case 'workshop.abortCopilot': {
        if (activeWorkshopCopilotAbort) {
          try {
            activeWorkshopCopilotAbort.abort();
          } catch {}
          activeWorkshopCopilotAbort = null;
        }
        return { handled: true, result: { ok: true } };
      }
      case 'workshop.consultCopilot': {
        const userInput = String(params.userInput || params.prompt || '').trim();
        if (!userInput) {
          return { handled: true, result: { ok: false, error: '상담 요청 내용을 입력해 주세요.' } };
        }
        const copilotMode: 'update' | 'create' = params.mode === 'create' ? 'create' : 'update';
        const characters = deps.getCharacters();
        const worldviews = deps.getWorldviews?.() || [];
        const ltmMemories = deps.getLtmMemories?.() || [];
        const models = deps.getModels();
        const presets = deps.getPresets?.() || [];

        const rawChar = params.character as Partial<CharacterCard> | undefined;
        const charId = String(params.characterId || rawChar?.id || '');
        const hostChar = charId ? characters.find((c) => c.id === charId) || null : null;
        const activeChar: CharacterCard | null =
          copilotMode === 'update'
            ? hostChar
              ? ({ ...hostChar, ...(rawChar || {}) } as CharacterCard)
              : rawChar && rawChar.name
                ? (rawChar as CharacterCard)
                : null
            : null;

        const requestedWvId =
          typeof params.worldviewId === 'string' && params.worldviewId
            ? params.worldviewId
            : activeChar?.worldviewId || '';
        const linkedWorldview =
          (requestedWvId ? worldviews.find((w) => w.id === requestedWvId) : null) ||
          worldviews[0] ||
          null;

        const history = Array.isArray(params.history)
          ? (params.history as CopilotMessage[])
          : [];
        const baseProposal =
          (params.activeProposal as WorkshopCopilotProposal | null | undefined) || null;
        const ragEnabled = params.ragEnabled !== false;
        const usePresetForAi = Boolean(params.usePresetForAi);
        const presetId =
          typeof params.presetId === 'string' && params.presetId
            ? params.presetId
            : deps.getActivePresetId?.() || '';
        const activePreset = presetId ? presets.find((p) => p.id === presetId) || null : null;

        if (activeWorkshopCopilotAbort) {
          try {
            activeWorkshopCopilotAbort.abort();
          } catch {}
        }
        const controller = new AbortController();
        activeWorkshopCopilotAbort = controller;
        registerBackgroundLlmController(controller);

        try {
          syncUnifiedRagIndex(characters, worldviews, ltmMemories);
          const linkedCharIds = linkedWorldview
            ? characters.filter((c) => c.worldviewId === linkedWorldview.id).map((c) => c.id)
            : [];
          const ragRes = getUnifiedRagEngine().search({
            caller: `workshop:copilot:${copilotMode}`,
            mode: 'workshop',
            query: [userInput, activeChar?.name, activeChar?.subtitle, linkedWorldview?.name]
              .filter(Boolean)
              .join(' '),
            recentTurns: history
              .filter(
                (m) =>
                  m.issueKind !== 'refusal' &&
                  m.issueKind !== 'error' &&
                  m.issueKind !== 'empty'
              )
              .slice(-4)
              .map((m) => m.text),
            keywords: [
              ...(activeChar ? [activeChar.name, ...(activeChar.tags || [])] : []),
              ...(linkedWorldview ? [linkedWorldview.name] : []),
            ],
            activeCharacterId: copilotMode === 'update' ? activeChar?.id : undefined,
            linkedCharacterIds: linkedCharIds,
            worldviewId: linkedWorldview?.id,
            settings,
            loreSettings: activeChar?.loreSettings || linkedWorldview?.loreSettings,
            enabled: ragEnabled,
            silentPreview: false,
          });

          const baseSettings = applyPresetSampling(
            settings,
            usePresetForAi && activePreset ? activePreset : undefined
          );
          const copilotSettings: EngineSettings = {
            ...baseSettings,
            temperature: Math.min(0.75, baseSettings.temperature ?? 0.65),
            maxTokens:
              baseSettings.maxTokens > 0 ? Math.max(2048, baseSettings.maxTokens) : -1,
          };

          const targetLang =
            activeChar?.responseLang &&
            activeChar.responseLang !== '자동 (원문 유지)' &&
            String(activeChar.responseLang) !== '원문 유지'
              ? activeChar.responseLang
              : '한국어';

          const sysPrompt = buildCopilotSystemPrompt({
            mode: copilotMode,
            outputLanguage: targetLang,
            hasActiveProposal: Boolean(baseProposal),
          });
          const userPrompt = buildCopilotUserPrompt({
            userInput,
            mode: copilotMode,
            activeChar,
            activeWorldview: linkedWorldview,
            ragBlock: ragRes.promptBlock,
            history,
            activeProposal: baseProposal,
          });

          let modelName = '';
          const rawResponse = await runWithLocalLlmLifecycle(
            copilotSettings,
            models,
            async () => {
              const res = await sendLocalLlmChat(
                copilotSettings,
                sysPrompt,
                [{ role: 'user', content: userPrompt }],
                controller.signal,
                undefined,
                undefined,
                { jsonMode: true }
              );
              modelName = res.model || '';
              return res.text;
            },
            { activityKind: 'llm', activityLabel: 'AI 공방 상담 생성 중...' }
          );

          let finalRawResponse = rawResponse;
          let parsed = parseCopilotResponseSafe(rawResponse, copilotMode);
          const initialIssue = detectCopilotResponseIssue(rawResponse, parsed);

          if (
            parsed.needsRetry &&
            initialIssue.issueKind !== 'refusal' &&
            initialIssue.issueKind !== 'empty' &&
            !controller.signal.aborted
          ) {
            const repairRaw = await runWithLocalLlmLifecycle(
              copilotSettings,
              models,
              async () => {
                const res = await sendLocalLlmChat(
                  { ...copilotSettings, temperature: 0.2 },
                  '주어진 초안 텍스트를 반드시 유효한 단일 JSON 객체({"reply":"...","proposal":{...}})로만 복구해 출력하세요. 설명이나 코드블록은 넣지 마세요.',
                  [{ role: 'user', content: rawResponse.slice(0, 3500) }],
                  controller.signal,
                  undefined,
                  undefined,
                  { jsonMode: true }
                );
                return res.text;
              },
              { activityKind: 'llm', activityLabel: '응답 구조 복구 중...' }
            );
            const repaired = parseCopilotResponseSafe(repairRaw, copilotMode);
            if (repaired.proposal || !repaired.needsRetry) {
              parsed = repaired;
              finalRawResponse = repairRaw;
            }
          }

          const finalIssue = detectCopilotResponseIssue(finalRawResponse, parsed);
          let finalProposal = parsed.proposal;
          if (finalProposal && parsed.partialPatch && baseProposal) {
            finalProposal = mergeCopilotProposal(baseProposal, finalProposal);
          }
          if (finalProposal) {
            finalProposal = {
              ...finalProposal,
              conflicts: detectProposalConflicts(
                finalProposal,
                copilotMode === 'update' ? activeChar : null,
                linkedWorldview,
                ragRes
              ),
            };
          }

          const compactRag = {
            enabled: ragEnabled,
            totalSelected: ragRes.hits?.length ?? 0,
            totalTokens: ragRes.totalTokensUsed ?? 0,
            sources: (ragRes.hits || []).slice(0, 8).map((s) => ({
              title: s.chunk?.title || '',
              sourceType: s.chunk?.sourceType || '',
              score: s.score ?? 0,
            })),
          };

          return {
            handled: true,
            result: {
              ok: true,
              reply: parsed.reply,
              proposal: finalProposal,
              ragSummary: compactRag,
              issueKind: finalIssue.issueKind,
              issueDetail: finalIssue.issueDetail,
              model: modelName,
            },
          };
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') {
            return { handled: true, result: { ok: false, aborted: true, error: 'AI 상담 응답을 중단했습니다.' } };
          }
          return {
            handled: true,
            result: {
              ok: false,
              error: err instanceof Error ? err.message : 'AI 상담 응답 생성 중 오류가 발생했습니다.',
            },
          };
        } finally {
          unregisterBackgroundLlmController(controller);
          if (activeWorkshopCopilotAbort === controller) {
            activeWorkshopCopilotAbort = null;
          }
        }
      }
      case 'workshop.runCopilot': {
        const userPrompt = String(params.prompt || '').trim();
        const mode = String(params.mode || 'character_draft');
        const currentChar = (params.character || {}) as Partial<RonaWorkshopCharacterRecord>;
        const targetField = typeof params.targetField === 'string' ? params.targetField : 'firstMessage';
        if (!userPrompt) {
          return { handled: true, result: { ok: false, error: '코파일럿 요청 내용이 비어 있습니다.' } };
        }

        let sysPrompt = `당신은 한국어 캐릭터 카드 제작 전문가입니다. 마크다운 코드블록 없이 지시된 형식으로만 응답하세요.\n\n${KOREAN_NATURAL_PROSE_GUIDELINE}`;
        if (mode === 'character_draft') {
          sysPrompt =
            `당신은 롤플레이 캐릭터 카드 제작 전문가입니다. 반드시 유효한 단일 JSON 객체로만 출력하세요. 키: name, subtitle, personality, description, scenario, firstMessage, visualAppearance, tags(문자열 배열).\n\n${KOREAN_NATURAL_PROSE_GUIDELINE}`;
        } else if (mode === 'lorebook') {
          sysPrompt =
            `당신은 세계관 로어북 제작 전문가입니다. 반드시 유효한 단일 JSON 배열로만 출력하세요. 각 원소 키: name, keys(문자열 배열), content, alwaysActive(boolean), priority(number).\n\n${KOREAN_NATURAL_PROSE_GUIDELINE}`;
        } else if (mode === 'enhance_field') {
          sysPrompt = `당신은 캐릭터 카드 문장 편집자입니다. 대상 항목(${targetField})에 바로 붙여 넣을 완성된 본문 텍스트만 깔끔하게 출력하세요.\n\n${KOREAN_NATURAL_PROSE_GUIDELINE}`;
        }

        const contextSnippet = currentChar?.name
          ? `[현재 캐릭터]\n이름: ${currentChar.name}\n성격: ${currentChar.personality || ''}\n시나리오: ${currentChar.scenario || ''}\n상세: ${(currentChar.description || '').slice(0, 600)}\n\n`
          : '';

        const llmRes = await sendLocalLlmChat(
          settings,
          sysPrompt,
          [{ role: 'user', content: `${contextSnippet}[요청]\n${userPrompt}` }]
        );
        const text = (llmRes.text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

        if (mode === 'character_draft') {
          try {
            const draft = extractJsonFromLlm<Partial<RonaWorkshopCharacterRecord>>(text);
            return { handled: true, result: { ok: true, text, draft, model: llmRes.model } };
          } catch {
            return { handled: true, result: { ok: true, text, model: llmRes.model } };
          }
        }
        if (mode === 'lorebook') {
          try {
            const parsed = extractJsonFromLlm<Array<Record<string, unknown>>>(text, { expectArray: true });
            const lorebook = (Array.isArray(parsed) ? parsed : []).map((item, idx) => ({
              id: `lore-ai-${Date.now()}-${idx}`,
              name: String(item.name || `로어북 ${idx + 1}`),
              keys: Array.isArray(item.keys) ? item.keys.map((k) => String(k)) : [],
              content: String(item.content || ''),
              enabled: true,
              alwaysActive: Boolean(item.alwaysActive),
              priority: Number(item.priority ?? 100) || 100,
              insertionOrder: Number(item.priority ?? 100) || 100,
            }));
            return { handled: true, result: { ok: true, text, lorebook, model: llmRes.model } };
          } catch {
            return { handled: true, result: { ok: true, text, model: llmRes.model } };
          }
        }
        return { handled: true, result: { ok: true, text, model: llmRes.model } };
      }
      case 'workshop.listPresets': {
        const activeId = deps.getActivePresetId?.() || '';
        const list = (deps.getPresets?.() || []).map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          active: p.id === activeId,
          temperature: p.samplingOverrides?.temperature,
          topP: p.samplingOverrides?.topP,
          maxTokens: p.samplingOverrides?.maxTokens,
        }));
        return { handled: true, result: list };
      }
    }
  }

  // ==================== MODEL HUB RPCs (v1.4.0) ====================
  if (method.startsWith('modelHub.')) {
    const settings = deps.getSettings();
    const isAndroid = isNativeAndroidApp();
    switch (method) {
      case 'modelHub.getState': {
        return { handled: true, result: await buildModelHubState(deps) };
      }
      case 'modelHub.searchHuggingFace': {
        const res = await searchHuggingFaceModelsPage({
          query: typeof params.query === 'string' ? params.query : '',
          filter: (typeof params.filter === 'string' ? params.filter : 'all') as HuggingFaceSearchFilter,
          sort: (typeof params.sort === 'string' ? params.sort : 'downloads') as HuggingFaceSortOption,
          cursor: typeof params.cursor === 'string' ? params.cursor : undefined,
          limit: typeof params.limit === 'number' ? params.limit : 24,
          hfToken: settings.hfToken || undefined,
        });
        return {
          handled: true,
          result: {
            items: (res.items || []).map((r) => ({
              id: r.repoId,
              author: r.repoId.split('/')[0],
              downloads: r.downloads,
              likes: r.likes,
              lastModified: r.lastModified,
              tags: r.tags,
              gated: r.gated,
              pipelineTag: r.pipelineTag,
            })),
            nextCursor: res.nextCursor || null,
            hasMore: Boolean(res.hasMore),
          },
        };
      }
      case 'modelHub.fetchRepoFiles': {
        const repoId = String(params.repoId || '').trim();
        if (!repoId) return { handled: true, result: { repoId: '', files: [], error: '저장소 ID가 필요합니다.' } };
        const files = await fetchHuggingFaceRepoFiles(
          repoId,
          settings.hfToken || undefined,
          (typeof params.filter === 'string' ? params.filter : 'all') as HuggingFaceSearchFilter,
          undefined,
          undefined,
          undefined
        );
        const installedNames = new Set(
          deps.getModels().map((m) => (m.fileName || '').toLowerCase()).filter(Boolean)
        );
        return {
          handled: true,
          result: {
            repoId,
            files: files.map((f) => {
              const fileName = f.path.split('/').pop() || f.path;
              const quantMatch = fileName.match(/(Q[2-8]_[A-Z0-9_]+|IQ[1-4]_[A-Z0-9]+|FP16|FP8|BF16|INT4|INT8)/i);
              return {
                path: f.path,
                fileName,
                sizeBytes: f.size,
                sizeLabel: formatHubBytesLabel(f.size),
                downloadUrl: f.downloadUrl,
                quantLabel: quantMatch?.[1]?.toUpperCase(),
                category: f.sdCategory || f.targetRole,
                recommended: /q4_k_m|q4_0/i.test(fileName),
                installed: installedNames.has(fileName.toLowerCase()),
              };
            }),
          },
        };
      }
      case 'modelHub.startDownload': {
        const curatedId = typeof params.curatedPackageId === 'string' ? params.curatedPackageId : '';
        let item: HubDownloadItem | undefined = curatedId
          ? CURATED_ONDEVICE_PACKAGES.find((p) => p.id === curatedId)
          : undefined;
        if (!item) {
          const url = String(params.url || '').trim();
          const fileName = String(params.fileName || '').trim();
          if (!url || !fileName) {
            return { handled: true, result: { ok: false, error: '다운로드 URL과 파일명이 필요합니다.' } };
          }
          const rawKind = String(params.targetKind || 'llm').toLowerCase();
          const category: HubDownloadItem['category'] =
            rawKind.includes('lora')
              ? 'lora'
              : rawKind.includes('vae')
                ? 'vae'
                : rawKind.includes('enc')
                  ? 'encoder'
                  : rawKind.includes('upscal')
                    ? 'upscaler'
                    : rawKind.includes('checkpoint') ||
                        rawKind.includes('diffusion') ||
                        rawKind.includes('video') ||
                        rawKind.includes('sd') ||
                        rawKind.includes('image') ||
                        rawKind.includes('dit')
                      ? 'image'
                      : 'llm';
          const sizeBytes = typeof params.sizeBytes === 'number' ? params.sizeBytes : undefined;
          item = {
            id: String(params.id || `hub-${Date.now()}-${fileName}`),
            name: String(params.title || fileName),
            subtitle: String(params.repoId || 'HuggingFace'),
            source: 'huggingface',
            category,
            subdir: category === 'llm' ? 'llm' : category,
            fileName,
            downloadUrl: url,
            sizeLabel: sizeBytes ? formatHubBytesLabel(sizeBytes) : '',
            sizeMB: sizeBytes ? Math.round((sizeBytes / (1024 * 1024)) * 10) / 10 : undefined,
            baseArch: category === 'llm' ? 'LLM' : 'SD',
            repoId: typeof params.repoId === 'string' ? params.repoId : undefined,
          };
        }
        pausedHubDownloadsMap.delete(item.id);
        await enqueueOrStartHubDownload(item);
        return {
          handled: true,
          result: {
            ok: true,
            downloadId: item.id,
            queued: true,
            state: await buildModelHubState(deps),
          },
        };
      }
      case 'modelHub.pauseDownload': {
        const id = String(params.id || '');
        const snap = getHubDownloadManagerSnapshot();
        if (snap.activeItem && (!id || snap.activeItem.id === id)) {
          pausedHubDownloadsMap.set(snap.activeItem.id, snap.activeItem);
          await cancelActiveHubDownload(false);
          return { handled: true, result: { ok: true, id: snap.activeItem.id, paused: true, message: '다운로드를 일시정지했습니다.' } };
        }
        const queued = snap.queue.find((q) => q.id === id);
        if (queued) {
          pausedHubDownloadsMap.set(queued.id, queued);
          removeQueuedHubDownload(queued.id);
          return { handled: true, result: { ok: true, id: queued.id, paused: true, message: '대기 항목을 일시정지했습니다.' } };
        }
        return { handled: true, result: { ok: false, id, paused: false, message: '일시정지할 다운로드를 찾지 못했습니다.' } };
      }
      case 'modelHub.resumeDownload': {
        const id = String(params.id || '');
        const paused = pausedHubDownloadsMap.get(id);
        if (!paused) {
          return { handled: true, result: { ok: false, id, resumed: false, message: '재개할 항목이 없습니다.' } };
        }
        pausedHubDownloadsMap.delete(id);
        await enqueueOrStartHubDownload(paused);
        return { handled: true, result: { ok: true, id, resumed: true, message: '다운로드를 재개했습니다.' } };
      }
      case 'modelHub.cancelDownload': {
        const id = String(params.id || '');
        pausedHubDownloadsMap.delete(id);
        const snap = getHubDownloadManagerSnapshot();
        if (snap.activeItem && (!id || snap.activeItem.id === id)) {
          await cancelActiveHubDownload(false);
        } else if (id) {
          removeQueuedHubDownload(id);
        }
        return { handled: true, result: { ok: true, id, cancelled: true } };
      }
      case 'modelHub.installVoiceModel': {
        const target = params.target === 'android' ? 'android' : 'pc';
        const modelId = String(params.modelId || params.id || '').trim();
        if (target === 'pc') {
          if (!canAccessPcVoiceStudio(settings)) {
            return {
              handled: true,
              result: { ok: false, error: 'PC 서버가 연결되어 있지 않습니다.' },
            };
          }
          const ids = Array.isArray(params.ids)
            ? params.ids.map((x) => String(x)).filter(Boolean)
            : modelId
              ? [modelId]
              : [];
          if (ids.length === 0) {
            return { handled: true, result: { ok: false, error: '설치할 음성 모델 ID가 필요합니다.' } };
          }
          const finalIds = [...ids];
          if (finalIds.includes('tts-zonos3-mini') && !finalIds.includes('runtime-audiocpp')) {
            finalIds.unshift('runtime-audiocpp');
          } else if (
            finalIds.some((x) => x === 'tts-supertonic3-ko' || x === 'stt-qwen3-asr-0.6b' || x === 'stt-zipformer-ko') &&
            !finalIds.includes('runtime-sherpa-onnx')
          ) {
            finalIds.unshift('runtime-sherpa-onnx');
          }
          const res = await startPcAudioInstall(settings, finalIds);
          return {
            handled: true,
            result: {
              ok: Boolean(res.accepted),
              accepted: Boolean(res.accepted),
              message: res.accepted ? '음성 모델 설치를 시작했습니다.' : undefined,
              error: res.error,
              state: await buildModelHubState(deps),
            },
          };
        }
        if (!isAndroid) {
          return { handled: true, result: { ok: false, error: '안드로이드 앱에서만 기기 음성 모델을 설치할 수 있습니다.' } };
        }
        if (!modelId) {
          return { handled: true, result: { ok: false, error: '설치할 음성 모델 ID가 필요합니다.' } };
        }
        if (isAndroidQwen3ModelId(modelId)) {
          androidQwen3DownloadState.active = true;
          androidQwen3DownloadState.modelId = modelId;
          androidQwen3DownloadState.percent = 0;
          androidQwen3DownloadState.phase = 'Qwen3-TTS 모델 다운로드 준비 중';
          try {
            const qSt = await downloadQwen3TtsModel(modelId);
            return {
              handled: true,
              result: {
                ok: true,
                androidQwen3Tts: toRonaAndroidQwen3Status(qSt),
              },
            };
          } catch (err) {
            return {
              handled: true,
              result: {
                ok: false,
                error: err instanceof Error ? err.message : '온디바이스 Qwen3-TTS 모델 설치에 실패했습니다.',
              },
            };
          } finally {
            androidQwen3DownloadState.active = false;
            androidQwen3DownloadState.phase = '';
          }
        }
        if (modelId === 'zonos3-mini' || modelId === 'tts-zonos3-mini') {
          const zSt = await downloadZonosVoiceModel();
          return {
            handled: true,
            result: {
              ok: Boolean(zSt?.installed),
              message: zSt?.installed ? 'ZONOS3-Mini 음성 모델을 설치했습니다.' : undefined,
              error: zSt?.installed ? undefined : 'ZONOS3-Mini 음성 모델 설치에 실패했습니다.',
              state: await buildModelHubState(deps),
            },
          };
        }
        await downloadSherpaVoiceModel(modelId);
        return {
          handled: true,
          result: {
            ok: true,
            message: '음성 모델을 설치했습니다.',
            state: await buildModelHubState(deps),
          },
        };
      }
      case 'modelHub.deleteVoiceModel': {
        const target = params.target === 'android' ? 'android' : 'pc';
        const modelId = String(params.modelId || params.id || '').trim();
        if (!modelId) {
          return { handled: true, result: { ok: false, error: '삭제할 음성 모델 ID가 필요합니다.' } };
        }
        if (target === 'pc') {
          if (!canAccessPcVoiceStudio(settings)) {
            return { handled: true, result: { ok: false, error: 'PC 서버가 연결되어 있지 않습니다.' } };
          }
          const res = await uninstallPcAudioArtifact(settings, modelId);
          return {
            handled: true,
            result: {
              ok: Boolean(res.ok),
              id: res.id || modelId,
              deleted: Boolean(res.deleted),
              freedBytes: Number(res.freedBytes) || 0,
              stoppedProcess: Boolean(res.stoppedProcess),
              message: res.message,
              error: res.error,
              state: await buildModelHubState(deps),
            },
          };
        }
        if (!isAndroid) {
          return { handled: true, result: { ok: false, error: '안드로이드 앱에서만 기기 음성 모델을 삭제할 수 있습니다.' } };
        }
        const delRes = await deleteNativeVoiceModel(modelId);
        return {
          handled: true,
          result: {
            ok: Boolean(delRes.ok),
            id: delRes.modelId || modelId,
            deleted: Boolean(delRes.deleted),
            freedBytes: Number(delRes.freedBytes) || 0,
            message: delRes.message,
            error: delRes.error,
            state: await buildModelHubState(deps),
          },
        };
      }
      case 'modelHub.deleteLocalModel': {
        const id = String(params.id || '');
        if (!id) return { handled: true, result: { ok: false, deletedId: '', error: '모델 ID가 필요합니다.' } };
        if (id.startsWith('voice:pc:') || id.startsWith('voice:android:')) {
          const target = id.startsWith('voice:pc:') ? 'pc' : 'android';
          const modelId = id.slice(target === 'pc' ? 'voice:pc:'.length : 'voice:android:'.length);
          const delRes =
            target === 'pc'
              ? await uninstallPcAudioArtifact(settings, modelId)
              : await deleteNativeVoiceModel(modelId);
          return {
            handled: true,
            result: {
              ok: Boolean(delRes.ok),
              deletedId: id,
              deletedBytes: Number(delRes.freedBytes) || 0,
              error: delRes.error,
            },
          };
        }
        if (id.startsWith('vault:')) {
          const filePath = id.slice('vault:'.length);
          if (isAndroid && typeof KoraOnDevice.deleteSdVaultFile === 'function') {
            await KoraOnDevice.deleteSdVaultFile({ filePath }).catch(() => undefined);
          }
          return { handled: true, result: { ok: true, deletedId: id } };
        }
        const target = deps.getModels().find((m) => m.id === id);
        if (target?.filePath && isAndroid) {
          if (typeof KoraOnDevice.deleteLocalModelFile === 'function') {
            await KoraOnDevice.deleteLocalModelFile({
              filePath: target.filePath,
              fileName: target.fileName,
            }).catch(() => undefined);
          } else if (typeof KoraOnDevice.deleteSdVaultFile === 'function') {
            await KoraOnDevice.deleteSdVaultFile({ filePath: target.filePath }).catch(() => undefined);
          }
        }
        deps.onDeleteModel?.(id);
        return {
          handled: true,
          result: {
            ok: true,
            deletedId: id,
            deletedBytes: target?.sizeMB ? Math.round(target.sizeMB * 1024 * 1024) : 0,
          },
        };
      }
      case 'modelHub.importExternalModelFile': {
        if (!isAndroid) {
          return { handled: true, result: { ok: false, error: '안드로이드 기기에서 외부 모델 파일을 직접 추가할 수 있습니다.' } };
        }
        const category = String(params.category || 'llm');
        if (category === 'llm') {
          const picked = await KoraOnDevice.pickModelFile?.({ strictModelExt: false }).catch(() => null);
          if (!picked?.path) {
            return { handled: true, result: { ok: false, error: '파일 선택이 취소되었습니다.' } };
          }
          const sizeBytes = Number(picked.sizeBytes) || 0;
          const fileName = picked.name || picked.path.split('/').pop() || 'model.gguf';
          const ext = fileName.split('.').pop()?.toUpperCase() || 'GGUF';
          const isLiteRt = ext === 'LITERTLM' || ext === 'TASK';
          const newModel: LocalModel = {
            id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: fileName.replace(/\.[^.]+$/, ''),
            category: 'llm',
            format: isLiteRt ? 'LITERT' : 'GGUF',
            engine: isLiteRt ? 'litert' : 'llama.cpp',
            baseArch: 'LLM',
            quantization: 'Q4_K_M',
            sizeMB: Math.round((sizeBytes / (1024 * 1024)) * 10) / 10,
            fileName,
            filePath: picked.path,
            addedAt: new Date().toISOString().slice(0, 10),
            source: 'local',
          };
          deps.onAddModel?.(newModel);
          return {
            handled: true,
            result: { ok: true, imported: [{ id: newModel.id, name: newModel.name, path: picked.path, sizeBytes, category: 'llm' }] },
          };
        }
        const sdCat = (
          ['checkpoints', 'loras', 'vae', 'encoders', 'upscalers'].includes(category)
            ? category
            : 'checkpoints'
        ) as 'checkpoints' | 'loras' | 'vae' | 'encoders' | 'upscalers';
        const pickedSd = await KoraOnDevice.pickSdModelFile?.({
          category: sdCat,
          multiple: params.multiple !== false,
        }).catch(() => null);
        const list: PickedSdVaultFile[] = Array.isArray(pickedSd?.files)
          ? pickedSd.files
          : pickedSd?.path
            ? [pickedSd]
            : [];
        if (list.length === 0) {
          return { handled: true, result: { ok: false, error: '파일 선택이 취소되었습니다.' } };
        }
        return {
          handled: true,
          result: {
            ok: true,
            imported: list.map((f: PickedSdVaultFile) => ({
              name: f.name,
              path: f.path,
              sizeBytes: Number(f.sizeBytes) || 0,
              category: f.category || sdCat,
            })),
          },
        };
      }
      case 'modelHub.saveHfToken': {
        const token = String(params.token ?? '').trim();
        deps.onUpdateSettings?.({ hfToken: token });
        const existingTokens = (await loadTokensFromDevice().catch(() => null)) || {};
        await saveTokensToDevice({
          ...existingTokens,
          pcServerAccessToken: existingTokens.pcServerAccessToken || settings.pcServerAccessToken || '',
          llmAccessToken: existingTokens.llmAccessToken || settings.llmAccessToken || '',
          sdAccessToken: existingTokens.sdAccessToken ?? settings.sdAccessToken,
          imageAccessToken: existingTokens.imageAccessToken ?? settings.imageAccessToken,
          novelAiAccessToken: existingTokens.novelAiAccessToken ?? settings.novelAiAccessToken,
          customImageAccessToken: existingTokens.customImageAccessToken ?? settings.customImageAccessToken,
          forgeAccessToken: existingTokens.forgeAccessToken || settings.forgeAccessToken || '',
          comfyAccessToken: existingTokens.comfyAccessToken || settings.comfyAccessToken || '',
          hfToken: token,
          civitaiToken: existingTokens.civitaiToken || settings.civitaiToken || '',
        }).catch(() => undefined);
        return {
          handled: true,
          result: { ok: true, configured: Boolean(token), masked: maskToken(token) },
        };
      }
      case 'modelHub.verifyModelIntegrity': {
        const id = String(params.id || '');
        const target = deps.getModels().find((m) => m.id === id);
        let filePath = target?.filePath || (id.startsWith('vault:') ? id.slice('vault:'.length) : '');
        let sizeBytes = target?.sizeMB ? Math.round(target.sizeMB * 1024 * 1024) : 0;
        let exists = Boolean(target || filePath);
        let readable = exists;
        if (isAndroid && filePath && typeof KoraOnDevice.listSdVaultFiles === 'function') {
          const vault = await KoraOnDevice.listSdVaultFiles().catch(() => null);
          const matchedVault = vault?.files?.find((f) => f.path === filePath);
          if (matchedVault) {
            exists = true;
            readable = matchedVault.sizeBytes > 0;
            sizeBytes = matchedVault.sizeBytes;
          }
        }
        const validExt = /\.(gguf|safetensors|ckpt|litertlm|task|onnx|tflite|pth|pt|bin)$/i.test(
          target?.fileName || filePath
        );
        const ok = exists && readable && sizeBytes > 1024 && validExt;
        const result: RonaModelHubIntegrityResult = {
          ok,
          id,
          exists,
          readable,
          sizeBytes,
          formatValid: validExt,
          message: ok
            ? `정상 확인됨 · ${formatHubBytesLabel(sizeBytes)}`
            : !exists
              ? '모델 파일 경로를 찾을 수 없습니다.'
              : '모델 파일 크기가 너무 작거나 지원 형식이 아닙니다.',
        };
        return { handled: true, result };
      }
    }
  }

  // ==================== UNIFIED GALLERY RPCs (v1.4.0) ====================
  if (method.startsWith('gallery.')) {
    const favorites = readGalleryFavorites();
    switch (method) {
      case 'gallery.listImages': {
        let all = await loadGalleryImagesFromIdb().catch(() => []);
        if (isNativeAndroidApp()) {
          const synced = await syncUnifiedGalleryFromNative(all).catch(() => null);
          if (synced?.items) all = synced.items;
        }
        const mediaType = params.mediaType === 'image' || params.mediaType === 'video' ? params.mediaType : 'all';
        const characterId = typeof params.characterId === 'string' && params.characterId ? params.characterId : '';
        const query = typeof params.query === 'string' ? params.query.trim().toLowerCase() : '';
        const favoritesOnly = params.favoritesOnly === true;
        const offset = Math.max(0, Number(params.offset) || 0);
        const limit = Math.max(1, Math.min(120, Number(params.limit) || 36));

        const filtered = all.filter((item) => {
          const isVid = item.mediaType === 'video';
          if (mediaType === 'image' && isVid) return false;
          if (mediaType === 'video' && !isVid) return false;
          if (favoritesOnly && !favorites.has(item.id)) return false;
          if (characterId && (item as unknown as { characterId?: string }).characterId !== characterId) return false;
          if (query) {
            const hay = `${item.prompt || ''} ${item.model || ''} ${item.seed ?? ''} ${item.sampler || ''}`.toLowerCase();
            if (!hay.includes(query)) return false;
          }
          return true;
        });

        const page = filtered.slice(offset, offset + limit);
        const mapped: RonaGalleryItem[] = page.map((it) => ({
          id: it.id,
          dataUrl: it.thumbnailDataUrl || it.dataUrl || '',
          thumbnailDataUrl: it.thumbnailDataUrl || it.dataUrl || '',
          mediaType: it.mediaType === 'video' ? 'video' : 'image',
          prompt: it.prompt || '',
          negativePrompt: it.negativePrompt,
          width: it.width || 0,
          height: it.height || 0,
          model: it.model,
          backend: it.backend,
          seed: it.seed,
          steps: it.steps,
          cfgScale: it.cfgScale,
          sampler: it.sampler,
          favorite: favorites.has(it.id),
          durationSec: (it as unknown as { durationSec?: number }).durationSec,
          createdAt: it.createdAt || '',
          fileName: it.fileName,
          mimeType: it.mimeType,
        }));

        const res: RonaGalleryListResult = {
          items: mapped,
          total: filtered.length,
          hasMore: offset + limit < filtered.length,
          characters: deps.getCharacters().map((c) => ({
            id: c.id,
            name: c.name,
            avatar: c.avatar,
          })),
        };
        return { handled: true, result: res };
      }

      case 'gallery.getImage': {
        const id = String(params.id || '');
        if (!id) return { handled: true, result: null };
        const all = await loadGalleryImagesFromIdb().catch(() => []);
        const found = all.find((it) => it.id === id);
        if (!found) return { handled: true, result: null };
        const resolved = await resolveFullGalleryItem(found).catch(() => found);
        const loadedFull = resolved.dataUrl
          ? null
          : await loadFullGalleryImageById(id).catch(() => null);
        const fullDataUrl = resolved.dataUrl || loadedFull?.dataUrl || found.thumbnailDataUrl || '';
        const item: RonaGalleryItem = {
          id: resolved.id,
          dataUrl: fullDataUrl,
          thumbnailDataUrl: resolved.thumbnailDataUrl,
          mediaType: resolved.mediaType === 'video' ? 'video' : 'image',
          prompt: resolved.prompt || '',
          negativePrompt: resolved.negativePrompt,
          width: resolved.width || 0,
          height: resolved.height || 0,
          model: resolved.model,
          backend: resolved.backend,
          seed: resolved.seed,
          steps: resolved.steps,
          cfgScale: resolved.cfgScale,
          sampler: resolved.sampler,
          favorite: favorites.has(resolved.id),
          durationSec: (resolved as unknown as { durationSec?: number }).durationSec,
          createdAt: resolved.createdAt || '',
          fileName: resolved.fileName,
          mimeType: resolved.mimeType,
        };
        return { handled: true, result: item };
      }

      case 'gallery.deleteImages': {
        const ids = Array.isArray(params.ids) ? params.ids.map((x) => String(x)).filter(Boolean) : [];
        if (ids.length === 0) {
          return { handled: true, result: { ok: true, deletedCount: 0, deletedIds: [] } };
        }
        const all = await loadGalleryImagesFromIdb().catch(() => []);
        const targets = all.filter((it) => ids.includes(it.id));
        if (targets.length > 0) {
          await deleteGalleryItemsCompletely(targets);
        }
        for (const id of ids) favorites.delete(id);
        writeGalleryFavorites(favorites);
        return {
          handled: true,
          result: { ok: true, deletedCount: ids.length, deletedIds: ids },
        };
      }

      case 'gallery.toggleFavorite': {
        const id = String(params.id || '');
        if (!id) throw new Error('항목 ID가 필요합니다.');
        const nextFav = !favorites.has(id);
        if (nextFav) favorites.add(id);
        else favorites.delete(id);
        writeGalleryFavorites(favorites);
        return { handled: true, result: { ok: true, id, favorite: nextFav } };
      }

      case 'gallery.exportImage': {
        const id = String(params.id || '');
        const all = await loadGalleryImagesFromIdb().catch(() => []);
        const found = all.find((it) => it.id === id);
        if (!found) {
          return { handled: true, result: { ok: false, id, error: '저장할 항목을 찾지 못했습니다.' } };
        }
        const resolved = await resolveFullGalleryItem(found).catch(() => found);
        const loadedFull = resolved.dataUrl
          ? null
          : await loadFullGalleryImageById(id).catch(() => null);
        const srcUrl = resolved.dataUrl || loadedFull?.dataUrl || '';
        if (!srcUrl) {
          return { handled: true, result: { ok: false, id, error: '원본 미디어 데이터를 불러오지 못했습니다.' } };
        }
        const resp = await fetch(srcUrl);
        const blob = await resp.blob();
        const ext = resolved.mediaType === 'video' ? 'mp4' : 'png';
        const fileName = resolved.fileName || `rona-gallery-${id.slice(-8)}.${ext}`;
        await downloadBlobCrossPlatform(blob, fileName, 'RonaAI');
        return { handled: true, result: { ok: true, id, fileName, message: `${fileName} 저장을 완료했습니다.` } };
      }

      case 'gallery.sendToStudio': {
        const imageId = String(params.imageId || '');
        const targetSlot =
          params.targetSlot === 'chat_avatar' || params.targetSlot === 'webui'
            ? params.targetSlot
            : 'lana';
        const all = await loadGalleryImagesFromIdb().catch(() => []);
        const found = all.find((it) => it.id === imageId);
        if (!found) {
          return { handled: true, result: { ok: false, targetSlot, error: '이미지를 찾지 못했습니다.' } };
        }
        const resolved = await resolveFullGalleryItem(found).catch(() => found);
        const loadedFull = resolved.dataUrl
          ? null
          : await loadFullGalleryImageById(imageId).catch(() => null);
        const dataUrl = resolved.dataUrl || loadedFull?.dataUrl || '';

        if (targetSlot === 'chat_avatar') {
          const charId = typeof params.characterId === 'string' && params.characterId
            ? params.characterId
            : deps.getCharacters()[0]?.id || '';
          const char = deps.getCharacters().find((c) => c.id === charId);
          if (!char) {
            return { handled: true, result: { ok: false, targetSlot, error: '적용할 캐릭터를 찾지 못했습니다.' } };
          }
          const independentAvatar = (await ensureIndependentImageDataUrl(dataUrl)) || dataUrl;
          deps.onUpdateCharacter?.({ ...char, avatar: independentAvatar, updatedAt: new Date().toISOString() });
          await updateCharAvatarInIdb(char.id, independentAvatar).catch(() => undefined);
          return {
            handled: true,
            result: { ok: true, targetSlot, message: `${char.name} 아바타로 적용했습니다.` },
          };
        }

        if (targetSlot === 'lana') {
          setPendingMiniAppLaunchPayload('pack-rona-rona-mod-lana', {
            action: 'remix',
            prompt: resolved.prompt || '',
            negativePrompt: resolved.negativePrompt || '',
            seed: resolved.seed,
            initImageDataUrl: dataUrl,
          });
          deps.onNavigate?.('sd_studio');
          return { handled: true, result: { ok: true, targetSlot, message: 'Lana 스튜디오로 전송했습니다.' } };
        }

        deps.onNavigate?.('webui');
        return { handled: true, result: { ok: true, targetSlot, message: '웹 스튜디오로 이동했습니다.' } };
      }
    }
  }

  if (
    method.startsWith('groupChat.') ||
    method.startsWith('memoryDocs.') ||
    method.startsWith('presets.') ||
    method.startsWith('deviceSync.')
  ) {
    return handleDomainV15ExtensionRpc(method, params, deps);
  }

  return { handled: false };
}
