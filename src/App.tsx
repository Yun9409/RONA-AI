import React, { createContext, lazy, Suspense, startTransition, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AlertTriangle, ArrowLeft, Monitor, Moon, Sun, X } from 'lucide-react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { animate } from 'animejs';
import { shouldRunSmoothMotion, stopAnime } from './utils/animeMotion';
import type { KoraCartridge } from './types/cartridge';
import type {
  AppTab,
  CharacterCard,
  ChatMessage,
  ChatSession,
  EngineSettings,
  GroupChatSession,
  GroupWorldview,
  LocalModel,
  LtmMemoryNode,
  LtmSettings,
  RisuModule,
  RisuPreset,
  UserPersona,
} from './types/studio';
import {
  DEFAULT_ENGINE_SETTINGS,
  DEFAULT_SEOYEON_CHARACTER,
  INITIAL_CHARACTERS,
  INITIAL_MODELS,
  INITIAL_PRESETS,
  SEOYEON_CHAR_ID,
  ensureDefaultWorldviewsPresent,
  getBundledDefaultCharMedia,
  migrateLegacyAriaCharacter,
  migrateLegacyAriaGreetingMessages,
} from './data/defaults';
import { HomeLauncher, type LaunchOrigin, type LatestChatPreview } from './components/HomeLauncher';
import { AmbientWaterBackdrop } from './components/AmbientWaterBackdrop';
import { PersonasView } from './components/PersonasView';
import { MiniAppsLauncherView } from './components/MiniAppsLauncherView';
import {
  detectLiquidGlassRefractionSupport,
  LiquidGlassDefs,
} from './components/LiquidGlass';
const NavigationDrawer = lazy(() =>
  import('./components/AppShellNav').then((m) => ({ default: m.NavigationDrawer }))
);
import type { WorkshopTab } from './components/CharacterWorkshopView';
import type { SettingsSectionTab } from './components/EngineSettingsView';
import {
  computeWavefrontRadius,
  computeWavefrontRingTargetScale,
  DROPLET_RIPPLE_CLEANUP_MS,
  DropletTransitionOverlay,
  WAVEFRONT_EASING,
  WAVEFRONT_EXIT_MS,
  WAVEFRONT_FALLBACK_HOME_FADE_MS,
  WAVEFRONT_REVEAL_MS,
  WAVEFRONT_SAFETY_FALLBACK_MS,
  type DropletLaunchEvent,
} from './components/DropletTransitionOverlay';
import { AnimatedCheckmark, SkeletonRowList } from './components/MotionPrimitives';
import { triggerSuccessHaptic } from './utils/haptics';
import {
  applyHomeTileOpacityCssVars,
  clampHomeTileOpacity,
  loadPersistedHomeTileOpacity,
  savePersistedHomeTileOpacity,
} from './utils/tileOpacity';
import { dataUrlToUint8Array, hasOpenTypeFvarTable, updateLoadedFontMeta } from './utils/fontUtils';
import {
  DEFAULT_LTM_SETTINGS,
  INITIAL_GROUP_WORLDVIEWS,
  mergeOrInsertLtmNode,
} from './utils/ltmEngine';
import {
  clearTokensFromDevice,
  loadTokensFromDevice,
  loadTokensSyncFallback,
  saveTokensToDevice,
  type StoredTokens,
} from './utils/tokenVault';
import {
  loadRisuModulesFromStorage,
  saveRisuModulesToStorage,
} from './utils/risuModuleStore';
import {
  computeBulkDeleteMemoryTargets,
  type BulkDeleteMemoryRequest,
} from './utils/hypaMemoryEngine';
import { clearPersistentEmbeddingCache } from './utils/unifiedEmbeddingRouter';
import { normalizePreset, normalizePresetList } from './utils/presetUtils';
import type { PendingRisuCardImport } from './components/RisuFullMiniApp';
import {
  deleteCharAssetsFromIdb,
  ensureIndependentImageDataUrl,
  loadAllCharAssetsFromIdb,
  loadCharAvatarsOnlyFromIdb,
  loadSingleCharAssetsFromIdb,
  mergeCharAssetsWithTombstones,
  mergeCharExpressionImagesInIdb,
  mergeDeletionTombstones,
  mergeExpressionImageMaps,
  resolveCharacterHydratedMedia,
  saveCharAssetsToIdb,
  updateCharAvatarInIdb,
  upsertCharAssetInIdb,
} from './utils/assetStore';

const RisuFullMiniApp = lazy(() =>
  import('./components/RisuFullMiniApp').then((m) => ({ default: m.RisuFullMiniApp }))
);
const ChatWorkspace = lazy(() =>
  import('./components/ChatWorkspace').then((m) => ({ default: m.ChatWorkspace }))
);
const GroupChatView = lazy(() =>
  import('./components/GroupChatView').then((m) => ({ default: m.GroupChatView }))
);
const LtmConstellationView = lazy(() =>
  import('./components/LtmConstellationView').then((m) => ({ default: m.LtmConstellationView }))
);
const UnifiedGalleryView = lazy(() =>
  import('./components/UnifiedGalleryView').then((m) => ({ default: m.UnifiedGalleryView }))
);
const CharacterWorkshopView = lazy(() =>
  import('./components/CharacterWorkshopView').then((m) => ({ default: m.CharacterWorkshopView }))
);
const AssetStudioView = lazy(() =>
  import('./components/AssetStudioView').then((m) => ({ default: m.AssetStudioView }))
);
const QuickModelRoutingSheet = lazy(() =>
  import('./components/QuickModelRoutingSheet').then((m) => ({ default: m.QuickModelRoutingSheet }))
);
const EngineSettingsView = lazy(() =>
  import('./components/EngineSettingsView').then((m) => ({ default: m.EngineSettingsView }))
);
const CartridgeVaultModal = lazy(() =>
  import('./components/CartridgeVaultModal').then((m) => ({ default: m.CartridgeVaultModal }))
);
const CustomPackRunner = lazy(() =>
  import('./components/CustomPackRunner').then((m) => ({ default: m.CustomPackRunner }))
);
const RonaBackgroundModulesHost = lazy(() =>
  import('./components/CustomPackRunner').then((m) => ({
    default: m.RonaBackgroundModulesHost,
  }))
);
const PresetManagerView = lazy(() =>
  import('./components/PresetManagerView').then((m) => ({ default: m.PresetManagerView }))
);
const ModelHubView = lazy(() =>
  import('./components/ModelHubPanel').then((m) => ({ default: m.ModelHubView }))
);
const ServerHubView = lazy(() =>
  import('./components/ServerHubView').then((m) => ({ default: m.ServerHubView }))
);
const HwAccelHubView = lazy(() =>
  import('./components/HwAccelHubView').then((m) => ({ default: m.HwAccelHubView }))
);
import { OtaSlotInstallCard } from './components/OtaSlotInstallCard';
import {
  getHwAccelModuleState,
  installHwAccelModule,
} from './utils/hwAccelModuleStore';
import {
  buildCartridgeFromRonaModule,
  deleteWebAppBundleFromIdb,
  filterVisibleOtaSlotCartridges,
  isBuiltinMiniAppInstalled,
  loadCartridges,
  loadCartridgesAsync,
  resolveRonaModuleTileSubtitle,
  saveCartridges,
} from './utils/cartridgeStore';
import {
  clearRonaModuleUserRemoved,
  getActiveSlotOverrideModule,
  getInstalledRonaModules,
  markRonaModuleUserRemoved,
  setRonaModuleEnabled,
  subscribeRonaModules,
  syncRonaModulesFromNativeVault,
} from './sdk/ronaExtensionStore';
import type { RonaInstalledModuleRecord, RonaModuleSlot } from './sdk/ronaSdkTypes';
import {
  flushAllPendingPersistedWrites,
  idbGetMany,
  installGlobalPersistenceLifecycle,
  PERSIST_KEYS,
  registerGlobalFlushHook,
  schedulePersistedWrite,
} from './utils/studioPersistenceIdb';
import { normalizeUrl } from './utils/localBackends';
import {
  isDesktopApp,
  isNativeAndroidApp,
  KoraOnDevice,
  setServerIntegrationEnabled,
} from './utils/nativeBridge';
import { bootstrapDesktopApp } from './utils/desktopBridgeAdapter';
import {
  SYNC_LEGACY_BASELINE_TS,
  attachRonaSyncHost,
  beginEchoSuppression,
  clearSyncTombstone,
  dedupeGreetingMessages,
  endEchoSuppression,
  healLocalBrokenCharacterBlobs,
  isEchoSuppressed,
  isSyncTombstoned,
  isSyncTombstonedAt,
  isUnhydratedOrInvalidAvatarSrc,
  isValidAvatarSrc,
  isValidCustomAvatarSrc,
  loadActiveHypaPresetUpdatedAt,
  loadDisplayPrefsUpdatedAt,
  loadImgPrefixPresetsUpdatedAt,
  loadLocalSecretClearedTimestamps,
  loadLocalSecretTimestamps,
  loadUserProfileUpdatedAt,
  mergeSecretsEntriesNonEmptyLww,
  pickFallbackAvatarFromCharacterMedia,
  pickPreferredAvatarSrc,
  readEntityTimestampMs,
  recordSyncDeletion,
  recordSyncDeletions,
  saveLocalSecretClearedTimestamps,
  saveLocalSecretTimestamps,
  scheduleAutoSyncPush,
  stopRonaSyncRuntime,
  touchActiveHypaPresetUpdatedAt,
  touchDisplayPrefsUpdatedAt,
  touchImgPrefixPresetsUpdatedAt,
  touchUserProfileUpdatedAt,
  type SecretSyncEntry,
} from './utils/ronaSyncClient';
import { applyApiSecretsToSettings } from './utils/secretSyncMerge';
import { clearElevenLabsModelsCache } from './utils/elevenLabsV4';
import { isRisuRemoteDbPendingReload } from './utils/risuSyncStorage';
import {
  loadActiveChatAgentId,
  loadActiveWorkshopAgentId,
  loadAgentBindingsUpdatedAt,
  loadCustomAgents,
  loadCustomSkills,
  reconcileActiveAgentsForExternalApiSelection,
  saveActiveChatAgentId,
  saveActiveWorkshopAgentId,
  saveCustomAgents,
  saveCustomSkills,
  subscribeAgentHub,
} from './utils/agentHubStore';
import {
  getLocalEngineActivitySnapshot,
  handleRemoteApiSwitchMemoryCleanup,
  isMmprojModelFile,
  prepareLocalEndpointForExternalClient,
  subscribeLocalEngineActivity,
} from './utils/onDeviceLifecycle';
import { isExcludedImageModelPath } from './utils/sdStudioHelpers';
import type { ModelHubLaunchContext } from './utils/modelHubAndComfy';
import type { HubRegistrationEvent } from './utils/modelHubDownloader';
import type { SdStudioCompletionEvent } from './utils/imageBackends';
import {
  consumeTopOverlayBackHandler,
  dispatchActiveMiniAppBackHandler,
  hasActiveMiniAppBackHandler,
} from './utils/backNavigation';
import {
  normalizeAppLanguage,
  resolveEffectiveTheme,
  setAppLanguage,
  useI18n,
} from './utils/i18n';
import { applyDomI18nLanguage } from './utils/domI18n';
import {
  isPcServerFeatureEnabled,
  isPcServerSyncEnabled,
  normalizePcServerSettingsPatch,
  PC_SERVER_WARNING_EVENT,
  resolveOfflineFallbackLlmSettings,
  type PcServerWarningEventDetail,
} from './utils/pcServerClient';
import {
  migrateStoredRisuOtaManifestUrlInStorage,
  normalizeRisuOtaManifestUrl,
} from './utils/componentUpdater';

declare global {
  interface Window {
    __koraHandleBack?: () => 'handled' | 'exit';
    __koraPrepareLocalEndpoint?: (url: string) => Promise<() => void>;
  }
}

const STORAGE_KEY = 'kora_studio_state_v1';
const FAST_SETTINGS_STORAGE_KEY = 'kora_studio_settings_fast_v1';
const GROUP_WORLDVIEWS_KEY = 'kora_group_worldviews_v1';
const GROUP_SESSIONS_KEY = 'kora_group_sessions_v1';
const LTM_MEMORIES_KEY = 'kora_ltm_memories_v1';
const LTM_SETTINGS_KEY = 'kora_ltm_settings_v1';
const MAX_SYNC_LOCAL_STORAGE_MIRROR_CHARS = 196_608;

function writeBoundedLocalStorageMirror(storageKey: string, value: unknown): void {
  try {
    const serialized = JSON.stringify(value);
    if (serialized.length > MAX_SYNC_LOCAL_STORAGE_MIRROR_CHARS) {
      return;
    }
    localStorage.setItem(storageKey, serialized);
  } catch {
    // IndexedDB holds the unlimited primary copy
  }
}

function hasHeavyInlineMedia(card: CharacterCard): boolean {
  const hasInlineAsset = (card.assets || []).some((a) => a?.dataUrl?.startsWith('data:'));
  const hasInlineExpr = Object.values(card.expressionImages || {}).some((e) =>
    e?.dataUrl?.startsWith('data:')
  );
  return hasInlineAsset || hasInlineExpr;
}

function hasCustomStoredCharMedia(
  media?: {
    avatar?: string;
    assets?: CharacterCard['assets'];
    expressionImages?: CharacterCard['expressionImages'];
    deletedExpressionTombstones?: Record<string, number>;
    deletedAssetTombstones?: Record<string, number>;
  } | null
): boolean {
  if (!media) return false;
  const hasCustomAvatar = isValidCustomAvatarSrc(media.avatar);
  const hasCustomAssets = (media.assets || []).some(
    (a) => Boolean(a?.dataUrl && !a.dataUrl.trim().startsWith('__rona_blob__:') && (a.dataUrl.startsWith('data:') || !a.dataUrl.startsWith('/assets/defaults/')))
  );
  const hasCustomExprs = Object.values(media.expressionImages || {}).some(
    (e) => Boolean(e?.dataUrl && !e.dataUrl.trim().startsWith('__rona_blob__:') && (e.dataUrl.startsWith('data:') || !e.dataUrl.startsWith('/assets/defaults/')))
  );
  const hasTombs =
    Boolean(media.deletedExpressionTombstones && Object.keys(media.deletedExpressionTombstones).length > 0) ||
    Boolean(media.deletedAssetTombstones && Object.keys(media.deletedAssetTombstones).length > 0);
  return hasCustomAvatar || hasCustomAssets || hasCustomExprs || hasTombs;
}

function migrateLegacyCharacterDefaults(
  list: CharacterCard[],
  protectedCustomCharIds?: ReadonlySet<string>
): CharacterCard[] {
  let changed = false;
  const next = list.map((c) => {
    let migrated = migrateLegacyAriaCharacter(c);
    const bundled = getBundledDefaultCharMedia(migrated.id);
    if (bundled && !protectedCustomCharIds?.has(migrated.id)) {
      const hasAssetTombs = Boolean(
        migrated.deletedAssetTombstones && Object.keys(migrated.deletedAssetTombstones).length > 0
      );
      const hasExprTombs = Boolean(
        migrated.deletedExpressionTombstones &&
          Object.keys(migrated.deletedExpressionTombstones).length > 0
      );
      const needAssets = (!Array.isArray(migrated.assets) || migrated.assets.length === 0) && !hasAssetTombs;
      const needExprs =
        (!migrated.expressionImages || Object.keys(migrated.expressionImages).length === 0) && !hasExprTombs;
      const needAvatar = isUnhydratedOrInvalidAvatarSrc(migrated.avatar);
      if (needAssets || needExprs || needAvatar) {
        const filteredBundledAssets = needAssets
          ? mergeCharAssetsWithTombstones(bundled.assets, undefined, migrated.deletedAssetTombstones)
          : migrated.assets;
        const filteredBundledExprs = needExprs
          ? mergeExpressionImageMaps(bundled.expressionImages, undefined, migrated.deletedExpressionTombstones)
          : migrated.expressionImages;
        migrated = {
          ...migrated,
          avatar: pickPreferredAvatarSrc(migrated.avatar, bundled.avatar),
          assets: filteredBundledAssets,
          expressionImages:
            filteredBundledExprs && Object.keys(filteredBundledExprs).length > 0
              ? filteredBundledExprs
              : undefined,
        };
      }
    }
    if (migrated !== c) changed = true;
    return migrated;
  });
  const hasSeoyeon = next.some((c) => c?.id === SEOYEON_CHAR_ID);
  if (
    !hasSeoyeon &&
    !isSyncTombstonedAt('characters', `char:${SEOYEON_CHAR_ID}`, readEntityTimestampMs(DEFAULT_SEOYEON_CHARACTER, 0))
  ) {
    next.push({
      ...DEFAULT_SEOYEON_CHARACTER,
      assets: DEFAULT_SEOYEON_CHARACTER.assets.map((a) => ({ ...a })),
      expressionImages: DEFAULT_SEOYEON_CHARACTER.expressionImages
        ? { ...DEFAULT_SEOYEON_CHARACTER.expressionImages }
        : undefined,
      lorebook: DEFAULT_SEOYEON_CHARACTER.lorebook.map((l) => ({ ...l, keys: [...l.keys] })),
      alternateGreetings: [...DEFAULT_SEOYEON_CHARACTER.alternateGreetings],
    });
    changed = true;
  }
  return changed ? next : list;
}

interface FastSettingsEnvelope {
  savedAt: number;
  settings: Partial<EngineSettings>;
}

function loadFastSettingsMirror(): FastSettingsEnvelope | null {
  try {
    const raw = localStorage.getItem(FAST_SETTINGS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FastSettingsEnvelope>;
    if (parsed && parsed.settings && typeof parsed.settings === 'object') {
      return {
        savedAt: typeof parsed.savedAt === 'number' && Number.isFinite(parsed.savedAt) ? parsed.savedAt : 0,
        settings: parsed.settings,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function stripSensitiveTokensFromSettings(s: EngineSettings): EngineSettings {
  return {
    ...s,
    pcServerAccessToken: '',
    llmAccessToken: '',
    providerApiKeys: {},
    sdAccessToken: '',
    imageAccessToken: '',
    novelAiAccessToken: '',
    forgeAccessToken: '',
    comfyAccessToken: '',
    customImageAccessToken: '',
    hfToken: '',
    civitaiToken: '',
    voiceRouting: s.voiceRouting ? { ...s.voiceRouting, elevenLabsApiKey: '' } : s.voiceRouting,
    embeddingRouting: s.embeddingRouting
      ? { ...s.embeddingRouting, customApiKey: '' }
      : s.embeddingRouting,
    sdStudio: s.sdStudio
      ? {
          ...s.sdStudio,
          models: (s.sdStudio.models || []).map((m) => (m.apiKey ? { ...m, apiKey: '' } : m)),
        }
      : s.sdStudio,
  };
}

function collectApiSecretsFromSettings(
  s: EngineSettings,
  timestamps: Record<string, number>,
  clearedTimestamps: Record<string, number> = {}
): Record<string, SecretSyncEntry> {
  const out: Record<string, SecretSyncEntry> = {};
  const add = (key: string, rawVal: unknown) => {
    const val = typeof rawVal === 'string' ? rawVal.trim() : '';
    const ts = timestamps[key] || 0;
    const clearedTs = clearedTimestamps[key] || 0;
    if (val) {
      out[key] = { value: val, updatedAt: ts > 0 ? ts : SYNC_LEGACY_BASELINE_TS };
    } else if (clearedTs > 0) {
      out[key] = { value: '', updatedAt: Math.max(ts, clearedTs), clearedAt: clearedTs };
    }
  };
  // Intentionally EXCLUDES pcServerAccessToken and pcServerBaseUrl so hub auth is never clobbered
  add('llmAccessToken', s.llmAccessToken);
  add('hfToken', s.hfToken);
  add('civitaiToken', s.civitaiToken);
  add('sdAccessToken', s.sdAccessToken);
  add('imageAccessToken', s.imageAccessToken);
  add('novelAiAccessToken', s.novelAiAccessToken);
  add('customImageAccessToken', s.customImageAccessToken);
  add('forgeAccessToken', s.forgeAccessToken);
  add('comfyAccessToken', s.comfyAccessToken);
  add('elevenLabsApiKey', s.voiceRouting?.elevenLabsApiKey);
  add('embeddingCustomApiKey', s.embeddingRouting?.customApiKey);
  if (s.providerApiKeys && typeof s.providerApiKeys === 'object') {
    for (const [pk, pv] of Object.entries(s.providerApiKeys)) {
      if (pk.trim()) add(`provider:${pk.trim()}`, pv);
    }
  }
  if (s.sdStudio?.models) {
    for (const m of s.sdStudio.models) {
      if (m.id) add(`sdModel:${m.id}`, m.apiKey);
    }
  }
  for (const [ck, clearedTs] of Object.entries(clearedTimestamps)) {
    if (!(ck in out) && clearedTs > 0) {
      out[ck] = { value: '', updatedAt: Math.max(timestamps[ck] || 0, clearedTs), clearedAt: clearedTs };
    }
  }
  return out;
}

function saveFastSettingsMirror(s: EngineSettings): number {
  const savedAt = Date.now();
  try {
    localStorage.setItem(
      FAST_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        savedAt,
        settings: stripSensitiveTokensFromSettings(s),
      } satisfies FastSettingsEnvelope)
    );
  } catch {
    // Ignore storage restriction
  }
  return savedAt;
}
function migrateLegacyImageSettings(saved: Partial<EngineSettings>): Partial<EngineSettings> {
  const patched: Partial<EngineSettings> = { ...saved };
  const rawBackend = String(patched.imageBackend || '');
  if (rawBackend === 'sd_native' || rawBackend === 'nightmare') {
    patched.imageBackend = 'sd';
  }
  if (!Array.isArray(patched.comfySavedWorkflows)) {
    patched.comfySavedWorkflows = [];
  }
  if (typeof patched.comfySelectedWorkflowId !== 'string') {
    patched.comfySelectedWorkflowId = '';
  }
  if (typeof patched.risuOtaManifestUrl === 'string') {
    patched.risuOtaManifestUrl = normalizeRisuOtaManifestUrl(patched.risuOtaManifestUrl);
  }
  if (patched.desktopLlmTarget === 'mobile_node') {
    patched.desktopLlmTarget = 'pc_cuda';
  }
  if (patched.desktopImageTarget === 'mobile_node') {
    patched.desktopImageTarget = 'pc_cuda';
  }
  return patched;
}

function loadStandaloneJson<T>(storageKey: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return fallback;
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

function loadSavedState<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return (parsed[key] as T) ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * Purges legacy fake/catalog placeholder models & removed local image/safetensors entries
 * so only valid on-device LLM (.gguf, .litertlm, .task) and mmproj entries remain.
 */
function sanitizeLoadedModels(raw: unknown): LocalModel[] {
  if (!Array.isArray(raw)) return INITIAL_MODELS;
  const isDiffusionGguf = (lower: string) =>
    /(moss[-_ ]?image|flux|sdxl|sd3|illustrious|noobai|pony|animagine|chroma|z[-_ ]?image|qwen[-_ ]?image|stable[-_ ]?diffusion|t5xxl|clip_l|clip_g|vae)/i.test(
      lower
    );

  return (raw as LocalModel[])
    .filter((m) => {
      if (!m || typeof m.filePath !== 'string' || !m.filePath.trim()) return false;
      if (isExcludedImageModelPath(m.filePath)) return false;
      const lower = (m.fileName || '').toLowerCase();
      if (!/\.(gguf|litertlm|task|tflite|onnx)$/i.test(lower)) return false;
      if (m.category !== 'llm' && m.category !== 'encoder') return false;
      if (lower.endsWith('.gguf') && !isMmprojModelFile(lower) && isDiffusionGguf(lower)) return false;
      return true;
    })
    .map((m) => {
      const lower = (m.fileName || '').toLowerCase();
      const isLiteRtLlm =
        (lower.endsWith('.litertlm') || lower.endsWith('.task')) &&
        !/embedding|segment|magic_touch/i.test(lower);
      if (isLiteRtLlm && m.category === 'encoder') {
        return {
          ...m,
          category: 'llm' as const,
          engine: 'litert' as const,
          baseArch: 'LLM',
        };
      }
      if (lower.endsWith('.gguf') && m.category === 'encoder' && !isMmprojModelFile(lower)) {
        return {
          ...m,
          category: 'llm' as const,
          engine: 'llama.cpp' as const,
          baseArch: 'LLM',
        };
      }
      return m;
    });
}

function sanitizeMmprojSettings(
  candidate: EngineSettings,
  cleanModels: LocalModel[]
): EngineSettings {
  const next: EngineSettings = { ...candidate };
  if (next.activeLocalModelId && !cleanModels.some((m) => m.id === next.activeLocalModelId)) {
    next.activeLocalModelId = '';
  }
  const mmId = (next.llamaMmprojModelId || '').trim();
  if (mmId && mmId !== 'off') {
    const mmModel = cleanModels.find((m) => m.id === mmId);
    if (
      !mmModel ||
      !isMmprojModelFile(mmModel.fileName) ||
      mmModel.id === next.activeLocalModelId
    ) {
      next.llamaMmprojModelId = '';
    }
  }
  return next;
}

function isGreetingLikeBootMessage(m?: ChatMessage | null): boolean {
  if (!m || m.role !== 'assistant') return false;
  return (
    (typeof m.id === 'string' && m.id.startsWith('init-')) ||
    (typeof m.createdAt === 'string' && m.createdAt.trim() === '시작') ||
    (typeof m.greetingIndex === 'number' && Number.isFinite(m.greetingIndex))
  );
}

function createInitialSessionForChar(
  card: CharacterCard,
  existingMessages?: ChatMessage[],
  opts?: { forceUniqueId?: boolean }
): ChatSession {
  const fixedId = `session-${card.id}-1`;
  const fixedTombstoned = isSyncTombstoned('chats', `solo:${card.id}:${fixedId}`);
  const effectiveLegacy = fixedTombstoned ? undefined : existingMessages;
  const msgs: ChatMessage[] =
    effectiveLegacy && effectiveLegacy.length > 0
      ? migrateLegacyAriaGreetingMessages(card.id, dedupeGreetingMessages(effectiveLegacy))
      : [
          {
            id: `init-${card.id}`,
            role: 'assistant',
            content: card.firstMessage,
            createdAt: '시작',
            greetingIndex: 0,
          },
        ];
  const hasRealHistory = msgs.some((m) => !isGreetingLikeBootMessage(m));
  const useUniqueId = Boolean(opts?.forceUniqueId || fixedTombstoned);
  const nowMs = Date.now();
  const sessionId = useUniqueId
    ? `session-${card.id}-${nowMs}-${Math.random().toString(36).slice(2, 6)}`
    : fixedId;
  return {
    id: sessionId,
    name: '기본 채팅 #1',
    updatedAt: hasRealHistory ? new Date().toISOString() : new Date(1000).toISOString(),
    messages: msgs,
    authorNote: '',
    authorNoteDepth: 2,
    memorySummary: '',
    firstMessageDisabled: false,
    scriptState: card.risuVars ? { ...card.risuVars } : {},
  };
}

function buildInitialSessionsMap(
  chars: CharacterCard[],
  legacyMessages?: Record<string, ChatMessage[]>,
  opts?: { forceUniqueId?: boolean }
): Record<string, ChatSession[]> {
  const map: Record<string, ChatSession[]> = {};
  for (const c of chars) {
    map[c.id] = [createInitialSessionForChar(c, legacyMessages?.[c.id], opts)];
  }
  return map;
}

const APP_TITLES: Record<Exclude<AppTab, 'pack'>, string> = {
  home: 'Rona AI',
  apps: '미니앱',
  personas: '페르소나',
  store: '스토어',
  risu: 'RisuAI',
  chat: '채팅',
  group: '그룹',
  ltm: '기억',
  image: '갤러리',
  sd_studio: 'Lana',
  webui: '웹 스튜디오',
  workshop: '공방',
  asset_studio: '에셋 스튜디오',
  rpgmaker: '게임',
  locale: '언어 복구',
  media: '미디어',
  tag_dict: '한국어 태그 사전',
  models: '설정',
  model_hub: '모델 허브',
  aicore: 'AI Core 실험실',
  presets: '프리셋',
  agents: '에이전트',
  server_hub: '서버 · 기기 연동',
  hw_accel: isDesktopApp() ? '기기 성능 · 하드웨어 가속' : 'Hexagon NPU',
  settings: '설정',
};

const MAX_KEEP_ALIVE_STACK = isDesktopApp() ? 6 : 4;

interface DocumentViewTransition {
  ready: Promise<void>;
  finished: Promise<void>;
  updateCallbackDone?: Promise<void>;
  skipTransition?: () => void;
}

function getStartViewTransition():
  | ((updateCallback: () => void | Promise<void>) => DocumentViewTransition)
  | null {
  if (typeof document === 'undefined') return null;
  const doc = document as Document & {
    startViewTransition?: (cb: () => void | Promise<void>) => DocumentViewTransition;
  };
  return typeof doc.startViewTransition === 'function'
    ? doc.startViewTransition.bind(doc)
    : null;
}

function animateWavefrontSyncRings(
  direction: 'enter' | 'exit',
  radius: number,
  durationMs: number
): void {
  if (typeof document === 'undefined' || typeof document.documentElement?.animate !== 'function') {
    return;
  }
  const rootEl = document.documentElement;
  const targetScale = computeWavefrontRingTargetScale(radius);
  const trailTargetScale = Number((targetScale * 0.86).toFixed(4));

  if (direction === 'enter') {
    try {
      rootEl.animate(
        {
          transform: [
            'scale3d(0.04, 0.04, 1)',
            `scale3d(${targetScale}, ${targetScale}, 1)`,
          ],
        },
        {
          duration: durationMs,
          easing: WAVEFRONT_EASING,
          fill: 'both',
          pseudoElement: '::view-transition-new(kora-wavefront-ring)',
        }
      );
      rootEl.animate(
        {
          opacity: [1, 0.82, 0],
          offset: [0, 0.68, 1],
        },
        {
          duration: durationMs,
          easing: 'linear',
          fill: 'both',
          pseudoElement: '::view-transition-new(kora-wavefront-ring)',
        }
      );
    } catch {
      // Ignore if primary wavefront pseudo-element is unavailable
    }

    try {
      const trailDuration = Math.max(240, durationMs - 55);
      rootEl.animate(
        {
          transform: [
            'scale3d(0.04, 0.04, 1)',
            `scale3d(${trailTargetScale}, ${trailTargetScale}, 1)`,
          ],
        },
        {
          duration: trailDuration,
          delay: 55,
          easing: WAVEFRONT_EASING,
          fill: 'both',
          pseudoElement: '::view-transition-new(kora-wavefront-trail)',
        }
      );
      rootEl.animate(
        {
          opacity: [0, 0.56, 0],
          offset: [0, 0.35, 1],
        },
        {
          duration: trailDuration,
          delay: 55,
          easing: 'linear',
          fill: 'both',
          pseudoElement: '::view-transition-new(kora-wavefront-trail)',
        }
      );
    } catch {
      // Ignore if trail wavefront pseudo-element is unavailable
    }
    return;
  }

  try {
    rootEl.animate(
      {
        transform: [
          `scale3d(${targetScale}, ${targetScale}, 1)`,
          'scale3d(0.04, 0.04, 1)',
        ],
      },
      {
        duration: durationMs,
        easing: WAVEFRONT_EASING,
        fill: 'both',
        pseudoElement: '::view-transition-new(kora-wavefront-ring)',
      }
    );
    rootEl.animate(
      {
        opacity: [0.85, 0.6, 0],
        offset: [0, 0.65, 1],
      },
      {
        duration: durationMs,
        easing: 'linear',
        fill: 'both',
        pseudoElement: '::view-transition-new(kora-wavefront-ring)',
      }
    );
  } catch {
    // Ignore if primary wavefront pseudo-element is unavailable
  }

  try {
    rootEl.animate(
      {
        transform: [
          `scale3d(${trailTargetScale}, ${trailTargetScale}, 1)`,
          'scale3d(0.04, 0.04, 1)',
        ],
      },
      {
        duration: durationMs,
        easing: WAVEFRONT_EASING,
        fill: 'both',
        pseudoElement: '::view-transition-new(kora-wavefront-trail)',
      }
    );
    rootEl.animate(
      {
        opacity: [0.42, 0.28, 0],
        offset: [0, 0.6, 1],
      },
      {
        duration: durationMs,
        easing: 'linear',
        fill: 'both',
        pseudoElement: '::view-transition-new(kora-wavefront-trail)',
      }
    );
  } catch {
    // Ignore if trail wavefront pseudo-element is unavailable
  }
}

interface WavefrontTransitionState {
  id: number;
  x: number;
  y: number;
  radius: number;
  phase: 'preparing' | 'entering' | 'settled' | 'exiting';
}

interface WavefrontTransitionContextValue {
  state: WavefrontTransitionState | null;
  completeEnter: (id: number) => void;
  completeExit: (id: number) => void;
}

const WavefrontTransitionContext = createContext<WavefrontTransitionContextValue | null>(null);

const KeepAliveTabLayer: React.FC<{ active: boolean; children: React.ReactNode }> = ({
  active,
  children,
}) => {
  const wavefrontCtx = useContext(WavefrontTransitionContext);
  const wavefront = wavefrontCtx?.state ?? null;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollMapRef = useRef<Map<HTMLElement, { top: number; left: number }>>(new Map());
  const activeRef = useRef<boolean>(active);
  const prevActiveRef = useRef<boolean>(active);
  const [exitingLocal, setExitingLocal] = useState(false);
  const exitTimerRef = useRef<number | null>(null);
  activeRef.current = active;

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    const onScroll = (e: Event) => {
      if (!activeRef.current) return;
      const target = e.target;
      if (target instanceof HTMLElement && root.contains(target)) {
        scrollMapRef.current.set(target, { top: target.scrollTop, left: target.scrollLeft });
        const header = root.querySelector('.kora-header, .rona-sticky-header');
        if (header instanceof HTMLElement) {
          header.dataset.scrolled = target.scrollTop > 6 ? 'true' : 'false';
        }
      }
    };
    root.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => root.removeEventListener('scroll', onScroll, true);
  }, []);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(exitTimerRef.current);
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (!prevActiveRef.current && active) {
      if (exitTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      setExitingLocal(false);
      for (const [el, pos] of scrollMapRef.current.entries()) {
        if (!el.isConnected) {
          scrollMapRef.current.delete(el);
          continue;
        }
        if (el.scrollTop !== pos.top) el.scrollTop = pos.top;
        if (el.scrollLeft !== pos.left) el.scrollLeft = pos.left;
      }
    } else if (prevActiveRef.current && !active && wavefront?.phase === 'exiting') {
      setExitingLocal(true);
      if (exitTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(exitTimerRef.current);
      }
      if (typeof window !== 'undefined') {
        // Safety fallback only; normal completion is driven by onAnimationEnd
        exitTimerRef.current = window.setTimeout(() => {
          exitTimerRef.current = null;
          setExitingLocal(false);
        }, WAVEFRONT_EXIT_MS + 140);
      }
    }
    prevActiveRef.current = active;
  }, [active, wavefront?.phase]);

  const handleAnimationEnd = useCallback(
    (e: React.AnimationEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      if (exitingLocal) {
        if (exitTimerRef.current !== null && typeof window !== 'undefined') {
          window.clearTimeout(exitTimerRef.current);
          exitTimerRef.current = null;
        }
        setExitingLocal(false);
        if (wavefront && wavefront.phase === 'exiting') {
          wavefrontCtx?.completeExit(wavefront.id);
        }
        return;
      }
      if (active && wavefront && wavefront.phase === 'entering') {
        wavefrontCtx?.completeEnter(wavefront.id);
      }
    },
    [active, exitingLocal, wavefront, wavefrontCtx]
  );

  const isVisible = active || exitingLocal;
  const layerPhase = exitingLocal
    ? 'exiting'
    : active && wavefront
      ? wavefront.phase
      : undefined;

  const layerStyle: React.CSSProperties =
    (active || exitingLocal) && wavefront
      ? ({
          '--ripple-x': `${wavefront.x}px`,
          '--ripple-y': `${wavefront.y}px`,
          '--ripple-r': `${wavefront.radius}px`,
          contain: 'layout style',
        } as React.CSSProperties)
      : { contain: 'layout style' };

  return (
    <div
      ref={containerRef}
      aria-hidden={!active}
      data-wavefront={layerPhase}
      style={layerStyle}
      onAnimationEnd={handleAnimationEnd}
      className={
        isVisible
          ? `kora-layer-app${exitingLocal ? ' kora-layer-app-exiting' : ''}`
          : 'hidden'
      }
    >
      {children}
    </div>
  );
};

export default function App() {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [activePackId, setActivePackId] = useState<string | null>(null);
  const [workshopInitialTab, setWorkshopInitialTab] = useState<WorkshopTab>('character');
  const [settingsInitialSection, setSettingsInitialSection] =
    useState<SettingsSectionTab>('general');
  const [settingsFocusHubTokens, setSettingsFocusHubTokens] = useState(false);
  const [modelHubContext, setModelHubContext] =
    useState<ModelHubLaunchContext | null>(null);
  const [hubRegisteredToast, setHubRegisteredToast] =
    useState<HubRegistrationEvent | null>(null);
  const hubToastTimerRef = useRef<number | null>(null);
  const [sdCompletedToast, setSdCompletedToast] =
    useState<SdStudioCompletionEvent | null>(null);
  const sdToastTimerRef = useRef<number | null>(null);
  const [pcWarningToast, setPcWarningToast] =
    useState<PcServerWarningEventDetail | null>(null);
  const pcWarningTimerRef = useRef<number | null>(null);
  const [flatDecodeToast, setFlatDecodeToast] = useState<{
    id: string;
    message: string;
    model?: string;
    seed?: number;
  } | null>(null);
  const flatDecodeTimerRef = useRef<number | null>(null);
  const [headerActionsEl, setHeaderActionsEl] = useState<HTMLDivElement | null>(null);
  const [expressionCountsByChar, setExpressionCountsByChar] = useState<Record<string, number>>({});

  useEffect(() => {
    const onExprUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ charId?: string; count?: number }>).detail;
      if (detail?.charId && typeof detail.count === 'number') {
        setExpressionCountsByChar((prev) =>
          prev[detail.charId!] === detail.count
            ? prev
            : { ...prev, [detail.charId!]: detail.count! }
        );
      }
    };
    window.addEventListener('kora:char-expressions-updated', onExprUpdated);
    return () => window.removeEventListener('kora:char-expressions-updated', onExprUpdated);
  }, []);

  const clearFlatDecodeTimer = useCallback(() => {
    if (flatDecodeTimerRef.current !== null) {
      window.clearTimeout(flatDecodeTimerRef.current);
      flatDecodeTimerRef.current = null;
    }
  }, []);

  const scheduleFlatDecodeDismiss = useCallback(() => {
    clearFlatDecodeTimer();
    flatDecodeTimerRef.current = window.setTimeout(() => {
      flatDecodeTimerRef.current = null;
      setFlatDecodeToast(null);
    }, 9000);
  }, [clearFlatDecodeTimer]);

  const clearPcWarningTimer = useCallback(() => {
    if (pcWarningTimerRef.current !== null) {
      window.clearTimeout(pcWarningTimerRef.current);
      pcWarningTimerRef.current = null;
    }
  }, []);

  const schedulePcWarningDismiss = useCallback(() => {
    clearPcWarningTimer();
    pcWarningTimerRef.current = window.setTimeout(() => {
      pcWarningTimerRef.current = null;
      setPcWarningToast(null);
    }, 8000);
  }, [clearPcWarningTimer]);

  const clearSdToastTimer = useCallback(() => {
    if (sdToastTimerRef.current !== null) {
      window.clearTimeout(sdToastTimerRef.current);
      sdToastTimerRef.current = null;
    }
  }, []);

  const scheduleSdToastDismiss = useCallback(() => {
    clearSdToastTimer();
    sdToastTimerRef.current = window.setTimeout(() => {
      sdToastTimerRef.current = null;
      setSdCompletedToast(null);
    }, 7000);
  }, [clearSdToastTimer]);
  const [ltmInitialSessionId, setLtmInitialSessionId] = useState<string | null>(null);
  const [vaultOpen, setVaultOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerEverOpened, setDrawerEverOpened] = useState(false);
  useEffect(() => {
    if (drawerOpen && !drawerEverOpened) {
      setDrawerEverOpened(true);
    }
  }, [drawerOpen, drawerEverOpened]);
  const [exitToastVisible, setExitToastVisible] = useState(false);
  const [wallpaper, setWallpaper] = useState<{ dataUrl: string; dim: number }>({
    dataUrl: '',
    dim: 45,
  });
  const [customFont, setCustomFont] = useState<{ name: string; dataUrl: string }>({
    name: '',
    dataUrl: '',
  });
  const loadedCustomFontFaceRef = useRef<FontFace | null>(null);
  const loadedSystemFontFaceRef = useRef<FontFace | null>(null);
  const loadedSystemBoldFontFaceRef = useRef<FontFace | null>(null);
  const customFontDataUrlRef = useRef('');
  customFontDataUrlRef.current = customFont.dataUrl;
  const [dropletEvent, setDropletEvent] = useState<DropletLaunchEvent | null>(null);
  const [wavefrontState, setWavefrontState] = useState<WavefrontTransitionState | null>(null);
  const [homeLaunching, setHomeLaunching] = useState(false);

  const [cartridges, setCartridges] = useState<KoraCartridge[]>(() => loadCartridges());
  const [installedRonaModules, setInstalledRonaModules] = useState<RonaInstalledModuleRecord[]>(
    () => getInstalledRonaModules()
  );
  const workshopInstalled = useMemo(
    () => isBuiltinMiniAppInstalled(cartridges, 'pack-workshop'),
    [cartridges]
  );
  const presetsInstalled = useMemo(
    () => isBuiltinMiniAppInstalled(cartridges, 'pack-presets'),
    [cartridges]
  );
  const modelHubInstalled = useMemo(
    () => isBuiltinMiniAppInstalled(cartridges, 'pack-model-hub'),
    [cartridges]
  );
  const ltmInstalled = useMemo(
    () => isBuiltinMiniAppInstalled(cartridges, 'pack-ltm'),
    [cartridges]
  );
  const galleryInstalled = useMemo(
    () => isBuiltinMiniAppInstalled(cartridges, 'pack-image'),
    [cartridges]
  );
  const groupInstalled = useMemo(
    () => isBuiltinMiniAppInstalled(cartridges, 'pack-group'),
    [cartridges]
  );
  const assetStudioInstalled = useMemo(
    () => isBuiltinMiniAppInstalled(cartridges, 'pack-asset-studio'),
    [cartridges]
  );
  const lanaModuleInstalled = useMemo(
    () =>
      installedRonaModules.some(
        (m) => m.mode === 'slot-override' && m.slot === 'lana' && m.enabled
      ),
    [installedRonaModules]
  );
  const galleryInstalledRef = useRef(galleryInstalled);
  galleryInstalledRef.current = galleryInstalled;
  const ltmInstalledRef = useRef(ltmInstalled);
  ltmInstalledRef.current = ltmInstalled;
  const [slotLoadBypass, setSlotLoadBypass] = useState<Partial<Record<RonaModuleSlot, string>>>({});
  const [storageHydrated, setStorageHydrated] = useState(false);
  const [risuVisited, setRisuVisited] = useState(false);
  const [pendingRisuCardImport, setPendingRisuCardImport] =
    useState<PendingRisuCardImport | null>(null);
  const [immersiveGameActive, setImmersiveGameActive] = useState(false);

  const [tabStack, setTabStack] = useState<AppTab[]>(() => [activeTab]);
  const tabStackRef = useRef<AppTab[]>([activeTab]);
  const activeTabRef = useRef<AppTab>(activeTab);
  const miniAppBackInFlightRef = useRef(false);
  const lastBackDispatchedAtRef = useRef(0);
  const drawerOpenRef = useRef(false);
  const vaultOpenRef = useRef(false);
  const lastExitBackAtRef = useRef(0);
  const exitToastTimerRef = useRef<number | null>(null);
  const activeCharIdRef = useRef<string | null>(null);
  const hydratedAssetCharIdRef = useRef<string | null>(null);
  const dropletNavTimerRef = useRef<number | null>(null);
  const dropletClearTimerRef = useRef<number | null>(null);
  const wavefrontExitTimerRef = useRef<number | null>(null);
  const wavefrontRaf1Ref = useRef<number | null>(null);
  const wavefrontRaf2Ref = useRef<number | null>(null);
  const fallbackHomeFadeTimerRef = useRef<number | null>(null);
  const lastLaunchOriginRef = useRef<{ x: number; y: number; radius: number; accent: string } | null>(null);
  const activeViewTransitionRef = useRef<DocumentViewTransition | null>(null);
  const viewTransitionSeqRef = useRef(0);
  const inViewTransitionCommitRef = useRef(false);
  activeTabRef.current = activeTab;
  drawerOpenRef.current = drawerOpen;
  vaultOpenRef.current = vaultOpen;

  const dismissExitToast = useCallback(() => {
    if (exitToastTimerRef.current !== null) {
      window.clearTimeout(exitToastTimerRef.current);
      exitToastTimerRef.current = null;
    }
    lastExitBackAtRef.current = 0;
    setExitToastVisible(false);
  }, []);

  useEffect(() => {
    installGlobalPersistenceLifecycle();
    if (isNativeAndroidApp()) {
      document.documentElement.dataset.nativeAndroid = 'true';
      void syncRonaModulesFromNativeVault();
    } else if (isDesktopApp()) {
      document.documentElement.dataset.ronaDesktop = 'true';
      void bootstrapDesktopApp(() => latestSettingsRef.current, updateSettings);
    }
    return subscribeRonaModules((nextMods) => {
      setInstalledRonaModules(nextMods);
      setSlotLoadBypass({});
    });
  }, []);

  // Automatically sync dynamic `"mode": "workspace-tile"` OTA modules into Home launcher cartridges
  useEffect(() => {
    const tileMods = installedRonaModules.filter((m) => m.mode === 'workspace-tile');
    const validModIds = new Set(installedRonaModules.map((m) => m.moduleId));
    setCartridges((prev) => {
      let changed = false;
      const next = prev
        .filter((c) => {
          if (c.ronaModuleId && !validModIds.has(c.ronaModuleId)) {
            changed = true;
            return false;
          }
          return true;
        })
        .map((c) => {
          if (!c.ronaModuleId) return c;
          const mod = tileMods.find((m) => m.moduleId === c.ronaModuleId);
          if (!mod) return c;
          const nextSubtitle = resolveRonaModuleTileSubtitle(mod, c.subtitle);
          if (
            c.version !== mod.activeVersion ||
            c.mounted !== mod.enabled ||
            c.name !== mod.name ||
            c.subtitle !== nextSubtitle
          ) {
            changed = true;
            return {
              ...c,
              name: mod.name,
              version: mod.activeVersion,
              mounted: mod.enabled,
              subtitle: nextSubtitle,
              description: mod.description ?? c.description,
              iconDataUrl: mod.iconDataUrl ?? c.iconDataUrl,
            };
          }
          return c;
        });
      for (const mod of tileMods) {
        if (!next.some((c) => c.id === mod.packId || c.ronaModuleId === mod.moduleId)) {
          changed = true;
          next.push(buildCartridgeFromRonaModule(mod));
        }
      }
      return changed ? next : prev;
    });
  }, [installedRonaModules]);

  const refreshNativeSystemFontFaces = useCallback(async (cacheBust?: number) => {
    if (customFontDataUrlRef.current || typeof FontFace === 'undefined' || !document.fonts) {
      return;
    }
    const qs = cacheBust ? `?v=${cacheBust}` : '';
    try {
      const regRes = await fetch(`/_kora_system_font${qs}`);
      if (!regRes.ok) return;
      const regBuf = await regRes.arrayBuffer();
      if (regBuf.byteLength <= 1024) return;
      const isVariable = hasOpenTypeFvarTable(regBuf);
      const prevReg = loadedSystemFontFaceRef.current;
      const prevBold = loadedSystemBoldFontFaceRef.current;
      const freshReg = new FontFace('KoraSystemFont', regBuf, {
        weight: isVariable ? '100 900' : '400',
        style: 'normal',
        display: 'swap',
      });
      const loadedReg = await freshReg.load();
      if (prevReg) {
        try {
          document.fonts.delete(prevReg);
        } catch {
          // Ignore
        }
      }
      document.fonts.add(loadedReg);
      loadedSystemFontFaceRef.current = loadedReg;

      if (prevBold) {
        try {
          document.fonts.delete(prevBold);
        } catch {
          // Ignore
        }
        loadedSystemBoldFontFaceRef.current = null;
      }

      let loadedBoldOk = false;
      if (!isVariable) {
        try {
          const boldRes = await fetch(`/_kora_system_font_bold${qs}`);
          if (boldRes.ok && boldRes.status === 200) {
            const boldBuf = await boldRes.arrayBuffer();
            if (boldBuf.byteLength > 1024) {
              const freshBold = new FontFace('KoraSystemFont', boldBuf, {
                weight: '700',
                style: 'normal',
                display: 'swap',
              });
              const loadedBold = await freshBold.load();
              document.fonts.add(loadedBold);
              loadedSystemBoldFontFaceRef.current = loadedBold;
              loadedBoldOk = true;
            }
          }
        } catch {
          // Companion bold font is optional; Chromium synthesizes bold from weight 400
        }
      }
      updateLoadedFontMeta({
        systemLoaded: true,
        systemIsVariableWght: isVariable,
        systemHasBoldCompanion: loadedBoldOk,
      });
    } catch {
      // Ignore transient system font fetch errors
    }
  }, []);

  // Auto-sync newly generated WebUI images (only when Gallery mini-app is installed) & refresh system font on native resume
  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    void refreshNativeSystemFontFaces();
    const onNativeResume = () => {
      if (galleryInstalledRef.current) {
        void import('./utils/imageGalleryIdb')
          .then(({ syncUnifiedGalleryFromNative }) =>
            syncUnifiedGalleryFromNative(undefined, { drainAll: true })
          )
          .catch(() => undefined);
      }
      void refreshNativeSystemFontFaces(Date.now());
    };
    window.addEventListener('kora:native-resume', onNativeResume);
    return () => window.removeEventListener('kora:native-resume', onNativeResume);
  }, [refreshNativeSystemFontFaces]);

  // Dynamically load/unload user custom font file via FontFace API (fvar-aware weight registration)
  useEffect(() => {
    if (typeof FontFace === 'undefined' || !document.fonts) return;
    const prevFace = loadedCustomFontFaceRef.current;
    if (!customFont.dataUrl) {
      if (prevFace) {
        try {
          document.fonts.delete(prevFace);
        } catch {
          // Ignore
        }
        loadedCustomFontFaceRef.current = null;
      }
      updateLoadedFontMeta({
        customFontDataUrl: '',
        customFontIsVariableWght: false,
      });
      return;
    }
    let cancelled = false;
    const fontBytes = dataUrlToUint8Array(customFont.dataUrl);
    const isVariable = fontBytes ? hasOpenTypeFvarTable(fontBytes) : false;
    const face = new FontFace(
      'KoraCustomFont',
      `url("${customFont.dataUrl}")`,
      { weight: isVariable ? '100 900' : '400', style: 'normal', display: 'swap' }
    );
    void face
      .load()
      .then((loaded) => {
        if (cancelled) return;
        if (prevFace) {
          try {
            document.fonts.delete(prevFace);
          } catch {
            // Ignore
          }
        }
        document.fonts.add(loaded);
        loadedCustomFontFaceRef.current = loaded;
        updateLoadedFontMeta({
          customFontDataUrl: customFont.dataUrl,
          customFontIsVariableWght: isVariable,
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [customFont.dataUrl]);

  useEffect(() => {
    if (activeTab === 'risu') {
      setRisuVisited(true);
    }
    if (activeTab === 'sd_studio') {
      clearSdToastTimer();
      setSdCompletedToast(null);
    }
    if (activeTab !== 'rpgmaker') {
      setImmersiveGameActive(false);
    }
  }, [activeTab, clearSdToastTimer]);

  useEffect(() => {
    if (!storageHydrated) return;
    saveCartridges(cartridges);
  }, [cartridges, storageHydrated]);

  useEffect(() => {
    return () => {
      if (dropletNavTimerRef.current !== null) {
        window.clearTimeout(dropletNavTimerRef.current);
      }
      if (dropletClearTimerRef.current !== null) {
        window.clearTimeout(dropletClearTimerRef.current);
      }
      if (wavefrontExitTimerRef.current !== null) {
        window.clearTimeout(wavefrontExitTimerRef.current);
      }
      if (wavefrontRaf1Ref.current !== null) {
        window.cancelAnimationFrame(wavefrontRaf1Ref.current);
      }
      if (wavefrontRaf2Ref.current !== null) {
        window.cancelAnimationFrame(wavefrontRaf2Ref.current);
      }
      if (fallbackHomeFadeTimerRef.current !== null) {
        window.clearTimeout(fallbackHomeFadeTimerRef.current);
      }
      if (typeof document !== 'undefined') {
        delete document.documentElement.dataset.viewTransition;
      }
      if (exitToastTimerRef.current !== null) {
        window.clearTimeout(exitToastTimerRef.current);
      }
      if (hubToastTimerRef.current !== null) {
        window.clearTimeout(hubToastTimerRef.current);
      }
      if (sdToastTimerRef.current !== null) {
        window.clearTimeout(sdToastTimerRef.current);
      }
      if (flatDecodeTimerRef.current !== null) {
        window.clearTimeout(flatDecodeTimerRef.current);
      }
      if (pcWarningTimerRef.current !== null) {
        window.clearTimeout(pcWarningTimerRef.current);
      }
    };
  }, []);

  const completeWavefrontEnter = useCallback((id: number) => {
    if (dropletNavTimerRef.current !== null) {
      window.clearTimeout(dropletNavTimerRef.current);
      dropletNavTimerRef.current = null;
    }
    setHomeLaunching(false);
    setWavefrontState((prev) =>
      prev && prev.id === id && prev.phase !== 'settled'
        ? { ...prev, phase: 'settled' }
        : prev
    );
  }, []);

  const completeWavefrontExit = useCallback((id: number) => {
    if (wavefrontExitTimerRef.current !== null) {
      window.clearTimeout(wavefrontExitTimerRef.current);
      wavefrontExitTimerRef.current = null;
    }
    setWavefrontState((prev) =>
      prev && prev.id === id && prev.phase === 'exiting' ? null : prev
    );
  }, []);

  const wavefrontContextValue = useMemo<WavefrontTransitionContextValue>(
    () => ({
      state: wavefrontState,
      completeEnter: completeWavefrontEnter,
      completeExit: completeWavefrontExit,
    }),
    [wavefrontState, completeWavefrontEnter, completeWavefrontExit]
  );

  // Double-rAF pre-paint synchronization: wait 2 frames after new tab DOM commit before starting GPU enter
  useEffect(() => {
    if (!wavefrontState || wavefrontState.phase !== 'preparing' || activeTab === 'home') {
      return;
    }
    const targetId = wavefrontState.id;
    let cancelled = false;
    const cancelPendingRafs = () => {
      if (wavefrontRaf1Ref.current !== null) {
        window.cancelAnimationFrame(wavefrontRaf1Ref.current);
        wavefrontRaf1Ref.current = null;
      }
      if (wavefrontRaf2Ref.current !== null) {
        window.cancelAnimationFrame(wavefrontRaf2Ref.current);
        wavefrontRaf2Ref.current = null;
      }
    };
    cancelPendingRafs();
    wavefrontRaf1Ref.current = window.requestAnimationFrame(() => {
      wavefrontRaf1Ref.current = null;
      if (cancelled) return;
      wavefrontRaf2Ref.current = window.requestAnimationFrame(() => {
        wavefrontRaf2Ref.current = null;
        if (cancelled) return;
        setWavefrontState((prev) =>
          prev && prev.id === targetId && prev.phase === 'preparing'
            ? { ...prev, phase: 'entering' }
            : prev
        );
      });
    });
    return () => {
      cancelled = true;
      cancelPendingRafs();
    };
  }, [wavefrontState?.id, wavefrontState?.phase, activeTab]);

  // 650ms safety fallback only — primary completion runs via onAnimationEnd
  useEffect(() => {
    if (
      !wavefrontState ||
      (wavefrontState.phase !== 'entering' && wavefrontState.phase !== 'preparing')
    ) {
      return;
    }
    const targetId = wavefrontState.id;
    if (dropletNavTimerRef.current !== null) {
      window.clearTimeout(dropletNavTimerRef.current);
    }
    dropletNavTimerRef.current = window.setTimeout(() => {
      dropletNavTimerRef.current = null;
      completeWavefrontEnter(targetId);
    }, WAVEFRONT_SAFETY_FALLBACK_MS);
    return () => {
      if (dropletNavTimerRef.current !== null) {
        window.clearTimeout(dropletNavTimerRef.current);
        dropletNavTimerRef.current = null;
      }
    };
  }, [wavefrontState?.id, wavefrontState?.phase, completeWavefrontEnter]);

  const cancelPendingWavefrontHandles = useCallback(() => {
    if (dropletNavTimerRef.current !== null) {
      window.clearTimeout(dropletNavTimerRef.current);
      dropletNavTimerRef.current = null;
    }
    if (dropletClearTimerRef.current !== null) {
      window.clearTimeout(dropletClearTimerRef.current);
      dropletClearTimerRef.current = null;
    }
    if (wavefrontExitTimerRef.current !== null) {
      window.clearTimeout(wavefrontExitTimerRef.current);
      wavefrontExitTimerRef.current = null;
    }
    if (fallbackHomeFadeTimerRef.current !== null) {
      window.clearTimeout(fallbackHomeFadeTimerRef.current);
      fallbackHomeFadeTimerRef.current = null;
    }
    if (wavefrontRaf1Ref.current !== null) {
      window.cancelAnimationFrame(wavefrontRaf1Ref.current);
      wavefrontRaf1Ref.current = null;
    }
    if (wavefrontRaf2Ref.current !== null) {
      window.cancelAnimationFrame(wavefrontRaf2Ref.current);
      wavefrontRaf2Ref.current = null;
    }
    if (activeViewTransitionRef.current) {
      try {
        activeViewTransitionRef.current.skipTransition?.();
      } catch {
        // Ignore already-finished transition
      }
      activeViewTransitionRef.current = null;
    }
  }, []);

  const triggerWavefrontBackToHome = useCallback(() => {
    if (!shouldRunSmoothMotion(latestSettingsRef.current?.smoothMotionEnabled)) {
      setWavefrontState(null);
      return;
    }
    if (wavefrontExitTimerRef.current !== null) {
      window.clearTimeout(wavefrontExitTimerRef.current);
    }
    const exitId = Date.now();
    setWavefrontState((prev) => {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
      const x = prev?.x ?? lastLaunchOriginRef.current?.x ?? Math.round(vw / 2);
      const y = prev?.y ?? lastLaunchOriginRef.current?.y ?? Math.round(vh / 2);
      const radius = computeWavefrontRadius(x, y, vw, vh);
      return { id: exitId, x, y, radius, phase: 'exiting' };
    });
    // Safety fallback; primary exit completion runs via onAnimationEnd
    wavefrontExitTimerRef.current = window.setTimeout(() => {
      wavefrontExitTimerRef.current = null;
      completeWavefrontExit(exitId);
    }, WAVEFRONT_EXIT_MS + 140);
  }, [completeWavefrontExit]);

  const runBackToHomeTransition = useCallback(
    (commitHomeState: () => void) => {
      if (!shouldRunSmoothMotion(latestSettingsRef.current?.smoothMotionEnabled)) {
        cancelPendingWavefrontHandles();
        setHomeLaunching(false);
        setWavefrontState(null);
        setDropletEvent(null);
        startTransition(() => {
          commitHomeState();
        });
        return;
      }

      const startVT = getStartViewTransition();
      if (!startVT) {
        triggerWavefrontBackToHome();
        startTransition(() => {
          commitHomeState();
        });
        return;
      }

      cancelPendingWavefrontHandles();
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
      const last = lastLaunchOriginRef.current;
      const x = last?.x ?? Math.round(vw / 2);
      const y = last?.y ?? Math.round(vh / 2);
      const radius = computeWavefrontRadius(x, y, vw, vh);
      const accent = last?.accent || '#38BDF8';
      const exitId = Date.now() + Math.floor(Math.random() * 1000);
      const seq = ++viewTransitionSeqRef.current;

      document.documentElement.dataset.viewTransition = 'exit';
      let vt: DocumentViewTransition;
      try {
        vt = startVT(() => {
          inViewTransitionCommitRef.current = true;
          try {
            flushSync(() => {
              setHomeLaunching(false);
              setWavefrontState(null);
              setDropletEvent({
                id: exitId,
                x,
                y,
                radius,
                accent,
                mode: 'view-transition',
                direction: 'exit',
              });
              commitHomeState();
            });
          } finally {
            inViewTransitionCommitRef.current = false;
          }
        });
      } catch {
        delete document.documentElement.dataset.viewTransition;
        triggerWavefrontBackToHome();
        startTransition(() => {
          commitHomeState();
        });
        return;
      }

      activeViewTransitionRef.current = vt;
      void vt.ready
        .then(() => {
          if (viewTransitionSeqRef.current !== seq) return;
          document.documentElement.animate(
            {
              clipPath: [
                `circle(${radius}px at ${x}px ${y}px)`,
                `circle(0px at ${x}px ${y}px)`,
              ],
            },
            {
              duration: WAVEFRONT_EXIT_MS,
              easing: WAVEFRONT_EASING,
              fill: 'both',
              pseudoElement: '::view-transition-old(root)',
            }
          );
          animateWavefrontSyncRings('exit', radius, WAVEFRONT_EXIT_MS);
        })
        .catch(() => {
          // ViewTransition skipped or aborted cleanly
        });

      void vt.finished
        .catch(() => {
          // Ignore skip rejection
        })
        .finally(() => {
          if (viewTransitionSeqRef.current !== seq) return;
          activeViewTransitionRef.current = null;
          delete document.documentElement.dataset.viewTransition;
          setDropletEvent((prev) => (prev?.id === exitId ? null : prev));
        });
    },
    [cancelPendingWavefrontHandles, triggerWavefrontBackToHome]
  );

  const triggerHomeDropletLaunch = useCallback(
    (origin: LaunchOrigin | undefined, accent: string, action: () => void) => {
      if (!origin || !shouldRunSmoothMotion(latestSettingsRef.current?.smoothMotionEnabled)) {
        cancelPendingWavefrontHandles();
        setHomeLaunching(false);
        setWavefrontState(null);
        setDropletEvent(null);
        action();
        return;
      }

      cancelPendingWavefrontHandles();
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
      const radius = computeWavefrontRadius(origin.x, origin.y, vw, vh);
      const resolvedAccent = accent || '#38BDF8';
      const id = Date.now() + Math.floor(Math.random() * 1000);
      lastLaunchOriginRef.current = { x: origin.x, y: origin.y, radius, accent: resolvedAccent };

      const startVT = getStartViewTransition();
      if (startVT) {
        const seq = ++viewTransitionSeqRef.current;
        document.documentElement.dataset.viewTransition = 'enter';
        let vt: DocumentViewTransition;
        try {
          vt = startVT(() => {
            inViewTransitionCommitRef.current = true;
            try {
              flushSync(() => {
                setHomeLaunching(false);
                setWavefrontState({
                  id,
                  x: origin.x,
                  y: origin.y,
                  radius,
                  phase: 'settled',
                });
                setDropletEvent({
                  id,
                  x: origin.x,
                  y: origin.y,
                  radius,
                  accent: resolvedAccent,
                  mode: 'view-transition',
                  direction: 'enter',
                });
                action();
              });
            } finally {
              inViewTransitionCommitRef.current = false;
            }
          });
        } catch {
          delete document.documentElement.dataset.viewTransition;
          setDropletEvent(null);
          action();
          return;
        }

        activeViewTransitionRef.current = vt;
        void vt.ready
          .then(() => {
            if (viewTransitionSeqRef.current !== seq) return;
            document.documentElement.animate(
              {
                clipPath: [
                  `circle(0px at ${origin.x}px ${origin.y}px)`,
                  `circle(${radius}px at ${origin.x}px ${origin.y}px)`,
                ],
              },
              {
                duration: WAVEFRONT_REVEAL_MS,
                easing: WAVEFRONT_EASING,
                fill: 'both',
                pseudoElement: '::view-transition-new(root)',
              }
            );
            animateWavefrontSyncRings('enter', radius, WAVEFRONT_REVEAL_MS);
          })
          .catch(() => {
            // ViewTransition skipped or aborted cleanly
          });

        void vt.finished
          .catch(() => {
            // Ignore skip rejection
          })
          .finally(() => {
            if (viewTransitionSeqRef.current !== seq) return;
            activeViewTransitionRef.current = null;
            delete document.documentElement.dataset.viewTransition;
            setDropletEvent((prev) => (prev?.id === id ? null : prev));
          });
        return;
      }

      // Safe fallback when document.startViewTransition is unsupported:
      // Fade Home layer cleanly to opacity 0 (140ms) first to prevent translucent double-overlap, then reveal target screen.
      setHomeLaunching(true);
      setDropletEvent({
        id,
        x: origin.x,
        y: origin.y,
        radius,
        accent: resolvedAccent,
        mode: 'fallback',
        direction: 'enter',
      });

      fallbackHomeFadeTimerRef.current = window.setTimeout(() => {
        fallbackHomeFadeTimerRef.current = null;
        setHomeLaunching(false);
        setWavefrontState({
          id,
          x: origin.x,
          y: origin.y,
          radius,
          phase: 'preparing',
        });
        action();
      }, WAVEFRONT_FALLBACK_HOME_FADE_MS);

      dropletClearTimerRef.current = window.setTimeout(() => {
        dropletClearTimerRef.current = null;
        setDropletEvent(null);
      }, DROPLET_RIPPLE_CLEANUP_MS);
    },
    [cancelPendingWavefrontHandles]
  );

  const navigateToTab = useCallback(
    (nextTab: AppTab) => {
      dismissExitToast();
      const resolvedTab: AppTab = nextTab === 'models' ? 'settings' : nextTab;
      const prevTab = activeTabRef.current;
      if (resolvedTab !== 'ltm') {
        setLtmInitialSessionId(null);
      }
      if (nextTab === 'models') {
        setSettingsInitialSection('ai_engine');
      }
      if (resolvedTab !== 'settings') {
        setSettingsFocusHubTokens(false);
      }
      if (prevTab !== resolvedTab) {
        let nextStack: AppTab[];
        if (resolvedTab === 'home') {
          nextStack = ['home'];
        } else {
          const stack = tabStackRef.current;
          if (stack[stack.length - 1] !== resolvedTab) {
            const appended = [...stack, resolvedTab];
            nextStack =
              appended.length > MAX_KEEP_ALIVE_STACK
                ? ['home', ...appended.slice(-(MAX_KEEP_ALIVE_STACK - 1))]
                : appended;
          } else {
            nextStack = stack;
          }
        }
        tabStackRef.current = nextStack;
        activeTabRef.current = resolvedTab;
        try {
          window.history.pushState({ koraTab: resolvedTab }, '');
        } catch {
          // Ignore history state restrictions in sandboxed frames
        }
        if (resolvedTab === 'home' && !inViewTransitionCommitRef.current) {
          runBackToHomeTransition(() => {
            setTabStack(nextStack);
            setActiveTab('home');
          });
          return;
        }
        if (inViewTransitionCommitRef.current) {
          setTabStack(nextStack);
          setActiveTab(resolvedTab);
        } else {
          startTransition(() => {
            setTabStack(nextStack);
            setActiveTab(resolvedTab);
          });
        }
        return;
      }
      if (inViewTransitionCommitRef.current) {
        setActiveTab(resolvedTab);
      } else {
        startTransition(() => {
          setActiveTab(resolvedTab);
        });
      }
    },
    [dismissExitToast, runBackToHomeTransition]
  );

  const popHostTabOrExit = useCallback(
    (source: 'ui' | 'hardware'): 'handled' | 'exit' => {
      // Step back through visited history stack (`settings` -> `chat` -> `home`)
      const stack = tabStackRef.current;
      if (stack.length > 1) {
        dismissExitToast();
        const nextStack = stack.slice(0, -1);
        const target = nextStack[nextStack.length - 1] || 'home';
        const returningHome = target === 'home' && activeTabRef.current !== 'home';
        tabStackRef.current = nextStack;
        activeTabRef.current = target;
        if (returningHome && !inViewTransitionCommitRef.current) {
          runBackToHomeTransition(() => {
            setTabStack(nextStack);
            setActiveTab('home');
          });
          return 'handled';
        }
        startTransition(() => {
          setTabStack(nextStack);
          setActiveTab(target);
        });
        return 'handled';
      }
      if (activeTabRef.current !== 'home') {
        dismissExitToast();
        const homeStack: AppTab[] = ['home'];
        tabStackRef.current = homeStack;
        activeTabRef.current = 'home';
        if (!inViewTransitionCommitRef.current) {
          runBackToHomeTransition(() => {
            setTabStack(homeStack);
            setActiveTab('home');
          });
        } else {
          setTabStack(homeStack);
          setActiveTab('home');
        }
        return 'handled';
      }
      // Pure Home root with zero overlays open: require 2nd back press within 2s on hardware back
      if (source === 'hardware') {
        const now = Date.now();
        if (lastExitBackAtRef.current > 0 && now - lastExitBackAtRef.current <= 2000) {
          dismissExitToast();
          return 'exit';
        }
        lastExitBackAtRef.current = now;
        setExitToastVisible(true);
        if (exitToastTimerRef.current !== null) {
          window.clearTimeout(exitToastTimerRef.current);
        }
        exitToastTimerRef.current = window.setTimeout(() => {
          exitToastTimerRef.current = null;
          lastExitBackAtRef.current = 0;
          setExitToastVisible(false);
        }, 2000);
        try {
          window.history.pushState({ koraGuard: true }, '');
        } catch {
          // Ignore history state restrictions in sandboxed frames
        }
        return 'handled';
      }
      return 'exit';
    },
    [dismissExitToast, runBackToHomeTransition]
  );

  const stepBackNavigation = useCallback(
    (source: 'ui' | 'hardware' = 'ui'): 'handled' | 'exit' => {
      if (miniAppBackInFlightRef.current) {
        return 'handled';
      }
      // 1. Close topmost open host modal / drawer / lightbox / inline editor first
      if (consumeTopOverlayBackHandler()) {
        dismissExitToast();
        return 'handled';
      }
      if (vaultOpenRef.current) {
        setVaultOpen(false);
        dismissExitToast();
        return 'handled';
      }
      if (drawerOpenRef.current) {
        setDrawerOpen(false);
        dismissExitToast();
        return 'handled';
      }
      // 2. Delegate to currently active mini-app's LIFO back handlers (120ms timeout fallback)
      if (activeTabRef.current !== 'home' && hasActiveMiniAppBackHandler()) {
        dismissExitToast();
        miniAppBackInFlightRef.current = true;
        void dispatchActiveMiniAppBackHandler()
          .then((handled) => {
            miniAppBackInFlightRef.current = false;
            if (!handled) {
              popHostTabOrExit(source);
            }
          })
          .catch(() => {
            miniAppBackInFlightRef.current = false;
            popHostTabOrExit(source);
          });
        return 'handled';
      }
      // 3. Fall back to host history stack or home double-back exit
      return popHostTabOrExit(source);
    },
    [dismissExitToast, popHostTabOrExit]
  );

  // Guard WebView/browser history so hardware/gesture back stays inside the app
  useEffect(() => {
    try {
      window.history.replaceState({ koraRoot: true }, '');
      window.history.pushState({ koraGuard: true }, '');
    } catch {
      // Ignore history state restrictions in sandboxed frames
    }
  }, []);

  useEffect(() => {
    if (!drawerOpen && !vaultOpen) return;
    try {
      window.history.pushState({ koraOverlay: true }, '');
    } catch {
      // Ignore history state restrictions in sandboxed frames
    }
  }, [drawerOpen, vaultOpen]);

  // Register native Android back bridge (`MainActivity.java` OnBackPressedCallback), Capacitor `backButton`, and `popstate`
  useEffect(() => {
    const dispatchDedupedHardwareBack = (): 'handled' | 'exit' => {
      const now = Date.now();
      if (now - lastBackDispatchedAtRef.current < 260) {
        return 'handled';
      }
      lastBackDispatchedAtRef.current = now;
      return stepBackNavigation('hardware');
    };
    window.__koraHandleBack = () => dispatchDedupedHardwareBack();
    const onPopState = () => {
      dispatchDedupedHardwareBack();
    };
    const onBackButton = (e: Event) => {
      e.preventDefault();
      dispatchDedupedHardwareBack();
    };
    window.addEventListener('popstate', onPopState);
    document.addEventListener('backbutton', onBackButton, false);
    return () => {
      window.removeEventListener('popstate', onPopState);
      document.removeEventListener('backbutton', onBackButton, false);
      delete window.__koraHandleBack;
    };
  }, [stepBackNavigation]);

  const [characters, setCharacters] = useState<CharacterCard[]>(() =>
    migrateLegacyCharacterDefaults(
      loadSavedState('characters', INITIAL_CHARACTERS).filter(
        (c) => c && !isSyncTombstonedAt('characters', `char:${c.id}`, readEntityTimestampMs(c, 0))
      )
    )
  );
  const charactersRef = useRef<CharacterCard[]>(characters);
  charactersRef.current = characters;
  const [activeCharId, setActiveCharId] = useState<string>(() => {
    const visible = loadSavedState('characters', INITIAL_CHARACTERS).filter(
      (c) => c && !isSyncTombstonedAt('characters', `char:${c.id}`, readEntityTimestampMs(c, 0))
    );
    const saved = loadSavedState('activeCharId', INITIAL_CHARACTERS[0].id);
    if (saved && visible.some((c) => c.id === saved)) return saved;
    return visible[0]?.id || '';
  });
  activeCharIdRef.current = activeCharId;
  const [presets, setPresets] = useState<RisuPreset[]>(() =>
    normalizePresetList(loadSavedState('presets', INITIAL_PRESETS), {
      captureOriginalIfMissing: true,
    }).filter((p) => p && !isSyncTombstonedAt('presets', p.id, readEntityTimestampMs(p, 0)))
  );
  const [risuModules, setRisuModules] = useState<RisuModule[]>([]);
  useEffect(() => {
    let active = true;
    void loadRisuModulesFromStorage()
      .then((list) => {
        if (active && Array.isArray(list) && list.length > 0) {
          setRisuModules(
            list.filter(
              (m) => m?.id && !isSyncTombstonedAt('presets', `risumod:${m.id}`, readEntityTimestampMs(m, 0))
            )
          );
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!storageHydrated) return;
    void saveRisuModulesToStorage(risuModules);
  }, [risuModules, storageHydrated]);
  const handleAddRisuModule = useCallback((mod: RisuModule) => {
    const stamped: RisuModule = { ...mod, updatedAt: new Date().toISOString() };
    setRisuModules((prev) => [stamped, ...prev.filter((m) => m.id !== stamped.id)]);
  }, []);
  const handleUpdateRisuModule = useCallback((mod: RisuModule) => {
    const stamped: RisuModule = { ...mod, updatedAt: new Date().toISOString() };
    setRisuModules((prev) => prev.map((m) => (m.id === stamped.id ? stamped : m)));
  }, []);
  const handleDeleteRisuModule = useCallback((id: string) => {
    recordSyncDeletion('presets', `risumod:${id}`);
    setRisuModules((prev) => prev.filter((m) => m.id !== id));
    scheduleImmediateDeleteFlush();
  }, []);
  const [activePresetId, setActivePresetId] = useState<string>(() =>
    loadSavedState('activePresetId', INITIAL_PRESETS[0].id)
  );

  // Multi-session state per character (seamlessly migrates legacy `messagesByChar` on upgrade)
  const [sessionsByChar, setSessionsByChar] = useState<Record<string, ChatSession[]>>(() => {
    const savedChars = migrateLegacyCharacterDefaults(
      loadSavedState('characters', INITIAL_CHARACTERS).filter(
        (c) => c && !isSyncTombstonedAt('characters', `char:${c.id}`, readEntityTimestampMs(c, 0))
      )
    );
    const savedCharMap = new Map(savedChars.map((c) => [c.id, c]));
    const legacyMsgs = loadSavedState<Record<string, ChatMessage[]> | undefined>(
      'messagesByChar',
      undefined
    );
    const savedSessions = loadSavedState<Record<string, ChatSession[]> | undefined>(
      'sessionsByChar',
      undefined
    );
    if (savedSessions && Object.keys(savedSessions).length > 0) {
      const merged: Record<string, ChatSession[]> = {};
      for (const [cid, list] of Object.entries(savedSessions)) {
        const charObj = savedCharMap.get(cid);
        if (isSyncTombstonedAt('characters', `char:${cid}`, readEntityTimestampMs(charObj, 0))) continue;
        merged[cid] = (list || [])
          .filter((s) => s && !isSyncTombstonedAt('chats', `solo:${cid}:${s.id}`, readEntityTimestampMs(s, 0)))
          .map((s) => ({
            ...s,
            messages: migrateLegacyAriaGreetingMessages(cid, dedupeGreetingMessages(s.messages || [])),
          }));
      }
      for (const c of savedChars) {
        if (!merged[c.id] || merged[c.id].length === 0) {
          // 이미 sessionsByChar가 존재하는 상태에서는 legacyMsgs나 고정 ID를 되살리지 않음
          merged[c.id] = [createInitialSessionForChar(c, undefined, { forceUniqueId: true })];
        }
      }
      return merged;
    }
    return buildInitialSessionsMap(savedChars, legacyMsgs);
  });

  const [activeSessionByChar, setActiveSessionByChar] = useState<Record<string, string>>(() =>
    loadSavedState('activeSessionByChar', {})
  );

  const [personas, setPersonas] = useState<UserPersona[]>(() =>
    loadSavedState<UserPersona[]>('personas', [
      {
        id: 'persona-default',
        name: '사용자',
        memo: '기본 프로필',
        description: '',
        updatedAt: '기본값',
      },
    ]).filter((p) => p && !isSyncTombstonedAt('characters', `persona:${p.id}`, readEntityTimestampMs(p, 0)))
  );
  const [activePersonaId, setActivePersonaId] = useState<string>(() =>
    loadSavedState('activePersonaId', 'persona-default')
  );
  const [models, setModels] = useState<LocalModel[]>(() =>
    sanitizeLoadedModels(loadSavedState<unknown>('models', INITIAL_MODELS))
  );

  // Group Chat Worldviews, Group Chat Sessions, and Constellation LTM State (dedicated keys for fast serialization)
  const [groupWorldviews, setGroupWorldviews] = useState<GroupWorldview[]>(() => {
    const loaded = loadStandaloneJson<GroupWorldview[]>(
      GROUP_WORLDVIEWS_KEY,
      INITIAL_GROUP_WORLDVIEWS
    );
    const source = Array.isArray(loaded) ? loaded : INITIAL_GROUP_WORLDVIEWS;
    const visible = source.filter(
      (w) => w && !isSyncTombstonedAt('characters', `worldview:${w.id}`, readEntityTimestampMs(w, 0))
    );
    return ensureDefaultWorldviewsPresent(visible, (wid) =>
      isSyncTombstonedAt('characters', `worldview:${wid}`, 0)
    );
  });
  const [activeWorldviewId, setActiveWorldviewId] = useState<string>(
    () => groupWorldviews[0]?.id || ''
  );
  const [groupSessions, setGroupSessions] = useState<GroupChatSession[]>(() => {
    const loaded = loadStandaloneJson<GroupChatSession[]>(GROUP_SESSIONS_KEY, []);
    return Array.isArray(loaded)
      ? loaded.filter((g) => g && !isSyncTombstonedAt('chats', `group:${g.id}`, readEntityTimestampMs(g, 0)))
      : [];
  });
  const [activeGroupId, setActiveGroupId] = useState<string>(
    () => groupSessions[0]?.id || ''
  );
  const [ltmMemories, setLtmMemories] = useState<LtmMemoryNode[]>(() => {
    const loaded = loadStandaloneJson<LtmMemoryNode[]>(LTM_MEMORIES_KEY, []);
    return Array.isArray(loaded)
      ? loaded.filter((m) => m && !isSyncTombstonedAt('ltm', m.id, readEntityTimestampMs(m, 0)))
      : [];
  });
  const [ltmSettings, setLtmSettings] = useState<LtmSettings>(() => ({
    ...DEFAULT_LTM_SETTINGS,
    ...loadStandaloneJson<Partial<LtmSettings>>(LTM_SETTINGS_KEY, {}),
  }));
  const [quickModelRoutingOpen, setQuickModelRoutingOpen] = useState(false);

  const immediatePersistFlushRef = useRef(false);
  const scheduleImmediateDeleteFlush = useCallback(() => {
    immediatePersistFlushRef.current = true;
    queueMicrotask(() => {
      window.setTimeout(() => {
        if (immediatePersistFlushRef.current) {
          immediatePersistFlushRef.current = false;
        }
        flushAllPendingPersistedWrites();
      }, 30);
    });
  }, []);

  useEffect(() => {
    if (!storageHydrated) return;
    schedulePersistedWrite(PERSIST_KEYS.GROUP_WORLDVIEWS, groupWorldviews);
    if (groupWorldviews.length <= 30) {
      writeBoundedLocalStorageMirror(GROUP_WORLDVIEWS_KEY, groupWorldviews);
    }
    if (immediatePersistFlushRef.current) {
      immediatePersistFlushRef.current = false;
      flushAllPendingPersistedWrites();
    }
  }, [groupWorldviews, storageHydrated]);

  const pendingGroupMirrorRef = useRef<GroupChatSession[] | null>(null);
  const groupMirrorTimerRef = useRef<number | null>(null);

  const flushGroupLocalMirror = useCallback(() => {
    if (groupMirrorTimerRef.current !== null) {
      window.clearTimeout(groupMirrorTimerRef.current);
      groupMirrorTimerRef.current = null;
    }
    const snap = pendingGroupMirrorRef.current;
    if (!snap) return;
    pendingGroupMirrorRef.current = null;
    const totalMsgs = snap.reduce((acc, s) => acc + (s.messages?.length || 0), 0);
    if (totalMsgs <= 250) {
      writeBoundedLocalStorageMirror(GROUP_SESSIONS_KEY, snap);
    }
  }, []);

  useEffect(() => {
    return registerGlobalFlushHook(flushGroupLocalMirror);
  }, [flushGroupLocalMirror]);

  useEffect(() => {
    if (!storageHydrated) return;
    schedulePersistedWrite(PERSIST_KEYS.GROUP_SESSIONS, groupSessions);
    pendingGroupMirrorRef.current = groupSessions;
    if (groupMirrorTimerRef.current !== null) {
      window.clearTimeout(groupMirrorTimerRef.current);
    }
    if (immediatePersistFlushRef.current) {
      immediatePersistFlushRef.current = false;
      flushGroupLocalMirror();
      flushAllPendingPersistedWrites();
      return;
    }
    groupMirrorTimerRef.current = window.setTimeout(() => {
      groupMirrorTimerRef.current = null;
      flushGroupLocalMirror();
    }, 400);
    return () => {
      if (groupMirrorTimerRef.current !== null) {
        window.clearTimeout(groupMirrorTimerRef.current);
        groupMirrorTimerRef.current = null;
      }
    };
  }, [groupSessions, storageHydrated, flushGroupLocalMirror]);

  useEffect(() => {
    if (!storageHydrated) return;
    schedulePersistedWrite(PERSIST_KEYS.LTM_MEMORIES, ltmMemories);
    if (ltmMemories.length <= 200) {
      writeBoundedLocalStorageMirror(LTM_MEMORIES_KEY, ltmMemories);
    }
    if (immediatePersistFlushRef.current) {
      immediatePersistFlushRef.current = false;
      flushAllPendingPersistedWrites();
    }
    void import('./utils/unifiedRagEngine')
      .then(({ syncUnifiedRagIndex }) =>
        syncUnifiedRagIndex(characters, groupWorldviews, ltmInstalled ? ltmMemories : [])
      )
      .catch(() => undefined);
    if (ltmInstalled) {
      void import('./utils/koreanDocumentStore')
        .then(({ hydrateKnowledgeDocumentsToRag }) => hydrateKnowledgeDocumentsToRag())
        .catch(() => undefined);
    }
  }, [characters, groupWorldviews, ltmMemories, ltmInstalled, storageHydrated]);

  const handleAddAutoLtmMemory = useCallback((node: LtmMemoryNode) => {
    if (!ltmInstalledRef.current) return;
    const stamped: LtmMemoryNode = { ...node, updatedAt: new Date().toISOString() };
    setLtmMemories((prev) => mergeOrInsertLtmNode(prev, stamped).memories);
  }, []);

  useEffect(() => {
    if (!storageHydrated) return;
    schedulePersistedWrite(PERSIST_KEYS.LTM_SETTINGS, ltmSettings);
    try {
      localStorage.setItem(LTM_SETTINGS_KEY, JSON.stringify(ltmSettings));
    } catch {
      // IndexedDB holds the unlimited primary copy
    }
  }, [ltmSettings, storageHydrated]);

  useEffect(() => {
    if (!storageHydrated) return;
    schedulePersistedWrite(PERSIST_KEYS.UI_SELECTION, {
      activeWorldviewId,
      activeGroupId,
    });
  }, [activeWorldviewId, activeGroupId, storageHydrated]);

  const [settings, setSettings] = useState<EngineSettings>(() => {
    migrateStoredRisuOtaManifestUrlInStorage();
    const savedBase = loadSavedState<Partial<EngineSettings>>('settings', {});
    const fastMirror = loadFastSettingsMirror();
    const saved: Partial<EngineSettings> = fastMirror
      ? { ...savedBase, ...fastMirror.settings }
      : savedBase;
    const remember = saved.rememberTokens ?? DEFAULT_ENGINE_SETTINGS.rememberTokens;
    const syncTokens = loadTokensSyncFallback();

    let llmModelName = saved.llmModelName ?? DEFAULT_ENGINE_SETTINGS.llmModelName;
    let llmBaseUrl = saved.llmBaseUrl ?? DEFAULT_ENGINE_SETTINGS.llmBaseUrl;
    if (
      llmModelName === 'qwen3-4b-instruct-q4_k_m.gguf' &&
      (!llmBaseUrl || llmBaseUrl.includes('127.0.0.1:8080'))
    ) {
      llmModelName = '';
      if (llmBaseUrl.includes('127.0.0.1:8080')) {
        llmBaseUrl = '';
      }
    }

    const migratedSaved = migrateLegacyImageSettings(saved);

    return sanitizeMmprojSettings(
      {
        ...DEFAULT_ENGINE_SETTINGS,
        ...migratedSaved,
        homeTileOpacity: clampHomeTileOpacity(
          migratedSaved.homeTileOpacity ?? loadPersistedHomeTileOpacity()
        ),
        chatTextColors: {
          ...DEFAULT_ENGINE_SETTINGS.chatTextColors,
          ...migratedSaved.chatTextColors,
        },
        risuOtaManifestUrl: normalizeRisuOtaManifestUrl(migratedSaved.risuOtaManifestUrl),
        llmBaseUrl,
        llmModelName,
        rememberTokens: remember,
        pcServerAccessToken:
          saved.pcServerAccessToken || syncTokens?.pcServerAccessToken || '',
        llmAccessToken: remember ? syncTokens?.llmAccessToken || '' : '',
        sdAccessToken: remember ? syncTokens?.sdAccessToken || '' : '',
        imageAccessToken: remember ? syncTokens?.imageAccessToken || '' : '',
        novelAiAccessToken: remember ? syncTokens?.novelAiAccessToken || '' : '',
        forgeAccessToken: remember ? syncTokens?.forgeAccessToken || '' : '',
        comfyAccessToken: remember ? syncTokens?.comfyAccessToken || '' : '',
        customImageAccessToken: remember ? syncTokens?.customImageAccessToken || '' : '',
        hfToken: remember ? syncTokens?.hfToken || '' : '',
        civitaiToken: remember ? syncTokens?.civitaiToken || '' : '',
      },
      models
    );
  });
  const [vaultReady, setVaultReady] = useState(false);
  const settingsDirtySinceBootRef = useRef(false);
  const lastSettingsSavedAtRef = useRef<number>(loadFastSettingsMirror()?.savedAt || 0);

  // Hydrate unlimited App Data & full-resolution CharX/PNG/.risum assets from IndexedDB on startup
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [idbValues, storedAvatarMap, idbCartridges] = await Promise.all([
          idbGetMany([
            PERSIST_KEYS.STUDIO_CORE,
            PERSIST_KEYS.GROUP_WORLDVIEWS,
            PERSIST_KEYS.GROUP_SESSIONS,
            PERSIST_KEYS.LTM_MEMORIES,
            PERSIST_KEYS.LTM_SETTINGS,
            PERSIST_KEYS.UI_SELECTION,
            PERSIST_KEYS.WALLPAPER,
            PERSIST_KEYS.CUSTOM_FONT,
          ]),
          loadCharAvatarsOnlyFromIdb(),
          loadCartridgesAsync(),
        ]);

        if (!active) return;

        const core = idbValues[PERSIST_KEYS.STUDIO_CORE] as
          | Partial<{
              characters: CharacterCard[];
              activeCharId: string;
              presets: RisuPreset[];
              activePresetId: string;
              personas: UserPersona[];
              activePersonaId: string;
              sessionsByChar: Record<string, ChatSession[]>;
              activeSessionByChar: Record<string, string>;
              models: LocalModel[];
              settings: Partial<EngineSettings>;
            }>
          | undefined;

        const mergeAvatars = (list: CharacterCard[]) => {
          if (Object.keys(storedAvatarMap).length === 0) return list;
          return list.map((c) => {
            const media = storedAvatarMap[c.id];
            if (!media) return c;
            return {
              ...c,
              avatar: media.avatar || c.avatar,
            };
          });
        };

        const initialExprCounts: Record<string, number> = {};
        for (const [cid, meta] of Object.entries(storedAvatarMap)) {
          if (meta.expressionCount > 0) initialExprCounts[cid] = meta.expressionCount;
        }
        if (Object.keys(initialExprCounts).length > 0) {
          setExpressionCountsByChar((prev) => ({ ...initialExprCounts, ...prev }));
        }

        if (idbValues[PERSIST_KEYS.WALLPAPER]) {
          const wp = idbValues[PERSIST_KEYS.WALLPAPER] as Partial<{
            dataUrl: string;
            dim: number;
          }>;
          if (typeof wp.dataUrl === 'string') {
            setWallpaper({
              dataUrl: wp.dataUrl,
              dim: typeof wp.dim === 'number' ? wp.dim : 45,
            });
          }
        }

        if (idbValues[PERSIST_KEYS.CUSTOM_FONT]) {
          const cf = idbValues[PERSIST_KEYS.CUSTOM_FONT] as Partial<{
            name: string;
            dataUrl: string;
          }>;
          if (typeof cf.dataUrl === 'string') {
            setCustomFont({
              name: typeof cf.name === 'string' ? cf.name : '',
              dataUrl: cf.dataUrl,
            });
          }
        }

        if (core) {
          const coreCharMap = new Map<string, CharacterCard>();
          if (Array.isArray(core.characters)) {
            const visibleChars = migrateLegacyCharacterDefaults(
              core.characters.filter(
                (c) => c && !isSyncTombstonedAt('characters', `char:${c.id}`, readEntityTimestampMs(c, 0))
              )
            );
            for (const c of visibleChars) coreCharMap.set(c.id, c);
            setCharacters(mergeAvatars(visibleChars));
          } else if (Object.keys(storedAvatarMap).length > 0) {
            setCharacters((prev) =>
              migrateLegacyCharacterDefaults(
                mergeAvatars(
                  prev.filter((c) => c && !isSyncTombstonedAt('characters', `char:${c.id}`, readEntityTimestampMs(c, 0)))
                )
              )
            );
          }
          if (typeof core.activeCharId === 'string') {
            if (coreCharMap.size === 0 || coreCharMap.has(core.activeCharId)) {
              setActiveCharId(core.activeCharId);
            } else {
              const firstVisible = Array.from(coreCharMap.values())[0];
              setActiveCharId(firstVisible?.id || '');
            }
          }
          if (Array.isArray(core.presets)) {
            setPresets(
              normalizePresetList(core.presets, { captureOriginalIfMissing: true }).filter(
                (p) => p && !isSyncTombstonedAt('presets', p.id, readEntityTimestampMs(p, 0))
              )
            );
          }
          if (typeof core.activePresetId === 'string') {
            setActivePresetId(core.activePresetId);
          }
          if (Array.isArray(core.personas)) {
            setPersonas(
              core.personas.filter(
                (p) => p && !isSyncTombstonedAt('characters', `persona:${p.id}`, readEntityTimestampMs(p, 0))
              )
            );
          }
          if (typeof core.activePersonaId === 'string') {
            setActivePersonaId(core.activePersonaId);
          }
          if (core.sessionsByChar && typeof core.sessionsByChar === 'object') {
            const cleanedSessions: Record<string, ChatSession[]> = {};
            for (const [cid, list] of Object.entries(core.sessionsByChar)) {
              const cObj = coreCharMap.get(cid);
              if (isSyncTombstonedAt('characters', `char:${cid}`, readEntityTimestampMs(cObj, 0))) continue;
              cleanedSessions[cid] = (list || [])
                .filter((s) => s && !isSyncTombstonedAt('chats', `solo:${cid}:${s.id}`, readEntityTimestampMs(s, 0)))
                .map((s) => ({
                  ...s,
                  messages: migrateLegacyAriaGreetingMessages(
                    cid,
                    dedupeGreetingMessages(s.messages || [])
                  ),
                }));
            }
            setSessionsByChar(cleanedSessions);
          }
          if (
            core.activeSessionByChar &&
            typeof core.activeSessionByChar === 'object'
          ) {
            setActiveSessionByChar(core.activeSessionByChar);
          }
          const hydratedModels = Array.isArray(core.models)
            ? sanitizeLoadedModels(core.models)
            : models;
          if (Array.isArray(core.models)) {
            setModels(hydratedModels);
          }
          if (core.settings && typeof core.settings === 'object') {
            const coreSavedAt =
              typeof (core as { settingsSavedAt?: number }).settingsSavedAt === 'number'
                ? (core as { settingsSavedAt?: number }).settingsSavedAt!
                : 0;
            const fastMirror = loadFastSettingsMirror();
            const fastNewer = Boolean(fastMirror && fastMirror.savedAt > coreSavedAt);
            const mergedCoreSettings: Partial<EngineSettings> = fastNewer
              ? { ...core.settings, ...fastMirror!.settings }
              : core.settings;
            const savedSettings = migrateLegacyImageSettings(mergedCoreSettings);
            setSettings((prev) => {
              // If user already modified settings before IDB hydration resolved, keep live state on top
              const baseSettings = settingsDirtySinceBootRef.current
                ? { ...DEFAULT_ENGINE_SETTINGS, ...savedSettings, ...prev }
                : { ...DEFAULT_ENGINE_SETTINGS, ...savedSettings };
              return sanitizeMmprojSettings(
                {
                  ...baseSettings,
                  homeTileOpacity: clampHomeTileOpacity(
                    baseSettings.homeTileOpacity ?? loadPersistedHomeTileOpacity()
                  ),
                  chatTextColors: {
                    ...DEFAULT_ENGINE_SETTINGS.chatTextColors,
                    ...baseSettings.chatTextColors,
                  },
                  risuOtaManifestUrl: normalizeRisuOtaManifestUrl(baseSettings.risuOtaManifestUrl),
                  pcServerAccessToken:
                    prev.pcServerAccessToken || savedSettings.pcServerAccessToken || '',
                  llmAccessToken: prev.llmAccessToken,
                  sdAccessToken: prev.sdAccessToken,
                  imageAccessToken: prev.imageAccessToken,
                  novelAiAccessToken: prev.novelAiAccessToken,
                  forgeAccessToken: prev.forgeAccessToken,
                  comfyAccessToken: prev.comfyAccessToken,
                  customImageAccessToken: prev.customImageAccessToken,
                  hfToken: prev.hfToken,
                  civitaiToken: prev.civitaiToken,
                },
                hydratedModels
              );
            });
          }
        } else if (Object.keys(storedAvatarMap).length > 0) {
          setCharacters((prev) => mergeAvatars(prev));
        }

        const savedWorldviews = idbValues[PERSIST_KEYS.GROUP_WORLDVIEWS];
        if (Array.isArray(savedWorldviews)) {
          const visibleWorldviews = (savedWorldviews as GroupWorldview[]).filter(
            (w) => w && !isSyncTombstonedAt('characters', `worldview:${w.id}`, readEntityTimestampMs(w, 0))
          );
          setGroupWorldviews(
            ensureDefaultWorldviewsPresent(visibleWorldviews, (wid) =>
              isSyncTombstonedAt('characters', `worldview:${wid}`, 0)
            )
          );
        }
        const savedGroupSessions = idbValues[PERSIST_KEYS.GROUP_SESSIONS];
        if (Array.isArray(savedGroupSessions)) {
          setGroupSessions(
            (savedGroupSessions as GroupChatSession[])
              .filter((g) => g && !isSyncTombstonedAt('chats', `group:${g.id}`, readEntityTimestampMs(g, 0)))
              .map((g) => ({
                ...g,
                messages: dedupeGreetingMessages(
                  (g.messages || []) as unknown as ChatMessage[]
                ) as unknown as GroupChatSession['messages'],
              }))
          );
        }
        const savedLtm = idbValues[PERSIST_KEYS.LTM_MEMORIES];
        if (Array.isArray(savedLtm)) {
          setLtmMemories(
            (savedLtm as LtmMemoryNode[]).filter(
              (m) => m && !isSyncTombstonedAt('ltm', m.id, readEntityTimestampMs(m, 0))
            )
          );
        }
        const savedLtmSettings = idbValues[PERSIST_KEYS.LTM_SETTINGS];
        if (savedLtmSettings && typeof savedLtmSettings === 'object') {
          setLtmSettings((prev) => ({
            ...prev,
            ...(savedLtmSettings as Partial<LtmSettings>),
          }));
        }
        const savedUiSel = idbValues[PERSIST_KEYS.UI_SELECTION] as
          | { activeWorldviewId?: string; activeGroupId?: string }
          | undefined;
        if (savedUiSel) {
          if (typeof savedUiSel.activeWorldviewId === 'string') {
            setActiveWorldviewId(savedUiSel.activeWorldviewId);
          }
          if (typeof savedUiSel.activeGroupId === 'string') {
            setActiveGroupId(savedUiSel.activeGroupId);
          }
        }
        if (Array.isArray(idbCartridges)) {
          setCartridges(idbCartridges);
        }
      } finally {
        if (active) setStorageHydrated(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Dismiss inline HTML boot splash once IndexedDB hydration completes (or after a short safety timeout)
  useEffect(() => {
    const dismissSplash = () => {
      const splash = document.getElementById('kora-boot-splash');
      if (!splash || splash.dataset.dismissing === '1') return;
      splash.dataset.dismissing = '1';
      splash.classList.add('kora-splash-out');
      window.setTimeout(() => {
        splash.remove();
      }, 360);
    };

    if (storageHydrated) {
      const elapsed = typeof performance !== 'undefined' ? performance.now() : 400;
      const minHoldMs = Math.max(0, 380 - elapsed);
      const timer = window.setTimeout(dismissSplash, minHoldMs);
      return () => window.clearTimeout(timer);
    }

    const fallbackTimer = window.setTimeout(dismissSplash, 2200);
    return () => window.clearTimeout(fallbackTimer);
  }, [storageHydrated]);

  // Load saved tokens from on-device vault after storage hydration settles
  useEffect(() => {
    if (!storageHydrated) return;
    let active = true;
    (async () => {
      const stored = await loadTokensFromDevice();
      if (active && stored) {
        setSettings((prev) => {
          const restoredPcToken = prev.pcServerAccessToken || stored.pcServerAccessToken || '';
          if (!prev.rememberTokens) {
            return restoredPcToken === prev.pcServerAccessToken
              ? prev
              : { ...prev, pcServerAccessToken: restoredPcToken };
          }
          return {
            ...prev,
            pcServerAccessToken: restoredPcToken,
            llmAccessToken: prev.llmAccessToken || stored.llmAccessToken || '',
            providerApiKeys: {
              ...stored.providerApiKeys,
              ...(Object.fromEntries(
                Object.entries(prev.providerApiKeys || {}).filter(([, v]) => Boolean(v?.trim()))
              )),
            },
            sdAccessToken: prev.sdAccessToken || stored.sdAccessToken || '',
            imageAccessToken: prev.imageAccessToken || stored.imageAccessToken || '',
            novelAiAccessToken: prev.novelAiAccessToken || stored.novelAiAccessToken || '',
            forgeAccessToken: prev.forgeAccessToken || stored.forgeAccessToken || '',
            comfyAccessToken: prev.comfyAccessToken || stored.comfyAccessToken || '',
            customImageAccessToken:
              prev.customImageAccessToken || stored.customImageAccessToken || '',
            hfToken: prev.hfToken || stored.hfToken || '',
            civitaiToken: prev.civitaiToken || stored.civitaiToken || '',
            voiceRouting:
              prev.voiceRouting && !prev.voiceRouting.elevenLabsApiKey && stored.elevenLabsApiKey
                ? { ...prev.voiceRouting, elevenLabsApiKey: stored.elevenLabsApiKey }
                : prev.voiceRouting,
            embeddingRouting:
              prev.embeddingRouting && !prev.embeddingRouting.customApiKey && stored.embeddingCustomApiKey
                ? { ...prev.embeddingRouting, customApiKey: stored.embeddingCustomApiKey }
                : prev.embeddingRouting,
            sdStudio:
              prev.sdStudio && stored.sdStudioModelApiKeys
                ? {
                    ...prev.sdStudio,
                    models: (prev.sdStudio.models || []).map((m) =>
                      !m.apiKey && stored.sdStudioModelApiKeys?.[m.id]
                        ? { ...m, apiKey: stored.sdStudioModelApiKeys[m.id] }
                        : m
                    ),
                  }
                : prev.sdStudio,
          };
        });
      }
      if (active) setVaultReady(true);
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageHydrated]);

  const pendingTokenSaveRef = useRef<StoredTokens | null>(null);
  const pendingTokenTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return registerGlobalFlushHook(() => {
      if (pendingTokenTimerRef.current !== null) {
        window.clearTimeout(pendingTokenTimerRef.current);
        pendingTokenTimerRef.current = null;
      }
      const pending = pendingTokenSaveRef.current;
      if (pending) {
        pendingTokenSaveRef.current = null;
        void saveTokensToDevice(pending);
      }
    });
  }, []);

  const lastTrackedSecretValuesRef = useRef<Record<string, string>>({});

  // Persist or wipe tokens whenever they change (+ record per-key timestamps for Non-Empty LWW sync)
  useEffect(() => {
    if (!storageHydrated || !vaultReady) return;
    if (!settings.rememberTokens) {
      if (pendingTokenTimerRef.current !== null) {
        window.clearTimeout(pendingTokenTimerRef.current);
        pendingTokenTimerRef.current = null;
      }
      const pcOnlyToken = (settings.pcServerAccessToken || '').trim();
      if (pcOnlyToken) {
        const pcOnlyPayload: StoredTokens = {
          pcServerAccessToken: pcOnlyToken,
          llmAccessToken: '',
          forgeAccessToken: '',
          comfyAccessToken: '',
          hfToken: '',
          civitaiToken: '',
        };
        pendingTokenSaveRef.current = null;
        void saveTokensToDevice(pcOnlyPayload);
      } else {
        pendingTokenSaveRef.current = null;
        void clearTokensFromDevice();
      }
      return;
    }
    const sdModelApiKeys: Record<string, string> = {};
    for (const m of settings.sdStudio?.models || []) {
      if (m.id && m.apiKey?.trim()) sdModelApiKeys[m.id] = m.apiKey.trim();
    }
    const payload: StoredTokens = {
      pcServerAccessToken: settings.pcServerAccessToken || '',
      llmAccessToken: settings.llmAccessToken,
      providerApiKeys: settings.providerApiKeys || {},
      elevenLabsApiKey: settings.voiceRouting?.elevenLabsApiKey || '',
      embeddingCustomApiKey: settings.embeddingRouting?.customApiKey || '',
      sdStudioModelApiKeys: sdModelApiKeys,
      sdAccessToken: settings.sdAccessToken,
      imageAccessToken: settings.imageAccessToken,
      novelAiAccessToken: settings.novelAiAccessToken,
      forgeAccessToken: settings.forgeAccessToken,
      comfyAccessToken: settings.comfyAccessToken,
      customImageAccessToken: settings.customImageAccessToken,
      hfToken: settings.hfToken,
      civitaiToken: settings.civitaiToken,
    };
    const flatNow: Record<string, string> = {
      llmAccessToken: payload.llmAccessToken || '',
      elevenLabsApiKey: payload.elevenLabsApiKey || '',
      embeddingCustomApiKey: payload.embeddingCustomApiKey || '',
      sdAccessToken: payload.sdAccessToken || '',
      imageAccessToken: payload.imageAccessToken || '',
      novelAiAccessToken: payload.novelAiAccessToken || '',
      customImageAccessToken: payload.customImageAccessToken || '',
      forgeAccessToken: payload.forgeAccessToken || '',
      comfyAccessToken: payload.comfyAccessToken || '',
      hfToken: payload.hfToken || '',
      civitaiToken: payload.civitaiToken || '',
    };
    for (const [pk, pv] of Object.entries(payload.providerApiKeys || {})) {
      if (pk.trim()) flatNow[`provider:${pk.trim()}`] = pv || '';
    }
    for (const [mid, mv] of Object.entries(sdModelApiKeys)) {
      flatNow[`sdModel:${mid}`] = mv || '';
    }
    const prevVals = lastTrackedSecretValuesRef.current;
    const isInitialTrack = Object.keys(prevVals).length === 0;
    const tsMap = loadLocalSecretTimestamps();
    const clearedMap = loadLocalSecretClearedTimestamps();
    let tsChanged = false;
    let clearedChanged = false;
    const nowTs = Date.now();
    const trackedKeys = new Set([...Object.keys(prevVals), ...Object.keys(flatNow)]);
    for (const k of trackedKeys) {
      const trimmed = (flatNow[k] || '').trim();
      const prevTrimmed = (prevVals[k] || '').trim();
      if (isInitialTrack) {
        if (trimmed && !tsMap[k]) {
          tsMap[k] = SYNC_LEGACY_BASELINE_TS;
          tsChanged = true;
        }
      } else if (prevTrimmed !== trimmed) {
        tsMap[k] = nowTs;
        tsChanged = true;
        if (trimmed) {
          if (k in clearedMap) {
            delete clearedMap[k];
            clearedChanged = true;
          }
        } else if (prevTrimmed) {
          clearedMap[k] = nowTs;
          clearedChanged = true;
        }
      }
    }
    lastTrackedSecretValuesRef.current = flatNow;
    if (tsChanged) saveLocalSecretTimestamps(tsMap);
    if (clearedChanged) saveLocalSecretClearedTimestamps(clearedMap);

    pendingTokenSaveRef.current = payload;
    const timer = window.setTimeout(() => {
      pendingTokenTimerRef.current = null;
      pendingTokenSaveRef.current = null;
      void saveTokensToDevice(payload);
    }, 150);
    pendingTokenTimerRef.current = timer;
    return () => {
      if (pendingTokenTimerRef.current === timer) {
        window.clearTimeout(timer);
        pendingTokenTimerRef.current = null;
      }
    };
  }, [
    storageHydrated,
    vaultReady,
    settings.rememberTokens,
    settings.pcServerAccessToken,
    settings.llmAccessToken,
    settings.providerApiKeys,
    settings.voiceRouting?.elevenLabsApiKey,
    settings.embeddingRouting?.customApiKey,
    settings.sdStudio?.models,
    settings.sdAccessToken,
    settings.imageAccessToken,
    settings.novelAiAccessToken,
    settings.forgeAccessToken,
    settings.comfyAccessToken,
    settings.customImageAccessToken,
    settings.hfToken,
    settings.civitaiToken,
  ]);

  // Sync theme class & Arona/Plana aurora palette on <html>
  useEffect(() => {
    const palette = settings.themePalette === 'plana' ? 'plana' : 'arona';
    const applyTheme = () => {
      const effective = resolveEffectiveTheme(settings.theme);
      document.documentElement.classList.toggle('dark', effective === 'dark');
      document.documentElement.dataset.palette = palette;
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) {
        const themeColor =
          effective === 'dark'
            ? palette === 'plana'
              ? '#0d0a14'
              : '#0b0e17'
            : palette === 'plana'
              ? '#fdf4f8'
              : '#eff7fd';
        metaTheme.setAttribute('content', themeColor);
      }
    };
    applyTheme();
    if (settings.theme !== 'system' || typeof window === 'undefined' || !window.matchMedia) {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, [settings.theme, settings.themePalette]);

  // Sync app-wide UI language (KO default, plus EN / JA / ZH / FR) + RisuAI locale
  useEffect(() => {
    const lang = normalizeAppLanguage(settings.language);
    setAppLanguage(lang);
    applyDomI18nLanguage(lang);
    try {
      window.localStorage.setItem('kora_app_language', lang);
    } catch {
      // Ignore storage restriction
    }
    if (isNativeAndroidApp()) {
      void KoraOnDevice.setAppLocale({ language: lang }).catch(() => undefined);
    }
  }, [settings.language]);

  // On-demand CharX/PNG asset & expression portrait hydration: load heavy base64 assets ONLY for the active character
  // when inside Chat, Workshop, or Asset Studio, and release inactive characters' heavy media from RAM (kept safely in IDB).
  useEffect(() => {
    if (!storageHydrated || !activeCharId) return;
    const needsAssets =
      activeTab === 'chat' || activeTab === 'workshop' || activeTab === 'asset_studio';
    if (!needsAssets) {
      hydratedAssetCharIdRef.current = null;
      setCharacters((prev) => {
        if (!prev.some((c) => hasHeavyInlineMedia(c))) {
          return prev;
        }
        return prev.map((c) => {
          if (hasHeavyInlineMedia(c)) {
            // Release heavy RAM buffers cleanly without reverting custom characters to bundled defaults.
            return {
              ...c,
              assets: [],
              expressionImages: undefined,
            };
          }
          return c;
        });
      });
      return;
    }

    let active = true;
    if (hydratedAssetCharIdRef.current !== activeCharId) {
      hydratedAssetCharIdRef.current = null;
    }
    void loadSingleCharAssetsFromIdb(activeCharId).then((media) => {
      if (!active) return;
      hydratedAssetCharIdRef.current = activeCharId;
      setCharacters((prev) => {
        let changed = false;
        const next = prev.map((c) => {
          if (c.id === activeCharId) {
            const hasCustom = hasHeavyInlineMedia(c) || hasCustomStoredCharMedia(media);
            const bundled = hasCustom ? null : getBundledDefaultCharMedia(c.id);
            const resolved = resolveCharacterHydratedMedia(c, media, bundled);
            const mergedExprKeys = Object.keys(resolved.expressionImages || {}).length;
            if (mergedExprKeys > 0) {
              setExpressionCountsByChar((counts) =>
                counts[c.id] === mergedExprKeys ? counts : { ...counts, [c.id]: mergedExprKeys }
              );
            }
            if (resolved.changed) {
              changed = true;
              return {
                ...c,
                avatar: resolved.avatar,
                assets: resolved.assets,
                expressionImages: resolved.expressionImages,
                ...(resolved.deletedExpressionTombstones
                  ? { deletedExpressionTombstones: resolved.deletedExpressionTombstones }
                  : {}),
                ...(resolved.deletedAssetTombstones
                  ? { deletedAssetTombstones: resolved.deletedAssetTombstones }
                  : {}),
              };
            }
            return c;
          }
          if (hasHeavyInlineMedia(c)) {
            // Release inactive character's heavy inline media from RAM without reverting to bundled defaults.
            changed = true;
            return {
              ...c,
              assets: [],
              expressionImages: undefined,
            };
          }
          return c;
        });
        return changed ? next : prev;
      });
    });
    return () => {
      active = false;
    };
  }, [activeCharId, activeTab, storageHydrated]);

  // Register parent-side local endpoint coordinator for embedded RisuAI iframe
  const latestSettingsRef = useRef(settings);
  latestSettingsRef.current = settings;
  const latestModelsRef = useRef(models);
  latestModelsRef.current = models;

  useEffect(() => {
    window.__koraPrepareLocalEndpoint = (url: string) =>
      prepareLocalEndpointForExternalClient(
        url,
        latestSettingsRef.current
      );
    return () => {
      delete window.__koraPrepareLocalEndpoint;
    };
  }, []);

  // Memory Cleanup listener: release dormant RisuAI iframe & inactive character assets
  // on manual cleanup, OS low-memory trim, local engine unload, and pre-generation engine memory trim.
  const risuVisitedRef = useRef(risuVisited);
  risuVisitedRef.current = risuVisited;
  const pendingRisuCardImportRef = useRef(pendingRisuCardImport);
  pendingRisuCardImportRef.current = pendingRisuCardImport;

  useEffect(() => {
    const releaseDormantRisuSafely = (softEngineTrim: boolean) => {
      if (
        !risuVisitedRef.current ||
        activeTabRef.current === 'risu' ||
        pendingRisuCardImportRef.current !== null
      ) {
        return;
      }
      const iframe = document.querySelector('iframe[title="RisuAI"]') as HTMLIFrameElement | null;
      const win = iframe?.contentWindow as
        | (Window & { __koraFlushRisuDb?: () => Promise<unknown> | void })
        | null
        | undefined;

      // On soft engine trim (before local SD/LLM inference), preserve the dormant iframe
      // if the user left an unsent message draft typed in RisuAI's chat composer textarea.
      if (softEngineTrim && iframe) {
        try {
          const doc = iframe.contentDocument;
          if (doc) {
            const textareas = Array.from(doc.querySelectorAll('textarea'));
            const hasChatComposerDraft =
              textareas.length > 0 &&
              textareas.length <= 2 &&
              textareas.some((ta) => !ta.readOnly && !ta.disabled && ta.value.trim().length > 0);
            if (hasChatComposerDraft) {
              try {
                if (!isRisuRemoteDbPendingReload()) {
                  void win?.__koraFlushRisuDb?.();
                }
              } catch {
                // Ignore cross-frame timing errors
              }
              return;
            }
          }
        } catch {
          // Proceed with flush & release if document inspection fails
        }
      }

      let finalized = false;
      const finalizeUnmount = () => {
        if (finalized) return;
        finalized = true;
        if (activeTabRef.current !== 'risu' && pendingRisuCardImportRef.current === null) {
          setRisuVisited(false);
        }
      };

      try {
        if (!isRisuRemoteDbPendingReload() && win && typeof win.__koraFlushRisuDb === 'function') {
          const guardTimer = window.setTimeout(finalizeUnmount, 450);
          void Promise.resolve(win.__koraFlushRisuDb()).finally(() => {
            window.clearTimeout(guardTimer);
            finalizeUnmount();
          });
          return;
        }
      } catch {
        // Fall through to immediate unmount
      }
      finalizeUnmount();
    };

    const onCleanup = (ev: Event) => {
      releaseDormantRisuSafely(ev.type === 'kora:engine-memory-trim');

      // Prune dormant heavy tabs from keep-alive tabStack, keeping only 'home' and the active tab.
      const curActiveTab: AppTab =
        activeTabRef.current === 'models' ? 'settings' : activeTabRef.current;
      const trimmedTabStack: AppTab[] =
        curActiveTab === 'home' ? ['home'] : ['home', curActiveTab];
      const prevTabStack = tabStackRef.current;
      const tabStackChanged =
        prevTabStack.length !== trimmedTabStack.length ||
        prevTabStack.some((t, idx) => t !== trimmedTabStack[idx]);
      if (tabStackChanged) {
        tabStackRef.current = trimmedTabStack;
        setTabStack(trimmedTabStack);
      }

      // Notify mounted mini-app iframes to release cached Blob ObjectURLs on memory cleanup.
      if (ev.type === 'kora:memory-cleanup') {
        try {
          const iframes = document.querySelectorAll('iframe');
          iframes.forEach((frame) => {
            try {
              frame.contentWindow?.postMessage(
                { __ronaEvent: true, kind: 'memory_cleanup' },
                '*'
              );
            } catch {
              // Ignore cross-origin or detached iframe errors
            }
          });
        } catch {
          // Ignore DOM query errors
        }
      }

      setCharacters((prev) => {
        const keepId =
          activeTab === 'chat' || activeTab === 'workshop' || activeTab === 'asset_studio'
            ? activeCharId
            : '';
        if (!keepId) hydratedAssetCharIdRef.current = null;
        return prev.some(
          (c) =>
            c.id !== keepId &&
            (c.assets.length > 0 ||
              (c.expressionImages && Object.keys(c.expressionImages).length > 0))
        )
          ? prev.map((c) =>
              c.id !== keepId &&
              (c.assets.length > 0 ||
                (c.expressionImages && Object.keys(c.expressionImages).length > 0))
                ? { ...c, assets: [], expressionImages: undefined }
                : c
            )
          : prev;
      });
    };
    window.addEventListener('kora:memory-cleanup', onCleanup);
    window.addEventListener('kora:engine-unloaded', onCleanup);
    window.addEventListener('kora:engine-memory-trim', onCleanup);
    return () => {
      window.removeEventListener('kora:memory-cleanup', onCleanup);
      window.removeEventListener('kora:engine-unloaded', onCleanup);
      window.removeEventListener('kora:engine-memory-trim', onCleanup);
    };
  }, [activeTab, activeCharId]);

  const pendingCoreMirrorRef = useRef<{
    characters: CharacterCard[];
    sessionsByChar: Record<string, ChatSession[]>;
    fullPayload: Record<string, unknown>;
  } | null>(null);
  const coreMirrorTimerRef = useRef<number | null>(null);

  const flushCoreLocalMirror = useCallback(() => {
    if (coreMirrorTimerRef.current !== null) {
      window.clearTimeout(coreMirrorTimerRef.current);
      coreMirrorTimerRef.current = null;
    }
    const snap = pendingCoreMirrorRef.current;
    if (!snap) return;
    pendingCoreMirrorRef.current = null;
    try {
      let totalCoreMessages = 0;
      for (const sessions of Object.values(snap.sessionsByChar)) {
        for (const s of sessions) totalCoreMessages += s.messages?.length || 0;
      }
      if (snap.characters.length > 40 || totalCoreMessages > 300) {
        return;
      }
      const compactCharacters = snap.characters.map((c) => ({
        ...c,
        avatar: c.avatar.length > 220_000 ? '' : c.avatar,
        expressionImages: undefined,
        comfyWorkflowJson:
          c.comfyWorkflowJson && c.comfyWorkflowJson.length > 120_000
            ? undefined
            : c.comfyWorkflowJson,
        assets: c.assets
          .filter((a) => !a.dataUrl.startsWith('blob:') && a.dataUrl.length <= 50_000)
          .slice(0, 20),
      }));
      const compactSessionsByChar: Record<string, ChatSession[]> = {};
      for (const [charId, sessions] of Object.entries(snap.sessionsByChar)) {
        compactSessionsByChar[charId] = sessions.map((s) => ({
          ...s,
          messages: s.messages.map((m) =>
            m.attachedImage && m.attachedImage.length > 50_000
              ? { ...m, attachedImage: undefined }
              : m
          ),
        }));
      }
      writeBoundedLocalStorageMirror(STORAGE_KEY, {
        ...snap.fullPayload,
        characters: compactCharacters,
        sessionsByChar: compactSessionsByChar,
      });
    } catch {
      // IndexedDB safely holds the full unlimited dataset regardless of localStorage size
    }
  }, []);

  useEffect(() => {
    return registerGlobalFlushHook(flushCoreLocalMirror);
  }, [flushCoreLocalMirror]);

  const lastMirroredSettingsRef = useRef<EngineSettings | null>(null);

  // Auto-save FULL unstripped App Data to unlimited IndexedDB + debounced fast-boot localStorage mirror
  useEffect(() => {
    if (!storageHydrated) return;
    const sanitizedSettings: EngineSettings = stripSensitiveTokensFromSettings(settings);
    let savedAt = lastSettingsSavedAtRef.current;
    if (lastMirroredSettingsRef.current !== settings) {
      lastMirroredSettingsRef.current = settings;
      savedAt = saveFastSettingsMirror(sanitizedSettings);
      lastSettingsSavedAtRef.current = savedAt;
    }

    // 1. Primary unlimited persistence in IndexedDB (character media assets & expression portraits live in
    //    kora_studio_assets_v1 to avoid duplicating 100MB+ base64 arrays in STUDIO_CORE & keeping boot RAM lightweight)
    const lightCharacters = characters.map((c) =>
      c.assets.length > 0 || (c.expressionImages && Object.keys(c.expressionImages).length > 0)
        ? { ...c, assets: [], expressionImages: undefined }
        : c
    );
    const fullPayload = {
      characters: lightCharacters,
      activeCharId,
      presets,
      activePresetId,
      personas,
      activePersonaId,
      sessionsByChar,
      activeSessionByChar,
      models,
      settings: sanitizedSettings,
      settingsSavedAt: savedAt,
    };
    // Debounce full STUDIO_CORE disk serialization (1.2s) to eliminate rapid disk churn while remaining
    // 100% lossless via visibilitychange/pagehide/MainActivity.onPause flush hooks.
    schedulePersistedWrite(PERSIST_KEYS.STUDIO_CORE, fullPayload, 1200);

    // 2. Debounced lightweight localStorage mirror for instant first-paint sync (flushed immediately on lifecycle pause/unload)
    pendingCoreMirrorRef.current = { characters, sessionsByChar, fullPayload };
    if (coreMirrorTimerRef.current !== null) {
      window.clearTimeout(coreMirrorTimerRef.current);
      coreMirrorTimerRef.current = null;
    }
    if (immediatePersistFlushRef.current) {
      immediatePersistFlushRef.current = false;
      flushCoreLocalMirror();
      flushAllPendingPersistedWrites();
      return;
    }
    coreMirrorTimerRef.current = window.setTimeout(() => {
      coreMirrorTimerRef.current = null;
      flushCoreLocalMirror();
    }, 1500);
    return () => {
      if (coreMirrorTimerRef.current !== null) {
        window.clearTimeout(coreMirrorTimerRef.current);
        coreMirrorTimerRef.current = null;
      }
    };
  }, [
    storageHydrated,
    characters,
    activeCharId,
    presets,
    activePresetId,
    personas,
    activePersonaId,
    sessionsByChar,
    activeSessionByChar,
    models,
    settings,
    flushCoreLocalMirror,
  ]);

  // RONA Sync 양방향 실시간 동기화 연결 (PC 로컬 허브 <-> 모바일)
  const syncSnapshotRef = useRef({
    characters,
    personas,
    activePersonaId,
    userPersonaName: settings.userPersonaName,
    groupWorldviews,
    sessionsByChar,
    groupSessions,
    ltmMemories,
    presets,
    risuModules,
    hypaPresets: ltmSettings.hypaPresets,
    activeHypaPresetId: ltmSettings.activeHypaPresetId,
    imgPromptPrefixPresets: settings.imgPromptPrefixPresets,
    imgPromptPrefix: settings.imgPromptPrefix,
    showSensitiveContent: Boolean(settings.showSensitiveContent),
    sdPerModelSettings: settings.sdStudio?.sdPerModelSettings,
  });
  syncSnapshotRef.current = {
    characters,
    personas,
    activePersonaId,
    userPersonaName: settings.userPersonaName,
    groupWorldviews,
    sessionsByChar,
    groupSessions,
    ltmMemories,
    presets,
    risuModules,
    hypaPresets: ltmSettings.hypaPresets,
    activeHypaPresetId: ltmSettings.activeHypaPresetId,
    imgPromptPrefixPresets: settings.imgPromptPrefixPresets,
    imgPromptPrefix: settings.imgPromptPrefix,
    showSensitiveContent: Boolean(settings.showSensitiveContent),
    sdPerModelSettings: settings.sdStudio?.sdPerModelSettings,
  };

  const syncAutoPushPrimedRef = useRef(false);
  const vaultReadyRef = useRef(vaultReady);
  vaultReadyRef.current = vaultReady;

  useEffect(() => {
    if (!storageHydrated) return;
    const fullEnabled = isPcServerFeatureEnabled(settings);
    const syncEnabled = isPcServerSyncEnabled(settings);
    if (isNativeAndroidApp()) {
      void setServerIntegrationEnabled(fullEnabled).catch(() => undefined);
    }
    if (!syncEnabled) {
      stopRonaSyncRuntime();
    }
  }, [storageHydrated, settings.pcServerEnabled, settings.pcServerSyncOnly]);

  useEffect(() => {
    const syncEnabled = isPcServerSyncEnabled(settings);
    if (!storageHydrated || !vaultReady || !settings.pcServerBaseUrl || !syncEnabled) {
      if (storageHydrated && !syncEnabled) {
        stopRonaSyncRuntime();
      }
      return;
    }
    const unsubAgentHub = subscribeAgentHub(() => {
      if (!isEchoSuppressed()) {
        scheduleAutoSyncPush();
      }
    });
    const onCompanionStorageChanged = () => {
      if (!isEchoSuppressed()) {
        scheduleAutoSyncPush();
      }
    };
    window.addEventListener('kora:companion-storage-changed', onCompanionStorageChanged);
    let cancelledHeal = false;
    void healLocalBrokenCharacterBlobs(
      latestSettingsRef.current,
      syncSnapshotRef.current.characters
    )
      .then((healRes) => {
        if (cancelledHeal || !healRes.updated) return;
        const healedById = new Map(healRes.characters.map((c) => [c.id, c]));
        beginEchoSuppression();
        try {
          setCharacters((prev) =>
            prev.map((c) => {
              const healed = healedById.get(c.id);
              if (!healed) return c;
              const nextAvatar = pickPreferredAvatarSrc(c.avatar, healed.avatar);
              const nextAssets =
                c.assets && c.assets.length > 0 ? c.assets : healed.assets;
              const nextExpr =
                c.expressionImages && Object.keys(c.expressionImages).length > 0
                  ? c.expressionImages
                  : healed.expressionImages;
              return {
                ...c,
                avatar: nextAvatar,
                assets: nextAssets,
                ...(nextExpr && Object.keys(nextExpr).length > 0
                  ? { expressionImages: nextExpr }
                  : {}),
              };
            })
          );
        } finally {
          endEchoSuppression();
        }
      })
      .catch(() => undefined);

    const detachSync = attachRonaSyncHost({
      getSettings: () => latestSettingsRef.current,
      getSnapshot: () => ({
        ...syncSnapshotRef.current,
        userProfileUpdatedAt: loadUserProfileUpdatedAt(),
        activeHypaPresetUpdatedAt: loadActiveHypaPresetUpdatedAt(),
        imgPromptPrefixUpdatedAt: loadImgPrefixPresetsUpdatedAt(),
        displayPrefsUpdatedAt: loadDisplayPrefsUpdatedAt(),
        customAgents: loadCustomAgents(),
        customSkills: loadCustomSkills(),
        activeChatAgentId: loadActiveChatAgentId(),
        activeWorkshopAgentId: loadActiveWorkshopAgentId(),
        agentBindingsUpdatedAt: loadAgentBindingsUpdatedAt(),
        ...(vaultReadyRef.current
          ? {
              apiSecrets: collectApiSecretsFromSettings(
                latestSettingsRef.current,
                loadLocalSecretTimestamps(),
                loadLocalSecretClearedTimestamps()
              ),
            }
          : {}),
      }),
      onApplyPulled: (patch) => {
        if (patch.characters) {
          const pulledChars = patch.characters;
          void loadAllCharAssetsFromIdb()
            .catch(() => ({} as Awaited<ReturnType<typeof loadAllCharAssetsFromIdb>>))
            .then((existingIdbMap) => {
              const protectedCustomIds = new Set<string>();
              const mergedCards = pulledChars.map((card) => {
                const stored = existingIdbMap[card.id];
                const storedHasCustom = hasCustomStoredCharMedia(stored);
                const cardHasCustom = hasCustomStoredCharMedia(card);
                if (storedHasCustom || cardHasCustom) {
                  protectedCustomIds.add(card.id);
                }
                const resolvedAvatar = pickPreferredAvatarSrc(card.avatar, stored?.avatar);
                const finalAvatar =
                  resolvedAvatar ||
                  pickFallbackAvatarFromCharacterMedia(
                    stored?.assets?.length ? stored.assets : card.assets,
                    stored?.expressionImages && Object.keys(stored.expressionImages).length > 0
                      ? stored.expressionImages
                      : card.expressionImages
                  );
                if (!stored || !storedHasCustom) {
                  return finalAvatar === (card.avatar || '')
                    ? card
                    : { ...card, avatar: finalAvatar };
                }
                const mergedExprTombs = mergeDeletionTombstones(
                  stored.deletedExpressionTombstones,
                  card.deletedExpressionTombstones
                );
                const mergedAssetTombs = mergeDeletionTombstones(
                  stored.deletedAssetTombstones,
                  card.deletedAssetTombstones
                );
                const mergedExpr = mergeExpressionImageMaps(
                  stored.expressionImages,
                  cardHasCustom ? card.expressionImages : undefined,
                  mergedExprTombs
                );
                const mergedAssets = mergeCharAssetsWithTombstones(
                  stored.assets,
                  cardHasCustom ? card.assets : undefined,
                  mergedAssetTombs
                );
                return {
                  ...card,
                  avatar: finalAvatar,
                  assets: mergedAssets,
                  expressionImages: Object.keys(mergedExpr).length > 0 ? mergedExpr : undefined,
                  ...(Object.keys(mergedExprTombs).length > 0
                    ? { deletedExpressionTombstones: mergedExprTombs }
                    : {}),
                  ...(Object.keys(mergedAssetTombs).length > 0
                    ? { deletedAssetTombstones: mergedAssetTombs }
                    : {}),
                };
              });
              const migratedPulled = migrateLegacyCharacterDefaults(mergedCards, protectedCustomIds);
              setCharacters(migratedPulled);
              for (const card of migratedPulled) {
                const exprCount = Object.keys(card.expressionImages || {}).length;
                setExpressionCountsByChar((prev) =>
                  prev[card.id] === exprCount ? prev : { ...prev, [card.id]: exprCount }
                );
                const safeAvatar = isValidAvatarSrc(card.avatar) ? card.avatar.trim() : '';
                const hasAnyMedia =
                  (Array.isArray(card.assets) && card.assets.length > 0) ||
                  Boolean(safeAvatar) ||
                  exprCount > 0 ||
                  Object.keys(card.deletedExpressionTombstones || {}).length > 0 ||
                  Object.keys(card.deletedAssetTombstones || {}).length > 0;
                if (hasAnyMedia) {
                  void saveCharAssetsToIdb(
                    card.id,
                    Array.isArray(card.assets) ? card.assets : [],
                    safeAvatar,
                    card.expressionImages,
                    {
                      deletedExpressionTombstones: card.deletedExpressionTombstones,
                      deletedAssetTombstones: card.deletedAssetTombstones,
                    }
                  );
                }
              }
            });
          setActiveCharId((prevId) =>
            pulledChars.some((c) => c.id === prevId) ? prevId : pulledChars[0]?.id || ''
          );
        }
        if (patch.personas) {
          setPersonas(patch.personas);
          if (patch.activePersonaId && patch.personas.some((p) => p.id === patch.activePersonaId)) {
            setActivePersonaId(patch.activePersonaId);
          } else if (patch.personas.length > 0) {
            setActivePersonaId((prevId) =>
              patch.personas!.some((p) => p.id === prevId) ? prevId : patch.personas![0].id
            );
          }
        } else if (patch.activePersonaId) {
          setActivePersonaId(patch.activePersonaId);
        }
        if (typeof patch.userPersonaName === 'string' && patch.userPersonaName.trim()) {
          const syncedUserName = patch.userPersonaName.trim();
          setSettings((prev) =>
            prev.userPersonaName === syncedUserName
              ? prev
              : { ...prev, userPersonaName: syncedUserName }
          );
        }
        if (patch.groupWorldviews) {
          setGroupWorldviews(patch.groupWorldviews);
          schedulePersistedWrite(PERSIST_KEYS.GROUP_WORLDVIEWS, patch.groupWorldviews);
        }
        if (patch.sessionsByChar) {
          const cleaned: Record<string, ChatSession[]> = {};
          for (const [cid, list] of Object.entries(patch.sessionsByChar)) {
            cleaned[cid] = (list || []).map((s) => ({
              ...s,
              messages: migrateLegacyAriaGreetingMessages(
                cid,
                dedupeGreetingMessages(s.messages || [])
              ),
            }));
          }
          setSessionsByChar(cleaned);
          setActiveSessionByChar((prev) => {
            const next = { ...prev };
            for (const [cid, list] of Object.entries(cleaned)) {
              if (list.length > 0 && (!next[cid] || !list.some((s) => s.id === next[cid]))) {
                next[cid] = list[0].id;
              }
            }
            return next;
          });
        }
        if (patch.groupSessions) {
          const cleanedGroups = patch.groupSessions.map((g) => ({
            ...g,
            messages: dedupeGreetingMessages(
              (g.messages || []) as unknown as ChatMessage[]
            ) as unknown as GroupChatSession['messages'],
          }));
          setGroupSessions(cleanedGroups);
          schedulePersistedWrite(PERSIST_KEYS.GROUP_SESSIONS, cleanedGroups);
        }
        if (patch.ltmMemories) {
          setLtmMemories(patch.ltmMemories);
          schedulePersistedWrite(PERSIST_KEYS.LTM_MEMORIES, patch.ltmMemories);
        }
        if (patch.presets) {
          setPresets(patch.presets);
        }
        if (patch.risuModules) {
          setRisuModules(patch.risuModules);
          void saveRisuModulesToStorage(patch.risuModules);
        }
        if (patch.hypaPresets || patch.activeHypaPresetId) {
          setLtmSettings((prev) => ({
            ...prev,
            ...(patch.hypaPresets ? { hypaPresets: patch.hypaPresets } : {}),
            ...(patch.activeHypaPresetId ? { activeHypaPresetId: patch.activeHypaPresetId } : {}),
          }));
        }
        if (
          patch.imgPromptPrefixPresets !== undefined ||
          patch.imgPromptPrefix !== undefined ||
          patch.showSensitiveContent !== undefined ||
          patch.sdPerModelSettings !== undefined
        ) {
          setSettings((prev) => {
            let nextSdStudio = prev.sdStudio;
            if (patch.sdPerModelSettings && nextSdStudio) {
              const mergedPerModel = { ...nextSdStudio.sdPerModelSettings };
              for (const [k, incoming] of Object.entries(patch.sdPerModelSettings)) {
                const cur = mergedPerModel[k];
                const curTs = cur ? readEntityTimestampMs(cur, 0) : 0;
                const inTs = incoming ? readEntityTimestampMs(incoming, 0) : 0;
                if (cur && curTs > inTs) continue;
                mergedPerModel[k] = incoming;
              }
              nextSdStudio = {
                ...nextSdStudio,
                sdPerModelSettings: mergedPerModel,
              };
            }
            return {
              ...prev,
              ...(patch.imgPromptPrefixPresets !== undefined
                ? { imgPromptPrefixPresets: patch.imgPromptPrefixPresets }
                : {}),
              ...(patch.imgPromptPrefix !== undefined
                ? { imgPromptPrefix: patch.imgPromptPrefix }
                : {}),
              ...(patch.showSensitiveContent !== undefined
                ? { showSensitiveContent: patch.showSensitiveContent }
                : {}),
              ...(nextSdStudio !== prev.sdStudio ? { sdStudio: nextSdStudio } : {}),
            };
          });
        }
        if (patch.apiSecrets) {
          const curTs = loadLocalSecretTimestamps();
          const curCleared = loadLocalSecretClearedTimestamps();
          const curEntries = collectApiSecretsFromSettings(
            latestSettingsRef.current,
            curTs,
            curCleared
          );
          const mergedEntries = mergeSecretsEntriesNonEmptyLww(curEntries, patch.apiSecrets);
          const nextTs: Record<string, number> = { ...curTs };
          const nextCleared: Record<string, number> = { ...curCleared };
          for (const [k, e] of Object.entries(mergedEntries)) {
            if (e?.updatedAt) nextTs[k] = Math.max(nextTs[k] || 0, e.updatedAt);
            if (e?.value?.trim()) {
              delete nextCleared[k];
            } else if (e?.clearedAt && e.clearedAt > 0) {
              nextCleared[k] = Math.max(nextCleared[k] || 0, e.clearedAt);
            }
          }
          saveLocalSecretTimestamps(nextTs);
          saveLocalSecretClearedTimestamps(nextCleared);
          setSettings((prev) => {
            const next = applyApiSecretsToSettings(prev, mergedEntries);
            const sdModelApiKeys: Record<string, string> = {};
            for (const m of next.sdStudio?.models || []) {
              if (m.id && m.apiKey?.trim()) sdModelApiKeys[m.id] = m.apiKey.trim();
            }
            const nextTracked: Record<string, string> = {
              llmAccessToken: next.llmAccessToken || '',
              elevenLabsApiKey: next.voiceRouting?.elevenLabsApiKey || '',
              embeddingCustomApiKey: next.embeddingRouting?.customApiKey || '',
              sdAccessToken: next.sdAccessToken || '',
              imageAccessToken: next.imageAccessToken || '',
              novelAiAccessToken: next.novelAiAccessToken || '',
              customImageAccessToken: next.customImageAccessToken || '',
              forgeAccessToken: next.forgeAccessToken || '',
              comfyAccessToken: next.comfyAccessToken || '',
              hfToken: next.hfToken || '',
              civitaiToken: next.civitaiToken || '',
            };
            for (const [pk, pv] of Object.entries(next.providerApiKeys || {})) {
              if (pk.trim()) nextTracked[`provider:${pk.trim()}`] = pv || '';
            }
            for (const [mid, mv] of Object.entries(sdModelApiKeys)) {
              nextTracked[`sdModel:${mid}`] = mv || '';
            }
            lastTrackedSecretValuesRef.current = nextTracked;
            if (next.rememberTokens) {
              void saveTokensToDevice({
                pcServerAccessToken: next.pcServerAccessToken || '',
                llmAccessToken: next.llmAccessToken,
                providerApiKeys: next.providerApiKeys || {},
                elevenLabsApiKey: next.voiceRouting?.elevenLabsApiKey || '',
                embeddingCustomApiKey: next.embeddingRouting?.customApiKey || '',
                sdStudioModelApiKeys: sdModelApiKeys,
                sdAccessToken: next.sdAccessToken,
                imageAccessToken: next.imageAccessToken,
                novelAiAccessToken: next.novelAiAccessToken,
                forgeAccessToken: next.forgeAccessToken,
                comfyAccessToken: next.comfyAccessToken,
                customImageAccessToken: next.customImageAccessToken,
                hfToken: next.hfToken,
                civitaiToken: next.civitaiToken,
              });
            }
            return next;
          });
        }
        if (patch.customAgents) {
          saveCustomAgents(patch.customAgents, { silent: true });
        }
        if (patch.customSkills) {
          saveCustomSkills(patch.customSkills, { silent: true });
        }
        if (typeof patch.activeChatAgentId === 'string') {
          saveActiveChatAgentId(patch.activeChatAgentId, { silent: true });
        }
        if (typeof patch.activeWorkshopAgentId === 'string') {
          saveActiveWorkshopAgentId(patch.activeWorkshopAgentId, { silent: true });
        }
        window.setTimeout(() => {
          flushAllPendingPersistedWrites();
        }, 180);
      },
    });
    return () => {
      cancelledHeal = true;
      unsubAgentHub();
      window.removeEventListener('kora:companion-storage-changed', onCompanionStorageChanged);
      detachSync();
    };
  }, [
    storageHydrated,
    vaultReady,
    settings.pcServerEnabled,
    settings.pcServerSyncOnly,
    settings.pcServerBaseUrl,
    settings.pcServerAccessToken,
  ]);

  useEffect(() => {
    if (!storageHydrated || !settings.pcServerBaseUrl || !isPcServerSyncEnabled(settings)) return;
    // 초기 앱 기동/하이드레이션 완료 시점의 첫 실행은 자동 Push를 건너뛰고 실제 사용자 수정만 디바운스 전송합니다.
    if (!syncAutoPushPrimedRef.current) {
      syncAutoPushPrimedRef.current = true;
      return;
    }
    if (isEchoSuppressed()) return;
    scheduleAutoSyncPush();
  }, [
    storageHydrated,
    vaultReady,
    settings.pcServerEnabled,
    settings.pcServerSyncOnly,
    settings.pcServerBaseUrl,
    characters,
    personas,
    activePersonaId,
    settings.userPersonaName,
    groupWorldviews,
    sessionsByChar,
    groupSessions,
    ltmMemories,
    presets,
    risuModules,
    ltmSettings.hypaPresets,
    ltmSettings.activeHypaPresetId,
    settings.llmAccessToken,
    settings.providerApiKeys,
    settings.voiceRouting?.elevenLabsApiKey,
    settings.embeddingRouting?.customApiKey,
    settings.sdStudio?.sdPerModelSettings,
    settings.hfToken,
    settings.civitaiToken,
  ]);

  const handleChangeWallpaper = useCallback((dataUrl: string, dim?: number) => {
    setWallpaper((prev) => {
      const next = {
        dataUrl,
        dim: typeof dim === 'number' ? dim : prev.dim,
      };
      schedulePersistedWrite(PERSIST_KEYS.WALLPAPER, next);
      return next;
    });
  }, []);

  const handleChangeCustomFont = useCallback((name: string, dataUrl: string) => {
    const next = { name, dataUrl };
    setCustomFont(next);
    schedulePersistedWrite(PERSIST_KEYS.CUSTOM_FONT, next);
  }, []);

  useEffect(() => {
    const glassOn = settings.liquidGlassEnabled !== false;
    const motionOn = settings.smoothMotionEnabled !== false;
    document.documentElement.dataset.glassMode = settings.uiGlassOpacity || 'crystal';
    document.documentElement.dataset.liquidGlass = glassOn ? 'on' : 'off';
    document.documentElement.dataset.smoothMotion = motionOn ? 'on' : 'off';
    document.documentElement.dataset.liquidRefract = glassOn
      ? detectLiquidGlassRefractionSupport()
      : 'css';
    applyHomeTileOpacityCssVars(settings.homeTileOpacity);
  }, [
    settings.uiGlassOpacity,
    settings.homeTileOpacity,
    settings.liquidGlassEnabled,
    settings.smoothMotionEnabled,
  ]);

  const brandHaloRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (activeTab !== 'home' || !brandHaloRef.current) return;
    if (!shouldRunSmoothMotion(settings.smoothMotionEnabled)) return;
    const anim = animate(brandHaloRef.current, {
      scale: [1, 1.06],
      opacity: [0.85, 1],
      duration: 2400,
      alternate: true,
      loop: true,
      ease: 'inOutSine',
    });
    return () => stopAnime(anim);
  }, [activeTab, settings.smoothMotionEnabled]);

  const updateSettings = useCallback((rawPatch: Partial<EngineSettings>) => {
    // Server 모드(PC 서버)는 core 값('api' / 'custom_api') + 플래그로 표현하므로 패치를 한 곳에서 정규화합니다.
    let patch = normalizePcServerSettingsPatch(rawPatch);
    if (patch.desktopLlmTarget === 'mobile_node') {
      patch = { ...patch, desktopLlmTarget: 'pc_cuda' };
    }
    if (patch.desktopImageTarget === 'mobile_node') {
      patch = { ...patch, desktopImageTarget: 'pc_cuda' };
    }
    if (
      rawPatch.activeLlmRuntime === 'api' &&
      rawPatch.pcServerLlmActive !== true &&
      rawPatch.desktopLlmTarget !== 'pc_cuda'
    ) {
      reconcileActiveAgentsForExternalApiSelection();
    }
    if (patch.homeTileOpacity !== undefined) {
      const clampedTileOpacity = savePersistedHomeTileOpacity(patch.homeTileOpacity);
      patch.homeTileOpacity = clampedTileOpacity;
      applyHomeTileOpacityCssVars(clampedTileOpacity);
    }
    const prev = latestSettingsRef.current;
    if (patch.pcServerEnabled === true && patch.pcServerSyncOnly === undefined) {
      patch = { ...patch, pcServerSyncOnly: false };
    }
    if (patch.pcServerEnabled === false) {
      const fallbackPatch = resolveOfflineFallbackLlmSettings(
        { ...prev, ...patch },
        latestModelsRef.current
      );
      if (Object.keys(fallbackPatch).length > 0) {
        patch = { ...patch, ...fallbackPatch };
      }
    }
    if (
      typeof patch.userPersonaName === 'string' &&
      patch.userPersonaName !== prev.userPersonaName &&
      !isEchoSuppressed()
    ) {
      touchUserProfileUpdatedAt();
    }
    const prefixPresetsChanged =
      ('imgPromptPrefixPresets' in patch && patch.imgPromptPrefixPresets !== prev.imgPromptPrefixPresets) ||
      ('imgPromptPrefix' in patch && patch.imgPromptPrefix !== prev.imgPromptPrefix);
    if (prefixPresetsChanged && !isEchoSuppressed()) {
      touchImgPrefixPresetsUpdatedAt();
      scheduleAutoSyncPush();
    }
    if (
      'showSensitiveContent' in patch &&
      Boolean(patch.showSensitiveContent) !== Boolean(prev.showSensitiveContent) &&
      !isEchoSuppressed()
    ) {
      touchDisplayPrefsUpdatedAt();
      scheduleAutoSyncPush(true);
    }
    const next = { ...prev, ...patch };
    latestSettingsRef.current = next;
    settingsDirtySinceBootRef.current = true;
    lastSettingsSavedAtRef.current = saveFastSettingsMirror(next);
    const nextRuntime = patch.activeLlmRuntime ?? prev.activeLlmRuntime;
    const unloadEnabled =
      (patch.unloadLocalOnApiSwitch ?? prev.unloadLocalOnApiSwitch) !== false;
    if (prev.activeLlmRuntime !== nextRuntime && nextRuntime === 'api') {
      queueMicrotask(() => {
        handleRemoteApiSwitchMemoryCleanup(prev.activeLlmRuntime, 'api', unloadEnabled);
      });
    }
    setSettings((cur) => {
      const merged = { ...cur, ...patch };
      latestSettingsRef.current = merged;
      lastSettingsSavedAtRef.current = saveFastSettingsMirror(merged);
      return merged;
    });
    const isCriticalStudioPatch =
      'imageBackend' in patch ||
      'pcServerImageActive' in patch ||
      'pcServerLlmActive' in patch ||
      'pcServerBaseUrl' in patch ||
      'pcServerSdModelId' in patch ||
      'pcServerSdVaeId' in patch ||
      'pcServerSdClipLId' in patch ||
      'pcServerSdClipGId' in patch ||
      'pcServerSdT5xxlId' in patch ||
      'pcServerSdLlmEncoderId' in patch ||
      'pcServerSdUpscalerModel' in patch ||
      'sdStudio' in patch ||
      'activeLoras' in patch ||
      'showSensitiveContent' in patch;
    if (isCriticalStudioPatch) {
      window.setTimeout(() => {
        flushAllPendingPersistedWrites();
      }, 120);
    }
  }, []);

  const openModelHubWithContext = useCallback(
    (ctx?: ModelHubLaunchContext) => {
      setModelHubContext({
        tab: ctx?.tab || 'huggingface',
        ...ctx,
        nonce: Date.now(),
      });
      navigateToTab('model_hub');
    },
    [navigateToTab]
  );

  const openHubTokenSettingsInSettingsView = useCallback(() => {
    setSettingsInitialSection('ai_engine');
    setSettingsFocusHubTokens(true);
    navigateToTab('settings');
  }, [navigateToTab]);

  // Global Model Hub background completion & auto-registration binding (disabled when Model Hub mini-app is uninstalled)
  useEffect(() => {
    if (!modelHubInstalled) {
      setHubRegisteredToast(null);
      return;
    }
    let cancelled = false;
    let unbind: (() => void) | null = null;
    void import('./utils/modelHubDownloader')
      .then(({ bindModelHubStoreCallbacks }) => {
        if (cancelled) return;
        unbind = bindModelHubStoreCallbacks({
          getSettings: () => latestSettingsRef.current,
          getModels: () => latestModelsRef.current,
          onAddLocalModel: (newModel) => {
            setModels((prev) => {
              const exists = prev.some(
                (m) =>
                  (m.filePath &&
                    newModel.filePath &&
                    m.filePath.toLowerCase() === newModel.filePath.toLowerCase()) ||
                  m.fileName.toLowerCase() === newModel.fileName.toLowerCase()
              );
              return exists ? prev : [newModel, ...prev];
            });
          },
          onUpdateSettings: updateSettings,
          onRegisteredToast: (ev) => {
            triggerSuccessHaptic(14);
            setHubRegisteredToast(ev);
            if (hubToastTimerRef.current !== null) {
              window.clearTimeout(hubToastTimerRef.current);
            }
            hubToastTimerRef.current = window.setTimeout(() => {
              hubToastTimerRef.current = null;
              setHubRegisteredToast(null);
            }, 7000);
          },
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      unbind?.();
    };
  }, [modelHubInstalled, updateSettings]);

  // Global PC Server Warning Toast binding (always active for server settings)
  useEffect(() => {
    const onPcServerWarning = (event: Event) => {
      const detail = (event as CustomEvent<PcServerWarningEventDetail>).detail;
      if (detail && detail.message) {
        setPcWarningToast(detail);
        schedulePcWarningDismiss();
      }
    };
    window.addEventListener(PC_SERVER_WARNING_EVENT, onPcServerWarning);
    return () => {
      window.removeEventListener(PC_SERVER_WARNING_EVENT, onPcServerWarning);
    };
  }, [schedulePcWarningDismiss]);

  // Global Lana (SD Studio) background completion toast binding (disabled when Lana mini-app is uninstalled)
  useEffect(() => {
    if (!lanaModuleInstalled) {
      setSdCompletedToast(null);
      return;
    }
    let cancelled = false;
    let unbind: (() => void) | null = null;
    const showFlatDecodeWarning = (detail?: {
      message?: string;
      model?: string;
      seed?: number;
    }) => {
      setFlatDecodeToast({
        id: `flat-${Date.now()}`,
        message:
          detail?.message ||
          '단색(빈 화면) 출력이 감지되었습니다. 모델 정밀도·VAE 또는 CFG 설정을 확인해 주세요.',
        model: detail?.model,
        seed: detail?.seed,
      });
      scheduleFlatDecodeDismiss();
    };
    const showSdToastIfAway = (ev: SdStudioCompletionEvent) => {
      if (ev.flatDecodeDetected) {
        showFlatDecodeWarning({ model: ev.modelName, seed: ev.seed });
      }
      if (activeTabRef.current === 'sd_studio') return;
      triggerSuccessHaptic(14);
      setSdCompletedToast(ev);
      scheduleSdToastDismiss();
    };
    const onFlatDecodeEvent = (event: Event) => {
      const detail = (
        event as CustomEvent<{ message?: string; model?: string; seed?: number }>
      ).detail;
      showFlatDecodeWarning(detail);
    };
    window.addEventListener('kora:sd-flat-decode-warning', onFlatDecodeEvent);
    void import('./utils/imageBackends')
      .then(({ bindSdStudioGenerationCallbacks }) => {
        if (cancelled) return;
        unbind = bindSdStudioGenerationCallbacks({
          getSettings: () => latestSettingsRef.current,
          onUpdateSettings: updateSettings,
          onCompletedToast: showSdToastIfAway,
        });
      })
      .catch(() => undefined);
    const onBridgeSdCompleted = (event: Event) => {
      const detail = (event as CustomEvent<SdStudioCompletionEvent>).detail;
      if (detail && detail.dataUrl) {
        showSdToastIfAway(detail);
      }
    };
    window.addEventListener('kora:sd-completed-toast', onBridgeSdCompleted);
    return () => {
      cancelled = true;
      unbind?.();
      window.removeEventListener('kora:sd-completed-toast', onBridgeSdCompleted);
      window.removeEventListener('kora:sd-flat-decode-warning', onFlatDecodeEvent);
    };
  }, [lanaModuleInstalled, updateSettings, scheduleSdToastDismiss, scheduleFlatDecodeDismiss]);

  // Pause continuous ambient water CSS animations whenever off Home or inference is running
  const [localInferenceBusy, setLocalInferenceBusy] = useState<boolean>(() => {
    const snap = getLocalEngineActivitySnapshot();
    return snap.busy || snap.activeLlmRequests > 0 || snap.activeImageRequests > 0;
  });

  useEffect(() => {
    const unsub = subscribeLocalEngineActivity((snap) => {
      setLocalInferenceBusy(
        snap.busy || snap.activeLlmRequests > 0 || snap.activeImageRequests > 0
      );
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.ambientPaused =
      activeTab !== 'home' || localInferenceBusy ? 'true' : 'false';
  }, [activeTab, localInferenceBusy]);

  // Bridge local LLM / image generation activity counts into native KoraKeepAliveService locks
  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    let lastLlm = false;
    let lastImg = false;
    const syncNativeWorkload = (llmActive: boolean, imageActive: boolean) => {
      if (llmActive === lastLlm && imageActive === lastImg) return;
      lastLlm = llmActive;
      lastImg = imageActive;
      void KoraOnDevice.setKeepAliveWorkloadState?.({ llmActive, imageActive }).catch(
        () => undefined
      );
    };
    const initial = getLocalEngineActivitySnapshot();
    syncNativeWorkload(
      initial.activeLlmRequests > 0 || initial.backgroundLlmCount > 0,
      initial.activeImageRequests > 0
    );
    const unsub = subscribeLocalEngineActivity((snap) => {
      syncNativeWorkload(
        snap.activeLlmRequests > 0 || snap.backgroundLlmCount > 0,
        snap.activeImageRequests > 0
      );
    });
    return () => {
      unsub();
      if (lastLlm || lastImg) {
        void KoraOnDevice.setKeepAliveWorkloadState?.({
          llmActive: false,
          imageActive: false,
        }).catch(() => undefined);
      }
    };
  }, []);

  const handleUseRegisteredHubModel = useCallback(
    (ev: HubRegistrationEvent) => {
      setHubRegisteredToast(null);
      if (hubToastTimerRef.current !== null) {
        window.clearTimeout(hubToastTimerRef.current);
        hubToastTimerRef.current = null;
      }
      if (ev.autoSlot === 'draft' && ev.filePath) {
        updateSettings({ llamaDraftModelPath: ev.filePath });
        setSettingsInitialSection('ai_engine');
        navigateToTab('settings');
        return;
      }
      if (ev.role === 'llm' && ev.localModelId) {
        const isLiteRt = /\.(litertlm|task)$/i.test(ev.fileName);
        updateSettings({
          activeLlmRuntime: isLiteRt ? 'litert_native' : 'llama_native',
          activeLocalModelId: ev.localModelId,
        });
        navigateToTab('chat');
        return;
      }
      if (ev.role === 'mmproj' && ev.localModelId) {
        updateSettings({ llamaMmprojModelId: ev.localModelId });
        navigateToTab('chat');
        return;
      }
      if ((ev.role === 'sd_checkpoint' || ev.role === 'sd_dit') && ev.sdModelId) {
        const sdModelId = ev.sdModelId;
        const curSettings = latestSettingsRef.current;
        void import('./utils/sdStudioHelpers')
          .then(({ buildSettingsPatchForSdModelSwitch, resolveSdStudioSettings }) => {
            const curStudio = resolveSdStudioSettings(curSettings.sdStudio);
            const targetModel = curStudio.models.find((m) => m.id === sdModelId);
            if (targetModel) {
              updateSettings(buildSettingsPatchForSdModelSwitch(curSettings, targetModel));
            } else {
              updateSettings({
                sdModelName: ev.filePath || ev.displayName,
                sdStudio: {
                  ...curStudio,
                  selectedModelId: sdModelId,
                },
              });
            }
          })
          .catch(() => undefined);
      }
      navigateToTab('sd_studio');
    },
    [navigateToTab, updateSettings]
  );

  const handleLaunchCartridge = useCallback(
    async (pack: KoraCartridge) => {
      switch (pack.kind) {
        case 'builtin_risu':
          navigateToTab('risu');
          return;
        case 'builtin_aicore':
          navigateToTab('aicore');
          return;
        case 'builtin_model_hub':
          setModelHubContext(null);
          navigateToTab('model_hub');
          return;
        case 'builtin_presets':
          navigateToTab('presets');
          return;
        case 'builtin_agents':
          navigateToTab('agents');
          return;
        case 'builtin_chat':
          navigateToTab('chat');
          return;
        case 'builtin_image':
          navigateToTab('image');
          return;
        case 'builtin_sd_studio':
          navigateToTab('sd_studio');
          return;
        case 'builtin_webui':
          navigateToTab('webui');
          return;
        case 'builtin_workshop':
          setWorkshopInitialTab('character');
          navigateToTab('workshop');
          return;
        case 'builtin_asset_studio':
          navigateToTab('asset_studio');
          return;
        case 'builtin_group':
          navigateToTab('group');
          return;
        case 'builtin_ltm':
          setLtmInitialSessionId(null);
          navigateToTab('ltm');
          return;
        case 'builtin_rpgmaker':
          navigateToTab('rpgmaker');
          return;
        case 'builtin_locale':
          navigateToTab('locale');
          return;
        case 'builtin_media':
          navigateToTab('media');
          return;
        case 'builtin_tag_dict':
          navigateToTab('tag_dict');
          return;
        case 'custom_endpoint':
          if (pack.openInNativeBrowser && isNativeAndroidApp() && pack.endpointUrl) {
            try {
              const [{ ensureKoreanTagsBootstrapped }, tagsMod] = await Promise.all([
                import('./adapters/bootstrapKoreanTags'),
                import('./data/koreanTagCsv'),
              ]);
              ensureKoreanTagsBootstrapped();
              const csvText = tagsMod.exportActiveKoreanTagCsv(
                tagsMod.loadActiveKoreanTagDictionary().entries
              );
              await KoraOnDevice.openWebUiBrowser({
                url: normalizeUrl(pack.endpointUrl),
                title: pack.name,
                desktopMode: pack.desktopMode ?? true,
                autoCapture: true,
                comfyUrl: settings.comfyBaseUrl || 'http://127.0.0.1:8188',
                forgeUrl: settings.forgeBaseUrl || 'http://127.0.0.1:7860',
                customUrl: normalizeUrl(pack.endpointUrl),
                koreanCsv: csvText,
              });
              return;
            } catch {
              // Fall back to embedded CustomPackRunner
            }
          }
          setActivePackId(pack.id);
          navigateToTab('pack');
          return;
        case 'custom_webapp':
          setActivePackId(pack.id);
          navigateToTab('pack');
          return;
      }
    },
    [navigateToTab, settings.comfyBaseUrl, settings.forgeBaseUrl, updateSettings]
  );

  const handleSetCartridgeMounted = useCallback(
    (id: string, mounted: boolean) => {
      if (mounted) {
        clearRonaModuleUserRemoved(id);
      } else {
        markRonaModuleUserRemoved(id);
      }
      setCartridges((prev) => prev.map((c) => (c.id === id ? { ...c, mounted } : c)));
      if (!mounted) {
        const packToTab: Record<string, AppTab> = {
          'pack-workshop': 'workshop',
          'pack-presets': 'presets',
          'pack-model-hub': 'model_hub',
          'pack-ltm': 'ltm',
          'pack-image': 'image',
          'pack-group': 'group',
          'pack-asset-studio': 'asset_studio',
        };
        const closedTab = packToTab[id];
        if (closedTab && activeTabRef.current === closedTab) {
          navigateToTab('home');
        }
      }
    },
    [navigateToTab]
  );

  const handleToggleMountCartridge = useCallback((id: string) => {
    setCartridges((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const nextMounted = !c.mounted;
        if (nextMounted) {
          clearRonaModuleUserRemoved(id);
        } else {
          markRonaModuleUserRemoved(id);
        }
        return { ...c, mounted: nextMounted };
      })
    );
  }, []);

  const handleEjectCartridge = useCallback((id: string) => {
    setCartridges((prev) =>
      prev.map((c) => (c.id === id ? { ...c, mounted: false } : c))
    );
  }, []);

  const handleMoveCartridge = useCallback((id: string, direction: -1 | 1) => {
    setCartridges((prev) => {
      const mountedIds = prev.filter((c) => c.mounted).map((c) => c.id);
      const pos = mountedIds.indexOf(id);
      const targetPos = pos + direction;
      if (pos < 0 || targetPos < 0 || targetPos >= mountedIds.length) return prev;
      const targetId = mountedIds[targetPos];
      const idxA = prev.findIndex((c) => c.id === id);
      const idxB = prev.findIndex((c) => c.id === targetId);
      if (idxA < 0 || idxB < 0) return prev;
      const next = [...prev];
      [next[idxA], next[idxB]] = [next[idxB], next[idxA]];
      return next;
    });
  }, []);

  const handleAddCartridge = useCallback((pack: KoraCartridge) => {
    setCartridges((prev) => {
      const exists = prev.some((c) => c.id === pack.id);
      if (exists) {
        return prev.map((c) => (c.id === pack.id ? { ...pack, mounted: c.mounted } : c));
      }
      return [...prev, { ...pack, mounted: true }];
    });
  }, []);

  const handleDeleteCartridge = useCallback(
    (id: string) => {
      void deleteWebAppBundleFromIdb(id).catch(() => undefined);
      setCartridges((prev) => prev.filter((c) => c.id !== id || c.builtin));
      if (activePackId === id) {
        setActivePackId(null);
        navigateToTab('home');
      }
    },
    [activePackId, navigateToTab]
  );

  const activeLanaSlotMod = useMemo(() => {
    const mod = getActiveSlotOverrideModule('lana');
    if (!mod) return null;
    if (slotLoadBypass.lana === `${mod.moduleId}@${mod.activeVersion}`) return null;
    return mod;
  }, [installedRonaModules, slotLoadBypass.lana]);

  const activeGameSlotMod = useMemo(() => {
    const mod = getActiveSlotOverrideModule('game-player');
    if (!mod) return null;
    if (slotLoadBypass['game-player'] === `${mod.moduleId}@${mod.activeVersion}`) return null;
    return mod;
  }, [installedRonaModules, slotLoadBypass]);

  const activeEncodingSlotMod = useMemo(() => {
    const mod = getActiveSlotOverrideModule('encoding-fix');
    if (!mod) return null;
    if (slotLoadBypass['encoding-fix'] === `${mod.moduleId}@${mod.activeVersion}`) return null;
    return mod;
  }, [installedRonaModules, slotLoadBypass]);

  const activeMediaSlotMod = useMemo(() => {
    const mod = getActiveSlotOverrideModule('media-player');
    if (!mod) return null;
    if (slotLoadBypass['media-player'] === `${mod.moduleId}@${mod.activeVersion}`) return null;
    return mod;
  }, [installedRonaModules, slotLoadBypass]);

  const activeAiCoreSlotMod = useMemo(() => {
    const mod = getActiveSlotOverrideModule('aicore-lab');
    if (!mod) return null;
    if (slotLoadBypass['aicore-lab'] === `${mod.moduleId}@${mod.activeVersion}`) return null;
    return mod;
  }, [installedRonaModules, slotLoadBypass]);

  const activeAgentHubSlotMod = useMemo(() => {
    const mod = getActiveSlotOverrideModule('agent-hub');
    if (!mod) return null;
    if (slotLoadBypass['agent-hub'] === `${mod.moduleId}@${mod.activeVersion}`) return null;
    return mod;
  }, [installedRonaModules, slotLoadBypass]);

  const activeWebUiSlotMod = useMemo(() => {
    const mod = getActiveSlotOverrideModule('webui-studio');
    if (!mod) return null;
    if (slotLoadBypass['webui-studio'] === `${mod.moduleId}@${mod.activeVersion}`) return null;
    return mod;
  }, [installedRonaModules, slotLoadBypass]);

  const activeTagDictSlotMod = useMemo(() => {
    const mod = getActiveSlotOverrideModule('tag_dict');
    if (!mod) return null;
    if (slotLoadBypass['tag_dict'] === `${mod.moduleId}@${mod.activeVersion}`) return null;
    return mod;
  }, [installedRonaModules, slotLoadBypass]);

  // Only expose modular slot tiles once their OTA module is installed & enabled.
  const activeLanaPack = useMemo(
    () => (activeLanaSlotMod ? buildCartridgeFromRonaModule(activeLanaSlotMod) : null),
    [activeLanaSlotMod]
  );
  const activeGamePack = useMemo(
    () => (activeGameSlotMod ? buildCartridgeFromRonaModule(activeGameSlotMod) : null),
    [activeGameSlotMod]
  );
  const activeEncodingPack = useMemo(
    () => (activeEncodingSlotMod ? buildCartridgeFromRonaModule(activeEncodingSlotMod) : null),
    [activeEncodingSlotMod]
  );
  const activeMediaPack = useMemo(
    () => (activeMediaSlotMod ? buildCartridgeFromRonaModule(activeMediaSlotMod) : null),
    [activeMediaSlotMod]
  );
  const activeAiCorePack = useMemo(
    () => (activeAiCoreSlotMod ? buildCartridgeFromRonaModule(activeAiCoreSlotMod) : null),
    [activeAiCoreSlotMod]
  );
  const activeAgentHubPack = useMemo(
    () => (activeAgentHubSlotMod ? buildCartridgeFromRonaModule(activeAgentHubSlotMod) : null),
    [activeAgentHubSlotMod]
  );
  const activeWebUiPack = useMemo(
    () => (activeWebUiSlotMod ? buildCartridgeFromRonaModule(activeWebUiSlotMod) : null),
    [activeWebUiSlotMod]
  );
  const activeTagDictPack = useMemo(
    () => (activeTagDictSlotMod ? buildCartridgeFromRonaModule(activeTagDictSlotMod) : null),
    [activeTagDictSlotMod]
  );

  const prevInstalledSlotPacksRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    const slotToPackId: Partial<Record<RonaModuleSlot, string>> = {
      lana: 'pack-sd-studio',
      'game-player': 'pack-rpgmaker',
      'encoding-fix': 'pack-locale',
      'media-player': 'pack-media',
      'aicore-lab': 'pack-aicore',
      'agent-hub': 'pack-agents',
      'webui-studio': 'pack-webui',
      tag_dict: 'pack-tag-dict',
    };
    const currentInstalledPackIds = new Set<string>();
    for (const mod of installedRonaModules) {
      if (mod.mode === 'slot-override' && mod.slot && mod.enabled) {
        const pid = slotToPackId[mod.slot];
        if (pid) currentInstalledPackIds.add(pid);
      }
    }
    const prev = prevInstalledSlotPacksRef.current;
    prevInstalledSlotPacksRef.current = currentInstalledPackIds;
    if (!prev) return;

    const newlyInstalled = Array.from(currentInstalledPackIds).filter((id) => !prev.has(id));
    const newlyRemoved = Array.from(prev).filter((id) => !currentInstalledPackIds.has(id));
    if (newlyInstalled.length === 0 && newlyRemoved.length === 0) return;

    const addedSet = new Set(newlyInstalled);
    const removedSet = new Set(newlyRemoved);
    setCartridges((cur) => {
      let changed = false;
      const next = cur.map((c) => {
        if (addedSet.has(c.id) && !c.mounted) {
          changed = true;
          return { ...c, mounted: true };
        }
        if (removedSet.has(c.id) && c.mounted) {
          changed = true;
          return { ...c, mounted: false };
        }
        return c;
      });
      return changed ? next : cur;
    });
  }, [installedRonaModules]);

  const [risuOtaInstalled, setRisuOtaInstalled] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    const checkRisu = async () => {
      if (isNativeAndroidApp() || isDesktopApp()) {
        try {
          const st = await KoraOnDevice.getRisuOtaStatus();
          if (active) setRisuOtaInstalled(Boolean(st?.hasOtaOverride));
          return;
        } catch {
          if (active) setRisuOtaInstalled(false);
          return;
        }
      }
      if (active) setRisuOtaInstalled(false);
    };
    void checkRisu();
    const onChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<{ installed?: boolean }>).detail;
      if (typeof detail?.installed === 'boolean') {
        setCartridges((cur) => {
          let changed = false;
          const next = cur.map((c) => {
            if (c.id === 'pack-risu' && c.mounted !== detail.installed) {
              changed = true;
              return { ...c, mounted: Boolean(detail.installed) };
            }
            return c;
          });
          return changed ? next : cur;
        });
      }
      void checkRisu();
    };
    window.addEventListener('rona:risu-ota-changed', onChanged);
    return () => {
      active = false;
      window.removeEventListener('rona:risu-ota-changed', onChanged);
    };
  }, []);

  const visibleCartridges = useMemo(
    () =>
      filterVisibleOtaSlotCartridges(
        cartridges,
        {
          lana: activeLanaSlotMod,
          'game-player': activeGameSlotMod,
          'encoding-fix': activeEncodingSlotMod,
          'media-player': activeMediaSlotMod,
          'aicore-lab': activeAiCoreSlotMod,
          'agent-hub': activeAgentHubSlotMod,
          'webui-studio': activeWebUiSlotMod,
          tag_dict: activeTagDictSlotMod,
        },
        { risuInstalled: risuOtaInstalled }
      ),
    [
      cartridges,
      activeLanaSlotMod,
      activeGameSlotMod,
      activeEncodingSlotMod,
      activeMediaSlotMod,
      activeAiCoreSlotMod,
      activeAgentHubSlotMod,
      activeWebUiSlotMod,
      activeTagDictSlotMod,
      risuOtaInstalled,
    ]
  );

  const handleOpenOtaSlot = useCallback(
    (slot: RonaModuleSlot) => {
      switch (slot) {
        case 'lana':
          navigateToTab('sd_studio');
          return;
        case 'game-player':
          navigateToTab('rpgmaker');
          return;
        case 'encoding-fix':
          navigateToTab('locale');
          return;
        case 'media-player':
          navigateToTab('media');
          return;
        case 'aicore-lab':
          navigateToTab('aicore');
          return;
        case 'agent-hub':
          navigateToTab('agents');
          return;
        case 'webui-studio':
          navigateToTab('webui');
          return;
        case 'memory-docs':
        case 'memory_docs':
          navigateToTab('ltm');
          return;
        case 'group_chat':
          navigateToTab('group');
          return;
        case 'presets':
          navigateToTab('presets');
          return;
        case 'device_sync':
          navigateToTab('server_hub');
          return;
        case 'gallery':
          navigateToTab('image');
          return;
        case 'model-hub':
        case 'model_hub':
          navigateToTab('model_hub');
          return;
        case 'workshop':
          navigateToTab('workshop');
          return;
        case 'asset_studio':
          navigateToTab('asset_studio');
          return;
        case 'tag_dict':
          navigateToTab('tag_dict');
          return;
      }
    },
    [navigateToTab]
  );

  useEffect(() => {
    const onNavigateEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tab?: AppTab; launchPayload?: unknown }>).detail;
      if (!detail?.tab) return;
      if (detail.tab === 'workshop' && detail.launchPayload && typeof detail.launchPayload === 'object') {
        const initTab = (detail.launchPayload as { initialTab?: WorkshopTab }).initialTab;
        if (initTab) setWorkshopInitialTab(initTab);
      }
      navigateToTab(detail.tab);
    };
    window.addEventListener('rona:navigate-tab', onNavigateEvent);
    return () => window.removeEventListener('rona:navigate-tab', onNavigateEvent);
  }, [navigateToTab]);

  const handleUpsertModuleLtm = useCallback((nodes: LtmMemoryNode[]) => {
    const nowIso = new Date().toISOString();
    setLtmMemories((prev) => {
      const byId = new Map(prev.map((m) => [m.id, m]));
      for (const n of nodes) byId.set(n.id, { ...n, updatedAt: nowIso });
      return Array.from(byId.values());
    });
  }, []);

  const handleDeleteModuleLtm = useCallback((ids: string[]) => {
    const idSet = new Set(ids);
    setLtmMemories((prev) => prev.filter((m) => !idSet.has(m.id)));
    recordSyncDeletions(ids.map((id) => ({ namespace: 'ltm' as const, id })));
    scheduleImmediateDeleteFlush();
  }, [scheduleImmediateDeleteFlush]);

  const handleOpenMiniAppById = useCallback(
    (extensionId: string) => {
      const found = cartridges.find(
        (c) => (c.id === extensionId || c.ronaModuleId === extensionId) && c.kind === 'custom_webapp'
      );
      if (!found) return false;
      setActivePackId(found.id);
      navigateToTab('pack');
      return true;
    },
    [cartridges, navigateToTab]
  );

  const activeCustomPack = useMemo(
    () => cartridges.find((c) => c.id === activePackId) || null,
    [cartridges, activePackId]
  );

  const handleAddCharacter = (card: CharacterCard) => {
    clearSyncTombstone('characters', `char:${card.id}`);
    const stampedCard: CharacterCard = { ...card, updatedAt: new Date().toISOString() };
    setCharacters((prev) => [stampedCard, ...prev]);
    if (
      stampedCard.assets.length > 0 ||
      stampedCard.avatar.length > 50_000 ||
      (stampedCard.expressionImages && Object.keys(stampedCard.expressionImages).length > 0)
    ) {
      if (stampedCard.expressionImages && Object.keys(stampedCard.expressionImages).length > 0) {
        const exprCount = Object.keys(stampedCard.expressionImages).length;
        setExpressionCountsByChar((prev) => ({
          ...prev,
          [stampedCard.id]: exprCount,
        }));
      }
      void saveCharAssetsToIdb(
        stampedCard.id,
        stampedCard.assets,
        stampedCard.avatar,
        stampedCard.expressionImages
      ).then(() => {
        if (
          (activeTabRef.current === 'chat' ||
            activeTabRef.current === 'workshop' ||
            activeTabRef.current === 'asset_studio') &&
          activeCharIdRef.current === stampedCard.id
        ) {
          hydratedAssetCharIdRef.current = stampedCard.id;
        }
      });
    }
    const initSession = createInitialSessionForChar(stampedCard);
    setSessionsByChar((prev) => ({
      ...prev,
      [stampedCard.id]: [initSession],
    }));
    setActiveSessionByChar((prev) => ({
      ...prev,
      [stampedCard.id]: initSession.id,
    }));
  };

  const handleAddPreset = useCallback((p: RisuPreset) => {
    const stamped = {
      ...normalizePreset(p, { captureOriginalIfMissing: true }),
      updatedAt: new Date().toISOString(),
    };
    setPresets((prev) => [stamped, ...prev]);
  }, []);

  const handleUpdatePreset = useCallback((p: RisuPreset) => {
    const stamped = {
      ...normalizePreset(p),
      updatedAt: new Date().toISOString(),
    };
    setPresets((prev) => prev.map((x) => (x.id === p.id ? stamped : x)));
  }, []);

  const handleSelectPersona = useCallback((id: string) => {
    setActivePersonaId(id);
    if (!isEchoSuppressed()) {
      touchUserProfileUpdatedAt();
    }
  }, []);

  const handleAddPersona = useCallback((p: UserPersona) => {
    clearSyncTombstone('characters', `persona:${p.id}`);
    const stamped: UserPersona = { ...p, updatedAt: new Date().toISOString() };
    setPersonas((prev) => [stamped, ...prev]);
    setActivePersonaId(stamped.id);
    touchUserProfileUpdatedAt();
  }, []);

  const handleUpdatePersona = useCallback((p: UserPersona) => {
    clearSyncTombstone('characters', `persona:${p.id}`);
    const stamped: UserPersona = { ...p, updatedAt: new Date().toISOString() };
    setPersonas((prev) => prev.map((x) => (x.id === stamped.id ? stamped : x)));
    touchUserProfileUpdatedAt();
  }, []);

  const handleDeletePersona = useCallback(
    (id: string) => {
      recordSyncDeletion('characters', `persona:${id}`);
      const remaining = personas.filter((x) => x.id !== id);
      if (remaining.length === 0) {
        const fallbackId =
          id === 'persona-default'
            ? `persona-default-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
            : 'persona-default';
        clearSyncTombstone('characters', `persona:${fallbackId}`);
        const fallback: UserPersona = {
          id: fallbackId,
          name: '사용자',
          memo: '기본 프로필',
          description: '',
          updatedAt: new Date().toISOString(),
        };
        setPersonas([fallback]);
        setActivePersonaId(fallback.id);
        updateSettings({ userPersonaName: fallback.name });
        touchUserProfileUpdatedAt();
        scheduleImmediateDeleteFlush();
        return;
      }
      setPersonas(remaining);
      if (activePersonaId === id) {
        setActivePersonaId(remaining[0].id);
        updateSettings({ userPersonaName: remaining[0].name });
        touchUserProfileUpdatedAt();
      }
      scheduleImmediateDeleteFlush();
    },
    [personas, activePersonaId, updateSettings, scheduleImmediateDeleteFlush]
  );

  const handleExportBackup = async () => {
    const safeSettings: EngineSettings = stripSensitiveTokensFromSettings(settings);
    const allStoredAssets = await loadAllCharAssetsFromIdb().catch(
      () =>
        ({} as Record<
          string,
          {
            avatar: string;
            assets: CharacterCard['assets'];
            expressionImages?: CharacterCard['expressionImages'];
          }
        >)
    );
    const exportCharacters = characters.map((c) => {
      const stored = allStoredAssets[c.id];
      if (!stored) return c;
      const mergedExpr =
        c.expressionImages && Object.keys(c.expressionImages).length > 0
          ? c.expressionImages
          : stored.expressionImages;
      return {
        ...c,
        avatar: c.avatar || stored.avatar,
        assets: c.assets.length > 0 ? c.assets : stored.assets,
        ...(mergedExpr && Object.keys(mergedExpr).length > 0
          ? { expressionImages: mergedExpr }
          : {}),
      };
    });
    const blob = new Blob(
      [
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            characters: exportCharacters,
            presets,
            activePresetId,
            personas,
            activePersonaId,
            sessionsByChar,
            activeSessionByChar,
            groupWorldviews,
            activeWorldviewId,
            groupSessions,
            activeGroupId,
            ltmMemories,
            ltmSettings,
            models,
            cartridges,
            settings: safeSettings,
          },
          null,
          2
        ),
      ],
      { type: 'application/json' }
    );
    const { downloadBlobCrossPlatform } = await import('./utils/nativeFileDownload');
    await downloadBlobCrossPlatform(
      blob,
      `rona-ai-backup-${new Date().toISOString().slice(0, 10)}.json`,
      'RonaAI'
    );
  };

  const handleImportBackup = (jsonText: string): { ok: boolean; error?: string } => {
    try {
      const parsedRaw = JSON.parse(jsonText) as unknown;
      if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
        return { ok: false, error: '올바른 RONA 백업 JSON 객체가 아닙니다.' };
      }
      const data = parsedRaw as Partial<{
        characters: CharacterCard[];
        presets: RisuPreset[];
        activePresetId: string;
        personas: UserPersona[];
        activePersonaId: string;
        sessionsByChar: Record<string, ChatSession[]>;
        activeSessionByChar: Record<string, string>;
        messagesByChar: Record<string, ChatMessage[]>;
        groupWorldviews: GroupWorldview[];
        activeWorldviewId: string;
        groupSessions: GroupChatSession[];
        activeGroupId: string;
        ltmMemories: LtmMemoryNode[];
        ltmSettings: LtmSettings;
        models: LocalModel[];
        cartridges: KoraCartridge[];
        settings: EngineSettings;
      }>;

      const normalizedCharacters = Array.isArray(data.characters)
        ? data.characters
            .filter((c): c is CharacterCard => Boolean(c && typeof c === 'object' && typeof c.id === 'string' && c.id))
            .map((c) => ({
              ...c,
              name: typeof c.name === 'string' ? c.name : '캐릭터',
              avatar: typeof c.avatar === 'string' ? c.avatar : '',
              assets: Array.isArray(c.assets) ? c.assets : [],
              lorebook: Array.isArray(c.lorebook) ? c.lorebook : [],
              alternateGreetings: Array.isArray(c.alternateGreetings) ? c.alternateGreetings : [],
              tags: Array.isArray(c.tags) ? c.tags : [],
            }))
        : null;

      const normalizedPresets = Array.isArray(data.presets)
        ? normalizePresetList(
            data.presets.filter((p): p is RisuPreset =>
              Boolean(p && typeof p === 'object' && typeof p.id === 'string')
            ),
            { captureOriginalIfMissing: true }
          )
        : null;

      const normalizedPersonas = Array.isArray(data.personas)
        ? data.personas.filter((p): p is UserPersona => Boolean(p && typeof p === 'object' && typeof p.id === 'string'))
        : null;

      const normalizedWorldviews = Array.isArray(data.groupWorldviews)
        ? data.groupWorldviews.filter((w): w is GroupWorldview => Boolean(w && typeof w === 'object' && typeof w.id === 'string'))
        : null;

      const normalizedGroupSessions = Array.isArray(data.groupSessions)
        ? data.groupSessions.filter((g): g is GroupChatSession => Boolean(g && typeof g === 'object' && typeof g.id === 'string'))
        : null;

      const validSessionsByChar =
        data.sessionsByChar &&
        typeof data.sessionsByChar === 'object' &&
        !Array.isArray(data.sessionsByChar)
          ? data.sessionsByChar
          : null;
      const validMessagesByChar =
        data.messagesByChar &&
        typeof data.messagesByChar === 'object' &&
        !Array.isArray(data.messagesByChar)
          ? data.messagesByChar
          : null;

      const hasKnownSection = Boolean(
        normalizedCharacters ||
          normalizedPresets ||
          normalizedPersonas ||
          validSessionsByChar ||
          validMessagesByChar ||
          normalizedWorldviews ||
          normalizedGroupSessions ||
          Array.isArray(data.ltmMemories) ||
          data.ltmSettings ||
          Array.isArray(data.models) ||
          Array.isArray(data.cartridges) ||
          data.settings
      );
      if (!hasKnownSection) {
        return { ok: false, error: '복원할 수 있는 백업 항목이 없습니다.' };
      }

      const importDeletions: Array<{
        namespace: 'characters' | 'chats' | 'ltm' | 'presets';
        id: string;
      }> = [];
      const nextSyncSnapshot = { ...syncSnapshotRef.current };

      if (normalizedCharacters && normalizedCharacters.length > 0) {
        const nextIds = new Set(normalizedCharacters.map((c) => c.id));
        const prevIds = new Set<string>([
          ...characters.map((c) => c.id),
          ...syncSnapshotRef.current.characters.map((c) => c.id),
        ]);
        for (const oldId of prevIds) {
          if (!nextIds.has(oldId)) {
            void deleteCharAssetsFromIdb(oldId);
            importDeletions.push({ namespace: 'characters', id: `char:${oldId}` });
          }
        }
        for (const card of normalizedCharacters) {
          clearSyncTombstone('characters', `char:${card.id}`);
        }
        hydratedAssetCharIdRef.current = null;
        setCharacters(normalizedCharacters);
        nextSyncSnapshot.characters = normalizedCharacters;
        setActiveCharId(normalizedCharacters[0].id);
        for (const card of normalizedCharacters) {
          const hasExpr = Boolean(
            card.expressionImages && Object.keys(card.expressionImages).length > 0
          );
          if (card.assets.length > 0 || card.avatar || hasExpr) {
            void saveCharAssetsToIdb(card.id, card.assets, card.avatar, card.expressionImages);
          } else {
            void deleteCharAssetsFromIdb(card.id);
          }
        }
      }
      if (normalizedPresets && normalizedPresets.length > 0) {
        const nextPresetIds = new Set(normalizedPresets.map((p) => p.id));
        const prevPresetIds = new Set<string>([
          ...presets.map((p) => p.id),
          ...syncSnapshotRef.current.presets.map((p) => p.id),
        ]);
        for (const oldId of prevPresetIds) {
          if (!nextPresetIds.has(oldId)) {
            importDeletions.push({ namespace: 'presets', id: oldId });
          }
        }
        for (const p of normalizedPresets) {
          clearSyncTombstone('presets', p.id);
        }
        setPresets(normalizedPresets);
        nextSyncSnapshot.presets = normalizedPresets;
        setActivePresetId(
          typeof data.activePresetId === 'string' &&
            normalizedPresets.some((p) => p.id === data.activePresetId)
            ? data.activePresetId
            : normalizedPresets[0].id
        );
      }
      if (normalizedPersonas && normalizedPersonas.length > 0) {
        const nextPersonaIds = new Set(normalizedPersonas.map((p) => p.id));
        const prevPersonaIds = new Set<string>([
          ...personas.map((p) => p.id),
          ...syncSnapshotRef.current.personas.map((p) => p.id),
        ]);
        for (const oldId of prevPersonaIds) {
          if (!nextPersonaIds.has(oldId)) {
            importDeletions.push({ namespace: 'characters', id: `persona:${oldId}` });
          }
        }
        for (const p of normalizedPersonas) {
          clearSyncTombstone('characters', `persona:${p.id}`);
        }
        setPersonas(normalizedPersonas);
        nextSyncSnapshot.personas = normalizedPersonas;
        const resolvedPersonaId =
          typeof data.activePersonaId === 'string' &&
          normalizedPersonas.some((p) => p.id === data.activePersonaId)
            ? data.activePersonaId
            : normalizedPersonas[0].id;
        setActivePersonaId(resolvedPersonaId);
        nextSyncSnapshot.activePersonaId = resolvedPersonaId;
      }
      let nextSoloSessions: Record<string, ChatSession[]> | null = null;
      if (validSessionsByChar) {
        nextSoloSessions = validSessionsByChar;
        setSessionsByChar(validSessionsByChar);
        if (
          data.activeSessionByChar &&
          typeof data.activeSessionByChar === 'object' &&
          !Array.isArray(data.activeSessionByChar)
        ) {
          setActiveSessionByChar(data.activeSessionByChar);
        }
      } else if (validMessagesByChar && normalizedCharacters) {
        nextSoloSessions = buildInitialSessionsMap(normalizedCharacters, validMessagesByChar);
        setSessionsByChar(nextSoloSessions);
      }
      if (nextSoloSessions) {
        const restoredSoloKeys = new Set<string>();
        for (const [cid, list] of Object.entries(nextSoloSessions)) {
          if (!Array.isArray(list)) continue;
          for (const s of list) {
            if (!s?.id) continue;
            const key = `solo:${cid}:${s.id}`;
            restoredSoloKeys.add(key);
            clearSyncTombstone('chats', key);
          }
        }
        const prevSoloKeys = new Set<string>();
        for (const sourceMap of [sessionsByChar, syncSnapshotRef.current.sessionsByChar]) {
          for (const [cid, list] of Object.entries(sourceMap || {})) {
            if (!Array.isArray(list)) continue;
            for (const s of list) {
              if (s?.id) prevSoloKeys.add(`solo:${cid}:${s.id}`);
            }
          }
        }
        for (const oldKey of prevSoloKeys) {
          if (!restoredSoloKeys.has(oldKey)) {
            importDeletions.push({ namespace: 'chats', id: oldKey });
          }
        }
        nextSyncSnapshot.sessionsByChar = nextSoloSessions;
      }
      if (normalizedWorldviews && normalizedWorldviews.length > 0) {
        const nextWvIds = new Set(normalizedWorldviews.map((w) => w.id));
        const prevWvIds = new Set<string>([
          ...groupWorldviews.map((w) => w.id),
          ...syncSnapshotRef.current.groupWorldviews.map((w) => w.id),
        ]);
        for (const oldId of prevWvIds) {
          if (!nextWvIds.has(oldId)) {
            importDeletions.push({ namespace: 'characters', id: `worldview:${oldId}` });
          }
        }
        for (const w of normalizedWorldviews) {
          clearSyncTombstone('characters', `worldview:${w.id}`);
        }
        setGroupWorldviews(normalizedWorldviews);
        nextSyncSnapshot.groupWorldviews = normalizedWorldviews;
        setActiveWorldviewId(
          typeof data.activeWorldviewId === 'string' &&
            normalizedWorldviews.some((w) => w.id === data.activeWorldviewId)
            ? data.activeWorldviewId
            : normalizedWorldviews[0].id
        );
      }
      if (normalizedGroupSessions) {
        const nextGroupIds = new Set(normalizedGroupSessions.map((g) => g.id));
        const prevGroupIds = new Set<string>([
          ...groupSessions.map((g) => g.id),
          ...syncSnapshotRef.current.groupSessions.map((g) => g.id),
        ]);
        for (const oldId of prevGroupIds) {
          if (!nextGroupIds.has(oldId)) {
            importDeletions.push({ namespace: 'chats', id: `group:${oldId}` });
          }
        }
        for (const g of normalizedGroupSessions) {
          clearSyncTombstone('chats', `group:${g.id}`);
        }
        setGroupSessions(normalizedGroupSessions);
        nextSyncSnapshot.groupSessions = normalizedGroupSessions;
        if (normalizedGroupSessions.length === 0) {
          setActiveGroupId('');
        } else if (data.activeGroupId && normalizedGroupSessions.some((g) => g.id === data.activeGroupId)) {
          setActiveGroupId(data.activeGroupId);
        } else {
          setActiveGroupId(normalizedGroupSessions[0].id);
        }
      }
      if (Array.isArray(data.ltmMemories)) {
        const nextLtmIds = new Set(
          data.ltmMemories
            .filter((m): m is LtmMemoryNode => Boolean(m && typeof m === 'object' && typeof m.id === 'string' && m.id))
            .map((m) => m.id)
        );
        const prevLtmIds = new Set<string>([
          ...ltmMemories.map((m) => m.id),
          ...syncSnapshotRef.current.ltmMemories.map((m) => m.id),
        ]);
        for (const oldId of prevLtmIds) {
          if (!nextLtmIds.has(oldId)) {
            importDeletions.push({ namespace: 'ltm', id: oldId });
          }
        }
        for (const id of nextLtmIds) {
          clearSyncTombstone('ltm', id);
        }
        setLtmMemories(data.ltmMemories);
        nextSyncSnapshot.ltmMemories = data.ltmMemories;
      }
      syncSnapshotRef.current = nextSyncSnapshot;
      if (importDeletions.length > 0) {
        recordSyncDeletions(importDeletions);
        scheduleImmediateDeleteFlush();
      }
      if (data.ltmSettings && typeof data.ltmSettings === 'object') {
        setLtmSettings((prev) => ({ ...prev, ...data.ltmSettings }));
      }
      const importedModels = Array.isArray(data.models)
        ? sanitizeLoadedModels(data.models)
        : models;
      if (Array.isArray(data.models)) setModels(importedModels);
      if (Array.isArray(data.cartridges) && data.cartridges.length > 0) {
        setCartridges(data.cartridges);
      }
      if (data.settings && typeof data.settings === 'object') {
        const migrated = migrateLegacyImageSettings(data.settings);
        setSettings((prev) => {
          const prevSdModelKeys = new Map<string, string>();
          for (const m of prev.sdStudio?.models || []) {
            if (m?.id && m.apiKey) prevSdModelKeys.set(m.id, m.apiKey);
          }
          const preservedSdStudio = migrated.sdStudio
            ? {
                ...migrated.sdStudio,
                models: (migrated.sdStudio.models || []).map((m) =>
                  m?.id && prevSdModelKeys.has(m.id)
                    ? { ...m, apiKey: prevSdModelKeys.get(m.id) || '' }
                    : m
                ),
              }
            : prev.sdStudio;
          return sanitizeMmprojSettings(
            {
              ...prev,
              ...migrated,
              chatTextColors: {
                ...DEFAULT_ENGINE_SETTINGS.chatTextColors,
                ...prev.chatTextColors,
                ...migrated.chatTextColors,
              },
              pcServerAccessToken: prev.pcServerAccessToken,
              llmAccessToken: prev.llmAccessToken,
              providerApiKeys: { ...prev.providerApiKeys },
              sdAccessToken: prev.sdAccessToken,
              imageAccessToken: prev.imageAccessToken,
              novelAiAccessToken: prev.novelAiAccessToken,
              forgeAccessToken: prev.forgeAccessToken,
              comfyAccessToken: prev.comfyAccessToken,
              customImageAccessToken: prev.customImageAccessToken,
              hfToken: prev.hfToken,
              civitaiToken: prev.civitaiToken,
              voiceRouting: migrated.voiceRouting
                ? {
                    ...migrated.voiceRouting,
                    elevenLabsApiKey: prev.voiceRouting?.elevenLabsApiKey || '',
                  }
                : prev.voiceRouting,
              embeddingRouting: migrated.embeddingRouting
                ? {
                    ...migrated.embeddingRouting,
                    customApiKey: prev.embeddingRouting?.customApiKey || '',
                  }
                : prev.embeddingRouting,
              sdStudio: preservedSdStudio,
              componentManifestUrl: prev.componentManifestUrl,
              risuOtaManifestUrl: normalizeRisuOtaManifestUrl(prev.risuOtaManifestUrl),
            },
            importedModels
          );
        });
      }
      window.setTimeout(() => {
        flushAllPendingPersistedWrites();
      }, 160);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : '백업 JSON 구문이 올바르지 않습니다.',
      };
    }
  };

  const handlePatchSession = useCallback(
    (
      charId: string,
      sessionId: string,
      updater: (session: ChatSession) => ChatSession
    ) => {
      setSessionsByChar((prev) => {
        const list = prev[charId];
        if (!list || list.length === 0) return prev;
        let changed = false;
        const nextList = list.map((s) => {
          if (s.id !== sessionId) return s;
          changed = true;
          const updated = updater(s);
          return { ...updated, updatedAt: new Date().toISOString() };
        });
        return changed ? { ...prev, [charId]: nextList } : prev;
      });
    },
    []
  );

  const handleDeleteCharacter = useCallback(
    (id: string) => {
      if (hydratedAssetCharIdRef.current === id) {
        hydratedAssetCharIdRef.current = null;
      }
      void deleteCharAssetsFromIdb(id);
      const charSessions = syncSnapshotRef.current.sessionsByChar[id] || [];
      recordSyncDeletions([
        { namespace: 'characters', id: `char:${id}` },
        ...charSessions.map((s) => ({ namespace: 'chats' as const, id: `solo:${id}:${s.id}` })),
      ]);
      const remaining = characters.filter((c) => c.id !== id);
      setCharacters(remaining);
      if (activeCharId === id) {
        setActiveCharId(remaining[0]?.id || '');
      }
      setSessionsByChar((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setActiveSessionByChar((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      scheduleImmediateDeleteFlush();
    },
    [characters, activeCharId, scheduleImmediateDeleteFlush]
  );

  const handleHydrateCharacterMedia = useCallback(
    (
      charId: string,
      media: {
        avatar?: string;
        assets: CharacterCard['assets'];
        expressionImages?: CharacterCard['expressionImages'];
        deletedExpressionTombstones?: Record<string, number>;
        deletedAssetTombstones?: Record<string, number>;
      }
    ) => {
      if (!charId) return;
      hydratedAssetCharIdRef.current = charId;
      const exprCount = Object.keys(media.expressionImages || {}).length;
      if (exprCount > 0) {
        setExpressionCountsByChar((prev) =>
          prev[charId] === exprCount ? prev : { ...prev, [charId]: exprCount }
        );
      }
      setCharacters((prev) => {
        let changed = false;
        const next = prev.map((c) => {
          if (c.id !== charId) return c;
          const useBundled =
            hasHeavyInlineMedia(c) || hasCustomStoredCharMedia(media)
              ? null
              : getBundledDefaultCharMedia(c.id);
          const resolved = resolveCharacterHydratedMedia(c, media, useBundled);
          if (!resolved.changed) return c;
          changed = true;
          return {
            ...c,
            avatar: resolved.avatar,
            assets: resolved.assets,
            expressionImages: resolved.expressionImages,
            ...(resolved.deletedExpressionTombstones
              ? { deletedExpressionTombstones: resolved.deletedExpressionTombstones }
              : {}),
            ...(resolved.deletedAssetTombstones
              ? { deletedAssetTombstones: resolved.deletedAssetTombstones }
              : {}),
          };
        });
        return changed ? next : prev;
      });
    },
    []
  );

  const persistCharacterUpdate = useCallback((rawCard: CharacterCard) => {
    const card: CharacterCard = { ...rawCard, updatedAt: new Date().toISOString() };
    const isHydrated = hydratedAssetCharIdRef.current === card.id;
    const hasExpressions = Boolean(
      card.expressionImages && Object.keys(card.expressionImages).length > 0
    );
    const inMediaTab =
      activeTabRef.current === 'chat' ||
      activeTabRef.current === 'workshop' ||
      activeTabRef.current === 'asset_studio';

    if (card.expressionImages !== undefined) {
      const count = Object.keys(card.expressionImages).length;
      setExpressionCountsByChar((prev) =>
        prev[card.id] === count ? prev : { ...prev, [card.id]: count }
      );
    }

    if (isHydrated) {
      setCharacters((prev) =>
        prev.map((c) => (c.id === card.id ? card : c))
      );
      const hasTombs = Boolean(
        (card.deletedExpressionTombstones && Object.keys(card.deletedExpressionTombstones).length > 0) ||
          (card.deletedAssetTombstones && Object.keys(card.deletedAssetTombstones).length > 0)
      );
      if (card.assets.length === 0 && !card.avatar && !hasExpressions && !hasTombs) {
        void deleteCharAssetsFromIdb(card.id);
      } else {
        void saveCharAssetsToIdb(
          card.id,
          card.assets,
          card.avatar,
          card.expressionImages,
          {
            deletedExpressionTombstones: card.deletedExpressionTombstones,
            deletedAssetTombstones: card.deletedAssetTombstones,
          }
        );
      }
      return;
    }

    if (card.assets.length > 0) {
      const canHoldAssets = inMediaTab && activeCharIdRef.current === card.id;
      if (canHoldAssets) {
        setCharacters((prev) =>
          prev.map((c) => (c.id === card.id ? card : c))
        );
      } else {
        setCharacters((prev) =>
          prev.map((c) => (c.id === card.id ? { ...card, assets: [] } : c))
        );
      }
      void loadSingleCharAssetsFromIdb(card.id).then((existing) => {
        if (!charactersRef.current.some((c) => c.id === card.id)) {
          return;
        }
        const mergedExprTombs = mergeDeletionTombstones(
          existing?.deletedExpressionTombstones,
          card.deletedExpressionTombstones
        );
        const mergedAssetTombs = mergeDeletionTombstones(
          existing?.deletedAssetTombstones,
          card.deletedAssetTombstones
        );
        const mergedAssets = mergeCharAssetsWithTombstones(
          existing?.assets,
          card.assets,
          mergedAssetTombs
        );
        const mergedExpressions =
          card.expressionImages !== undefined
            ? mergeExpressionImageMaps(existing?.expressionImages, card.expressionImages, mergedExprTombs)
            : mergeExpressionImageMaps(existing?.expressionImages, undefined, mergedExprTombs);
        if (
          (activeTabRef.current === 'chat' ||
            activeTabRef.current === 'workshop' ||
            activeTabRef.current === 'asset_studio') &&
          activeCharIdRef.current === card.id
        ) {
          hydratedAssetCharIdRef.current = card.id;
          setCharacters((prev) =>
            prev.map((c) =>
              c.id === card.id
                ? {
                    ...c,
                    assets: mergedAssets,
                    expressionImages:
                      Object.keys(mergedExpressions).length > 0 ? mergedExpressions : undefined,
                    ...(Object.keys(mergedExprTombs).length > 0
                      ? { deletedExpressionTombstones: mergedExprTombs }
                      : {}),
                    ...(Object.keys(mergedAssetTombs).length > 0
                      ? { deletedAssetTombstones: mergedAssetTombs }
                      : {}),
                  }
                : c
            )
          );
        }
        void saveCharAssetsToIdb(
          card.id,
          mergedAssets,
          card.avatar || existing?.avatar || '',
          mergedExpressions,
          {
            deletedExpressionTombstones: mergedExprTombs,
            deletedAssetTombstones: mergedAssetTombs,
          }
        );
      });
    } else {
      // Never wipe existing IDB assets or pre-existing expressions when updates arrive before hydration finishes
      setCharacters((prev) =>
        prev.map((c) =>
          c.id === card.id
            ? {
                ...card,
                assets: c.assets,
                expressionImages:
                  card.expressionImages !== undefined
                    ? mergeExpressionImageMaps(c.expressionImages, card.expressionImages)
                    : c.expressionImages,
              }
            : c
        )
      );
      if (card.expressionImages !== undefined) {
        void mergeCharExpressionImagesInIdb(card.id, card.expressionImages).then((merged) => {
          const count = Object.keys(merged).length;
          setExpressionCountsByChar((prev) =>
            prev[card.id] === count ? prev : { ...prev, [card.id]: count }
          );
        });
      } else {
        void updateCharAvatarInIdb(card.id, card.avatar);
      }
    }
  }, []);

  const totalMessages = Object.values(sessionsByChar).reduce(
    (sum, sessions) =>
      sum + sessions.reduce((s2, sess) => s2 + sess.messages.length, 0),
    0
  );

  const activePersona = useMemo(
    () => personas.find((p) => p.id === activePersonaId) || personas[0],
    [personas, activePersonaId]
  );
  const effectiveUserName =
    activePersona?.name?.trim() || settings.userPersonaName || '사용자';

  const localizedAppTitles: Record<Exclude<AppTab, 'pack'>, string> = {
    home: t('app.home'),
    apps: '미니앱',
    personas: '페르소나',
    store: '스토어',
    risu: t('app.risu'),
    chat: t('app.chat'),
    group: t('app.group'),
    ltm: t('app.ltm'),
    image: t('app.image'),
    sd_studio: 'Lana',
    webui: '웹 스튜디오',
    workshop: t('app.workshop'),
    asset_studio: '에셋 스튜디오',
    rpgmaker: t('app.rpgmaker'),
    locale: t('app.locale'),
    media: t('app.media'),
    tag_dict: '한국어 태그 사전',
    models: t('app.settings'),
    model_hub: '모델 허브',
    aicore: 'AI Core 실험실',
    presets: t('app.presets'),
    agents: '에이전트',
    server_hub: '서버 · 기기 연동',
    hw_accel: isDesktopApp() ? '기기 성능 · 하드웨어 가속' : 'Hexagon NPU',
    settings: t('app.settings'),
  };

  const currentHeaderTitle =
    activeTab === 'pack'
      ? activeCustomPack?.name || t('app.pack')
      : localizedAppTitles[activeTab] || APP_TITLES[activeTab];

  const mountedTabSet = useMemo(() => {
    const set = new Set<AppTab>(tabStack);
    set.add(activeTab === 'models' ? 'settings' : activeTab);
    return set;
  }, [tabStack, activeTab]);

  const latestChatPreview = useMemo<LatestChatPreview | null>(() => {
    const targetChar = characters.find((c) => c.id === activeCharId) || characters[0];
    if (!targetChar) return null;
    const list = sessionsByChar[targetChar.id] || [];
    const sess =
      list.find((s) => s.id === activeSessionByChar[targetChar.id]) || list[0] || null;
    const lastMsg = sess?.messages?.[sess.messages.length - 1];
    const rawSnippet = (lastMsg?.content || targetChar.firstMessage || '').replace(/\s+/g, ' ').trim();
    return {
      charName: targetChar.nickname?.trim() || targetChar.name || '새 대화',
      charAvatar: targetChar.avatar || undefined,
      snippet: rawSnippet ? rawSnippet.slice(0, 88) : '탭해서 바로 대화를 이어가세요',
      sessionName: sess?.name,
    };
  }, [characters, activeCharId, sessionsByChar, activeSessionByChar]);

  const isImmersiveGame = immersiveGameActive && activeTab === 'rpgmaker';
  const showBottomDock = false;
  const hideGlobalHeader =
    isImmersiveGame ||
    activeTab === 'home' ||
    activeTab === 'apps' ||
    activeTab === 'personas' ||
    activeTab === 'chat' ||
    activeTab === 'group' ||
    activeTab === 'store' ||
    (activeTab === 'asset_studio' && assetStudioInstalled) ||
    activeTab === 'settings' ||
    activeTab === 'models';

  const handleCycleTheme = useCallback(() => {
    const nextTheme =
      settings.theme === 'system'
        ? 'light'
        : settings.theme === 'light'
          ? 'dark'
          : 'system';
    updateSettings({ theme: nextTheme });
  }, [settings.theme, updateSettings]);

  return (
    <MotionConfig reducedMotion={settings.smoothMotionEnabled === false ? 'always' : 'user'}>
    <div className="relative flex flex-col h-[100dvh] w-full overflow-hidden text-[#1E293B] dark:text-[#F1F5F9]">
      <LiquidGlassDefs enabled={settings.liquidGlassEnabled !== false} />
      {/* Fixed Ambient Backdrop or Custom Wallpaper Layer */}
      {wallpaper.dataUrl ? (
        <div aria-hidden="true" className="fixed inset-0 z-0 pointer-events-none overflow-hidden bg-[#FFFFFF] dark:bg-[#0F1117]">
          <img
            src={wallpaper.dataUrl}
            alt=""
            className="w-full h-full object-cover select-none"
          />
          <div
            className="absolute inset-0 bg-black dark:bg-[#0F1117]"
            style={{ opacity: Math.min(0.85, Math.max(0, wallpaper.dim / 100)) }}
          />
        </div>
      ) : (
        <AmbientWaterBackdrop />
      )}

      {/* Slim Translucent Sub-View Header (Back + Title + Module Actions + Theme) */}
      {!hideGlobalHeader && (
      <header className="kora-header relative shrink-0 pt-[var(--safe-top)] z-30">
        <div className="kora-header-inner h-[52px] flex items-center justify-between gap-2 px-3 sm:px-5 pl-[max(0.75rem,var(--safe-left))] pr-[max(0.75rem,var(--safe-right))]">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => stepBackNavigation('ui')}
              className="kora-press h-11 min-h-[44px] min-w-[44px] max-w-full px-2 -ml-1 rounded-xl flex items-center gap-2 text-sm font-semibold text-[var(--kora-text)] hover:bg-black/5 dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap"
              aria-label={t('nav.back')}
            >
              <ArrowLeft className="w-5 h-5 shrink-0" />
              <span className="truncate text-[15px]">
                {currentHeaderTitle}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <div ref={setHeaderActionsEl} className="flex items-center gap-0.5 shrink-0" />
            <button
              type="button"
              onClick={handleCycleTheme}
              className="kora-press h-11 w-11 min-w-[44px] min-h-[44px] rounded-xl text-[var(--kora-text-secondary)] hover:bg-black/5 dark:hover:bg-white/[0.08] flex items-center justify-center shrink-0"
              aria-label={t('theme.switchAria')}
              title={t('theme.switchAria')}
            >
              <AnimatePresence mode="wait" initial={false}>
                {settings.theme === 'system' ? (
                  <motion.span
                    key="system"
                    initial={{ scale: 0.75, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.75, opacity: 0 }}
                    transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                    className="flex items-center justify-center"
                  >
                    <Monitor className="w-4 h-4 text-[var(--kora-accent-text)]" />
                  </motion.span>
                ) : settings.theme === 'light' ? (
                  <motion.span
                    key="sun"
                    initial={{ rotate: -45, scale: 0.7, opacity: 0 }}
                    animate={{ rotate: 0, scale: 1, opacity: 1 }}
                    exit={{ rotate: 45, scale: 0.7, opacity: 0 }}
                    transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                    className="flex items-center justify-center"
                  >
                    <Sun className="w-4 h-4 text-amber-400" />
                  </motion.span>
                ) : (
                  <motion.span
                    key="moon"
                    initial={{ rotate: 45, scale: 0.7, opacity: 0 }}
                    animate={{ rotate: 0, scale: 1, opacity: 1 }}
                    exit={{ rotate: -45, scale: 0.7, opacity: 0 }}
                    transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                    className="flex items-center justify-center"
                  >
                    <Moon className="w-4 h-4 text-slate-300" />
                  </motion.span>
                )}
              </AnimatePresence>
            </button>
          </div>
        </div>
      </header>
      )}

      {/* Main Content Viewport — Persistent Home Layer + Overlapping GPU-Composited Mini-App Layer */}
      <WavefrontTransitionContext.Provider value={wavefrontContextValue}>
      <main
        className={`relative z-10 flex-1 min-h-0 overflow-hidden ${
          showBottomDock || isImmersiveGame || activeTab === 'group'
            ? 'pb-0'
            : 'pb-[var(--safe-bottom)]'
        }`}
      >
        {/* Mount HomeLauncher only when visible or transitioning to save mobile WebView DOM/GPU RAM */}
        {(activeTab === 'home' || homeLaunching) && (
          <div
            aria-hidden={activeTab !== 'home'}
            className={`kora-layer-home ${
              homeLaunching
                ? 'kora-layer-home-receding'
                : activeTab === 'home' && wavefrontState?.phase === 'exiting'
                  ? 'kora-layer-home-returning'
                  : activeTab !== 'home'
                    ? 'kora-layer-home-hidden'
                    : ''
            }`}
          >
            <HomeLauncher
              models={models}
              settings={settings}
              cartridges={visibleCartridges}
              characters={characters}
              activeCharId={activeCharId}
              sessionsByChar={sessionsByChar}
              latestChat={latestChatPreview}
              activePresetName={presets.find((p) => p.id === activePresetId)?.name}
              presetCount={presets.length}
              isLaunching={homeLaunching}
              onUpdateSettings={updateSettings}
              onOpenApp={(app, origin, accent) =>
                triggerHomeDropletLaunch(origin, accent || '#38BDF8', () =>
                  navigateToTab(app)
                )
              }
              onSelectCharacterAndChat={(charId, origin) =>
                triggerHomeDropletLaunch(origin, '#38BDF8', () => {
                  setActiveCharId(charId);
                  navigateToTab('chat');
                })
              }
              onSelectSessionAndChat={(charId, sessionId, origin) =>
                triggerHomeDropletLaunch(origin, '#38BDF8', () => {
                  setActiveCharId(charId);
                  setActiveSessionByChar((prev) => ({ ...prev, [charId]: sessionId }));
                  navigateToTab('chat');
                })
              }
              onStartNewChat={(origin) =>
                triggerHomeDropletLaunch(origin, '#38BDF8', () => {
                  const targetChar =
                    characters.find((c) => c.id === activeCharId) || characters[0];
                  if (targetChar) {
                    const existing = sessionsByChar[targetChar.id] || [];
                    const fresh = createInitialSessionForChar(targetChar, undefined, {
                      forceUniqueId: true,
                    });
                    fresh.name = `새 대화 #${existing.length + 1}`;
                    fresh.updatedAt = new Date().toISOString();
                    setSessionsByChar((prev) => ({
                      ...prev,
                      [targetChar.id]: [fresh, ...(prev[targetChar.id] || [])],
                    }));
                    setActiveSessionByChar((prev) => ({
                      ...prev,
                      [targetChar.id]: fresh.id,
                    }));
                    setActiveCharId(targetChar.id);
                  }
                  navigateToTab('chat');
                })
              }
              onOpenWorkshop={(origin) =>
                triggerHomeDropletLaunch(origin, '#38BDF8', () =>
                  navigateToTab('workshop')
                )
              }
              onLaunchCartridge={(pack, origin) =>
                triggerHomeDropletLaunch(origin, pack.accent || '#38BDF8', () => {
                  void handleLaunchCartridge(pack);
                })
              }
              onEjectCartridge={handleEjectCartridge}
              onMoveCartridge={handleMoveCartridge}
              onOpenVault={() => navigateToTab('store')}
              onOpenModelHub={(ctx, origin) =>
                triggerHomeDropletLaunch(origin, '#38BDF8', () =>
                  openModelHubWithContext(ctx)
                )
              }
            />
          </div>
        )}

        <Suspense
          fallback={
            <div className="kora-layer-app p-4 sm:p-6 max-w-2xl mx-auto w-full space-y-3">
              <div className="kora-skeleton h-10 w-44 rounded-xl" />
              <SkeletonRowList rows={4} />
            </div>
          }
        >
        {mountedTabSet.has('personas') && (
          <KeepAliveTabLayer active={activeTab === 'personas'}>
            <PersonasView
              active={activeTab === 'personas'}
              characters={characters}
              activeCharId={activeCharId}
              settings={settings}
              personas={personas}
              activePersonaId={activePersonaId}
              expressionCountsByChar={expressionCountsByChar}
              assetStudioInstalled={assetStudioInstalled}
              onSelectPersona={handleSelectPersona}
              onAddPersona={handleAddPersona}
              onUpdatePersona={handleUpdatePersona}
              onDeletePersona={handleDeletePersona}
              onUpdateSettings={updateSettings}
              onBack={() => stepBackNavigation('ui')}
              onSelectCharacter={(charId) => {
                setActiveCharId(charId);
                navigateToTab('home');
              }}
              onChatWithCharacter={(charId) => {
                setActiveCharId(charId);
                navigateToTab('chat');
              }}
              onOpenWorkshopAiConsult={() => {
                setWorkshopInitialTab('copilot');
                navigateToTab('workshop');
              }}
              onOpenWorkshop={() => {
                setWorkshopInitialTab('character');
                navigateToTab('workshop');
              }}
              onAddCharacter={handleAddCharacter}
              onDeleteCharacter={handleDeleteCharacter}
              onEditCharacterInWorkshop={(charId) => {
                setActiveCharId(charId);
                setWorkshopInitialTab('character');
                navigateToTab('workshop');
              }}
              onOpenAssetStudio={
                assetStudioInstalled
                  ? (charId) => {
                      setActiveCharId(charId);
                      navigateToTab('asset_studio');
                    }
                  : undefined
              }
            />
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('apps') && (
          <KeepAliveTabLayer active={activeTab === 'apps'}>
            <MiniAppsLauncherView
              active={activeTab === 'apps'}
              cartridges={visibleCartridges}
              allCartridges={cartridges}
              initialMode="apps"
              onBack={() => stepBackNavigation('ui')}
              onLaunchCartridge={(pack) => void handleLaunchCartridge(pack)}
              onToggleMount={handleToggleMountCartridge}
              onSetCartridgeMounted={handleSetCartridgeMounted}
              onAddCartridge={handleAddCartridge}
              onDeleteCartridge={handleDeleteCartridge}
              onOpenSlot={(slot) => handleOpenOtaSlot(slot)}
              onOpenRisu={() => navigateToTab('risu')}
              onOpenMiniApp={(extId) => handleOpenMiniAppById(extId)}
            />
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('store') && (
          <KeepAliveTabLayer active={activeTab === 'store'}>
            <MiniAppsLauncherView
              active={activeTab === 'store'}
              cartridges={visibleCartridges}
              allCartridges={cartridges}
              initialMode="store"
              onBack={() => stepBackNavigation('ui')}
              onLaunchCartridge={(pack) => void handleLaunchCartridge(pack)}
              onToggleMount={handleToggleMountCartridge}
              onSetCartridgeMounted={handleSetCartridgeMounted}
              onAddCartridge={handleAddCartridge}
              onDeleteCartridge={handleDeleteCartridge}
              onOpenSlot={(slot) => handleOpenOtaSlot(slot)}
              onOpenRisu={() => navigateToTab('risu')}
              onOpenMiniApp={(extId) => handleOpenMiniAppById(extId)}
            />
          </KeepAliveTabLayer>
        )}
        {/* Persistent RisuAI Layer: stays mounted after first launch until Memory Cleanup releases it */}
        {risuVisited && (
          <div
            aria-hidden={activeTab !== 'risu'}
            data-wavefront={activeTab === 'risu' ? wavefrontState?.phase : undefined}
            onAnimationEnd={(e) => {
              if (
                e.target === e.currentTarget &&
                activeTab === 'risu' &&
                wavefrontState &&
                wavefrontState.phase === 'entering'
              ) {
                completeWavefrontEnter(wavefrontState.id);
              }
            }}
            style={
              activeTab === 'risu' && wavefrontState
                ? ({
                    '--ripple-x': `${wavefrontState.x}px`,
                    '--ripple-y': `${wavefrontState.y}px`,
                    '--ripple-r': `${wavefrontState.radius}px`,
                    contain: 'layout style',
                  } as React.CSSProperties)
                : { contain: 'layout style' }
            }
            className={
              activeTab === 'risu'
                ? 'kora-layer-app'
                : 'invisible opacity-0 pointer-events-none absolute inset-0 -z-10'
            }
          >
            <RisuFullMiniApp
              isActive={activeTab === 'risu'}
              settings={settings}
              onUpdateSettings={updateSettings}
              onOpenLiteChat={() => navigateToTab('chat')}
              pendingCardImport={pendingRisuCardImport}
              onConsumePendingCardImport={() => setPendingRisuCardImport(null)}
            />
          </div>
        )}

        {mountedTabSet.has('chat') && (
          <KeepAliveTabLayer active={activeTab === 'chat'}>
              <ChatWorkspace
                onBack={() => stepBackNavigation('ui')}
                characters={characters}
                activeCharId={activeCharId}
                onSelectChar={setActiveCharId}
                onAddCharacter={handleAddCharacter}
                onUpdateCharacter={persistCharacterUpdate}
                onDeleteCharacter={handleDeleteCharacter}
                presets={presetsInstalled ? presets : []}
                activePresetId={presetsInstalled ? activePresetId : ''}
                onSelectPreset={setActivePresetId}
                onAddPreset={handleAddPreset}
                onUpdatePreset={handleUpdatePreset}
                onDeletePreset={(id) => {
                  recordSyncDeletion('presets', id);
                  setPresets((prev) => {
                    const next = prev.filter((x) => x.id !== id);
                    if (activePresetId === id) setActivePresetId(next[0]?.id || '');
                    return next;
                  });
                  scheduleImmediateDeleteFlush();
                }}
                sessionsByChar={sessionsByChar}
                activeSessionByChar={activeSessionByChar}
                onSelectSession={(charId, sessionId) =>
                  setActiveSessionByChar((prev) => ({ ...prev, [charId]: sessionId }))
                }
                onUpdateSessions={(charId, nextSessions, nextActiveId) => {
                  const prevList = syncSnapshotRef.current.sessionsByChar[charId] || [];
                  const nextIds = new Set(nextSessions.map((s) => s.id));
                  const removed = prevList.filter((s) => !nextIds.has(s.id));
                  if (removed.length > 0) {
                    recordSyncDeletions(
                      removed.map((s) => ({ namespace: 'chats' as const, id: `solo:${charId}:${s.id}` }))
                    );
                  }
                  setSessionsByChar((prev) => ({ ...prev, [charId]: nextSessions }));
                  if (nextActiveId) {
                    setActiveSessionByChar((prev) => ({
                      ...prev,
                      [charId]: nextActiveId,
                    }));
                  }
                  if (removed.length > 0) {
                    scheduleImmediateDeleteFlush();
                  }
                }}
                onPatchSession={handlePatchSession}
                personas={personas}
                activePersonaId={activePersonaId}
                onSelectPersona={handleSelectPersona}
                onAddPersona={handleAddPersona}
                onUpdatePersona={handleUpdatePersona}
                onDeletePersona={handleDeletePersona}
                models={models}
                settings={settings}
                onUpdateSettings={updateSettings}
                onOpenModelsApp={() => navigateToTab('models')}
                onOpenSettingsApp={() => navigateToTab('settings')}
                onOpenQuickModelRouting={() => setQuickModelRoutingOpen(true)}
                onOpenAiCore={() => navigateToTab('aicore')}
                onOpenImageStudio={() => navigateToTab('image')}
                onOpenSdStudio={() => navigateToTab('sd_studio')}
                onOpenFullRisu={() => navigateToTab('risu')}
                onOpenModelHub={openModelHubWithContext}
                ltmMemories={ltmInstalled ? ltmMemories : []}
                ltmSettings={
                  ltmInstalled
                    ? ltmSettings
                    : { ...ltmSettings, enabled: false, autoSummarize: false }
                }
                onAddLtmMemory={ltmInstalled ? handleAddAutoLtmMemory : undefined}
                onOpenGroupChat={() => navigateToTab('group')}
                onOpenWorkshop={() => {
                  setWorkshopInitialTab('character');
                  navigateToTab('workshop');
                }}
                onOpenAssetStudio={
                  assetStudioInstalled ? () => navigateToTab('asset_studio') : undefined
                }
                onOpenLtm={(sessionId) => {
                  setLtmInitialSessionId(sessionId || null);
                  navigateToTab('ltm');
                }}
                worldviews={groupWorldviews}
                risuModules={risuModules}
                onUpdateRisuModule={handleUpdateRisuModule}
              />
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('group') && (
          <KeepAliveTabLayer active={activeTab === 'group'}>
            {groupInstalled ? (
              <GroupChatView
                onBack={() => stepBackNavigation('ui')}
                onUpdateSettings={updateSettings}
                characters={characters}
                worldviews={groupWorldviews}
                groupSessions={groupSessions}
                activeGroupId={activeGroupId}
                onSelectGroup={setActiveGroupId}
                onAddGroup={(session) => {
                  const stamped = { ...session, updatedAt: new Date().toISOString() };
                  setGroupSessions((prev) => [stamped, ...prev]);
                  setActiveGroupId(stamped.id);
                }}
                onUpdateGroup={(session) => {
                  const stamped = { ...session, updatedAt: new Date().toISOString() };
                  setGroupSessions((prev) =>
                    prev.map((g) => (g.id === stamped.id ? stamped : g))
                  );
                }}
                onPatchGroup={(groupId, updater) =>
                  setGroupSessions((prev) =>
                    prev.map((g) =>
                      g.id === groupId
                        ? { ...updater(g), updatedAt: new Date().toISOString() }
                        : g
                    )
                  )
                }
                onDeleteGroup={(id) => {
                  recordSyncDeletion('chats', `group:${id}`);
                  setGroupSessions((prev) => {
                    const next = prev.filter((g) => g.id !== id);
                    if (activeGroupId === id) setActiveGroupId(next[0]?.id || '');
                    return next;
                  });
                  scheduleImmediateDeleteFlush();
                }}
                ltmMemories={ltmInstalled ? ltmMemories : []}
                ltmSettings={
                  ltmInstalled
                    ? ltmSettings
                    : { ...ltmSettings, enabled: false, autoSummarize: false }
                }
                onAddLtmMemory={handleAddAutoLtmMemory}
                presets={presetsInstalled ? presets : []}
                activePresetId={presetsInstalled ? activePresetId : ''}
                onSelectPreset={setActivePresetId}
                personas={personas}
                activePersonaId={activePersonaId}
                models={models}
                settings={settings}
                onOpenWorldviewEditor={() => {
                  setWorkshopInitialTab('worldview');
                  navigateToTab('workshop');
                }}
                onOpenWorkshop={() => {
                  setWorkshopInitialTab('character');
                  navigateToTab('workshop');
                }}
                onOpenLtmView={(sessionId) => {
                  setLtmInitialSessionId(sessionId || null);
                  navigateToTab('ltm');
                }}
                onOpenSettings={() => navigateToTab('settings')}
                onOpenModels={() => navigateToTab('models')}
                onOpenQuickModelRouting={() => setQuickModelRoutingOpen(true)}
                onOpenAiCore={() => navigateToTab('aicore')}
                onOpenModelHub={openModelHubWithContext}
                risuModules={risuModules}
              />
            ) : (
              <OtaSlotInstallCard
                slot="group_chat"
                title="그룹 대화"
                description="그룹 대화 미니앱을 설치하면 다중 캐릭터 그룹 대화와 공유 세계관을 사용할 수 있습니다."
                isBuiltinFeature
                onInstallBuiltin={() => handleSetCartridgeMounted('pack-group', true)}
                onGoHome={() => navigateToTab('home')}
                onOpenStore={() => setVaultOpen(true)}
              />
            )}
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('ltm') && (
          <KeepAliveTabLayer active={activeTab === 'ltm'}>
            {ltmInstalled ? (
              <LtmConstellationView
                memories={ltmMemories}
                ltmSettings={ltmSettings}
                settings={settings}
                models={models}
                characters={characters}
                groupSessions={groupSessions}
                sessionsByChar={sessionsByChar}
                userName={effectiveUserName}
                initialFilterSessionId={ltmInitialSessionId}
                onUpdateLtmSettings={(patch) => {
                  if (typeof patch.activeHypaPresetId === 'string') {
                    touchActiveHypaPresetUpdatedAt();
                  }
                  setLtmSettings((prev) => {
                    const next = { ...prev, ...patch };
                    if (Array.isArray(prev.hypaPresets) && Array.isArray(patch.hypaPresets)) {
                      const nextIds = new Set(patch.hypaPresets.map((p) => p?.id).filter(Boolean));
                      const removed = prev.hypaPresets
                        .map((p) => p?.id)
                        .filter((id): id is string => Boolean(id && !nextIds.has(id)));
                      if (removed.length > 0) {
                        recordSyncDeletions(
                          removed.map((id) => ({ namespace: 'ltm' as const, id: `hypa-preset:${id}` }))
                        );
                      }
                    }
                    return next;
                  });
                }}
                onAddMemory={(node) =>
                  setLtmMemories((prev) => [
                    { ...node, updatedAt: new Date().toISOString() },
                    ...prev,
                  ])
                }
                onUpdateMemory={(node) =>
                  setLtmMemories((prev) =>
                    prev.map((m) =>
                      m.id === node.id
                        ? { ...node, updatedAt: new Date().toISOString() }
                        : m
                    )
                  )
                }
                onDeleteMemory={(id) => {
                  recordSyncDeletion('ltm', id);
                  setLtmMemories((prev) => prev.filter((m) => m.id !== id));
                  scheduleImmediateDeleteFlush();
                }}
                onBulkDeleteMemories={(req: BulkDeleteMemoryRequest) => {
                  const targets = computeBulkDeleteMemoryTargets(
                    ltmMemories,
                    sessionsByChar,
                    groupSessions,
                    req
                  );
                  if (targets.deleteIds.length === 0) return;
                  const delSet = new Set(targets.deleteIds);
                  recordSyncDeletions(targets.deleteIds.map((id) => ({ namespace: 'ltm' as const, id })));
                  setLtmMemories((prev) => prev.filter((m) => !delSet.has(m.id)));
                  if (targets.affectedSoloSessionKeys.length > 0) {
                    const byChar = new Map<string, Set<string>>();
                    for (const k of targets.affectedSoloSessionKeys) {
                      if (!byChar.has(k.charId)) byChar.set(k.charId, new Set());
                      byChar.get(k.charId)!.add(k.sessionId);
                    }
                    setSessionsByChar((prev) => {
                      const next = { ...prev };
                      for (const [cid, sids] of byChar.entries()) {
                        next[cid] = (next[cid] || []).map((s) =>
                          sids.has(s.id) ? { ...s, ltmLastSummarizedCount: 0 } : s
                        );
                      }
                      return next;
                    });
                  }
                  if (targets.affectedGroupIds.length > 0) {
                    const gSet = new Set(targets.affectedGroupIds);
                    setGroupSessions((prev) =>
                      prev.map((g) => (gSet.has(g.id) ? { ...g, ltmLastSummarizedCount: 0 } : g))
                    );
                  }
                  void clearPersistentEmbeddingCache().catch(() => undefined);
                  scheduleImmediateDeleteFlush();
                }}
                onImportMemories={(nodes) =>
                  setLtmMemories((prev) => {
                    const existing = new Set(prev.map((m) => m.id));
                    const fresh = nodes.filter((n) => !existing.has(n.id));
                    return [...fresh, ...prev];
                  })
                }
                onOpenGroupChat={() => navigateToTab('group')}
                onOpenSoloChat={() => navigateToTab('chat')}
                smoothMotionEnabled={settings.smoothMotionEnabled !== false}
              />
            ) : (
              <OtaSlotInstallCard
                slot="memory_docs"
                title="장기 기억 · 문서"
                description="장기 기억 · 문서 미니앱을 설치하면 대화 기억 별자리와 한국어 참조 문서 검색을 사용할 수 있습니다."
                isBuiltinFeature
                onInstallBuiltin={() => handleSetCartridgeMounted('pack-ltm', true)}
                onGoHome={() => navigateToTab('home')}
                onOpenStore={() => setVaultOpen(true)}
              />
            )}
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('image') && (
          <KeepAliveTabLayer active={activeTab === 'image'}>
            {galleryInstalled ? (
              <UnifiedGalleryView
                settings={settings}
                characters={characters}
                activeCharId={activeCharId}
                onSetCharacterAvatar={(charId, dataUrl) => {
                  void ensureIndependentImageDataUrl(dataUrl).then((independentUrl) => {
                    const finalUrl = independentUrl || dataUrl;
                    const nowIso = new Date().toISOString();
                    setCharacters((prev) =>
                      prev.map((c) => (c.id === charId ? { ...c, avatar: finalUrl, updatedAt: nowIso } : c))
                    );
                    void updateCharAvatarInIdb(charId, finalUrl);
                  });
                }}
                onAddCharacterAsset={(charId, assetName, dataUrl) => {
                  void ensureIndependentImageDataUrl(dataUrl).then((independentUrl) => {
                    const finalUrl = independentUrl || dataUrl;
                    const mimeMatch = finalUrl.match(/^data:(image\/[a-z0-9.+-]+);/i);
                    const mimeType = mimeMatch?.[1]?.toLowerCase() || 'image/png';
                    const ext = mimeType.split('/')[1]?.replace('jpeg', 'jpg').replace('+xml', '') || 'png';
                    const newAsset = {
                      name: assetName,
                      type: mimeType,
                      ext,
                      dataUrl: finalUrl,
                    };
                    setCharacters((prev) =>
                      prev.map((c) => {
                        if (c.id !== charId) return c;
                        if (hydratedAssetCharIdRef.current !== charId && c.assets.length === 0) {
                          return c;
                        }
                        const nextAssets = [
                          ...c.assets.filter(
                            (a) => a.name.toLowerCase() !== assetName.toLowerCase()
                          ),
                          newAsset,
                        ];
                        return { ...c, assets: nextAssets };
                      })
                    );
                    void upsertCharAssetInIdb(charId, newAsset);
                  });
                }}
                onImportCharacterCard={(card) => {
                  handleAddCharacter(card);
                  setActiveCharId(card.id);
                }}
                onOpenWebUi={() => navigateToTab('webui')}
                onOpenSdStudio={() => navigateToTab('sd_studio')}
                onSetWallpaper={(dataUrl) => handleChangeWallpaper(dataUrl)}
              />
            ) : (
              <OtaSlotInstallCard
                slot="gallery"
                title="갤러리"
                description="갤러리 미니앱을 설치하면 생성된 이미지와 영상을 통합 관리하고 리믹스할 수 있습니다."
                isBuiltinFeature
                onInstallBuiltin={() => handleSetCartridgeMounted('pack-image', true)}
                onGoHome={() => navigateToTab('home')}
                onOpenStore={() => setVaultOpen(true)}
              />
            )}
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('sd_studio') && (
          <KeepAliveTabLayer active={activeTab === 'sd_studio'}>
              {activeLanaSlotMod && activeLanaPack ? (
                <CustomPackRunner
                  pack={activeLanaPack}
                  isActive={activeTab === 'sd_studio'}
                  settings={settings}
                  models={models}
                  characters={characters}
                  activeCharId={activeCharId}
                  sessionsByChar={sessionsByChar}
                  activeSessionByChar={activeSessionByChar}
                  personas={personas}
                  activePersonaId={activePersonaId}
                  ltmMemories={ltmMemories}
                  onUpsertLtmMemories={handleUpsertModuleLtm}
                  onDeleteLtmMemories={handleDeleteModuleLtm}
                  onUpdateSettings={updateSettings}
                  onUpdateCharacter={persistCharacterUpdate}
                  onOpenModelHub={openModelHubWithContext}
                  onNavigate={(target) => navigateToTab(target === 'gallery' ? 'image' : target === 'device_sync' ? 'server_hub' : target)}
                  onOpenMiniApp={handleOpenMiniAppById}
                  headerActionsHost={activeTab === 'sd_studio' ? headerActionsEl : null}
                  slotOverride={{
                    slot: 'lana',
                    moduleId: activeLanaSlotMod.moduleId,
                    version: activeLanaSlotMod.activeVersion,
                    onFallbackToBuiltin: (disableModule) => {
                      if (disableModule) {
                        setRonaModuleEnabled(activeLanaSlotMod.moduleId, false);
                      } else {
                        setSlotLoadBypass((prev) => ({
                          ...prev,
                          lana: `${activeLanaSlotMod.moduleId}@${activeLanaSlotMod.activeVersion}`,
                        }));
                      }
                    },
                  }}
                />
              ) : (
                <OtaSlotInstallCard
                  slot="lana"
                  title="Lana"
                  description="Lana 모듈을 설치하면 로컬 및 PC 이미지 생성 기능을 바로 사용할 수 있습니다."
                  onGoHome={() => navigateToTab('home')}
                  onOpenStore={() => setVaultOpen(true)}
                />
              )}
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('webui') && (
          <KeepAliveTabLayer active={activeTab === 'webui'}>
              {activeWebUiSlotMod && activeWebUiPack ? (
                <CustomPackRunner
                  pack={activeWebUiPack}
                  isActive={activeTab === 'webui'}
                  settings={settings}
                  models={models}
                  characters={characters}
                  activeCharId={activeCharId}
                  sessionsByChar={sessionsByChar}
                  activeSessionByChar={activeSessionByChar}
                  personas={personas}
                  activePersonaId={activePersonaId}
                  ltmMemories={ltmMemories}
                  onUpsertLtmMemories={handleUpsertModuleLtm}
                  onDeleteLtmMemories={handleDeleteModuleLtm}
                  onUpdateSettings={updateSettings}
                  onUpdateCharacter={persistCharacterUpdate}
                  onOpenModelHub={openModelHubWithContext}
                  onNavigate={(target) => navigateToTab(target === 'gallery' ? 'image' : target === 'device_sync' ? 'server_hub' : target)}
                  onOpenMiniApp={handleOpenMiniAppById}
                  headerActionsHost={activeTab === 'webui' ? headerActionsEl : null}
                  slotOverride={{
                    slot: 'webui-studio',
                    moduleId: activeWebUiSlotMod.moduleId,
                    version: activeWebUiSlotMod.activeVersion,
                    onFallbackToBuiltin: (disableModule) => {
                      if (disableModule) {
                        setRonaModuleEnabled(activeWebUiSlotMod.moduleId, false);
                      } else {
                        setSlotLoadBypass((prev) => ({
                          ...prev,
                          'webui-studio': `${activeWebUiSlotMod.moduleId}@${activeWebUiSlotMod.activeVersion}`,
                        }));
                      }
                    },
                  }}
                />
              ) : (
                <OtaSlotInstallCard
                  slot="webui-studio"
                  title="웹 스튜디오"
                  description="웹 스튜디오 모듈을 설치하면 원격 ComfyUI·Forge 연결과 생성 이미지 갤러리 회수를 사용할 수 있습니다."
                  onGoHome={() => navigateToTab('home')}
                  onOpenStore={() => setVaultOpen(true)}
                />
              )}
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('workshop') && (
          <KeepAliveTabLayer active={activeTab === 'workshop'}>
            {workshopInstalled ? (
              <CharacterWorkshopView
                characters={characters}
                activeCharId={activeCharId}
                onSelectChar={setActiveCharId}
                onAddCharacter={handleAddCharacter}
                onUpdateCharacter={persistCharacterUpdate}
                onDeleteCharacter={handleDeleteCharacter}
                worldviews={groupWorldviews}
                activeWorldviewId={activeWorldviewId}
                onSelectWorldview={setActiveWorldviewId}
                onAddWorldview={(w) =>
                  setGroupWorldviews((prev) => [
                    { ...w, updatedAt: new Date().toISOString() },
                    ...prev,
                  ])
                }
                onUpdateWorldview={(w) =>
                  setGroupWorldviews((prev) =>
                    prev.map((x) =>
                      x.id === w.id ? { ...w, updatedAt: new Date().toISOString() } : x
                    )
                  )
                }
                onDeleteWorldview={(id) => {
                  let deleted = false;
                  setGroupWorldviews((prev) => {
                    const next = prev.filter((x) => x.id !== id);
                    if (next.length === 0) return prev;
                    deleted = true;
                    recordSyncDeletion('characters', `worldview:${id}`);
                    if (activeWorldviewId === id && next[0]) {
                      setActiveWorldviewId(next[0].id);
                    }
                    return next;
                  });
                  if (deleted) {
                    scheduleImmediateDeleteFlush();
                  }
                }}
                presets={presets}
                activePresetId={activePresetId}
                onSelectPreset={setActivePresetId}
                onAddPreset={handleAddPreset}
                onUpdatePreset={handleUpdatePreset}
                models={models}
                settings={settings}
                ltmMemories={ltmMemories}
                initialTab={workshopInitialTab}
                onSyncFirstMessage={(charId, firstMessage) => {
                  const targetSessionId =
                    activeSessionByChar[charId] || sessionsByChar[charId]?.[0]?.id;
                  if (!targetSessionId) return;
                  handlePatchSession(charId, targetSessionId, (sess) => {
                    if (sess.messages.length === 0) return sess;
                    const first = sess.messages[0];
                    if (first.role !== 'assistant') return sess;
                    return {
                      ...sess,
                      messages: [
                        { ...first, content: firstMessage, greetingIndex: 0 },
                        ...sess.messages.slice(1),
                      ],
                    };
                  });
                }}
                onOpenChat={() => navigateToTab('chat')}
                onOpenGroupChat={() => navigateToTab('group')}
                onOpenSettings={() => navigateToTab('settings')}
                onOpenModels={() => navigateToTab('models')}
                onOpenQuickModelRouting={() => setQuickModelRoutingOpen(true)}
                onOpenAssetStudio={
                  assetStudioInstalled ? () => navigateToTab('asset_studio') : undefined
                }
              />
            ) : (
              <OtaSlotInstallCard
                slot="workshop"
                title="공방"
                description="공방 미니앱을 설치하면 AI 상담으로 캐릭터·세계관·로어북을 제작하고 편집할 수 있습니다."
                isBuiltinFeature
                onInstallBuiltin={() => handleSetCartridgeMounted('pack-workshop', true)}
                onGoHome={() => navigateToTab('home')}
                onOpenStore={() => setVaultOpen(true)}
              />
            )}
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('asset_studio') && (
          <KeepAliveTabLayer active={activeTab === 'asset_studio'}>
            {assetStudioInstalled ? (
              <AssetStudioView
                characters={characters}
                activeCharId={activeCharId}
                isActive={activeTab === 'asset_studio'}
                onSelectChar={setActiveCharId}
                onUpdateCharacter={persistCharacterUpdate}
                onHydrateCharacterMedia={handleHydrateCharacterMedia}
                expressionCountsByChar={expressionCountsByChar}
                models={models}
                settings={settings}
                lanaInstalled={lanaModuleInstalled}
                onOpenStore={() => setVaultOpen(true)}
                onOpenLana={() => navigateToTab('sd_studio')}
                onBack={() => stepBackNavigation('ui')}
              />
            ) : (
              <OtaSlotInstallCard
                slot="asset_studio"
                title="에셋 스튜디오"
                description="에셋 스튜디오 미니앱을 설치하면 캐릭터의 외형과 의상을 고정한 채 다양한 표정·에셋 번들을 한 번에 제작할 수 있습니다."
                isBuiltinFeature
                onInstallBuiltin={() => handleSetCartridgeMounted('pack-asset-studio', true)}
                onGoHome={() => navigateToTab('home')}
                onOpenStore={() => setVaultOpen(true)}
              />
            )}
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('tag_dict') && (
          <KeepAliveTabLayer active={activeTab === 'tag_dict'}>
              {activeTagDictSlotMod && activeTagDictPack ? (
                <CustomPackRunner
                  pack={activeTagDictPack}
                  isActive={activeTab === 'tag_dict'}
                  settings={settings}
                  models={models}
                  characters={characters}
                  activeCharId={activeCharId}
                  sessionsByChar={sessionsByChar}
                  activeSessionByChar={activeSessionByChar}
                  personas={personas}
                  activePersonaId={activePersonaId}
                  ltmMemories={ltmMemories}
                  onUpsertLtmMemories={handleUpsertModuleLtm}
                  onDeleteLtmMemories={handleDeleteModuleLtm}
                  onUpdateSettings={updateSettings}
                  onUpdateCharacter={persistCharacterUpdate}
                  onOpenModelHub={openModelHubWithContext}
                  onNavigate={(target) => navigateToTab(target === 'gallery' ? 'image' : target === 'device_sync' ? 'server_hub' : target)}
                  onOpenMiniApp={handleOpenMiniAppById}
                  headerActionsHost={activeTab === 'tag_dict' ? headerActionsEl : null}
                  slotOverride={{
                    slot: 'tag_dict',
                    moduleId: activeTagDictSlotMod.moduleId,
                    version: activeTagDictSlotMod.activeVersion,
                    onFallbackToBuiltin: (disableModule) => {
                      if (disableModule) {
                        setRonaModuleEnabled(activeTagDictSlotMod.moduleId, false);
                      } else {
                        setSlotLoadBypass((prev) => ({
                          ...prev,
                          tag_dict: `${activeTagDictSlotMod.moduleId}@${activeTagDictSlotMod.activeVersion}`,
                        }));
                      }
                    },
                  }}
                />
              ) : (
                <OtaSlotInstallCard
                  slot="tag_dict"
                  title="한국어 태그 사전"
                  description="한국어 태그 사전 팩을 설치하면 15만 개 한글·영문 태그 검색과 자동완성, 커스텀 태그 관리를 사용할 수 있습니다."
                  onGoHome={() => navigateToTab('home')}
                  onOpenStore={() => setVaultOpen(true)}
                />
              )}
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('rpgmaker') && (
          <KeepAliveTabLayer active={activeTab === 'rpgmaker'}>
              {activeGameSlotMod && activeGamePack ? (
                <CustomPackRunner
                  pack={activeGamePack}
                  isActive={activeTab === 'rpgmaker'}
                  settings={settings}
                  models={models}
                  characters={characters}
                  activeCharId={activeCharId}
                  sessionsByChar={sessionsByChar}
                  activeSessionByChar={activeSessionByChar}
                  personas={personas}
                  activePersonaId={activePersonaId}
                  ltmMemories={ltmMemories}
                  onUpsertLtmMemories={handleUpsertModuleLtm}
                  onDeleteLtmMemories={handleDeleteModuleLtm}
                  onUpdateSettings={updateSettings}
                  onOpenModelHub={openModelHubWithContext}
                  onNavigate={(target) => navigateToTab(target === 'gallery' ? 'image' : target === 'device_sync' ? 'server_hub' : target)}
                  onOpenMiniApp={handleOpenMiniAppById}
                  onImmersiveChange={setImmersiveGameActive}
                  headerActionsHost={activeTab === 'rpgmaker' ? headerActionsEl : null}
                  slotOverride={{
                    slot: 'game-player',
                    moduleId: activeGameSlotMod.moduleId,
                    version: activeGameSlotMod.activeVersion,
                    onFallbackToBuiltin: (disableModule) => {
                      setImmersiveGameActive(false);
                      if (disableModule) {
                        setRonaModuleEnabled(activeGameSlotMod.moduleId, false);
                      } else {
                        setSlotLoadBypass((prev) => ({
                          ...prev,
                          'game-player': `${activeGameSlotMod.moduleId}@${activeGameSlotMod.activeVersion}`,
                        }));
                      }
                    },
                  }}
                />
              ) : (
                <OtaSlotInstallCard
                  slot="game-player"
                  title="게임"
                  description="게임 모듈을 설치하면 게임 실행과 실시간 번역 오버레이를 바로 사용할 수 있습니다."
                  onGoHome={() => navigateToTab('home')}
                  onOpenStore={() => setVaultOpen(true)}
                />
              )}
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('locale') && (
          <KeepAliveTabLayer active={activeTab === 'locale'}>
              {activeEncodingSlotMod && activeEncodingPack ? (
                <CustomPackRunner
                  pack={activeEncodingPack}
                  isActive={activeTab === 'locale'}
                  settings={settings}
                  models={models}
                  characters={characters}
                  activeCharId={activeCharId}
                  sessionsByChar={sessionsByChar}
                  activeSessionByChar={activeSessionByChar}
                  personas={personas}
                  activePersonaId={activePersonaId}
                  ltmMemories={ltmMemories}
                  onUpsertLtmMemories={handleUpsertModuleLtm}
                  onDeleteLtmMemories={handleDeleteModuleLtm}
                  onUpdateSettings={updateSettings}
                  onUpdateCharacter={persistCharacterUpdate}
                  onOpenModelHub={openModelHubWithContext}
                  onNavigate={(target) => navigateToTab(target === 'gallery' ? 'image' : target === 'device_sync' ? 'server_hub' : target)}
                  onOpenMiniApp={handleOpenMiniAppById}
                  headerActionsHost={activeTab === 'locale' ? headerActionsEl : null}
                  slotOverride={{
                    slot: 'encoding-fix',
                    moduleId: activeEncodingSlotMod.moduleId,
                    version: activeEncodingSlotMod.activeVersion,
                    onFallbackToBuiltin: (disableModule) => {
                      if (disableModule) {
                        setRonaModuleEnabled(activeEncodingSlotMod.moduleId, false);
                      } else {
                        setSlotLoadBypass((prev) => ({
                          ...prev,
                          'encoding-fix': `${activeEncodingSlotMod.moduleId}@${activeEncodingSlotMod.activeVersion}`,
                        }));
                      }
                    },
                  }}
                />
              ) : (
                <OtaSlotInstallCard
                  slot="encoding-fix"
                  title="언어 복구"
                  description="언어 복구 모듈을 설치하면 깨진 글자와 압축 파일명을 간편하게 복원할 수 있습니다."
                  onGoHome={() => navigateToTab('home')}
                  onOpenStore={() => setVaultOpen(true)}
                />
              )}
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('media') && (
          <KeepAliveTabLayer active={activeTab === 'media'}>
              {activeMediaSlotMod && activeMediaPack ? (
                <CustomPackRunner
                  pack={activeMediaPack}
                  isActive={activeTab === 'media'}
                  settings={settings}
                  models={models}
                  characters={characters}
                  activeCharId={activeCharId}
                  sessionsByChar={sessionsByChar}
                  activeSessionByChar={activeSessionByChar}
                  personas={personas}
                  activePersonaId={activePersonaId}
                  ltmMemories={ltmMemories}
                  onUpsertLtmMemories={handleUpsertModuleLtm}
                  onDeleteLtmMemories={handleDeleteModuleLtm}
                  onUpdateSettings={updateSettings}
                  onUpdateCharacter={persistCharacterUpdate}
                  onOpenModelHub={openModelHubWithContext}
                  onNavigate={(target) => navigateToTab(target === 'gallery' ? 'image' : target === 'device_sync' ? 'server_hub' : target)}
                  onOpenMiniApp={handleOpenMiniAppById}
                  headerActionsHost={activeTab === 'media' ? headerActionsEl : null}
                  slotOverride={{
                    slot: 'media-player',
                    moduleId: activeMediaSlotMod.moduleId,
                    version: activeMediaSlotMod.activeVersion,
                    onFallbackToBuiltin: (disableModule) => {
                      if (disableModule) {
                        setRonaModuleEnabled(activeMediaSlotMod.moduleId, false);
                      } else {
                        setSlotLoadBypass((prev) => ({
                          ...prev,
                          'media-player': `${activeMediaSlotMod.moduleId}@${activeMediaSlotMod.activeVersion}`,
                        }));
                      }
                    },
                  }}
                />
              ) : (
                <OtaSlotInstallCard
                  slot="media-player"
                  title="미디어"
                  description="미디어 모듈을 설치하면 오프라인 영상 재생과 실시간 자막 생성을 사용할 수 있습니다."
                  onGoHome={() => navigateToTab('home')}
                  onOpenStore={() => setVaultOpen(true)}
                />
              )}
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('aicore') && (
          <KeepAliveTabLayer active={activeTab === 'aicore'}>
              {activeAiCoreSlotMod && activeAiCorePack ? (
                <CustomPackRunner
                  pack={activeAiCorePack}
                  isActive={activeTab === 'aicore'}
                  settings={settings}
                  models={models}
                  characters={characters}
                  activeCharId={activeCharId}
                  sessionsByChar={sessionsByChar}
                  activeSessionByChar={activeSessionByChar}
                  personas={personas}
                  activePersonaId={activePersonaId}
                  ltmMemories={ltmMemories}
                  onUpsertLtmMemories={handleUpsertModuleLtm}
                  onDeleteLtmMemories={handleDeleteModuleLtm}
                  onUpdateSettings={updateSettings}
                  onUpdateCharacter={persistCharacterUpdate}
                  onOpenModelHub={openModelHubWithContext}
                  onNavigate={(target) => navigateToTab(target === 'gallery' ? 'image' : target === 'device_sync' ? 'server_hub' : target)}
                  onOpenMiniApp={handleOpenMiniAppById}
                  headerActionsHost={activeTab === 'aicore' ? headerActionsEl : null}
                  slotOverride={{
                    slot: 'aicore-lab',
                    moduleId: activeAiCoreSlotMod.moduleId,
                    version: activeAiCoreSlotMod.activeVersion,
                    onFallbackToBuiltin: (disableModule) => {
                      if (disableModule) {
                        setRonaModuleEnabled(activeAiCoreSlotMod.moduleId, false);
                      } else {
                        setSlotLoadBypass((prev) => ({
                          ...prev,
                          'aicore-lab': `${activeAiCoreSlotMod.moduleId}@${activeAiCoreSlotMod.activeVersion}`,
                        }));
                      }
                    },
                  }}
                />
              ) : (
                <OtaSlotInstallCard
                  slot="aicore-lab"
                  title="AI Core 실험실"
                  description="AI Core 실험실 미니앱을 설치하면 Gemini Nano 기능 진단, 모델 다운로드, 기능별 모델 연결, 테스트 도구를 사용할 수 있습니다."
                  onGoHome={() => navigateToTab('home')}
                  onOpenStore={() => setVaultOpen(true)}
                />
              )}
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('model_hub') && (
          <KeepAliveTabLayer active={activeTab === 'model_hub'}>
            {modelHubInstalled ? (
              <ModelHubView
                settings={settings}
                models={models}
                onAddModel={(m) => setModels((prev) => [m, ...prev])}
                onUpdateModel={(m) =>
                  setModels((prev) => prev.map((x) => (x.id === m.id ? m : x)))
                }
                onDeleteModel={(id) =>
                  setModels((prev) => prev.filter((x) => x.id !== id))
                }
                onUpdateSettings={updateSettings}
                initialContext={modelHubContext}
                onOpenSettingsApp={() => navigateToTab('settings')}
                onOpenTokenSettingsInApp={openHubTokenSettingsInSettingsView}
                onOpenChat={() => navigateToTab('chat')}
                onOpenSdStudio={() => navigateToTab('sd_studio')}
              />
            ) : (
              <OtaSlotInstallCard
                slot="model_hub"
                title="모델 허브"
                description="모델 허브 미니앱을 설치하면 HuggingFace·Civitai 모델 탐색과 온디바이스 모델 관리를 사용할 수 있습니다."
                isBuiltinFeature
                onInstallBuiltin={() => handleSetCartridgeMounted('pack-model-hub', true)}
                onGoHome={() => navigateToTab('home')}
                onOpenStore={() => setVaultOpen(true)}
              />
            )}
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('presets') && (
          <KeepAliveTabLayer active={activeTab === 'presets'}>
            {presetsInstalled ? (
              <PresetManagerView
                presets={presets}
                activePresetId={activePresetId}
                onSelectPreset={setActivePresetId}
                onAddPreset={handleAddPreset}
                onUpdatePreset={handleUpdatePreset}
                onDeletePreset={(id) => {
                  recordSyncDeletion('presets', id);
                  setPresets((prev) => {
                    const next = prev.filter((x) => x.id !== id);
                    if (activePresetId === id) setActivePresetId(next[0]?.id || '');
                    return next;
                  });
                  scheduleImmediateDeleteFlush();
                }}
                settings={settings}
                onUpdateSettings={updateSettings}
                risuModules={risuModules}
                onAddRisuModule={handleAddRisuModule}
                onUpdateRisuModule={handleUpdateRisuModule}
                onDeleteRisuModule={handleDeleteRisuModule}
              />
            ) : (
              <OtaSlotInstallCard
                slot="presets"
                title="프리셋"
                description="프리셋 미니앱을 설치하면 샘플링·토글·프롬프트 블록·정규식·출력 규칙을 관리할 수 있습니다."
                isBuiltinFeature
                onInstallBuiltin={() => handleSetCartridgeMounted('pack-presets', true)}
                onGoHome={() => navigateToTab('home')}
                onOpenStore={() => setVaultOpen(true)}
              />
            )}
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('agents') && (
          <KeepAliveTabLayer active={activeTab === 'agents'}>
              {activeAgentHubSlotMod && activeAgentHubPack ? (
                <CustomPackRunner
                  pack={activeAgentHubPack}
                  isActive={activeTab === 'agents'}
                  settings={settings}
                  models={models}
                  characters={characters}
                  activeCharId={activeCharId}
                  sessionsByChar={sessionsByChar}
                  activeSessionByChar={activeSessionByChar}
                  personas={personas}
                  activePersonaId={activePersonaId}
                  ltmMemories={ltmMemories}
                  onUpsertLtmMemories={handleUpsertModuleLtm}
                  onDeleteLtmMemories={handleDeleteModuleLtm}
                  onUpdateSettings={updateSettings}
                  onUpdateCharacter={persistCharacterUpdate}
                  onOpenModelHub={openModelHubWithContext}
                  onNavigate={(target) => navigateToTab(target === 'gallery' ? 'image' : target === 'device_sync' ? 'server_hub' : target)}
                  onOpenMiniApp={handleOpenMiniAppById}
                  headerActionsHost={activeTab === 'agents' ? headerActionsEl : null}
                  slotOverride={{
                    slot: 'agent-hub',
                    moduleId: activeAgentHubSlotMod.moduleId,
                    version: activeAgentHubSlotMod.activeVersion,
                    onFallbackToBuiltin: (disableModule) => {
                      if (disableModule) {
                        setRonaModuleEnabled(activeAgentHubSlotMod.moduleId, false);
                      } else {
                        setSlotLoadBypass((prev) => ({
                          ...prev,
                          'agent-hub': `${activeAgentHubSlotMod.moduleId}@${activeAgentHubSlotMod.activeVersion}`,
                        }));
                      }
                    },
                  }}
                />
              ) : (
                <OtaSlotInstallCard
                  slot="agent-hub"
                  title="에이전트"
                  description="에이전트 모듈을 설치하면 맞춤 에이전트, 스킬 카드, 프리셋 템플릿과 가져오기·내보내기를 사용할 수 있습니다."
                  onGoHome={() => navigateToTab('home')}
                  onOpenStore={() => setVaultOpen(true)}
                />
              )}
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('server_hub') && (
          <KeepAliveTabLayer active={activeTab === 'server_hub'}>
              <ServerHubView
                active={activeTab === 'server_hub'}
                settings={settings}
                onUpdateSettings={updateSettings}
              />
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('hw_accel') && (
          <KeepAliveTabLayer active={activeTab === 'hw_accel'}>
              <HwAccelHubView
                settings={settings}
                models={models}
                onUpdateSettings={updateSettings}
                onUpdateModel={(m) =>
                  setModels((prev) => prev.map((x) => (x.id === m.id ? m : x)))
                }
                onUninstalled={() => navigateToTab('home')}
              />
          </KeepAliveTabLayer>
        )}

        {mountedTabSet.has('pack') && activeCustomPack && (
          <KeepAliveTabLayer active={activeTab === 'pack'}>
              <CustomPackRunner
                pack={activeCustomPack}
                isActive={activeTab === 'pack'}
                settings={settings}
                models={models}
                characters={characters}
                activeCharId={activeCharId}
                sessionsByChar={sessionsByChar}
                activeSessionByChar={activeSessionByChar}
                personas={personas}
                activePersonaId={activePersonaId}
                ltmMemories={ltmMemories}
                onUpsertLtmMemories={handleUpsertModuleLtm}
                onDeleteLtmMemories={handleDeleteModuleLtm}
                onUpdateSettings={updateSettings}
                onUpdateCharacter={persistCharacterUpdate}
                onOpenModelHub={openModelHubWithContext}
                onNavigate={(target) => navigateToTab(target === 'gallery' ? 'image' : target === 'device_sync' ? 'server_hub' : target)}
                onOpenMiniApp={handleOpenMiniAppById}
              />
          </KeepAliveTabLayer>
        )}

        {(mountedTabSet.has('settings') || mountedTabSet.has('models')) && (
          <KeepAliveTabLayer active={activeTab === 'settings' || activeTab === 'models'}>
              <EngineSettingsView
                settings={settings}
                models={models}
                activeCharacter={
                  characters.find((c) => c.id === activeCharId) || characters[0] || null
                }
                onAddModel={(m) => setModels((prev) => [m, ...prev])}
                onUpdateModel={(m) =>
                  setModels((prev) => prev.map((x) => (x.id === m.id ? m : x)))
                }
                onDeleteModel={(id) =>
                  setModels((prev) => prev.filter((x) => x.id !== id))
                }
                personas={personas}
                activePersonaId={activePersonaId}
                onSelectPersona={handleSelectPersona}
                onAddPersona={handleAddPersona}
                onUpdatePersona={handleUpdatePersona}
                onDeletePersona={handleDeletePersona}
                onUpdateSettings={updateSettings}
                onExportBackup={handleExportBackup}
                onImportBackup={handleImportBackup}
                onClearHistory={(targets) => {
                  const clearSolo = targets ? Boolean(targets.solo) : true;
                  const clearGroup = Boolean(targets?.group);
                  const clearLtm = Boolean(targets?.ltm);
                  const nextSyncSnapshot = { ...syncSnapshotRef.current };
                  let shouldFlushDeletions = false;
                  if (clearSolo) {
                    const soloDeleteIds = new Set<string>();
                    for (const sourceMap of [sessionsByChar, syncSnapshotRef.current.sessionsByChar]) {
                      for (const [cid, list] of Object.entries(sourceMap || {})) {
                        if (!Array.isArray(list)) continue;
                        for (const s of list) {
                          if (s?.id) soloDeleteIds.add(`solo:${cid}:${s.id}`);
                        }
                      }
                    }
                    for (const c of [...characters, ...syncSnapshotRef.current.characters]) {
                      if (c?.id) soloDeleteIds.add(`solo:${c.id}:session-${c.id}-1`);
                    }
                    if (soloDeleteIds.size > 0) {
                      recordSyncDeletions(
                        Array.from(soloDeleteIds).map((id) => ({
                          namespace: 'chats' as const,
                          id,
                        }))
                      );
                      shouldFlushDeletions = true;
                    }
                    const reset = buildInitialSessionsMap(characters, undefined, {
                      forceUniqueId: true,
                    });
                    setSessionsByChar(reset);
                    nextSyncSnapshot.sessionsByChar = reset;
                    const nextActive: Record<string, string> = {};
                    for (const [cid, list] of Object.entries(reset)) {
                      if (list[0]) nextActive[cid] = list[0].id;
                    }
                    setActiveSessionByChar(nextActive);
                  }
                  if (clearGroup) {
                    const groupDeleteIds = new Set<string>();
                    for (const g of [...groupSessions, ...syncSnapshotRef.current.groupSessions]) {
                      if (g?.id) groupDeleteIds.add(`group:${g.id}`);
                    }
                    if (groupDeleteIds.size > 0) {
                      recordSyncDeletions(
                        Array.from(groupDeleteIds).map((id) => ({
                          namespace: 'chats' as const,
                          id,
                        }))
                      );
                      shouldFlushDeletions = true;
                    }
                    setGroupSessions([]);
                    nextSyncSnapshot.groupSessions = [];
                    setActiveGroupId('');
                  }
                  if (clearLtm) {
                    const ltmDeleteIds = new Set<string>();
                    for (const m of [...ltmMemories, ...syncSnapshotRef.current.ltmMemories]) {
                      if (m?.id) ltmDeleteIds.add(m.id);
                    }
                    if (ltmDeleteIds.size > 0) {
                      recordSyncDeletions(
                        Array.from(ltmDeleteIds).map((id) => ({
                          namespace: 'ltm' as const,
                          id,
                        }))
                      );
                      shouldFlushDeletions = true;
                    }
                    setLtmMemories([]);
                    nextSyncSnapshot.ltmMemories = [];
                    void clearPersistentEmbeddingCache().catch(() => undefined);
                  }
                  syncSnapshotRef.current = nextSyncSnapshot;
                  if (shouldFlushDeletions) {
                    scheduleImmediateDeleteFlush();
                  }
                }}
                onClearSavedTokens={() => {
                  void clearTokensFromDevice();
                  clearElevenLabsModelsCache();
                  updateSettings({
                    llmAccessToken: '',
                    providerApiKeys: {},
                    sdAccessToken: '',
                    imageAccessToken: '',
                    novelAiAccessToken: '',
                    forgeAccessToken: '',
                    comfyAccessToken: '',
                    customImageAccessToken: '',
                    hfToken: '',
                    civitaiToken: '',
                    voiceRouting: settings.voiceRouting
                      ? { ...settings.voiceRouting, elevenLabsApiKey: '' }
                      : settings.voiceRouting,
                    embeddingRouting: settings.embeddingRouting
                      ? { ...settings.embeddingRouting, customApiKey: '' }
                      : settings.embeddingRouting,
                    sdStudio: settings.sdStudio
                      ? {
                          ...settings.sdStudio,
                          models: (settings.sdStudio.models || []).map((m) =>
                            m?.apiKey ? { ...m, apiKey: '' } : m
                          ),
                        }
                      : settings.sdStudio,
                  });
                }}
                onOpenChat={() => navigateToTab('chat')}
                onOpenImageStudio={() => navigateToTab('image')}
                onOpenQuickModelRouting={() => setQuickModelRoutingOpen(true)}
                onOpenSdStudio={() => navigateToTab('sd_studio')}
                onOpenServerHub={() => navigateToTab('server_hub')}
                onOpenHwAccel={() => {
                  if (!getHwAccelModuleState().installed) {
                    installHwAccelModule();
                  }
                  navigateToTab('hw_accel');
                }}
                onOpenModelHub={openModelHubWithContext}
                onOpenPresets={() => navigateToTab('presets')}
                onOpenPersonas={() => navigateToTab('personas')}
                cartridges={cartridges}
                onSetCartridgeMounted={handleSetCartridgeMounted}
                presets={presets}
                activePresetId={activePresetId}
                onSelectPreset={setActivePresetId}
                onUpdateCharacter={persistCharacterUpdate}
                focusHubTokens={settingsFocusHubTokens}
                wallpaperDataUrl={wallpaper.dataUrl}
                wallpaperDim={wallpaper.dim}
                onChangeWallpaper={handleChangeWallpaper}
                customFontName={customFont.name}
                onChangeCustomFont={handleChangeCustomFont}
                initialSection={settingsInitialSection}
                ltmSettings={ltmSettings}
                ltmMemoryCount={ltmMemories.length}
                onUpdateLtmSettings={(patch) => {
                  if (typeof patch.activeHypaPresetId === 'string') {
                    touchActiveHypaPresetUpdatedAt();
                  }
                  setLtmSettings((prev) => {
                    const next = { ...prev, ...patch };
                    if (Array.isArray(prev.hypaPresets) && Array.isArray(patch.hypaPresets)) {
                      const nextIds = new Set(patch.hypaPresets.map((p) => p?.id).filter(Boolean));
                      const removed = prev.hypaPresets
                        .map((p) => p?.id)
                        .filter((id): id is string => Boolean(id && !nextIds.has(id)));
                      if (removed.length > 0) {
                        recordSyncDeletions(
                          removed.map((id) => ({ namespace: 'ltm' as const, id: `hypa-preset:${id}` }))
                        );
                      }
                    }
                    return next;
                  });
                }}
                onOpenLtmView={() => navigateToTab('ltm')}
                messageCount={totalMessages}
                modelCount={models.length}
                onBack={() => stepBackNavigation('ui')}
              />
          </KeepAliveTabLayer>
        )}
        </Suspense>
      </main>
      </WavefrontTransitionContext.Provider>

      {/* Edge Gallery Slide-Over Navigation Drawer (Mounted lazily on first open) */}
      {(drawerEverOpened || drawerOpen) && (
        <Suspense fallback={null}>
          <NavigationDrawer
            open={drawerOpen}
            activeTab={activeTab}
            activePackId={activePackId}
            cartridges={visibleCartridges}
            theme={settings.theme}
            mlKitGenAi={settings.mlKitGenAi}
            presetSummary={
              (() => {
                const active = presets.find((p) => p.id === activePresetId);
                return active ? `활성: ${active.name} · ${presets.length}개` : `미사용 · 보유 ${presets.length}개`;
              })()
            }
            onClose={() => setDrawerOpen(false)}
            onSelectHome={() => navigateToTab('home')}
            onLaunchCartridge={(pack) => void handleLaunchCartridge(pack)}
            onOpenSettings={(section) => {
              setSettingsInitialSection(section);
              navigateToTab('settings');
            }}
            onOpenServerHub={() => navigateToTab('server_hub')}
            onOpenHwAccel={() => {
              if (!getHwAccelModuleState().installed) {
                installHwAccelModule();
              }
              navigateToTab('hw_accel');
            }}
            onOpenVault={() => setVaultOpen(true)}
            onCycleTheme={handleCycleTheme}
          />
        </Suspense>
      )}

      {/* Cartridge Vault Modal (Mounted strictly when open to save RAM) */}
      {vaultOpen && (
        <Suspense fallback={null}>
          <CartridgeVaultModal
            open={vaultOpen}
            cartridges={cartridges}
            onClose={() => setVaultOpen(false)}
            onToggleMount={handleToggleMountCartridge}
            onSetCartridgeMounted={handleSetCartridgeMounted}
            onAddCartridge={handleAddCartridge}
            onDeleteCartridge={handleDeleteCartridge}
            onLaunchCartridge={(pack) => {
              setVaultOpen(false);
              void handleLaunchCartridge(pack);
            }}
            onOpenSlot={(slot) => {
              setVaultOpen(false);
              handleOpenOtaSlot(slot);
            }}
            onOpenRisu={() => {
              setVaultOpen(false);
              navigateToTab('risu');
            }}
            onOpenMiniApp={(extId) => {
              setVaultOpen(false);
              handleOpenMiniAppById(extId);
            }}
          />
        </Suspense>
      )}

      {/* Background Service Modules (`"mode": "background"`) */}
      {installedRonaModules.some((m) => m.mode === 'background' && m.enabled) && (
        <Suspense fallback={null}>
          <RonaBackgroundModulesHost
            modules={installedRonaModules}
            settings={settings}
            models={models}
            characters={characters}
            activeCharId={activeCharId}
            personas={personas}
            activePersonaId={activePersonaId}
            ltmMemories={ltmMemories}
            onUpsertLtmMemories={handleUpsertModuleLtm}
            onDeleteLtmMemories={handleDeleteModuleLtm}
          />
        </Suspense>
      )}

      {/* Home-only Water Droplet Drop & Concentric Glass Ripple Overlay */}
      {dropletEvent && <DropletTransitionOverlay event={dropletEvent} />}

      {/* Global Model Hub Auto-Registration Completion Toast */}
      <AnimatePresence>
        {hubRegisteredToast && (
          <motion.div
            key={hubRegisteredToast.id}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            role="status"
            aria-live="polite"
            className="fixed inset-x-0 bottom-[max(1.25rem,var(--safe-bottom))] z-[65] flex justify-center px-4 pointer-events-none"
          >
            <div className="pointer-events-auto max-w-md w-full rounded-2xl border border-emerald-500/40 bg-slate-900/95 text-white px-3.5 py-2.5 shadow-2xl backdrop-blur-md flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                  <AnimatedCheckmark size={16} />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold truncate">
                    모델 등록 완료 · {hubRegisteredToast.displayName}
                  </p>
                  <p className="text-[12px] text-slate-300 truncate">
                    {hubRegisteredToast.autoSlot === 'draft'
                      ? '보관함에 저장 · 드래프트 모델로 자동 연결됨'
                      : `${hubRegisteredToast.badge} 자동 분류 완료`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleUseRegisteredHubModel(hubRegisteredToast)}
                  className="h-8 px-3 rounded-xl bg-[var(--kora-accent)] hover:bg-[var(--kora-accent-hover)] text-[var(--kora-accent-ink)] text-[12px] font-bold whitespace-nowrap"
                >
                  {hubRegisteredToast.autoSlot === 'draft' ? '드래프트 설정 보기' : '바로 사용하기'}
                </button>
                <button
                  type="button"
                  onClick={() => setHubRegisteredToast(null)}
                  className="p-1 text-slate-400 hover:text-white"
                  aria-label="알림 닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Global Lana (SD Studio) Background Generation Completion Toast */}
      <AnimatePresence>
        {sdCompletedToast && (
          <motion.div
            key={sdCompletedToast.id}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            role="status"
            aria-live="polite"
            onMouseEnter={clearSdToastTimer}
            onMouseLeave={scheduleSdToastDismiss}
            onFocusCapture={clearSdToastTimer}
            onBlurCapture={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                scheduleSdToastDismiss();
              }
            }}
            className={`fixed inset-x-0 z-[66] flex justify-center px-4 pointer-events-none ${
              hubRegisteredToast
                ? 'bottom-[max(5.5rem,calc(var(--safe-bottom)+4.25rem))]'
                : 'bottom-[max(1.25rem,var(--safe-bottom))]'
            }`}
          >
            <div className="pointer-events-auto max-w-md w-full rounded-2xl border border-[var(--kora-accent-border)] bg-slate-900/95 text-white px-3.5 py-2.5 shadow-2xl backdrop-blur-md flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-6 h-6 rounded-full bg-[var(--kora-accent-soft)] text-[var(--kora-accent)] flex items-center justify-center shrink-0">
                  <AnimatedCheckmark size={16} />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold truncate">
                    이미지 생성 완료 · {sdCompletedToast.modelName || 'Lana SD'}
                  </p>
                  <p className="text-[12px] text-slate-300 truncate">
                    통합 갤러리 자동 저장됨 · Seed {sdCompletedToast.seed}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    clearSdToastTimer();
                    setSdCompletedToast(null);
                    navigateToTab('sd_studio');
                  }}
                  className="h-8 px-3 rounded-xl bg-[var(--kora-accent)] hover:bg-[var(--kora-accent-hover)] text-[var(--kora-accent-ink)] text-[12px] font-bold whitespace-nowrap"
                >
                  라나에서 보기
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearSdToastTimer();
                    setSdCompletedToast(null);
                  }}
                  className="p-1 text-slate-400 hover:text-white"
                  aria-label="알림 닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Global Flat/Blank Decode Detection Warning Toast */}
      <AnimatePresence>
        {flatDecodeToast && (
          <motion.div
            key={flatDecodeToast.id}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            role="alert"
            aria-live="assertive"
            onMouseEnter={clearFlatDecodeTimer}
            onMouseLeave={scheduleFlatDecodeDismiss}
            className={`fixed inset-x-0 z-[68] flex justify-center px-4 pointer-events-none ${
              sdCompletedToast || hubRegisteredToast || pcWarningToast
                ? 'bottom-[max(6.25rem,calc(var(--safe-bottom)+5rem))]'
                : 'bottom-[max(1.25rem,var(--safe-bottom))]'
            }`}
          >
            <div className="pointer-events-auto max-w-md w-full rounded-2xl border border-amber-400/55 bg-slate-900/95 text-white px-3.5 py-2.5 shadow-2xl backdrop-blur-md flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2 min-w-0">
                <span className="w-6 h-6 mt-0.5 rounded-full bg-amber-400/20 text-amber-300 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-3.5 h-3.5" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-amber-200">
                    단색 출력 감지{flatDecodeToast.model ? ` · ${flatDecodeToast.model}` : ''}
                  </p>
                  <p className="text-[12px] text-slate-200 break-words leading-snug">
                    {flatDecodeToast.message}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  clearFlatDecodeTimer();
                  setFlatDecodeToast(null);
                }}
                className="p-1 text-slate-400 hover:text-white shrink-0"
                aria-label="단색 출력 경고 닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Global PC Server Warning Toast */}
      <AnimatePresence>
        {pcWarningToast && (
          <motion.div
            key={pcWarningToast.id}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            role="alert"
            aria-live="assertive"
            onMouseEnter={clearPcWarningTimer}
            onMouseLeave={schedulePcWarningDismiss}
            onFocusCapture={clearPcWarningTimer}
            onBlurCapture={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                schedulePcWarningDismiss();
              }
            }}
            className={`fixed inset-x-0 z-[67] flex justify-center px-4 pointer-events-none ${
              sdCompletedToast || hubRegisteredToast
                ? 'bottom-[max(5.75rem,calc(var(--safe-bottom)+4.5rem))]'
                : 'bottom-[max(1.25rem,var(--safe-bottom))]'
            }`}
          >
            <div className="pointer-events-auto max-w-md w-full rounded-2xl border border-amber-400/50 bg-slate-900/95 text-white px-3.5 py-2.5 shadow-2xl backdrop-blur-md flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2 min-w-0">
                <span className="w-6 h-6 mt-0.5 rounded-full bg-amber-400/20 text-amber-300 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-3.5 h-3.5" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-amber-200">PC 서버 이미지 생성 경고</p>
                  <p className="text-[12px] text-slate-200 break-words leading-snug">
                    {pcWarningToast.message}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  clearPcWarningTimer();
                  setPcWarningToast(null);
                }}
                className="p-1 text-slate-400 hover:text-white shrink-0"
                aria-label="경고 알림 닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Unified Quick Model & Feature Routing Sheet */}
      {quickModelRoutingOpen && (
        <Suspense fallback={null}>
          <QuickModelRoutingSheet
            open={quickModelRoutingOpen}
            onClose={() => setQuickModelRoutingOpen(false)}
            settings={settings}
            onUpdateSettings={updateSettings}
            models={models}
            ltmSettings={ltmSettings}
            onUpdateLtmSettings={(nextOrUpdater) => {
              setLtmSettings((prev) => {
                const next =
                  typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
                if (next.activeHypaPresetId !== prev.activeHypaPresetId) {
                  touchActiveHypaPresetUpdatedAt();
                }
                if (Array.isArray(prev.hypaPresets) && Array.isArray(next.hypaPresets)) {
                  const nextIds = new Set(next.hypaPresets.map((p) => p?.id).filter(Boolean));
                  const removed = prev.hypaPresets
                    .map((p) => p?.id)
                    .filter((id): id is string => Boolean(id && !nextIds.has(id)));
                  if (removed.length > 0) {
                    recordSyncDeletions(
                      removed.map((id) => ({ namespace: 'ltm' as const, id: `hypa-preset:${id}` }))
                    );
                  }
                }
                return next;
              });
            }}
            onOpenServerHub={() => navigateToTab('server_hub')}
            onOpenSettings={() => navigateToTab('settings')}
          />
        </Suspense>
      )}

      {/* 2-Tap Back Exit Toast */}
      <AnimatePresence>
        {exitToastVisible && (
          <motion.div
            key="kora-exit-toast"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            role="status"
            aria-live="polite"
            className="pointer-events-none fixed inset-x-0 bottom-[max(1.5rem,var(--safe-bottom))] z-[60] flex justify-center px-4"
          >
            <div className="kora-glass-dark px-4 py-2.5 rounded-full text-[#E3E3E3] text-xs sm:text-sm font-medium shadow-lg">
              뒤로 버튼을 한 번 더 누르면 앱이 종료됩니다
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
    </MotionConfig>
  );
}
