import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, Globe, Images, RefreshCw, Square } from 'lucide-react';
import {
  exportActiveKoreanTagCsv,
  loadActiveKoreanTagDictionary,
} from '../data/koreanTagCsv';
import { buildRonaBootstrapScript } from '../sdk/ronaBridgeBootstrap';
import {
  loadMiniAppAllowAllOrigins,
  loadMiniAppAllowedOrigins,
} from './settings/MiniAppPermissionsView';
import {
  buildRonaSandboxedSrcDoc,
  loadRonaExtensionFromIdb,
  type RonaExtensionBundle,
} from '../sdk/ronaExtensionStore';
import {
  createRonaHostBridge,
  type RonaGameStageSessionLayout,
  type RonaHostBridgeController,
} from '../sdk/ronaHostBridge';
import { normalizePickedGalleryItemForBridge } from '../sdk/galleryBridgeHelpers';
import { SkeletonRowList, TypewriterText } from './MotionPrimitives';
import type {
  RonaGalleryItem,
  RonaInstalledModuleRecord,
  RonaModuleSlot,
  RonaNavigationTarget,
  RonaServerModelItem,
} from '../sdk/ronaSdkTypes';
import type { KoraCartridge } from '../types/cartridge';
import type {
  CharacterCard,
  EngineSettings,
  LocalModel,
  LtmMemoryNode,
  RisuPreset,
  RpgMakerGameEntry,
  SdModelConfig,
  UserPersona,
} from '../types/studio';
import { loadWebAppBundleFromIdb } from '../utils/cartridgeStore';
import { resolveEffectiveTheme } from '../utils/i18n';
import { isSafeHttpUrl, normalizeUrl } from '../utils/localBackends';
import {
  loadLocaleEmulatorConfig,
  resolveEffectiveLocaleProfile,
} from '../utils/localeEmulatorStore';
import type { ModelHubLaunchContext } from '../utils/modelHubAndComfy';
import { isNativeAndroidApp, KoraOnDevice, type SdVaultFileEntry } from '../utils/nativeBridge';
import {
  fetchPcServerModels,
  hasPcServerConfigured,
  isPcServerImage,
} from '../utils/pcServerClient';
import {
  buildSettingsPatchForSdModelSwitch,
  cleanupUnusedSdVaultFiles,
  collectSdModelVaultPaths,
  createSdModelConfig,
  isDitModelCandidate,
  resolveSdStudioSettings,
  syncSdModelsRegistry,
} from '../utils/sdStudioHelpers';
import {
  createWebVirtualRunner,
  type WebVirtualRunnerSession,
} from '../utils/rpgMakerStore';
const SdModelConfigModal = lazy(() =>
  import('./SdModelConfigModal').then((m) => ({ default: m.SdModelConfigModal }))
);
import { useMiniAppBackHandler } from '../utils/backNavigation';
import { UnifiedGalleryPickerModal } from './UnifiedGalleryPickerModal';

export interface SlotOverrideContext {
  slot: RonaModuleSlot;
  moduleId: string;
  version: string;
  onFallbackToBuiltin: (disableModule?: boolean, reason?: string) => void;
}

interface CustomPackRunnerProps {
  pack: KoraCartridge;
  settings: EngineSettings;
  models?: LocalModel[];
  characters?: CharacterCard[];
  activeCharId?: string;
  sessionsByChar?: Record<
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
  activeSessionByChar?: Record<string, string>;
  personas?: UserPersona[];
  activePersonaId?: string;
  ltmMemories?: LtmMemoryNode[];
  onUpsertLtmMemories?: (nodes: LtmMemoryNode[]) => void;
  onDeleteLtmMemories?: (ids: string[]) => void;
  onUpdateSettings?: (patch: Partial<EngineSettings>) => void;
  onAddCharacter?: (character: CharacterCard) => void;
  onUpdateCharacter?: (character: CharacterCard) => void;
  onDeleteCharacter?: (id: string) => void;
  presets?: RisuPreset[];
  activePresetId?: string;
  onSelectPreset?: (id: string) => void;
  onAddPreset?: (preset: RisuPreset) => void;
  onUpdatePreset?: (preset: RisuPreset) => void;
  onDeletePreset?: (id: string) => void;
  groupSessions?: import('../types/studio').GroupChatSession[];
  onSaveGroupSession?: (session: import('../types/studio').GroupChatSession) => void;
  onDeleteGroupSession?: (id: string) => void;
  worldviews?: import('../types/studio').GroupWorldview[];
  onSaveWorldview?: (wv: import('../types/studio').GroupWorldview) => void;
  onDeleteWorldview?: (id: string) => void;
  ltmSettings?: import('../types/studio').LtmSettings;
  onUpdateLtmSettings?: (patch: Partial<import('../types/studio').LtmSettings>) => void;
  onAddModel?: (model: LocalModel) => void;
  onDeleteModel?: (id: string) => void;
  modelHubContext?: ModelHubLaunchContext | null;
  onOpenModelHub?: (ctx?: ModelHubLaunchContext) => void;
  onNavigate?: (target: RonaNavigationTarget) => void;
  onOpenMiniApp?: (extensionId: string) => boolean;
  onImmersiveChange?: (active: boolean) => void;
  slotOverride?: SlotOverrideContext;
  headerActionsHost?: HTMLElement | null;
  isActive?: boolean;
}

export const CustomPackRunner: React.FC<CustomPackRunnerProps> = ({
  pack,
  settings,
  models = [],
  characters = [],
  activeCharId = '',
  sessionsByChar = {},
  activeSessionByChar = {},
  personas = [],
  activePersonaId = '',
  ltmMemories = [],
  onUpsertLtmMemories,
  onDeleteLtmMemories,
  onUpdateSettings,
  onAddCharacter,
  onUpdateCharacter,
  onDeleteCharacter,
  presets = [],
  activePresetId = '',
  onSelectPreset,
  onAddPreset,
  onUpdatePreset,
  onDeletePreset,
  groupSessions = [],
  onSaveGroupSession,
  onDeleteGroupSession,
  worldviews = [],
  onSaveWorldview,
  onDeleteWorldview,
  ltmSettings,
  onUpdateLtmSettings,
  onAddModel,
  onDeleteModel,
  modelHubContext = null,
  onOpenModelHub,
  onNavigate,
  onOpenMiniApp,
  onImmersiveChange,
  slotOverride,
  headerActionsHost,
  isActive = true,
}) => {
  const isNative = isNativeAndroidApp();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const gameStageIframeRef = useRef<HTMLIFrameElement | null>(null);
  const webGameSessionRef = useRef<WebVirtualRunnerSession | null>(null);
  const bundleRef = useRef<RonaExtensionBundle | null>(null);
  const bridgeRef = useRef<RonaHostBridgeController | null>(null);
  const galleryPickerResolveRef = useRef<((item: RonaGalleryItem | null) => void) | null>(null);
  const sdModelConfigResolveRef = useRef<((changed: boolean) => void) | null>(null);

  const [htmlDoc, setHtmlDoc] = useState<string | null>(null);
  const [loading, setLoading] = useState(pack.kind === 'custom_webapp');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [contextCharId, setContextCharId] = useState<string>('');
  const [bridgeActivity, setBridgeActivity] = useState<{ active: boolean; label: string }>({
    active: false,
    label: '',
  });
  const [gameStage, setGameStage] = useState<{
    game: RpgMakerGameEntry;
    src: string;
    allowSameOrigin: boolean;
    directTouch: boolean;
    topInsetPx: number;
    bottomInsetPx: number;
  } | null>(null);
  const [galleryPickerReq, setGalleryPickerReq] = useState<{
    title?: string;
    subtitle?: string;
  } | null>(null);
  const [sdModelConfigReq, setSdModelConfigReq] = useState<{
    model: SdModelConfig;
    isNew: boolean;
    isServerModel?: boolean;
    serverModelId?: string;
  } | null>(null);
  const [sdModelConfigVaultFiles, setSdModelConfigVaultFiles] = useState<SdVaultFileEntry[]>([]);
  const [sdModelConfigServerModels, setSdModelConfigServerModels] = useState<RonaServerModelItem[]>([]);
  const [toastMsg, setToastMsg] = useState<{
    message: string;
    tone: 'info' | 'success' | 'warning' | 'error';
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const slotOverrideRef = useRef(slotOverride);
  slotOverrideRef.current = slotOverride;
  const onImmersiveRef = useRef(onImmersiveChange);
  onImmersiveRef.current = onImmersiveChange;

  const cleanupGameStage = useCallback(() => {
    if (webGameSessionRef.current) {
      try {
        webGameSessionRef.current.revoke();
      } catch {
        // Ignore
      }
      webGameSessionRef.current = null;
    }
    setGameStage(null);
    onImmersiveRef.current?.(false);
    if (isNativeAndroidApp()) {
      void KoraOnDevice.setImmersiveMode({ enabled: false }).catch(() => undefined);
      void KoraOnDevice.setScreenOrientation({ orientation: 'auto' }).catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    return () => {
      cleanupGameStage();
      bundleRef.current = null;
      if (galleryPickerResolveRef.current) {
        galleryPickerResolveRef.current(null);
        galleryPickerResolveRef.current = null;
      }
      if (sdModelConfigResolveRef.current) {
        sdModelConfigResolveRef.current(false);
        sdModelConfigResolveRef.current = null;
      }
    };
  }, [cleanupGameStage]);

  const rawNormalizedUrl = pack.endpointUrl ? normalizeUrl(pack.endpointUrl) : '';
  const normalizedUrl = (() => {
    if (!rawNormalizedUrl || !isSafeHttpUrl(rawNormalizedUrl)) return '';
    try {
      if (typeof window !== 'undefined' && new URL(rawNormalizedUrl).origin === window.location.origin) {
        return '';
      }
      return rawNormalizedUrl;
    } catch {
      return '';
    }
  })();

  useEffect(() => {
    setContextCharId('');
    setGalleryPickerReq(null);
    setSdModelConfigReq(null);
    cleanupGameStage();
    if (galleryPickerResolveRef.current) {
      galleryPickerResolveRef.current(null);
      galleryPickerResolveRef.current = null;
    }
    if (sdModelConfigResolveRef.current) {
      sdModelConfigResolveRef.current(false);
      sdModelConfigResolveRef.current = null;
    }
  }, [pack.id, cleanupGameStage]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const effectiveTheme = resolveEffectiveTheme(settings.theme);
  const effectivePalette = settings.themePalette === 'plana' ? 'plana' : 'arona';
  const effectiveGlassMode: 'crystal' | 'balanced' | 'solid' =
    settings.uiGlassOpacity === 'balanced' || settings.uiGlassOpacity === 'solid'
      ? settings.uiGlassOpacity
      : 'crystal';
  const effectiveLiquidGlass: 'on' | 'off' =
    settings.liquidGlassEnabled === false ? 'off' : 'on';
  const packMetaRef = useRef(pack);
  packMetaRef.current = pack;

  useEffect(() => {
    if (pack.kind !== 'custom_webapp') {
      bundleRef.current = null;
      setHtmlDoc(null);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setErrorMsg(null);
    const loadApp = async () => {
      let extBundle = await loadRonaExtensionFromIdb(pack.id);
      if (!extBundle) {
        const legacyWebBundle = await loadWebAppBundleFromIdb(pack.id);
        if (legacyWebBundle?.entryHtml) {
          const meta = packMetaRef.current;
          extBundle = {
            packId: pack.id,
            slug: pack.id,
            manifest: {
              schemaVersion: '1.0',
              id: pack.id,
              name: meta.name,
              tagline: meta.subtitle,
              description: meta.description,
              version: pack.version,
              author: meta.author,
            },
            entryType: 'html',
            entryPath: pack.entryPath || 'index.html',
            entryHtml: legacyWebBundle.entryHtml,
            files: {},
            updatedAt: legacyWebBundle.updatedAt,
          };
        }
      }
      if (!active) return;
      if (!extBundle?.entryHtml) {
        setErrorMsg('설치된 모듈 파일을 찾을 수 없습니다. 앱 관리에서 모듈을 다시 설치해 주세요.');
        return;
      }
      bundleRef.current = extBundle;
      bridgeRef.current?.syncManifestProviders?.();
      const bootstrap = buildRonaBootstrapScript({
        extensionId: pack.id,
        bundledPaths: extBundle.bundledPaths || Object.keys(extBundle.files || {}),
        initialTheme: resolveEffectiveTheme(settingsRef.current.theme),
        initialPalette: settingsRef.current.themePalette === 'plana' ? 'plana' : 'arona',
        initialGlassMode:
          settingsRef.current.uiGlassOpacity === 'balanced' ||
          settingsRef.current.uiGlassOpacity === 'solid'
            ? settingsRef.current.uiGlassOpacity
            : 'crystal',
        initialLiquidGlass: settingsRef.current.liquidGlassEnabled === false ? 'off' : 'on',
        allowAllOrigins: loadMiniAppAllowAllOrigins(),
        allowedOrigins: loadMiniAppAllowedOrigins(),
      });
      setHtmlDoc(buildRonaSandboxedSrcDoc(extBundle, bootstrap));
    };

    loadApp()
      .catch((err) => {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : '모듈 로드 중 오류가 발생했습니다.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    pack.id,
    pack.kind,
    pack.version,
    pack.entryPath,
    reloadNonce,
  ]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const modelsRef = useRef(models);
  modelsRef.current = models;
  const charactersRef = useRef(characters);
  charactersRef.current = characters;
  const activeCharIdRef = useRef(activeCharId);
  activeCharIdRef.current = activeCharId;
  const contextCharIdRef = useRef(contextCharId);
  contextCharIdRef.current = contextCharId;
  const sessionsByCharRef = useRef(sessionsByChar);
  sessionsByCharRef.current = sessionsByChar;
  const activeSessionByCharRef = useRef(activeSessionByChar);
  activeSessionByCharRef.current = activeSessionByChar;
  const personasRef = useRef(personas);
  personasRef.current = personas;
  const activePersonaIdRef = useRef(activePersonaId);
  activePersonaIdRef.current = activePersonaId;
  const ltmMemoriesRef = useRef(ltmMemories);
  ltmMemoriesRef.current = ltmMemories;
  const onUpsertLtmRef = useRef(onUpsertLtmMemories);
  onUpsertLtmRef.current = onUpsertLtmMemories;
  const onDeleteLtmRef = useRef(onDeleteLtmMemories);
  onDeleteLtmRef.current = onDeleteLtmMemories;
  const onUpdateSettingsRef = useRef(onUpdateSettings);
  onUpdateSettingsRef.current = onUpdateSettings;
  const onAddCharacterRef = useRef(onAddCharacter);
  onAddCharacterRef.current = onAddCharacter;
  const onUpdateCharacterRef = useRef(onUpdateCharacter);
  onUpdateCharacterRef.current = onUpdateCharacter;
  const onDeleteCharacterRef = useRef(onDeleteCharacter);
  onDeleteCharacterRef.current = onDeleteCharacter;
  const presetsRef = useRef(presets);
  presetsRef.current = presets;
  const activePresetIdRef = useRef(activePresetId);
  activePresetIdRef.current = activePresetId;
  const onSelectPresetRef = useRef(onSelectPreset);
  onSelectPresetRef.current = onSelectPreset;
  const onAddPresetRef = useRef(onAddPreset);
  onAddPresetRef.current = onAddPreset;
  const onUpdatePresetRef = useRef(onUpdatePreset);
  onUpdatePresetRef.current = onUpdatePreset;
  const onDeletePresetRef = useRef(onDeletePreset);
  onDeletePresetRef.current = onDeletePreset;
  const groupSessionsRef = useRef(groupSessions);
  groupSessionsRef.current = groupSessions;
  const onSaveGroupSessionRef = useRef(onSaveGroupSession);
  onSaveGroupSessionRef.current = onSaveGroupSession;
  const onDeleteGroupSessionRef = useRef(onDeleteGroupSession);
  onDeleteGroupSessionRef.current = onDeleteGroupSession;
  const worldviewsRef = useRef(worldviews);
  worldviewsRef.current = worldviews;
  const onSaveWorldviewRef = useRef(onSaveWorldview);
  onSaveWorldviewRef.current = onSaveWorldview;
  const onDeleteWorldviewRef = useRef(onDeleteWorldview);
  onDeleteWorldviewRef.current = onDeleteWorldview;
  const ltmSettingsRef = useRef(ltmSettings);
  ltmSettingsRef.current = ltmSettings;
  const onUpdateLtmSettingsRef = useRef(onUpdateLtmSettings);
  onUpdateLtmSettingsRef.current = onUpdateLtmSettings;
  const onAddModelRef = useRef(onAddModel);
  onAddModelRef.current = onAddModel;
  const onDeleteModelRef = useRef(onDeleteModel);
  onDeleteModelRef.current = onDeleteModel;
  const modelHubContextRef = useRef(modelHubContext);
  modelHubContextRef.current = modelHubContext;
  const onOpenModelHubRef = useRef(onOpenModelHub);
  onOpenModelHubRef.current = onOpenModelHub;
  const onNavigateRef = useRef(onNavigate);
  onNavigateRef.current = onNavigate;
  const onOpenMiniAppRef = useRef(onOpenMiniApp);
  onOpenMiniAppRef.current = onOpenMiniApp;
  const gameStageRef = useRef(gameStage);
  gameStageRef.current = gameStage;

  // Relay `kora-rpgmaker-bridge.js` messages from host game stage iframe to `rona-mod-game`
  useEffect(() => {
    if (!gameStage) return;
    const onGameMsg = (ev: MessageEvent) => {
      const expectedWin = gameStageIframeRef.current?.contentWindow;
      if (!expectedWin || ev.source !== expectedWin) return;
      const data = ev.data as Record<string, unknown> | undefined;
      if (!data || typeof data !== 'object' || !data.__koraRpgBridge) return;

      if (data.type === 'kora-rpg-web-asset-req') {
        const reqId = String(data.reqId || '');
        const relPath = String(data.path || '');
        const session = webGameSessionRef.current;
        if (!session || !reqId || !relPath) {
          expectedWin.postMessage(
            { __koraRpgBridge: true, type: 'kora-rpg-web-asset-res', reqId, ok: false, mimeType: '' },
            '*'
          );
          return;
        }
        void session
          .readAsset(relPath)
          .then((res) => {
            const win = gameStageIframeRef.current?.contentWindow;
            if (!win || win !== expectedWin) return;
            if (res?.buffer) {
              win.postMessage(
                {
                  __koraRpgBridge: true,
                  type: 'kora-rpg-web-asset-res',
                  reqId,
                  ok: true,
                  mimeType: res.mimeType || 'application/octet-stream',
                  buffer: res.buffer,
                },
                '*',
                [res.buffer]
              );
            } else {
              win.postMessage(
                { __koraRpgBridge: true, type: 'kora-rpg-web-asset-res', reqId, ok: false, mimeType: '' },
                '*'
              );
            }
          })
          .catch(() => {
            const win = gameStageIframeRef.current?.contentWindow;
            if (win === expectedWin) {
              win.postMessage(
                { __koraRpgBridge: true, type: 'kora-rpg-web-asset-res', reqId, ok: false, mimeType: '' },
                '*'
              );
            }
          });
        return;
      }

      if (data.type === 'kora-rpg-web-storage') {
        const curGame = gameStageRef.current?.game;
        if (!curGame?.id) return;
        const prefix = `kora_web_rpg_save_${curGame.id}:`;
        const op = String(data.op || '');
        try {
          if (op === 'set' && typeof data.key === 'string' && typeof data.value === 'string') {
            window.localStorage.setItem(prefix + data.key, data.value);
          } else if (op === 'remove' && typeof data.key === 'string') {
            window.localStorage.removeItem(prefix + data.key);
          }
        } catch {
          // Ignore quota errors
        }
        return;
      }

      bridgeRef.current?.emitGameEvent(data);
    };
    window.addEventListener('message', onGameMsg);
    return () => window.removeEventListener('message', onGameMsg);
  }, [gameStage]);

  // RONA SDK (`window.rona`) Host Bridge
  useEffect(() => {
    if (pack.kind !== 'custom_webapp') return;
    const controller = createRonaHostBridge({
      packId: pack.id,
      getIframeWindow: () => iframeRef.current?.contentWindow || null,
      getBundle: () => bundleRef.current,
      getSettings: () => settingsRef.current,
      getModels: () => modelsRef.current,
      getCharacters: () => charactersRef.current,
      getActiveCharId: () => activeCharIdRef.current,
      getContextualSelection: () => {
        const cid = contextCharIdRef.current || null;
        if (!cid) return { characterId: null, sessionId: null };
        const sessions = sessionsByCharRef.current[cid] || [];
        const sid = activeSessionByCharRef.current[cid] || sessions[0]?.id || null;
        return { characterId: cid, sessionId: sid };
      },
      getSessionsByChar: () => sessionsByCharRef.current,
      getPersonas: () => personasRef.current,
      getActivePersonaId: () => activePersonaIdRef.current,
      getLtmMemories: () => ltmMemoriesRef.current,
      onUpsertLtmMemories: (nodes) => onUpsertLtmRef.current?.(nodes),
      onDeleteLtmMemories: (ids) => onDeleteLtmRef.current?.(ids),
      onUpdateSettings: (patch) => {
        settingsRef.current = { ...settingsRef.current, ...patch };
        onUpdateSettingsRef.current?.(patch);
      },
      onAddCharacter: (char) => onAddCharacterRef.current?.(char),
      onUpdateCharacter: (char) => onUpdateCharacterRef.current?.(char),
      onDeleteCharacter: (id) => onDeleteCharacterRef.current?.(id),
      getPresets: () => presetsRef.current,
      getActivePresetId: () => activePresetIdRef.current,
      onSelectPreset: (id) => onSelectPresetRef.current?.(id),
      onAddPreset: (p) => onAddPresetRef.current?.(p),
      onUpdatePreset: (p) => onUpdatePresetRef.current?.(p),
      onDeletePreset: (id) => onDeletePresetRef.current?.(id),
      getGroupSessions: () => groupSessionsRef.current,
      onSaveGroupSession: (s) => onSaveGroupSessionRef.current?.(s),
      onDeleteGroupSession: (id) => onDeleteGroupSessionRef.current?.(id),
      getWorldviews: () => worldviewsRef.current,
      onSaveWorldview: (w) => onSaveWorldviewRef.current?.(w),
      onDeleteWorldview: (id) => onDeleteWorldviewRef.current?.(id),
      getLtmSettings: () =>
        ltmSettingsRef.current || {
          enabled: true,
          autoSummarize: true,
          turnInterval: 4,
          maxInjectedMemories: 6,
          includeCharToCharInSolo: true,
        },
      onUpdateLtmSettings: (patch) => onUpdateLtmSettingsRef.current?.(patch),
      onAddModel: (m) => onAddModelRef.current?.(m),
      onDeleteModel: (id) => onDeleteModelRef.current?.(id),
      getModelHubLaunchContext: () => modelHubContextRef.current,
      onOpenModelHub: (ctx) => onOpenModelHubRef.current?.(ctx),
      onOpenSdModelConfig: (opts) =>
        new Promise<boolean>((resolve) => {
          if (sdModelConfigResolveRef.current) {
            sdModelConfigResolveRef.current(false);
          }
          sdModelConfigResolveRef.current = resolve;
          const cur = settingsRef.current;
          const curStudio = resolveSdStudioSettings(cur.sdStudio);
          const isServerModal = Boolean(opts?.isServerModel || isPcServerImage(cur));

          if (hasPcServerConfigured(cur)) {
            void fetchPcServerModels(cur, false)
              .then((cat) => {
                if (Array.isArray(cat?.models)) {
                  setSdModelConfigServerModels(cat.models);
                }
              })
              .catch(() => undefined);
          } else {
            setSdModelConfigServerModels([]);
          }

          if (isServerModal && !opts?.isNew) {
            const rawTargetId = (opts?.modelId || cur.pcServerSdModelId || '').trim();
            const rawModelName = (
              opts?.serverModelName ||
              cur.pcServerSdModelLabel ||
              rawTargetId.split(/[\\/]/).pop() ||
              cur.sdModelName ||
              'PC 서버 모델'
            ).trim();
            const modelKey = rawTargetId ? `server:${rawTargetId}` : 'server:__default__';
            const existingSaved = curStudio.models.find((m) => m.id === modelKey);
            const isDit =
              opts?.serverModelCategory === 'diffusion_models' ||
              rawTargetId.startsWith('diffusion_models:') ||
              isDitModelCandidate({ name: rawModelName });
            const activePinnedLoras = (cur.activeLoras || []).map((l) => ({ ...l }));
            const serverModalModel = createSdModelConfig({
              ...(existingSaved || {}),
              id: modelKey,
              name: existingSaved?.name || rawModelName,
              kind: existingSaved?.kind || (isDit ? 'dit' : 'checkpoint'),
              checkpointPath: isDit ? existingSaved?.checkpointPath : rawTargetId || existingSaved?.checkpointPath,
              diffusionModelPath: isDit ? rawTargetId || existingSaved?.diffusionModelPath : existingSaved?.diffusionModelPath,
              vaePath: cur.pcServerSdVaeId || existingSaved?.vaePath || '',
              clipLPath: cur.pcServerSdClipLId || existingSaved?.clipLPath || '',
              clipGPath: cur.pcServerSdClipGId || existingSaved?.clipGPath || '',
              t5xxlPath: cur.pcServerSdT5xxlId || existingSaved?.t5xxlPath || '',
              llmPath: cur.pcServerSdLlmEncoderId || existingSaved?.llmPath || '',
              pinnedLoras:
                activePinnedLoras.length > 0
                  ? activePinnedLoras
                  : existingSaved?.pinnedLoras || [],
              weightType: existingSaved?.weightType || (isDit ? 'q4_0' : 'default'),
              downloaded: true,
            });
            setSdModelConfigReq({
              model: serverModalModel,
              isNew: false,
              isServerModel: true,
              serverModelId: rawTargetId,
            });
            return;
          }

          const targetId = opts?.modelId || curStudio.selectedModelId || '';
          const matched = targetId
            ? curStudio.models.find((m) => m.id === targetId)
            : curStudio.models[0];
          const isNew = Boolean(opts?.isNew || !matched);
          const modalModel =
            matched && !opts?.isNew
              ? matched
              : (() => {
                  const safeName = cur.sdModelName || 'Custom Lana Model';
                  const isDit = isDitModelCandidate({ name: safeName });
                  return createSdModelConfig({
                    id: `sd-model-${Date.now()}`,
                    name: safeName,
                    kind: isDit ? 'dit' : 'checkpoint',
                    checkpointPath: isDit ? undefined : safeName || undefined,
                    diffusionModelPath: isDit ? safeName || undefined : undefined,
                    weightType: isDit ? 'q4_0' : 'default',
                    downloaded: true,
                  });
                })();
          if (isNativeAndroidApp()) {
            void KoraOnDevice.listSdVaultFiles()
              .then((res) => {
                if (res?.files) setSdModelConfigVaultFiles(res.files);
              })
              .catch(() => undefined);
          }
          setSdModelConfigReq({ model: modalModel, isNew, isServerModel: false });
        }),
      onPickGalleryImage: (opts) =>
        new Promise<RonaGalleryItem | null>((resolve) => {
          if (galleryPickerResolveRef.current) {
            galleryPickerResolveRef.current(null);
          }
          galleryPickerResolveRef.current = resolve;
          setGalleryPickerReq({
            title: opts?.title,
            subtitle: opts?.subtitle,
          });
        }),
      onToast: (message, opts) => {
        if (toastTimerRef.current !== null) {
          window.clearTimeout(toastTimerRef.current);
        }
        setToastMsg({ message, tone: opts?.tone || 'info' });
        toastTimerRef.current = window.setTimeout(() => {
          toastTimerRef.current = null;
          setToastMsg(null);
        }, Math.max(1500, Math.min(8000, opts?.durationMs || 3200)));
      },
      onNavigate: (target) => onNavigateRef.current?.(target),
      onOpenMiniApp: (extensionId) => onOpenMiniAppRef.current?.(extensionId) ?? false,
      onUseBuiltinFallback: () => {
        slotOverrideRef.current?.onFallbackToBuiltin(true);
      },
      onStartGameSession: async (game: RpgMakerGameEntry, layout: RonaGameStageSessionLayout) => {
        cleanupGameStage();
        let src = game.launchUrl || `/rpgmaker/${game.id}/index.html`;
        let allowSameOrigin = true;
        if (game.source === 'web_idb') {
          const localeCfg = await loadLocaleEmulatorConfig();
          const profile = resolveEffectiveLocaleProfile(localeCfg, game.id);
          const session = await createWebVirtualRunner(game.id, profile, game.engine);
          webGameSessionRef.current = session;
          src = session.srcUrl;
          allowSameOrigin = false;
        }
        setGameStage({
          game,
          src,
          allowSameOrigin,
          directTouch: Boolean(layout.directTouch),
          topInsetPx: 48,
          bottomInsetPx: 0,
        });
        onImmersiveRef.current?.(true);
        if (isNativeAndroidApp()) {
          void KoraOnDevice.setImmersiveMode({ enabled: true }).catch(() => undefined);
          if (layout.orientation) {
            void KoraOnDevice.setScreenOrientation({ orientation: layout.orientation }).catch(
              () => undefined
            );
          }
        }
        return { ok: true, launchUrl: src, title: game.title, engine: game.engine };
      },
      onStopGameSession: async () => {
        cleanupGameStage();
      },
      onUpdateGameSessionLayout: async (layout) => {
        setGameStage((prev) =>
          prev
            ? {
                ...prev,
                directTouch: layout.directTouch ?? prev.directTouch,
                topInsetPx: layout.topInsetPx ?? prev.topInsetPx,
                bottomInsetPx: layout.bottomInsetPx ?? prev.bottomInsetPx,
              }
            : null
        );
        if (typeof layout.immersive === 'boolean') {
          onImmersiveRef.current?.(layout.immersive);
          if (isNativeAndroidApp()) {
            void KoraOnDevice.setImmersiveMode({ enabled: layout.immersive }).catch(() => undefined);
          }
        }
        if (layout.orientation && isNativeAndroidApp()) {
          void KoraOnDevice.setScreenOrientation({ orientation: layout.orientation }).catch(
            () => undefined
          );
        }
      },
      onSendGameSessionCommand: async (payload) => {
        const win = gameStageIframeRef.current?.contentWindow;
        if (!win) return;
        try {
          win.postMessage({ __koraRpgBridge: true, ...payload }, '*');
        } catch {
          // Ignore detached stage
        }
      },
      onActivityChange: (act) => setBridgeActivity(act),
    });
    bridgeRef.current = controller;
    window.addEventListener('message', controller.handleMessage);
    return () => {
      window.removeEventListener('message', controller.handleMessage);
      // Detach iframe lifecycle only; detached host-global jobs (e.g. Lana image generation) keep running.
      controller.dispose();
      if (bridgeRef.current === controller) {
        bridgeRef.current = null;
      }
    };
  }, [pack.id, pack.kind, pack.version, reloadNonce, cleanupGameStage]);

  useEffect(() => {
    bridgeRef.current?.notifyThemeChanged(effectiveTheme, effectivePalette, {
      glassMode: effectiveGlassMode,
      liquidGlass: effectiveLiquidGlass,
    });
  }, [effectiveTheme, effectivePalette, effectiveGlassMode, effectiveLiquidGlass]);

  useEffect(() => {
    const onPolicyChanged = () => {
      bridgeRef.current?.notifyNetworkPolicyChanged(
        loadMiniAppAllowAllOrigins(),
        loadMiniAppAllowedOrigins()
      );
    };
    window.addEventListener('rona:miniapp-network-policy-changed', onPolicyChanged);
    return () => {
      window.removeEventListener('rona:miniapp-network-policy-changed', onPolicyChanged);
    };
  }, []);

  useMiniAppBackHandler(Boolean(isActive && pack.kind === 'custom_webapp'), async () => {
    if (bridgeRef.current) {
      const handled = await bridgeRef.current.handleBack(120);
      if (handled) return true;
    }
    if (gameStageRef.current) {
      cleanupGameStage();
      return true;
    }
    return false;
  });

  const handleOpenNativeBrowser = async () => {
    if (!normalizedUrl || !isNative) return;
    try {
      const csvText = exportActiveKoreanTagCsv(loadActiveKoreanTagDictionary().entries, 12000);
      await KoraOnDevice.openWebUiBrowser({
        url: normalizedUrl,
        title: pack.name,
        desktopMode: pack.desktopMode ?? true,
        autoCapture: true,
        comfyUrl: settings.comfyBaseUrl || 'http://127.0.0.1:8188',
        forgeUrl: settings.forgeBaseUrl || 'http://127.0.0.1:7860',
        customUrl: normalizedUrl,
        koreanCsv: csvText,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '전용 브라우저 실행 실패');
    }
  };

  if (loading) {
    return (
      <div className="kora-studio-canvas flex-1 flex flex-col items-center justify-center p-5">
        <div className="kora-surface max-w-md w-full rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center gap-2.5">
            <div className="kora-skeleton w-9 h-9 rounded-xl shrink-0" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-sm font-semibold text-[var(--kora-text)] truncate">{pack.name}</p>
              <p className="text-xs text-[var(--kora-text-muted)]">
                <TypewriterText text="미니앱 화면을 준비하고 있습니다..." />
              </p>
            </div>
          </div>
          <SkeletonRowList rows={2} />
        </div>
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div className="kora-studio-canvas flex-1 flex items-center justify-center p-5">
        <div className="kora-surface max-w-md w-full rounded-2xl p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">{pack.name}</h2>
          <p className="text-xs text-rose-500 leading-relaxed">{errorMsg}</p>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="kora-btn-primary h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            다시 불러오기
          </button>
        </div>
      </div>
    );
  }

  const useIntegratedHeaderActions = Boolean(slotOverride && headerActionsHost);

  const integratedHeaderButtons =
    isActive && useIntegratedHeaderActions && !gameStage && headerActionsHost
      ? createPortal(
          <>
            {pack.kind === 'custom_webapp' && bridgeActivity.active && (
              <button
                type="button"
                onClick={() => bridgeRef.current?.abortAll()}
                className="kora-press h-9 px-2.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-300 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0"
                title="진행 중인 요청 중단"
              >
                <Square className="w-3 h-3 fill-current shrink-0" />
                <span className="max-w-[84px] truncate">{bridgeActivity.label || '중단'}</span>
              </button>
            )}
            {pack.kind === 'custom_webapp' && (
              <button
                type="button"
                onClick={() => setGalleryPickerReq({})}
                className="kora-press touch-target rounded-full text-slate-600 dark:text-[#C4C7C5] hover:bg-black/5 dark:hover:bg-white/[0.06] flex items-center justify-center shrink-0"
                title="RONA 통합 갤러리 열기"
                aria-label="통합 갤러리 열기"
              >
                <Images className="w-[18px] h-[18px]" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="kora-press touch-target rounded-full text-slate-600 dark:text-[#C4C7C5] hover:bg-black/5 dark:hover:bg-white/[0.06] flex items-center justify-center shrink-0"
              title="새로고침"
              aria-label="새로고침"
            >
              <RefreshCw className="w-[18px] h-[18px]" />
            </button>
          </>,
          headerActionsHost
        )
      : null;

  return (
    <div className="kora-studio-canvas relative flex-1 flex flex-col min-h-0 w-full overflow-hidden">
      {integratedHeaderButtons}

      {/* Slim Utility Bar (only for standalone custom packs without integrated host header) */}
      {!gameStage && !useIntegratedHeaderActions && (
        <div className="kora-header shrink-0 flex items-center justify-between gap-2 px-3 py-1.5">
          <div className="flex items-center gap-2 min-w-0">
            <Globe className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
            <span className="text-xs font-mono text-slate-600 dark:text-slate-300 truncate">
              {pack.kind === 'custom_endpoint' ? normalizedUrl : pack.subtitle || pack.name}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {pack.kind === 'custom_webapp' && (
              <button
                type="button"
                onClick={() => setGalleryPickerReq({})}
                className="kora-btn-glass h-8 px-2.5 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 whitespace-nowrap"
                title="RONA 통합 갤러리 열기"
              >
                <Images className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                <span className="hidden sm:inline">갤러리</span>
              </button>
            )}
            {pack.kind === 'custom_webapp' && bridgeActivity.active && (
              <button
                type="button"
                onClick={() => bridgeRef.current?.abortAll()}
                className="kora-press h-8 px-2.5 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-300 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                title="진행 중인 RONA SDK 요청 중단"
              >
                <Square className="w-3 h-3 fill-current" />
                <span className="max-w-[120px] truncate">{bridgeActivity.label || '중단'}</span>
              </button>
            )}
            {pack.kind === 'custom_webapp' && !slotOverride && characters.length > 0 && (
              <select
                aria-label="미니앱 실행 컨텍스트"
                value={contextCharId}
                onChange={(e) => {
                  setContextCharId(e.target.value);
                  setReloadNonce((n) => n + 1);
                }}
                className="kora-input h-8 max-w-[140px] px-2 rounded-lg text-xs text-slate-700 dark:text-slate-200"
              >
                <option value="">독립 실행</option>
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
            {pack.kind === 'custom_endpoint' && isNative && normalizedUrl && (
              <button
                type="button"
                onClick={() => void handleOpenNativeBrowser()}
                className="kora-btn-primary h-8 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                전용 브라우저
              </button>
            )}
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="kora-btn-glass h-8 w-8 rounded-lg text-slate-600 dark:text-slate-200 flex items-center justify-center"
              aria-label="새로고침"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <div className="relative flex-1 min-h-0 w-full overflow-hidden">
        {gameStage && (
          <iframe
            ref={gameStageIframeRef}
            key={`game-stage-${gameStage.game.id}`}
            src={gameStage.src}
            title={gameStage.game.title}
            sandbox={
              gameStage.allowSameOrigin
                ? 'allow-scripts allow-same-origin allow-forms allow-pointer-lock allow-modals'
                : 'allow-scripts allow-forms allow-pointer-lock allow-modals'
            }
            allow="autoplay; fullscreen; gamepad"
            className="absolute inset-0 w-full h-full border-0 bg-black block z-0"
          />
        )}

        {pack.kind === 'custom_webapp' && htmlDoc ? (
          <iframe
            ref={iframeRef}
            key={`${pack.id}-${pack.version || ''}-${reloadNonce}`}
            srcDoc={htmlDoc}
            title={pack.name}
            sandbox="allow-scripts allow-forms allow-downloads allow-modals allow-popups"
            style={
              gameStage
                ? gameStage.directTouch
                  ? {
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      right: 0,
                      height: `${Math.max(44, gameStage.topInsetPx)}px`,
                      background: 'transparent',
                      zIndex: 10,
                    }
                  : {
                      position: 'absolute',
                      inset: 0,
                      background: 'transparent',
                      zIndex: 10,
                    }
                : undefined
            }
            className={
              gameStage
                ? 'w-full border-0'
                : 'w-full h-full border-0 bg-white dark:bg-[#0B0C0F]'
            }
          />
        ) : normalizedUrl ? (
          <iframe
            key={`${pack.id}-${normalizedUrl}-${reloadNonce}`}
            src={normalizedUrl}
            title={pack.name}
            sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-popups"
            allow="clipboard-read; clipboard-write; fullscreen"
            className="w-full h-full border-0 bg-[#0B0C0F]"
          />
        ) : (
          <div className="flex-1 flex items-center justify-center p-6 text-xs text-rose-500">
            허용되지 않는 엔드포인트 URL입니다. (http:// 또는 https:// 외부 주소만 지원)
          </div>
        )}
      </div>

      {toastMsg && (
        <div className="pointer-events-none fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4">
          <div className="kora-composer-bar px-4 py-2 rounded-full text-xs font-semibold text-slate-900 dark:text-white shadow-lg">
            {toastMsg.message}
          </div>
        </div>
      )}

      {pack.kind === 'custom_webapp' && (
        <>
          <UnifiedGalleryPickerModal
            isOpen={Boolean(galleryPickerReq)}
            onClose={() => {
              if (galleryPickerResolveRef.current) {
                galleryPickerResolveRef.current(null);
                galleryPickerResolveRef.current = null;
              }
              setGalleryPickerReq(null);
            }}
            onSelect={(item) => {
              const resolver = galleryPickerResolveRef.current;
              galleryPickerResolveRef.current = null;
              setGalleryPickerReq(null);
              if (!resolver) return;
              if (!item) {
                resolver(null);
                return;
              }
              void normalizePickedGalleryItemForBridge(item)
                .then((normalized) => resolver(normalized))
                .catch(() => resolver(null));
            }}
            title={galleryPickerReq?.title || 'RONA 갤러리에서 이미지 선택'}
            subtitle={
              galleryPickerReq?.subtitle || `${pack.name} 모듈로 선택한 이미지를 전달합니다`
            }
            settings={settings}
          />
          {Boolean(sdModelConfigReq) && (
            <Suspense fallback={null}>
              <SdModelConfigModal
                open={Boolean(sdModelConfigReq)}
                model={sdModelConfigReq?.model ?? null}
                isNew={Boolean(sdModelConfigReq?.isNew)}
                sharedPaths={resolveSdStudioSettings(settings.sdStudio).sharedPaths}
                existingModels={resolveSdStudioSettings(settings.sdStudio).models}
                localModels={models}
                vaultFiles={sdModelConfigVaultFiles}
                serverModels={sdModelConfigServerModels}
                onVaultFilesUpdated={() => {
                  if (isNativeAndroidApp()) {
                    void KoraOnDevice.listSdVaultFiles()
                      .then((res) => {
                        if (res?.files) setSdModelConfigVaultFiles(res.files);
                      })
                      .catch(() => undefined);
                  }
                }}
                onOpenModelHub={onOpenModelHub}
                onClose={() => {
                  setSdModelConfigReq(null);
                  const resolver = sdModelConfigResolveRef.current;
                  sdModelConfigResolveRef.current = null;
                  resolver?.(false);
                }}
                onSave={(updated) => {
                  const cur = settingsRef.current;
                  const curStudio = resolveSdStudioSettings(cur.sdStudio);
                  if (sdModelConfigReq?.isServerModel) {
                    const prevModel = curStudio.models.find((m) => m.id === updated.id);
                    const nextModels = prevModel
                      ? curStudio.models.map((m) => (m.id === updated.id ? updated : m))
                      : [...curStudio.models, updated];
                    const nextPatch: Partial<EngineSettings> = {
                      pcServerSdModelLabel: updated.name || cur.pcServerSdModelLabel,
                      pcServerSdVaeId: updated.vaePath || '',
                      pcServerSdClipLId: updated.clipLPath || '',
                      pcServerSdClipGId: updated.clipGPath || '',
                      pcServerSdT5xxlId: updated.t5xxlPath || '',
                      pcServerSdLlmEncoderId: updated.llmPath || '',
                      ...(updated.pinnedLoras ? { activeLoras: updated.pinnedLoras.map((l) => ({ ...l })) } : {}),
                      sdStudio: {
                        ...curStudio,
                        models: nextModels,
                      },
                    };
                    settingsRef.current = { ...cur, ...nextPatch } as EngineSettings;
                    onUpdateSettingsRef.current?.(nextPatch);
                    setSdModelConfigReq(null);
                    const resolver = sdModelConfigResolveRef.current;
                    sdModelConfigResolveRef.current = null;
                    resolver?.(true);
                    return;
                  }
              const prevModel = curStudio.models.find((m) => m.id === updated.id);
              const exists = Boolean(prevModel);
              const nextModels = exists
                ? curStudio.models.map((m) => (m.id === updated.id ? updated : m))
                : [updated, ...curStudio.models];
              const shouldSyncName =
                curStudio.selectedModelId === updated.id || !curStudio.selectedModelId;
              let nextPatch: Partial<EngineSettings>;
              if (!curStudio.selectedModelId) {
                const switchPatch = buildSettingsPatchForSdModelSwitch(cur, updated, { nextModels });
                nextPatch = switchPatch;
                syncSdModelsRegistry(nextModels, switchPatch.activeLoras || []);
              } else {
                nextPatch = {
                  ...(shouldSyncName
                    ? {
                        sdModelName:
                          updated.apiModelName ||
                          updated.checkpointPath ||
                          updated.diffusionModelPath ||
                          updated.name,
                      }
                    : {}),
                  sdStudio: {
                    ...curStudio,
                    models: nextModels,
                    selectedModelId: shouldSyncName ? updated.id : curStudio.selectedModelId,
                  },
                };
                syncSdModelsRegistry(nextModels, cur.activeLoras || []);
              }
              settingsRef.current = { ...cur, ...nextPatch } as EngineSettings;
              onUpdateSettingsRef.current?.(nextPatch);
              if (prevModel) {
                void cleanupUnusedSdVaultFiles(
                  collectSdModelVaultPaths(prevModel),
                  nextModels,
                  cur.activeLoras || []
                );
              }
              setSdModelConfigReq(null);
              const resolver = sdModelConfigResolveRef.current;
              sdModelConfigResolveRef.current = null;
              resolver?.(true);
            }}
            onDelete={(id) => {
              const cur = settingsRef.current;
              const curStudio = resolveSdStudioSettings(cur.sdStudio);
              const removedModel = curStudio.models.find((m) => m.id === id);
              const nextModels = curStudio.models.filter((m) => m.id !== id);
              const clearedSelection = curStudio.selectedModelId === id;
              const nextPerModel = { ...(curStudio.sdPerModelSettings || {}) };
              delete nextPerModel[id];
              const nextPatch: Partial<EngineSettings> = {
                ...(clearedSelection ? { sdModelName: '' } : {}),
                sdStudio: {
                  ...curStudio,
                  models: nextModels,
                  selectedModelId: clearedSelection ? '' : curStudio.selectedModelId,
                  sdPerModelSettings: nextPerModel,
                },
              };
              settingsRef.current = { ...cur, ...nextPatch } as EngineSettings;
              onUpdateSettingsRef.current?.(nextPatch);
              syncSdModelsRegistry(nextModels, cur.activeLoras || []);
              if (removedModel) {
                void cleanupUnusedSdVaultFiles(
                  collectSdModelVaultPaths(removedModel),
                  nextModels,
                  cur.activeLoras || []
                );
              }
              setSdModelConfigReq(null);
              const resolver = sdModelConfigResolveRef.current;
              sdModelConfigResolveRef.current = null;
              resolver?.(true);
            }}
          />
            </Suspense>
          )}
        </>
      )}
    </div>
  );
};

// ==================== Background Service Modules Host (`"mode": "background"`) ====================

const SingleBackgroundModuleFrame: React.FC<{
  record: RonaInstalledModuleRecord;
  settings: EngineSettings;
  models: LocalModel[];
  characters: CharacterCard[];
  activeCharId: string;
  personas: UserPersona[];
  activePersonaId: string;
  ltmMemories: LtmMemoryNode[];
  onUpsertLtmMemories?: (nodes: LtmMemoryNode[]) => void;
  onDeleteLtmMemories?: (ids: string[]) => void;
}> = ({
  record,
  settings,
  models,
  characters,
  activeCharId,
  personas,
  activePersonaId,
  ltmMemories,
  onUpsertLtmMemories,
  onDeleteLtmMemories,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const bundleRef = useRef<RonaExtensionBundle | null>(null);
  const [htmlDoc, setHtmlDoc] = useState<string | null>(null);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const modelsRef = useRef(models);
  modelsRef.current = models;
  const charsRef = useRef(characters);
  charsRef.current = characters;
  const activeCharRef = useRef(activeCharId);
  activeCharRef.current = activeCharId;
  const personasRef = useRef(personas);
  personasRef.current = personas;
  const activePersonaRef = useRef(activePersonaId);
  activePersonaRef.current = activePersonaId;
  const ltmRef = useRef(ltmMemories);
  ltmRef.current = ltmMemories;

  useEffect(() => {
    let active = true;
    loadRonaExtensionFromIdb(record.packId)
      .then((bundle) => {
        if (!active || !bundle?.entryHtml) return;
        bundleRef.current = bundle;
        const bootstrap = buildRonaBootstrapScript({
          extensionId: record.packId,
          bundledPaths: bundle.bundledPaths || Object.keys(bundle.files || {}),
          initialTheme: resolveEffectiveTheme(settingsRef.current.theme),
          initialPalette: settingsRef.current.themePalette === 'plana' ? 'plana' : 'arona',
          initialGlassMode:
            settingsRef.current.uiGlassOpacity === 'balanced' ||
            settingsRef.current.uiGlassOpacity === 'solid'
              ? settingsRef.current.uiGlassOpacity
              : 'crystal',
          initialLiquidGlass: settingsRef.current.liquidGlassEnabled === false ? 'off' : 'on',
          allowAllOrigins: loadMiniAppAllowAllOrigins(),
          allowedOrigins: loadMiniAppAllowedOrigins(),
        });
        setHtmlDoc(buildRonaSandboxedSrcDoc(bundle, bootstrap));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [record.packId, record.activeVersion]);

  useEffect(() => {
    const controller = createRonaHostBridge({
      packId: record.packId,
      getIframeWindow: () => iframeRef.current?.contentWindow || null,
      getBundle: () => bundleRef.current,
      getSettings: () => settingsRef.current,
      getModels: () => modelsRef.current,
      getCharacters: () => charsRef.current,
      getActiveCharId: () => activeCharRef.current,
      getContextualSelection: () => ({ characterId: activeCharRef.current || null, sessionId: null }),
      getSessionsByChar: () => ({}),
      getPersonas: () => personasRef.current,
      getActivePersonaId: () => activePersonaRef.current,
      getLtmMemories: () => ltmRef.current,
      onUpsertLtmMemories,
      onDeleteLtmMemories,
    });
    window.addEventListener('message', controller.handleMessage);
    return () => {
      window.removeEventListener('message', controller.handleMessage);
      // Detach background bridge without aborting host-global detached image jobs.
      controller.dispose();
    };
  }, [record.packId, record.activeVersion, onUpsertLtmMemories, onDeleteLtmMemories]);

  if (!htmlDoc) return null;
  return (
    <iframe
      ref={iframeRef}
      srcDoc={htmlDoc}
      title={`bg-${record.moduleId}`}
      sandbox="allow-scripts"
      aria-hidden="true"
      className="hidden w-0 h-0 border-0 pointer-events-none"
    />
  );
};

export const RonaBackgroundModulesHost: React.FC<{
  modules: RonaInstalledModuleRecord[];
  settings: EngineSettings;
  models: LocalModel[];
  characters: CharacterCard[];
  activeCharId: string;
  personas: UserPersona[];
  activePersonaId: string;
  ltmMemories: LtmMemoryNode[];
  onUpsertLtmMemories?: (nodes: LtmMemoryNode[]) => void;
  onDeleteLtmMemories?: (ids: string[]) => void;
}> = (props) => {
  const bgModules = props.modules.filter((m) => m.mode === 'background' && m.enabled);
  if (bgModules.length === 0) return null;
  return (
    <div aria-hidden="true" className="hidden">
      {bgModules.map((mod) => (
        <SingleBackgroundModuleFrame
          key={`${mod.moduleId}-${mod.activeVersion}`}
          record={mod}
          settings={props.settings}
          models={props.models}
          characters={props.characters}
          activeCharId={props.activeCharId}
          personas={props.personas}
          activePersonaId={props.activePersonaId}
          ltmMemories={props.ltmMemories}
          onUpsertLtmMemories={props.onUpsertLtmMemories}
          onDeleteLtmMemories={props.onDeleteLtmMemories}
        />
      ))}
    </div>
  );
};
