import {
  DEFAULT_KOREAN_VOICE_ROUTING,
  sanitizeVoiceRoutingConfig,
  type CharacterVoiceProfile,
  type VoiceRoutingConfig,
} from '@rona/core-ai';
import { DEFAULT_MLKIT_GENAI_SETTINGS } from '../data/defaults';
import {
  exportActiveKoreanTagCsv,
  loadActiveKoreanTagDictionaryAsync,
} from '../data/koreanTagCsv';
import type {
  CharacterCard,
  EngineSettings,
  KoraCustomAgent,
  KoraCustomSkill,
  LocalModel,
  MlKitAgentToolId,
  MlKitGenAiFeatureId,
  MlKitGenAiSettings,
  MlKitRewriteTone,
} from '../types/studio';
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
  conditionAudioArrayBuffer,
  deleteLocalVoiceBlob,
  getLocalVoiceBlob,
  listLocalVoiceBlobs,
  registerConditionedVoice,
  syncLocalVoiceBlobToPcServer,
} from '../utils/elevenLabsAudioConditioner';
import { fetchElevenLabsAccountVoices } from '../utils/elevenLabsVoicesClient';
import {
  loadGalleryImagesFromIdb,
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
  fetchPcAudioCatalog,
  fetchPcAudioInstallStatus,
  fetchPcAudioStatus,
  fetchPcVoiceBank,
  getPcVoiceBankAudioUrl,
  pullElevenLabsVoiceToPcServer,
  startPcAudioInstall,
} from '../utils/mobileNodeClient';
import { CURATED_ONDEVICE_PACKAGES } from '../utils/modelHubAndComfy';
import { enqueueOrStartHubDownload } from '../utils/modelHubDownloader';
import {
  cancelSherpaVoiceDownload,
  downloadSherpaVoiceModel,
  getSherpaVoiceStatus,
  isNativeAndroidApp,
  KoraOnDevice,
} from '../utils/nativeBridge';
import {
  getActiveAiCoreRuntimeInfo,
  refreshAiCoreStatus,
} from '../utils/onDeviceLifecycle';
import { hasPcServerConfigured } from '../utils/pcServerClient';
import { isExternalCloudApiLlm } from '../utils/pcServerRouting';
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
  RonaGalleryItem,
  RonaVoiceBankEntry,
  RonaVoiceCatalogSnapshot,
  RonaVoiceStatusSnapshot,
  RonaWebUiBookmark,
  RonaWebUiStateSnapshot,
} from './ronaSdkTypes';

export interface DomainRpcHostDeps {
  getSettings: () => EngineSettings;
  getModels: () => LocalModel[];
  getCharacters: () => CharacterCard[];
  onUpdateSettings?: (patch: Partial<EngineSettings>) => void;
  onUpdateCharacter?: (character: CharacterCard) => void;
}

const androidVoiceDownloadState = {
  active: false,
  modelId: null as string | null,
  percent: 0,
  phase: '',
};

let sherpaProgressListenerAttached = false;
function ensureSherpaProgressListener(): void {
  if (sherpaProgressListenerAttached) return;
  if (!isNativeAndroidApp() || typeof KoraOnDevice.addListener !== 'function') return;
  sherpaProgressListenerAttached = true;
  void KoraOnDevice.addListener('sherpaVoiceDownloadProgress', (ev) => {
    androidVoiceDownloadState.modelId = ev.modelId || null;
    androidVoiceDownloadState.percent = Number(ev.percent) || 0;
    androidVoiceDownloadState.phase = ev.phase || '';
    androidVoiceDownloadState.active = ev.phase !== 'completed' && ev.phase !== 'cancelled' && ev.phase !== 'error';
  }).catch(() => {
    sherpaProgressListenerAttached = false;
  });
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
    const settings = deps.getSettings();
    const isAndroid = isNativeAndroidApp();
    const pcConfigured = hasPcServerConfigured(settings);
    const externalIsolated = isExternalCloudApiLlm(settings);
    const pcAllowed = pcConfigured && !externalIsolated;

    switch (method) {
      case 'voice.getStatus': {
        const [pcAudioStatus, pcInstallStatus, sherpaStatus] = await Promise.all([
          pcAllowed ? fetchPcAudioStatus(settings).catch(() => null) : Promise.resolve(null),
          pcAllowed ? fetchPcAudioInstallStatus(settings).catch(() => null) : Promise.resolve(null),
          isAndroid ? getSherpaVoiceStatus().catch(() => null) : Promise.resolve(null),
        ]);
        const snap: RonaVoiceStatusSnapshot = {
          isNativeAndroid: isAndroid,
          pcConfigured,
          pcAllowed,
          externalCloudIsolated: externalIsolated,
          pcAudioStatus: pcAudioStatus as unknown as Record<string, unknown> | null,
          pcInstallStatus: pcInstallStatus
            ? {
                running: Boolean(pcInstallStatus.running),
                artifactId: pcInstallStatus.artifactId,
                artifactName: pcInstallStatus.artifactName,
                percent: Number(pcInstallStatus.percent) || 0,
                message: pcInstallStatus.message,
                error: pcInstallStatus.error ?? undefined,
              }
            : null,
          androidDownload: { ...androidVoiceDownloadState },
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
        };
        return { handled: true, result: snap };
      }

      case 'voice.getCatalog': {
        const [pcCat, sherpaStatus] = await Promise.all([
          pcAllowed ? fetchPcAudioCatalog(settings).catch(() => null) : Promise.resolve(null),
          isAndroid ? getSherpaVoiceStatus().catch(() => null) : Promise.resolve(null),
        ]);
        const catalog: RonaVoiceCatalogSnapshot = {
          pcAllowed,
          pcArtifacts: pcCat?.ok
            ? (pcCat.artifacts || []).map((a) => ({
                id: a.id,
                name: a.name,
                kind: a.category,
                description: a.description,
                sizeHint: a.sizeHint,
                recommended: a.recommended,
                installed: Boolean(a.installed),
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
              }
            : null,
          androidAllowed: isAndroid,
          androidModels: (sherpaStatus?.models || []).map((m) => ({
            id: m.id,
            name: m.name,
            kind: m.kind,
            description: m.description,
            sizeHint: m.sizeHint,
            sizeBytes: m.sizeBytes,
            recommended: m.recommended,
            installed: Boolean(m.installed),
          })),
        };
        return { handled: true, result: catalog };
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

      case 'voice.cancelInstall': {
        const target = params.target === 'android' ? 'android' : 'pc';
        if (target === 'pc') {
          if (!pcAllowed) return { handled: true, result: { ok: false, status: null } };
          const st = await cancelPcAudioInstall(settings);
          return { handled: true, result: { ok: true, status: st } };
        }
        if (isAndroid) {
          await cancelSherpaVoiceDownload();
          androidVoiceDownloadState.active = false;
          androidVoiceDownloadState.modelId = null;
        }
        return { handled: true, result: { ok: true } };
      }

      case 'voice.listVoiceBank': {
        const [locals, pcRes] = await Promise.all([
          listLocalVoiceBlobs().catch(() => []),
          pcAllowed ? fetchPcVoiceBank(settings).catch(() => null) : Promise.resolve(null),
        ]);
        const pcVoices: RonaVoiceBankEntry[] = (pcRes?.ok && Array.isArray(pcRes.voices) ? pcRes.voices : []).map((v) => ({
          id: v.id,
          name: v.name,
          source: 'pc',
          promptText: v.promptText,
          durationSec: v.durationSec,
          sampleRate: v.sampleRate,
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
          createdAt: new Date(lv.createdAt).toISOString(),
          syncedToPc: Boolean(lv.pcVoiceBankId),
          pcVoiceId: lv.pcVoiceBankId,
          elevenLabsVoiceId: lv.elevenLabsVoiceId,
        }));
        return { handled: true, result: { pcReady: pcAllowed, pcVoices, localVoices } };
      }

      case 'voice.listElevenLabsVoices': {
        const routing = getEffectiveVoiceRouting(settings);
        const apiKey = String(params.apiKey || routing.elevenLabsApiKey || '').trim();
        const res = await fetchElevenLabsAccountVoices(apiKey, {
          forceRefresh: params.forceRefresh === true,
        });
        return { handled: true, result: res };
      }

      case 'voice.importVoice': {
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
              entry: {
                id: synced.pcEntry.id,
                name: synced.pcEntry.name,
                source: 'pc',
                durationSec: synced.pcEntry.durationSec,
                promptText: synced.pcEntry.promptText,
              },
            },
          };
        }

        const wavBase64 = typeof params.wavBase64 === 'string' ? params.wavBase64 : '';
        if (!wavBase64) {
          return { handled: true, result: { ok: false, error: '등록할 WAV 오디오 데이터가 없습니다.' } };
        }
        const wavBuf = base64ToArrayBuffer(wavBase64);
        const conditioned = await conditionAudioArrayBuffer(wavBuf, {
          fileName: String(params.sourceFileName || 'voice.wav'),
          mimeType: 'audio/wav',
        });
        const registered = await registerConditionedVoice({
          settings,
          conditioned,
          name: String(params.name || '새 보이스'),
          fileName: String(params.sourceFileName || 'voice.wav'),
          promptText: typeof params.promptText === 'string' ? params.promptText : '',
          syncToPcIfConnected: params.syncToPc !== false,
        });
        if (conditioned.blobUrl) {
          try {
            URL.revokeObjectURL(conditioned.blobUrl);
          } catch {}
        }
        return {
          handled: true,
          result: {
            ok: true,
            localId: registered.localRecord.id,
            pcVoiceId: registered.pcEntry?.id,
            entry: {
              id: registered.pcEntry?.id || registered.localRecord.id,
              name: registered.pcEntry?.name || registered.localRecord.name,
              source: registered.pcEntry ? 'pc' : 'local',
              durationSec: registered.localRecord.durationSec,
              promptText: registered.pcEntry?.promptText || registered.localRecord.promptText,
            },
          },
        };
      }

      case 'voice.deleteVoice': {
        const voiceId = String(params.voiceId || '');
        const target = String(params.target || 'both');
        if (!voiceId) return { handled: true, result: { ok: false, error: 'voiceId가 필요합니다.' } };
        if ((target === 'pc' || target === 'both') && pcAllowed) {
          await deletePcVoiceBankEntry(settings, voiceId).catch(() => undefined);
        }
        if (target === 'local' || target === 'both') {
          await deleteLocalVoiceBlob(voiceId).catch(() => undefined);
        }
        return { handled: true, result: { ok: true } };
      }

      case 'voice.pullElevenLabs': {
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
          const res = await pullElevenLabsVoiceToPcServer(settings, {
            apiKey,
            historyItemId: historyItemId || undefined,
            voiceId: voiceId || undefined,
            name,
            language: 'ko',
          });
          if (res.ok && res.voice) {
            return {
              handled: true,
              result: {
                ok: true,
                voiceId: res.voice.id,
                pcVoiceId: res.voice.id,
                elevenLabsVoiceId: res.voice.elevenLabsVoiceId || voiceId || undefined,
                name: res.voice.name,
                message: 'ElevenLabs 원본 음성과 대본을 PC 보이스 뱅크에 영구 저장했습니다.',
              },
            };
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
          });
          if (!metaRes.ok) throw new Error('ElevenLabs 기록 정보를 불러오지 못했습니다.');
          const meta = (await metaRes.json()) as { text?: string; voice_name?: string; voice_id?: string };
          if (meta.text) promptText = meta.text.trim();
          if (meta.voice_name) fetchedName = meta.voice_name;
          if (meta.voice_id && !resolvedElevenLabsVoiceId) {
            resolvedElevenLabsVoiceId = meta.voice_id.trim();
          }
          const audioRes = await fetch(`https://api.elevenlabs.io/v1/history/${safeId}/audio`, {
            headers: { 'xi-api-key': apiKey },
          });
          if (!audioRes.ok) throw new Error('ElevenLabs 기록 오디오를 불러오지 못했습니다.');
          audioBuf = await audioRes.arrayBuffer();
        } else {
          const safeId = encodeURIComponent(voiceId);
          const metaRes = await fetch(`https://api.elevenlabs.io/v1/voices/${safeId}`, {
            headers: { 'xi-api-key': apiKey },
          });
          if (!metaRes.ok) throw new Error('ElevenLabs 보이스 정보를 불러오지 못했습니다.');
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
                { headers: { 'xi-api-key': apiKey } }
              );
              if (sampleRes.ok) {
                const buf = await sampleRes.arrayBuffer();
                if (buf.byteLength > 0) sampleBuf = buf;
              }
            } catch {
              /* 클론 원본 샘플 실패 시 preview_url 폴백 */
            }
          }
          if (sampleBuf) {
            audioBuf = sampleBuf;
          } else {
            if (!meta.preview_url) throw new Error('해당 보이스에 원본 샘플 또는 미리듣기 오디오가 없습니다.');
            const audioRes = await fetch(meta.preview_url);
            if (!audioRes.ok) throw new Error('미리듣기 오디오를 불러오지 못했습니다.');
            audioBuf = await audioRes.arrayBuffer();
          }
        }
        const conditioned = await conditionAudioArrayBuffer(audioBuf, {
          fileName: `${historyItemId || voiceId}.mp3`,
          mimeType: 'audio/mpeg',
        });
        const reg = await registerConditionedVoice({
          settings,
          conditioned,
          name: fetchedName,
          fileName: `${historyItemId || voiceId}.wav`,
          promptText,
          elevenLabsVoiceId: resolvedElevenLabsVoiceId || undefined,
          elevenLabsHistoryItemId: historyItemId || undefined,
          syncToPcIfConnected: false,
        });
        if (conditioned.blobUrl) {
          try {
            URL.revokeObjectURL(conditioned.blobUrl);
          } catch {}
        }
        return {
          handled: true,
          result: {
            ok: true,
            voiceId: reg.localRecord.id,
            localId: reg.localRecord.id,
            pcVoiceId: reg.pcEntry?.id,
            elevenLabsVoiceId: resolvedElevenLabsVoiceId || undefined,
            name: reg.localRecord.name,
            message: 'ElevenLabs 음성을 로컬 보이스 뱅크에 영구 저장했습니다.',
          },
        };
      }

      case 'voice.getRouting': {
        return { handled: true, result: getEffectiveVoiceRouting(settings) };
      }

      case 'voice.updateRouting': {
        const cur = getEffectiveVoiceRouting(settings);
        const next: VoiceRoutingConfig = sanitizeVoiceRoutingConfig({
          ...DEFAULT_KOREAN_VOICE_ROUTING,
          ...cur,
          ...(params as Partial<VoiceRoutingConfig>),
        });
        deps.onUpdateSettings?.({ voiceRouting: next });
        return { handled: true, result: next };
      }

      case 'voice.previewSpeak': {
        if (typeof params.localVoiceBlobId === 'string' && params.localVoiceBlobId && !params.text) {
          const rec = await getLocalVoiceBlob(params.localVoiceBlobId);
          if (!rec?.wavBase64) {
            return { handled: true, result: { ok: false, error: '로컬 보이스 샘플을 찾을 수 없습니다.' } };
          }
          return {
            handled: true,
            result: { ok: true, audioDataUrl: `data:audio/wav;base64,${rec.wavBase64}` },
          };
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
        await speakWithUnifiedTts({
          itemId: String(params.itemId || 'voice-studio-preview'),
          text,
          settings,
          character: effectiveChar,
          isPreviewSample: true,
        });
        return { handled: true, result: { ok: true, engineLabel: getUnifiedTtsState().engineLabel } };
      }

      case 'voice.stopSpeak': {
        await stopUnifiedTts();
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

  return { handled: false };
}
