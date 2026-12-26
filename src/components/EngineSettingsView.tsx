import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  CloudDownload,
  Copy,
  Cpu,
  Database,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  GripVertical,
  HardDrive,
  Image as ImageIcon,
  Images,
  Layers,
  Loader2,
  MessageSquare,
  Monitor,
  Moon,
  Palette,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Server,
  ShieldCheck,
  Sparkles,
  Square,
  Sun,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  X,
  Zap,
} from 'lucide-react';
import { motion } from 'motion/react';
import { animate } from 'animejs';
import {
  SETTINGS_DETAIL_ICONS,
  SettingsDetailHeader,
  SettingsHomeMenu,
  type SettingsCategoryGroup,
  type SettingsDetailPage,
} from './SettingsHomeMenu';
import { HomeTileOpacityControl } from './HomeTileOpacityControl';
import { clampHomeTileOpacity } from '../utils/tileOpacity';
import {
  getDesktopBridge,
  type DesktopUpdateCheckResult,
  type DesktopUpdateProgress,
} from '../utils/desktopBridgeAdapter';
import {
  getEffectiveImageBackend,
  hasPcServerConfigured,
  isPcServerImage,
  isPcServerLlm,
} from '../utils/pcServerClient';
import { shouldRunSmoothMotion, stopAnime } from '../utils/animeMotion';
import { createVisibilityAwareInterval } from '../utils/visibilityPolling';
import type {
  ActiveLoraItem,
  AppLanguage,
  CharacterCard,
  ChatTemplatePreset,
  ChatTextColorSettings,
  EngineSettings,
  GeneratedImageItem,
  KvCacheQuantType,
  LocalModel,
  LoraMetadataEntry,
  LtmSettings,
  SavedComfyWorkflow,
  SdModelConfig,
  UserPersona,
} from '../types/studio';
import { DEFAULT_ENGINE_SETTINGS, DEFAULT_MLKIT_GENAI_SETTINGS } from '../data/defaults';
import { estimateKvCacheMB } from '../utils/fileParsers';
import {
  clearRuntimeHttpCache,
  sanitizeBearerToken,
  testLocalLlmConnection,
} from '../utils/localBackends';
import {
  assembleThreeStageImagePrompt,
  CUSTOM_IMAGE_API_TEMPLATES,
  fetchSdBackendCatalog,
  LATEST_NOVELAI_MODELS,
  LATEST_OPENROUTER_IMAGE_MODELS,
  testImageBackendConnection,
} from '../utils/imageBackends';
import {
  buildComfyWorkflowTemplate,
  parseComfyWorkflowJson,
  type ModelHubLaunchContext,
} from '../utils/modelHubAndComfy';
import {
  isDesktopApp,
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
  type SdVaultFileEntry,
  type StartLlamaResult,
} from '../utils/nativeBridge';
import { loadRecentGalleryImagesFromIdb } from '../utils/imageGalleryIdb';
import {
  applyModelSwitchCleanSet,
  buildHubComponentCandidates,
  buildModelLatestImageMap,
  cleanupUnusedSdVaultFiles,
  collectSdModelVaultPaths,
  computeAdaptiveDitFlowShift,
  findLatestGalleryImageForModel,
  getLoraMetadata,
  getSelectedSdModelConfig,
  isExcludedImageModelPath,
  loadLoraMetadataMap,
  MOSS_RECOMMENDED_SLG,
  normalizeModelMatchKey,
  normalizeSdStepCacheMode,
  resolveLoraVariantTag,
  resolveSdStudioSettings,
  SD_STEP_CACHE_MODES,
  stripModelFileExtension,
  syncSdModelsRegistry,
} from '../utils/sdStudioHelpers';
import { useLongPressReorder } from '../utils/useLongPressReorder';
import { clampLtmTurnInterval, DEFAULT_LTM_SETTINGS } from '../utils/ltmEngine';
import { getStorageDiagnostics } from '../utils/studioPersistenceIdb';
import {
  DEFAULT_COMPONENT_MANIFEST_URL,
  inspectInstalledComponents,
  runOneClickComponentUpdate,
  type ComponentUpdateSummary,
} from '../utils/componentUpdater';
import {
  ensureLocalLlmLoaded,
  getActiveLlamaRuntimeInfo,
  getActiveLiteRtRuntimeInfo,
  getEffectiveContextSizeForRuntime,
  getInstalledMmprojModels,
  getRequestedLiteRtContextSize,
  isDraftEligibleGgufModel,
  isMmprojModelFile,
  refreshAiCoreStatus,
  reloadLocalLlmWithLifecycle,
  subscribeAiCoreRuntimeInfo,
  subscribeLlamaRuntimeInfo,
  subscribeLiteRtRuntimeInfo,
  syncActiveAiCoreRuntimeFromStatus,
  syncActiveLlamaRuntimeFromStatus,
  syncActiveLiteRtRuntimeFromStatus,
  unloadAllLocalLlm,
  updateLocalLlmIdleUnloadSetting,
  type ActiveAiCoreRuntimeInfo,
  type ActiveLlamaRuntimeInfo,
  type ActiveLiteRtRuntimeInfo,
} from '../utils/onDeviceLifecycle';
import { AuxiliaryRoutingSettingsCard } from './AiCoreAndRoutingPanel';
import { useI18n, APP_LANGUAGE_OPTIONS, normalizeAppLanguage, resolveEffectiveTheme } from '../utils/i18n';
import { useOverlayBackHandler } from '../utils/backNavigation';
import {
  CHAT_COLOR_PRESETS,
  ChatFormattedText,
  DEFAULT_CHAT_TEXT_COLORS,
  inferChatColorPresetId,
  resolveChatColorsForTheme,
} from './ChatFormattedText';
import { CollapsibleBlock } from './CollapsibleBlock';
import { VoiceStudioLauncherCard } from './OtaSlotInstallCard';
import { ImagePromptRefineControl } from './ImagePromptRefineControl';
import { normalizeNumericDraftInput, NumericInput } from './NumericInput';
import { PromptTagAutocompleteDropdown, useTagInputFocus } from './TagAutocompletePanel';
import { UnifiedGalleryPickerModal } from './UnifiedGalleryPickerModal';
const SdModelPickerSheet = lazy(() =>
  import('./SdModelPickerSheet').then((m) => ({ default: m.SdModelPickerSheet }))
);
const SdModelConfigModal = lazy(() =>
  import('./SdModelConfigModal').then((m) => ({ default: m.SdModelConfigModal }))
);

export type SettingsSectionTab =
  | 'general'
  | 'ai_engine'
  | 'image'
  | 'memory_rag'
  | 'data_backup';

interface EngineSettingsViewProps {
  settings: EngineSettings;
  models: LocalModel[];
  onAddModel: (model: LocalModel) => void;
  onUpdateModel: (model: LocalModel) => void;
  onDeleteModel: (id: string) => void;
  personas: UserPersona[];
  activePersonaId: string;
  onSelectPersona: (id: string) => void;
  onAddPersona: (persona: UserPersona) => void;
  onUpdatePersona: (persona: UserPersona) => void;
  onDeletePersona: (id: string) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onExportBackup: () => void | Promise<void>;
  onImportBackup: (jsonText: string) => { ok: boolean; error?: string } | void;
  onClearHistory: (targets?: { solo?: boolean; group?: boolean; ltm?: boolean }) => void;
  onClearSavedTokens: () => void;
  onOpenChat: () => void;
  onOpenImageStudio: () => void;
  onOpenSdStudio?: () => void;
  onOpenServerHub?: () => void;
  onOpenHwAccel?: () => void;
  onOpenModelHub?: (ctx: ModelHubLaunchContext) => void;
  onOpenQuickModelRouting?: () => void;
  focusHubTokens?: boolean;
  wallpaperDataUrl?: string;
  wallpaperDim?: number;
  onChangeWallpaper?: (dataUrl: string, dim?: number) => void;
  customFontName?: string;
  onChangeCustomFont?: (name: string, dataUrl: string) => void;
  initialSection?: SettingsSectionTab;
  ltmSettings?: LtmSettings;
  ltmMemoryCount?: number;
  onUpdateLtmSettings?: (patch: Partial<LtmSettings>) => void;
  onOpenLtmView?: () => void;
  messageCount: number;
  modelCount: number;
  activeCharacter?: CharacterCard | null;
}

const API_PRESETS = [
  { label: 'OpenRouter', url: 'https://openrouter.ai/api/v1' },
  { label: 'OpenAI', url: 'https://api.openai.com/v1' },
  { label: 'Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { label: 'DeepSeek', url: 'https://api.deepseek.com/v1' },
  { label: 'Groq', url: 'https://api.groq.com/openai/v1' },
  { label: 'Together AI', url: 'https://api.together.xyz/v1' },
  { label: 'xAI (Grok)', url: 'https://api.x.ai/v1' },
  { label: '로컬 llama.cpp', url: 'http://127.0.0.1:8080/v1' },
  { label: 'Ollama', url: 'http://127.0.0.1:11434/v1' },
  { label: 'LM Studio', url: 'http://127.0.0.1:1234/v1' },
  { label: '직접 입력', url: '' },
];

const KV_CACHE_TYPES: Array<{ value: KvCacheQuantType; label: string }> = [
  { value: 'f16', label: 'F16 · 무손실 표준 · 기본' },
  { value: 'bf16', label: 'BF16 · BFloat16' },
  { value: 'q8_0', label: 'Q8_0 · 권장 · 메모리 약 47% 절감' },
  { value: 'q5_1', label: 'Q5_1 · 고품질 압축' },
  { value: 'q5_0', label: 'Q5_0 · 중간 압축' },
  { value: 'q4_1', label: 'Q4_1 · 고압축' },
  { value: 'q4_0', label: 'Q4_0 · 최대 압축 · 메모리 약 72% 절감' },
  { value: 'iq4_nl', label: 'IQ4_NL · 비선형 4비트 · Unsloth 권장' },
  { value: 'f32', label: 'F32 · 32비트' },
];

const CHAT_TEMPLATE_PRESETS: Array<{ value: ChatTemplatePreset; label: string }> = [
  { value: 'auto', label: '자동 · GGUF 내장 템플릿' },
  { value: 'chatml', label: 'ChatML · Qwen · Yi · Hermes' },
  { value: 'llama3', label: 'Llama 3 / 3.1 / 3.3 Instruct' },
  { value: 'gemma', label: 'Gemma 2 / 3 / 4' },
  { value: 'deepseek3', label: 'DeepSeek V3 / R1' },
  { value: 'mistral-v3', label: 'Mistral v3 / Nemo' },
  { value: 'command-r', label: 'Cohere Command-R' },
  { value: 'phi3', label: 'Microsoft Phi-3' },
  { value: 'phi4', label: 'Microsoft Phi-4' },
  { value: 'zephyr', label: 'Zephyr' },
  { value: 'vicuna', label: 'Vicuna' },
  { value: 'custom', label: '커스텀 Jinja2 템플릿 직접 입력' },
];

export const EngineSettingsView: React.FC<EngineSettingsViewProps> = ({
  settings,
  models,
  personas,
  activePersonaId,
  onSelectPersona,
  onAddPersona,
  onUpdatePersona,
  onDeletePersona,
  onUpdateSettings,
  onExportBackup,
  onImportBackup,
  onClearHistory,
  onClearSavedTokens,
  onOpenChat,
  onOpenSdStudio,
  onOpenServerHub,
  onOpenHwAccel,
  onOpenModelHub,
  onOpenQuickModelRouting,
  focusHubTokens = false,
  wallpaperDataUrl = '',
  wallpaperDim = 45,
  onChangeWallpaper,
  customFontName = '',
  onChangeCustomFont,
  initialSection,
  ltmSettings: ltmSettingsProp,
  ltmMemoryCount = 0,
  onUpdateLtmSettings,
  onOpenLtmView,
  messageCount,
  modelCount,
  activeCharacter,
}) => {
  const { t } = useI18n();
  const isNative = isNativeAndroidApp();
  const ltmSettings = ltmSettingsProp ?? DEFAULT_LTM_SETTINGS;
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInitialSectionToPage = (sec?: SettingsSectionTab): SettingsDetailPage | null => {
    if (sec === 'ai_engine') return 'ai_api';
    if (sec === 'image') return 'image';
    if (sec === 'memory_rag') return 'memory_rag';
    if (sec === 'data_backup') return 'data_backup';
    return null;
  };
  const [activeDetailPage, setActiveDetailPage] = useState<SettingsDetailPage | null>(() =>
    focusHubTokens ? 'ai_api' : mapInitialSectionToPage(initialSection)
  );
  useEffect(() => {
    if (focusHubTokens) {
      setActiveDetailPage('ai_api');
      return;
    }
    if (initialSection) {
      setActiveDetailPage(mapInitialSectionToPage(initialSection));
    }
  }, [initialSection, focusHubTokens]);

  const handleBackToSettingsHome = () => {
    setActiveDetailPage(null);
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useOverlayBackHandler(activeDetailPage !== null, handleBackToSettingsHome);

  const [copiedPositivePlaceholder, setCopiedPositivePlaceholder] = useState(false);

  const previewPromptData = useMemo(() => {
    const samplePrefix = (settings.imgPromptPrefix || '').trim();
    const fixedAppearance = activeCharacter?.visualAppearance?.trim() || '';
    const activeOutfitObj =
      (activeCharacter?.visualOutfits || []).find((o) => o.id === activeCharacter?.activeOutfitId) ||
      activeCharacter?.visualOutfits?.[0] ||
      null;
    const activeOutfit = fixedAppearance
      ? (activeOutfitObj?.prompt || activeOutfitObj?.name || '').trim()
      : '';
    const previewAppearance =
      fixedAppearance || '1girl, silver long hair, amber eyes, slender build';
    const previewAppearanceSource = fixedAppearance
      ? activeCharacter?.name || '현재 캐릭터'
      : '샘플';
    const previewSceneSample =
      'gentle smile, looking at viewer, sunlit cafe window, upper body, soft afternoon lighting';
    const previewFinalPositive = assembleThreeStageImagePrompt({
      prefix: samplePrefix,
      fixedAppearance: previewAppearance,
      selectedOutfit: activeOutfit,
      scenePrompt: previewSceneSample,
    });
    return {
      samplePrefix,
      fixedStageDisplay: [previewAppearance, activeOutfit].filter(Boolean).join(', '),
      previewAppearanceSource,
      previewSceneSample,
      previewFinalPositive,
    };
  }, [activeCharacter, settings.imgPromptPrefix]);

  const preserveWorkflowNegative = settings.comfyPreserveWorkflowNegative !== false;

  const [openBlocks, setOpenBlocks] = useState({
    auxRouting: true,
    api: true,
    imageApi: true,
    updates: true,
    systemPrefs: true,
    chatDisplay: false,
    personas: false,
    chatColors: false,
    ltmSettings: true,
    ragSettings: true,
    backup: true,
    loader: false,
    streamDiag: false,
    template: false,
    samplingBasic: false,
    samplingAdv: false,
  });
  const {
    focusedField: imgPromptFocusField,
    setFocusedField: setImgPromptFocusField,
    cursorPos: imgPromptCursorPos,
    setCursorPos: setImgPromptCursorPos,
    syncCursor: syncImgPromptCursor,
    handleFocus: handleImgPromptFocus,
    handleBlur: handleImgPromptBlur,
    markDropdownInteraction: markImgPromptDropdownInteraction,
  } = useTagInputFocus<'imgPositive' | 'imgNegative'>();
  const [showToken, setShowToken] = useState(false);
  const [showImageTokens, setShowImageTokens] = useState(false);
  const [wallpaperPickerOpen, setWallpaperPickerOpen] = useState(false);
  const wallpaperInputRef = useRef<HTMLInputElement | null>(null);
  const customFontInputRef = useRef<HTMLInputElement | null>(null);
  const [fontNotice, setFontNotice] = useState<string | null>(null);
  const [testingApi, setTestingApi] = useState(false);
  const [testingImageApi, setTestingImageApi] = useState(false);
  const [imageApiNotice, setImageApiNotice] = useState<string | null>(null);
  const [imageApiError, setImageApiError] = useState<string | null>(null);
  const [fetchedImageModelsByBackend, setFetchedImageModelsByBackend] = useState<
    Record<string, string[]>
  >({});
  const [fetchedSamplersByBackend, setFetchedSamplersByBackend] = useState<
    Record<string, string[]>
  >({});
  const [fetchedSchedulersByBackend, setFetchedSchedulersByBackend] = useState<
    Record<string, string[]>
  >({});
  const [reloadingLocal, setReloadingLocal] = useState(false);
  const [draftNotice, setDraftNotice] = useState<string | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [extraArgsOpen, setExtraArgsOpen] = useState<boolean>(() =>
    Boolean((settings.llamaExtraArgs || '').trim())
  );
  const [apiNotice, setApiNotice] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [loaderNotice, setLoaderNotice] = useState<string | null>(null);
  const [loaderError, setLoaderError] = useState<string | null>(null);
  const [modelSearch, setModelSearch] = useState('');
  const [customPresetName, setCustomPresetName] = useState('');
  const [showCustomHeaders, setShowCustomHeaders] = useState(false);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [storageDiag, setStorageDiag] = useState<{
    persisted: boolean;
    usageBytes: number;
    quotaBytes: number;
  } | null>(null);
  const [updatingComponents, setUpdatingComponents] = useState(false);
  const [updateStepText, setUpdateStepText] = useState<string | null>(null);
  const [updateProgressPct, setUpdateProgressPct] = useState<number | null>(null);
  const [updateSummary, setUpdateSummary] = useState<ComponentUpdateSummary | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [clearSoloHistory, setClearSoloHistory] = useState(true);
  const [clearGroupHistory, setClearGroupHistory] = useState(false);
  const [clearLtmHistory, setClearLtmHistory] = useState(false);
  const [comfyWfNameDraft, setComfyWfNameDraft] = useState('');
  const [comfyWfMsg, setComfyWfMsg] = useState<string | null>(null);
  const [sdPickerOpen, setSdPickerOpen] = useState(false);
  const [sdPickerAdd, setSdPickerAdd] = useState(false);
  const [sdEditingModel, setSdEditingModel] = useState<SdModelConfig | null>(null);
  const [sdEditingIsNew, setSdEditingIsNew] = useState(false);
  const [sdGalleryItems, setSdGalleryItems] = useState<GeneratedImageItem[]>([]);
  const [sdVaultFiles, setSdVaultFiles] = useState<SdVaultFileEntry[]>([]);
  const [showSdServerAdvanced, setShowSdServerAdvanced] = useState(false);
  const [sdLoadingCatalog, setSdLoadingCatalog] = useState(false);
  const [sdLoraOpen, setSdLoraOpen] = useState(false);
  const [sdLoraInput, setSdLoraInput] = useState('');
  const [sdLoraFilePath, setSdLoraFilePath] = useState('');
  const [sdLoraWeight, setSdLoraWeight] = useState('1.0');
  const [sdLoraMetaMap, setSdLoraMetaMap] = useState<Record<string, LoraMetadataEntry>>(() =>
    loadLoraMetadataMap()
  );
  const comfyWfFileRef = useRef<HTMLInputElement | null>(null);
  const componentUpdatePollRef = useRef<(() => void) | null>(null);
  const apkInstallPollRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      if (componentUpdatePollRef.current !== null) {
        componentUpdatePollRef.current();
        componentUpdatePollRef.current = null;
      }
      if (apkInstallPollRef.current !== null) {
        apkInstallPollRef.current();
        apkInstallPollRef.current = null;
      }
    };
  }, []);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [installedOverview, setInstalledOverview] = useState<string>('버전 확인 중...');
  const [installedVersionClean, setInstalledVersionClean] = useState<string>('');
  const [showManifestEditor, setShowManifestEditor] = useState(false);
  const [installingApk, setInstallingApk] = useState(false);
  const [desktopVersion, setDesktopVersion] = useState<string>('');
  const [desktopUpdateInfo, setDesktopUpdateInfo] = useState<DesktopUpdateCheckResult | null>(null);
  const [desktopCheckingUpdate, setDesktopCheckingUpdate] = useState(false);
  const [desktopInstallingUpdate, setDesktopInstallingUpdate] = useState(false);
  const [desktopUpdateProgress, setDesktopUpdateProgress] = useState<DesktopUpdateProgress | null>(null);
  const [desktopUpdateError, setDesktopUpdateError] = useState<string | null>(null);
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);
  const [liteRtInfo, setLiteRtInfo] = useState<ActiveLiteRtRuntimeInfo | null>(() =>
    getActiveLiteRtRuntimeInfo()
  );
  const [llamaInfo, setLlamaInfo] = useState<ActiveLlamaRuntimeInfo | null>(() =>
    getActiveLlamaRuntimeInfo()
  );
  const [unloadingRam, setUnloadingRam] = useState(false);
  const [mtpNotice, setMtpNotice] = useState<string | null>(null);
  const [mtpError, setMtpError] = useState<string | null>(null);
  const [pickingMtpFile, setPickingMtpFile] = useState(false);
  const [personaFormOpen, setPersonaFormOpen] = useState(false);
  const [editingPersonaId, setEditingPersonaId] = useState<string | null>(null);
  useOverlayBackHandler(personaFormOpen, () => {
    setPersonaFormOpen(false);
    setEditingPersonaId(null);
  });
  const [personaName, setPersonaName] = useState('');
  const [personaMemo, setPersonaMemo] = useState('');
  const [personaDesc, setPersonaDesc] = useState('');
  const [personaNotice, setPersonaNotice] = useState<string | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const baseUrlInputRef = useRef<HTMLInputElement>(null);
  const tokenInputRef = useRef<HTMLInputElement>(null);

  const activePersona = useMemo(
    () => personas.find((p) => p.id === activePersonaId) || personas[0] || null,
    [personas, activePersonaId]
  );

  const installedMmprojModels = useMemo(
    () => getInstalledMmprojModels(models),
    [models]
  );

  const effectiveIsDark = resolveEffectiveTheme(settings.theme) === 'dark';

  const openNewPersonaForm = () => {
    setEditingPersonaId(null);
    setPersonaName('');
    setPersonaMemo('');
    setPersonaDesc('');
    setPersonaFormOpen(true);
    setPersonaNotice(null);
  };

  const openEditPersonaForm = (p: UserPersona) => {
    setEditingPersonaId(p.id);
    setPersonaName(p.name);
    setPersonaMemo(p.memo || '');
    setPersonaDesc(p.description || '');
    setPersonaFormOpen(true);
    setPersonaNotice(null);
  };

  const handleSavePersonaForm = () => {
    const trimmedName = personaName.trim();
    if (!trimmedName) return;
    const stamp = new Date().toISOString();
    if (editingPersonaId) {
      const existing = personas.find((p) => p.id === editingPersonaId);
      if (existing) {
        onUpdatePersona({
          ...existing,
          name: trimmedName,
          memo: personaMemo.trim(),
          description: personaDesc.trim(),
          updatedAt: stamp,
        });
        if (existing.id === activePersonaId) {
          onUpdateSettings({ userPersonaName: trimmedName });
        }
        setPersonaNotice(`"${trimmedName}" 페르소나를 수정했습니다.`);
      }
    } else {
      const created: UserPersona = {
        id: `persona-${Date.now()}`,
        name: trimmedName,
        memo: personaMemo.trim(),
        description: personaDesc.trim(),
        updatedAt: stamp,
      };
      onAddPersona(created);
      onUpdateSettings({ userPersonaName: trimmedName });
      setPersonaNotice(`새 페르소나 "${trimmedName}"을 추가하고 적용했습니다.`);
    }
    setPersonaFormOpen(false);
    setEditingPersonaId(null);
  };

  const [aiCoreInfo, setAiCoreInfo] = useState<ActiveAiCoreRuntimeInfo | null>(null);
  const [switchingRuntime, setSwitchingRuntime] = useState<'api' | 'server' | 'local' | 'aicore' | null>(null);
  const [runtimeSwitchStatus, setRuntimeSwitchStatus] = useState<string | null>(null);
  const [runtimeSwitchNotice, setRuntimeSwitchNotice] = useState<string | null>(null);
  const [runtimeSwitchError, setRuntimeSwitchError] = useState<string | null>(null);

  useEffect(() => {
    void getStorageDiagnostics()
      .then((d) => setStorageDiag(d))
      .catch(() => {});
    void inspectInstalledComponents()
      .then((info) => {
        const appVer = (
          info.installedInfo?.versionName ||
          info.localManifest?.appVersion ||
          '1.0'
        ).replace(/^v/i, '');
        const cleanVer = `v${appVer}`;
        setInstalledVersionClean(cleanVer);
        setInstalledOverview(cleanVer);
      })
      .catch(() => {
        setInstalledOverview('버전 확인 실패');
      });
    if (!isNative) return;
    const refreshNativeStatus = () => {
      void KoraOnDevice.getEngineStatus()
        .then((s) => {
          setEngineStatus(s);
          syncActiveAiCoreRuntimeFromStatus(s);
          syncActiveLiteRtRuntimeFromStatus(s);
          syncActiveLlamaRuntimeFromStatus(s);
        })
        .catch(() => {});
    };
    refreshNativeStatus();
    void refreshAiCoreStatus().catch(() => undefined);
    const unsubAiCore = subscribeAiCoreRuntimeInfo((info) => {
      setAiCoreInfo(info);
    });
    const unsubLiteRt = subscribeLiteRtRuntimeInfo((info) => {
      setLiteRtInfo(info);
    });
    const unsubLlama = subscribeLlamaRuntimeInfo((info) => {
      setLlamaInfo(info);
    });
    const onEngineChanged = () => refreshNativeStatus();
    const onLoraMetaChanged = () => setSdLoraMetaMap(loadLoraMetadataMap());
    window.addEventListener('kora:engine-unloaded', onEngineChanged);
    window.addEventListener('kora:aicore-runtime-updated', onEngineChanged);
    window.addEventListener('kora:litert-runtime-updated', onEngineChanged);
    window.addEventListener('kora:llama-runtime-updated', onEngineChanged);
    window.addEventListener('kora:lora-metadata-updated', onLoraMetaChanged);
    return () => {
      unsubAiCore();
      unsubLiteRt();
      unsubLlama();
      window.removeEventListener('kora:engine-unloaded', onEngineChanged);
      window.removeEventListener('kora:aicore-runtime-updated', onEngineChanged);
      window.removeEventListener('kora:litert-runtime-updated', onEngineChanged);
      window.removeEventListener('kora:llama-runtime-updated', onEngineChanged);
      window.removeEventListener('kora:lora-metadata-updated', onLoraMetaChanged);
    };
  }, [isNative]);

  useEffect(() => {
    if (!focusHubTokens) return;
    if (onOpenModelHub) {
      onOpenModelHub({ tab: 'huggingface' });
    }
  }, [focusHubTokens, onOpenModelHub]);

  const isDesktop = isDesktopApp();

  useEffect(() => {
    if (!isDesktop) return;
    const bridge = getDesktopBridge();
    if (!bridge) return;
    let active = true;
    void bridge
      .getServerInfo()
      .then((info) => {
        if (active && info?.version) {
          setDesktopVersion(info.version.replace(/^v/i, ''));
        }
      })
      .catch(() => undefined);
    const unsubProgress = bridge.onDesktopUpdateProgress?.((prog) => {
      if (!active) return;
      setDesktopUpdateProgress(prog);
      if (prog.stage === 'error') {
        setDesktopUpdateError(prog.message || '업데이트 다운로드 중 오류가 발생했습니다.');
        setDesktopInstallingUpdate(false);
      }
    });
    return () => {
      active = false;
      unsubProgress?.();
    };
  }, [isDesktop]);

  const handleCheckDesktopUpdate = async () => {
    const bridge = getDesktopBridge();
    if (!bridge?.checkDesktopUpdate || desktopCheckingUpdate || desktopInstallingUpdate) return;
    setDesktopCheckingUpdate(true);
    setDesktopUpdateError(null);
    setDesktopUpdateProgress(null);
    try {
      const res = await bridge.checkDesktopUpdate();
      setDesktopUpdateInfo(res);
      if (res.currentVersion) {
        setDesktopVersion(res.currentVersion.replace(/^v/i, ''));
      }
      if (!res.ok) {
        setDesktopUpdateError(res.error || '최신 릴리스 정보를 조회하지 못했습니다.');
      }
    } catch (err) {
      setDesktopUpdateError(
        err instanceof Error ? err.message : '업데이트 확인 중 오류가 발생했습니다.'
      );
    } finally {
      setDesktopCheckingUpdate(false);
    }
  };

  const handleInstallDesktopUpdate = async () => {
    const bridge = getDesktopBridge();
    if (
      !bridge?.downloadAndInstallUpdate ||
      desktopInstallingUpdate ||
      !desktopUpdateInfo?.downloadUrl
    ) {
      return;
    }
    setDesktopInstallingUpdate(true);
    setDesktopUpdateError(null);
    setDesktopUpdateProgress({
      stage: 'downloading',
      receivedBytes: 0,
      totalBytes: desktopUpdateInfo.assetSize || 0,
      percent: 0,
      message: 'Windows 설치 파일 다운로드 준비 중...',
    });
    try {
      const res = await bridge.downloadAndInstallUpdate({
        downloadUrl: desktopUpdateInfo.downloadUrl,
        assetName: desktopUpdateInfo.assetName,
        expectedSha256: desktopUpdateInfo.expectedSha256,
      });
      if (!res.ok) {
        setDesktopUpdateError(res.error || '업데이트 설치를 시작하지 못했습니다.');
        setDesktopInstallingUpdate(false);
      }
    } catch (err) {
      setDesktopUpdateError(
        err instanceof Error ? err.message : '업데이트 설치 실행에 실패했습니다.'
      );
      setDesktopInstallingUpdate(false);
    }
  };

  const detailPageBlockKeys: Record<SettingsDetailPage, Array<keyof typeof openBlocks>> = {
    ai_api: ['api'],
    local_engine: ['loader'],
    sampling_template: ['template', 'samplingBasic', 'samplingAdv'],
    aux_routing: ['auxRouting'],
    stream_diag: ['streamDiag'],
    image: ['imageApi'],
    memory_rag: ['ltmSettings', 'ragSettings'],
    appearance: ['systemPrefs'],
    chat_display: ['chatDisplay'],
    persona_colors: ['personas', 'chatColors'],
    data_backup: ['backup'],
    updates: ['updates'],
  };

  const openDetailPage = (page: SettingsDetailPage) => {
    const keys = detailPageBlockKeys[page];
    setOpenBlocks((prev) => {
      const next = { ...prev };
      for (const k of keys) next[k] = true;
      return next;
    });
    setActiveDetailPage(page);
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    if (!activeDetailPage) return;
    const keys = detailPageBlockKeys[activeDetailPage];
    setOpenBlocks((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const k of keys) {
        if (!next[k]) {
          next[k] = true;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [activeDetailPage]);

  const currentKeys = activeDetailPage ? detailPageBlockKeys[activeDetailPage] : [];
  const allOpen = currentKeys.length > 0 && currentKeys.every((k) => openBlocks[k]);

  const toggleAllBlocks = () => {
    if (!activeDetailPage) return;
    const next = !allOpen;
    setOpenBlocks((prev) => {
      const updated = { ...prev };
      for (const k of currentKeys) {
        updated[k] = next;
      }
      return updated;
    });
  };

  const activeLocalModel = useMemo(
    () =>
      models.find(
        (m) =>
          m.id === settings.activeLocalModelId &&
          Boolean(m.filePath) &&
          !isExcludedImageModelPath(m.filePath)
      ) || null,
    [models, settings.activeLocalModelId]
  );

  const registeredLocalLlms = useMemo(
    () =>
      models.filter(
        (m) =>
          m.category === 'llm' &&
          Boolean(m.filePath) &&
          !isExcludedImageModelPath(m.filePath) &&
          !isMmprojModelFile(m.fileName) &&
          ((m.format || '').toUpperCase() === 'GGUF' ||
            (m.format || '').toUpperCase() === 'LITERT' ||
            /\.(gguf|litertlm|task)$/i.test(m.fileName))
      ),
    [models]
  );

  const draftCandidateModels = useMemo(
    () =>
      models.filter((m) =>
        isDraftEligibleGgufModel(m, activeLocalModel?.filePath, activeLocalModel?.id)
      ),
    [models, activeLocalModel?.filePath, activeLocalModel?.id]
  );

  const activeDraftPath = (settings.llamaDraftModelPath || '').trim();
  const activeDraftSameAsMain = Boolean(
    activeDraftPath &&
      activeLocalModel?.filePath &&
      activeDraftPath.toLowerCase() === activeLocalModel.filePath.trim().toLowerCase()
  );
  const activeDraftFileName = activeDraftPath
    ? activeDraftPath.split(/[\\/]/).pop() || activeDraftPath
    : '';

  const activeMtpEnabled = Boolean(settings.llamaSpecMtpEnabled);
  const activeMtpPath = (settings.llamaSpecMtpModelPath || '').trim();
  const activeMtpSameAsMain = Boolean(
    activeMtpPath &&
      activeLocalModel?.filePath &&
      activeMtpPath.toLowerCase() === activeLocalModel.filePath.trim().toLowerCase()
  );
  const activeMtpFileName = activeMtpPath
    ? activeMtpPath.split(/[\\/]/).pop() || activeMtpPath
    : '';
  const activeMtpDraftMax =
    typeof settings.llamaSpecMtpDraftMax === 'number' && Number.isFinite(settings.llamaSpecMtpDraftMax)
      ? Math.max(1, Math.min(4, Math.round(settings.llamaSpecMtpDraftMax)))
      : 2;
  const mtpBinaryUnsupported = Boolean(
    isNative && engineStatus && engineStatus.llamaSupportsMtpSpec === false
  );

  const handlePickExternalMtpModel = async () => {
    setMtpError(null);
    setMtpNotice(null);
    setPickingMtpFile(true);
    try {
      const picked = await KoraOnDevice.pickModelFile({
        strictModelExt: true,
        ggufOnly: true,
      });
      if (!picked?.path) return;
      const pickedPath = picked.path.trim();
      const pickedName = (picked.name || pickedPath).trim();
      if (!pickedPath.toLowerCase().endsWith('.gguf') && !pickedName.toLowerCase().endsWith('.gguf')) {
        setMtpError('외부 MTP 어시스턴트 모델은 .gguf 파일만 선택할 수 있습니다.');
        return;
      }
      if (
        activeLocalModel?.filePath &&
        pickedPath.toLowerCase() === activeLocalModel.filePath.trim().toLowerCase()
      ) {
        setMtpError('현재 메인 모델과 동일한 파일은 외부 MTP 모델로 지정할 수 없습니다.');
        return;
      }
      onUpdateSettings({
        llamaSpecMtpModelPath: pickedPath,
        llamaSpecMtpEnabled: true,
      });
      setMtpNotice(`외부 MTP 어시스턴트 선택됨: ${picked.name || pickedPath.split(/[\\/]/).pop()}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '');
      if (!/취소|cancel/i.test(msg)) {
        setMtpError(msg || '외부 MTP 모델 파일을 선택하지 못했습니다.');
      }
    } finally {
      setPickingMtpFile(false);
    }
  };

  const sdStudio = useMemo(
    () => resolveSdStudioSettings(settings.sdStudio),
    [settings.sdStudio]
  );
  const sdQuickLoraDrag = useLongPressReorder(
    settings.activeLoras || [],
    (nextLoras) => {
      onUpdateSettings({ activeLoras: nextLoras });
      syncSdModelsRegistry(sdStudio.models, nextLoras);
    }
  );
  const selectedSdModel = useMemo(() => getSelectedSdModelConfig(settings), [settings]);
  const sdGalleryLatestByModel = useMemo(
    () => buildModelLatestImageMap(sdGalleryItems),
    [sdGalleryItems]
  );
  const activeSdModelPoster = useMemo(() => {
    if (selectedSdModel) {
      return findLatestGalleryImageForModel(
        selectedSdModel,
        sdGalleryLatestByModel,
        sdGalleryItems
      );
    }
    if (settings.sdModelName.trim()) {
      return findLatestGalleryImageForModel(
        {
          id: settings.sdModelName,
          name: settings.sdModelName,
          checkpointPath: settings.sdModelName,
        },
        sdGalleryLatestByModel,
        sdGalleryItems
      );
    }
    return null;
  }, [selectedSdModel, settings.sdModelName, sdGalleryLatestByModel, sdGalleryItems]);

  useEffect(() => {
    if (settings.imageBackend !== 'sd' && !sdPickerOpen) return;
    let active = true;
    loadRecentGalleryImagesFromIdb(48)
      .then((list) => {
        if (active) setSdGalleryItems(list);
      })
      .catch(() => {});
    if (isNativeAndroidApp()) {
      const refreshSdVault = () => {
        KoraOnDevice.listSdVaultFiles()
          .then((res) => {
            if (active && res) {
              setSdVaultFiles(Array.isArray(res.files) ? res.files : []);
            }
          })
          .catch(() => {});
      };
      refreshSdVault();
      window.addEventListener('kora:sd-vault-updated', refreshSdVault);
      return () => {
        active = false;
        window.removeEventListener('kora:sd-vault-updated', refreshSdVault);
      };
    }
    return () => {
      active = false;
    };
  }, [settings.imageBackend, sdPickerOpen]);

  useEffect(() => {
    if (sdPickerOpen) return;
    const trim = () => setSdGalleryItems((prev) => (prev.length > 0 ? [] : prev));
    window.addEventListener('kora:engine-memory-trim', trim);
    window.addEventListener('kora:memory-cleanup', trim);
    return () => {
      window.removeEventListener('kora:engine-memory-trim', trim);
      window.removeEventListener('kora:memory-cleanup', trim);
    };
  }, [sdPickerOpen]);

  const refreshSdServerCatalog = async () => {
    setSdLoadingCatalog(true);
    try {
      const cat = await fetchSdBackendCatalog(settings);
      if (cat.models.length > 0) {
        setFetchedImageModelsByBackend((prev) => ({
          ...prev,
          sd: cat.models,
        }));
      }
    } catch {
      // Ignore probe failure
    } finally {
      setSdLoadingCatalog(false);
    }
  };

  const fallbackSwitchLocalModel = activeLocalModel || registeredLocalLlms[0] || null;
  const activeEngineTab: 'api' | 'server' | 'local' | 'aicore' = isPcServerLlm(settings)
    ? 'server'
    :
    settings.activeLlmRuntime === 'aicore'
      ? 'aicore'
      : settings.activeLlmRuntime === 'llama_native' ||
          settings.activeLlmRuntime === 'litert_native'
        ? 'local'
        : 'api';
  const isLocalRuntimeActive =
    settings.activeLlmRuntime === 'llama_native' ||
    settings.activeLlmRuntime === 'litert_native' ||
    settings.activeLlmRuntime === 'aicore';

  const enginePulseRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (activeDetailPage !== null || !isLocalRuntimeActive || !enginePulseRef.current) {
      return;
    }
    if (!shouldRunSmoothMotion(settings.smoothMotionEnabled)) return;
    const anim = animate(enginePulseRef.current, {
      opacity: [0.45, 1],
      scale: [0.88, 1.18],
      duration: 1400,
      alternate: true,
      loop: true,
      ease: 'inOutSine',
    });
    return () => stopAnime(anim);
  }, [activeDetailPage, isLocalRuntimeActive, settings.smoothMotionEnabled]);
  const isRemoteApiConfigured = Boolean(
    settings.llmBaseUrl.trim() && settings.llmModelName.trim()
  );
  const isRemoteApiActive = settings.activeLlmRuntime === 'api' && !isPcServerLlm(settings);
  const pcServerHost = (settings.pcServerBaseUrl || '').replace(/^https?:\/\//, '').split('/')[0];
  const pcServerSummary =
    settings.pcServerLlmModelLabel ||
    settings.pcServerLlmModelId ||
    (hasPcServerConfigured(settings) ? pcServerHost : 'PC 서버 주소 설정 필요');
  const isAnyLocalLoadedInRam = Boolean(
    engineStatus?.llamaRunning || engineStatus?.liteRtLoaded || engineStatus?.aiCoreLoaded
  );

  const refreshNativeEngineSnapshot = async () => {
    if (!isNative) return;
    const s = await KoraOnDevice.getEngineStatus().catch(() => null);
    if (s) {
      setEngineStatus(s);
      syncActiveAiCoreRuntimeFromStatus(s);
      syncActiveLiteRtRuntimeFromStatus(s);
      syncActiveLlamaRuntimeFromStatus(s);
    }
  };

  const handleActivateRemoteApi = async () => {
    if (switchingRuntime) return;
    const liveUrl = (baseUrlInputRef.current?.value ?? settings.llmBaseUrl).trim();
    const liveToken = sanitizeBearerToken(
      tokenInputRef.current?.value ?? settings.llmAccessToken
    );
    setApiError(null);
    setRuntimeSwitchError(null);
    setRuntimeSwitchNotice(null);
    setSwitchingRuntime('api');
    setRuntimeSwitchStatus('원격 API로 전환 중...');
    try {
      onUpdateSettings({
        ...(liveUrl ? { llmBaseUrl: liveUrl } : {}),
        ...(liveToken !== settings.llmAccessToken ? { llmAccessToken: liveToken } : {}),
        activeLlmRuntime: 'api',
      });
      if (isNative && settings.unloadLocalOnApiSwitch !== false && isAnyLocalLoadedInRam) {
        await unloadAllLocalLlm({ excludeSd: true }).catch(() => undefined);
        await refreshNativeEngineSnapshot();
      }
      if (!liveUrl) {
        setOpenBlocks((p) => ({ ...p, api: true }));
        setRuntimeSwitchNotice(
          '원격 API로 전환했습니다. 아래 [API 연결] 카드에서 엔드포인트 URL과 모델을 설정해 주세요.'
        );
      } else {
        const host = liveUrl.replace(/^https?:\/\//, '').split('/')[0];
        const modelLabel = settings.llmModelName.trim() || '모델 미지정';
        const msg = `원격 API 활성화: ${host} · ${modelLabel}${
          isNative && settings.unloadLocalOnApiSwitch !== false && isAnyLocalLoadedInRam
            ? ' (상주 로컬 모델 안전 언로드 완료)'
            : ''
        }`;
        setApiNotice(msg);
        setRuntimeSwitchNotice(msg);
      }
    } finally {
      setSwitchingRuntime(null);
      setRuntimeSwitchStatus(null);
    }
  };

  const handleActivatePcServer = async () => {
    if (switchingRuntime) return;
    setApiError(null);
    setRuntimeSwitchError(null);
    setRuntimeSwitchNotice(null);
    setSwitchingRuntime('server');
    setRuntimeSwitchStatus('PC 서버로 전환 중...');
    try {
      onUpdateSettings({ activeLlmRuntime: 'api', pcServerLlmActive: true });
      if (isNative && settings.unloadLocalOnApiSwitch !== false && isAnyLocalLoadedInRam) {
        await unloadAllLocalLlm({ excludeSd: true }).catch(() => undefined);
        await refreshNativeEngineSnapshot();
      }
      setRuntimeSwitchNotice(
        hasPcServerConfigured(settings)
          ? 'PC 서버 모드로 전환했습니다. 이 기기의 모델은 사용하지 않습니다.'
          : 'PC 서버 모드로 전환했습니다. 홈 화면의 [서버 · 기기 연동]에서 주소와 토큰을 설정해 주세요.'
      );
    } finally {
      setSwitchingRuntime(null);
      setRuntimeSwitchStatus(null);
    }
  };

  const handleActivateLocalQuick = async () => {
    if (switchingRuntime) return;
    const targetModel = fallbackSwitchLocalModel;
    if (!targetModel) {
      setRuntimeSwitchError(
        '등록된 로컬 채팅 모델(GGUF/LiteRT-LM)이 없습니다. [모델 허브 > 모델 관리]에서 먼저 등록하고 기본 모델로 선택해 주세요.'
      );
      return;
    }
    const isLiteRt =
      targetModel.format === 'LITERT' || /\.(litertlm|task)$/i.test(targetModel.fileName);
    const nextRuntime = isLiteRt ? 'litert_native' : 'llama_native';
    const label = targetModel.name || targetModel.fileName;
    setSwitchingRuntime('local');
    setRuntimeSwitchError(null);
    setRuntimeSwitchNotice(null);
    setRuntimeSwitchStatus(`${label} 로드 중...`);
    try {
      onUpdateSettings({
        activeLlmRuntime: nextRuntime,
        activeLocalModelId: targetModel.id,
      });
      if (isNative) {
        await ensureLocalLlmLoaded(
          {
            ...settings,
            activeLlmRuntime: nextRuntime,
            activeLocalModelId: targetModel.id,
          },
          models,
          (msg) => setRuntimeSwitchStatus(msg)
        );
        await refreshNativeEngineSnapshot();
      }
      const msg = `로컬 모델 활성화: ${label}${isNative ? ' (자동 로드 완료)' : ''}`;
      setApiNotice(msg);
      setRuntimeSwitchNotice(msg);
    } catch (err) {
      setRuntimeSwitchError(
        err instanceof Error ? err.message : '로컬 모델 자동 로드에 실패했습니다.'
      );
    } finally {
      setSwitchingRuntime(null);
      setRuntimeSwitchStatus(null);
    }
  };

  const handleActivateAiCore = async () => {
    if (switchingRuntime) return;
    setSwitchingRuntime('aicore');
    setRuntimeSwitchError(null);
    setRuntimeSwitchNotice(null);
    setRuntimeSwitchStatus('상주 로컬 모델 해제 및 AICore 상태 확인 중...');
    try {
      onUpdateSettings({ activeLlmRuntime: 'aicore' });
      if (isNative) {
        await unloadAllLocalLlm({ excludeAiCore: true, excludeSd: true }).catch(() => undefined);
        const aiStatus = await refreshAiCoreStatus().catch(() => null);
        await refreshNativeEngineSnapshot();
        if (aiStatus?.status === 'available') {
          setRuntimeSwitchNotice(
            'Android AICore (Gemini Nano) 활성화 완료 (상주 로컬 모델 안전 언로드됨)'
          );
        } else if (aiStatus?.status === 'downloading') {
          setRuntimeSwitchNotice(
            'AICore로 전환했습니다. Gemini Nano 모델 다운로드가 진행 중입니다.'
          );
        } else if (aiStatus?.status === 'downloadable') {
          setRuntimeSwitchNotice(
            'AICore로 전환했습니다. [AI Core] 허브에서 Gemini Nano 모델을 먼저 준비해 주세요.'
          );
        } else if (aiStatus?.status === 'unavailable') {
          setRuntimeSwitchError(
            aiStatus.reason || '이 기기에서는 Android AICore (Gemini Nano)를 사용할 수 없습니다.'
          );
        } else {
          setRuntimeSwitchNotice('Android AICore 모드로 전환했습니다.');
        }
      } else {
        setRuntimeSwitchNotice(
          'Android AICore (Gemini Nano) 모드로 전환했습니다 (실제 추론은 Android APK에서 실행됩니다).'
        );
      }
    } finally {
      setSwitchingRuntime(null);
      setRuntimeSwitchStatus(null);
    }
  };

  const handleUnloadLocalRamOnly = async () => {
    if (!isNative || unloadingRam) return;
    setUnloadingRam(true);
    try {
      await unloadAllLocalLlm();
      await refreshNativeEngineSnapshot();
      setApiNotice('백그라운드 로컬 모델 RAM을 안전하게 해제했습니다.');
      setRuntimeSwitchNotice('백그라운드 로컬 모델 RAM을 안전하게 해제했습니다.');
    } finally {
      setUnloadingRam(false);
    }
  };

  const estimatedKvMB = useMemo(() => {
    const kMB = estimateKvCacheMB(settings.contextSize, settings.kvCacheTypeK) / 2;
    const vMB = estimateKvCacheMB(settings.contextSize, settings.kvCacheTypeV) / 2;
    return Math.max(16, Math.round(kMB + vMB));
  }, [settings.contextSize, settings.kvCacheTypeK, settings.kvCacheTypeV]);

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    const list = settings.llmFetchedModels || [];
    if (!q) return list;
    return list.filter((m) => m.toLowerCase().includes(q));
  }, [settings.llmFetchedModels, modelSearch]);

  const syncTokenFromInput = (rawValue?: string) => {
    const val = rawValue ?? tokenInputRef.current?.value ?? '';
    if (val !== settings.llmAccessToken) {
      onUpdateSettings({ llmAccessToken: val });
    }
  };

  const handleTestAndFetchModels = async () => {
    // Always read live DOM input values first so Android WebView / Samsung Keyboard
    // clipboard pastes or IME commits are NEVER lost or overwritten on re-render.
    const rawUrl = baseUrlInputRef.current?.value ?? settings.llmBaseUrl;
    const rawToken = tokenInputRef.current?.value ?? settings.llmAccessToken;
    const effectiveUrl = rawUrl.trim();
    const effectiveToken = sanitizeBearerToken(rawToken);

    if (rawUrl !== settings.llmBaseUrl || effectiveToken !== settings.llmAccessToken) {
      onUpdateSettings({
        ...(rawUrl !== settings.llmBaseUrl ? { llmBaseUrl: effectiveUrl } : {}),
        ...(effectiveToken !== settings.llmAccessToken
          ? { llmAccessToken: effectiveToken }
          : {}),
      });
    }

    setTestingApi(true);
    setApiNotice(null);
    setApiError(null);
    try {
      const res = await testLocalLlmConnection(
        effectiveUrl,
        effectiveToken,
        settings.llmExtraHeadersJson
      );
      if (res.ok) {
        const fetched = res.models || [];
        onUpdateSettings({
          llmBaseUrl: effectiveUrl,
          llmAccessToken: effectiveToken,
          llmFetchedModels: fetched,
          activeLlmRuntime: 'api',
          ...(fetched.length > 0 && !fetched.includes(settings.llmModelName)
            ? { llmModelName: fetched[0] }
            : {}),
        });
        setApiNotice(`${res.message} (${res.latencyMs}ms)`);
      } else {
        // Still keep any fetched models & the live token intact
        if (res.models && res.models.length > 0) {
          onUpdateSettings({ llmFetchedModels: res.models });
        }
        setApiError(res.message);
      }
    } catch (err) {
      setApiError(
        err instanceof Error ? err.message : 'API 연결 테스트 중 오류가 발생했습니다.'
      );
    } finally {
      setTestingApi(false);
    }
  };

  const handleReloadActiveLocalModel = async () => {
    if (!isNative || !activeLocalModel?.filePath) return;
    setReloadingLocal(true);
    setLoaderNotice(null);
    setLoaderError(null);
    try {
      const result = await reloadLocalLlmWithLifecycle(
        settings,
        models,
        activeLocalModel
      );
      if (result.engine === 'litert') {
        const res = result.res;
        const requestedCtx = res.requestedMaxTokens ?? getRequestedLiteRtContextSize(settings);
        const effectiveCtx = res.maxTokens ?? requestedCtx;
        const adjustNote =
          res.contextFallbackApplied && res.contextFallbackReason
            ? ` (${res.contextFallbackReason})`
            : res.maxTokens && res.maxTokens < requestedCtx
              ? ` (요청 ${requestedCtx} → 자동 조정 ${res.maxTokens})`
              : '';
        setLoaderNotice(
          `LiteRT-LM 설정 적용 완료: ${res.modelName} (${res.backend} · 컨텍스트 ${effectiveCtx}${adjustNote})`
        );
      } else {
        const res = result.res as StartLlamaResult;
        const backendNote = res.backend ? ` · 가속: ${res.backend}` : '';
        const visionNote = res.hasVision ? ' · Vision(mmproj) 활성' : '';
        const mtpNote = res.specMtpActive
          ? ` · MTP(${res.specMtpType || 'draft-mtp'}${res.specMtpModelPath ? `:${res.specMtpModelPath.split(/[\\/]/).pop()}` : ''})`
          : '';
        const draftNote = !res.specMtpActive && res.draftModelPath
          ? ` · 드래프트(-md): ${res.draftModelPath.split(/[\\/]/).pop()}`
          : '';
        const ngramNote =
          !res.specMtpActive && res.specNgramActive && res.specNgramType
            ? ` · N-gram(${res.specNgramType})`
            : '';
        const rescueNote = res.memoryRescueMode ? ' · 대용량 RAM 복구(CPU mmap)' : '';
        const fallbackNote = res.fallbackReason ? ` · 폴백: ${res.fallbackReason}` : '';
        const pressureNote =
          res.memoryPressureWarning && (!res.fallbackReason || !res.fallbackReason.includes('메모리 부족 위험'))
            ? ` · ${res.memoryPressureWarning}`
            : '';
        setLoaderNotice(
          `RONA llama.cpp 재시작 완료: ${res.modelName}${backendNote}${visionNote}${mtpNote}${draftNote}${ngramNote}${rescueNote}${fallbackNote}${pressureNote} (K:${settings.kvCacheTypeK} / V:${settings.kvCacheTypeV} · FA:${settings.flashAttn} · ctx:${res.contextSize || settings.contextSize})`
        );
      }
      void KoraOnDevice.getEngineStatus()
        .then((s) => {
          setEngineStatus(s);
          syncActiveLiteRtRuntimeFromStatus(s);
          syncActiveLlamaRuntimeFromStatus(s);
        })
        .catch(() => {});
    } catch (err) {
      setLoaderError(
        err instanceof Error ? err.message : '로컬 모델 재시작에 실패했습니다.'
      );
    } finally {
      setReloadingLocal(false);
    }
  };

  const handleResetSamplingDefaults = () => {
    onUpdateSettings({
      maxTokens: DEFAULT_ENGINE_SETTINGS.maxTokens,
      temperature: DEFAULT_ENGINE_SETTINGS.temperature,
      dynatempRange: DEFAULT_ENGINE_SETTINGS.dynatempRange,
      dynatempExponent: DEFAULT_ENGINE_SETTINGS.dynatempExponent,
      topP: DEFAULT_ENGINE_SETTINGS.topP,
      topK: DEFAULT_ENGINE_SETTINGS.topK,
      minP: DEFAULT_ENGINE_SETTINGS.minP,
      typicalP: DEFAULT_ENGINE_SETTINGS.typicalP,
      topNSigma: DEFAULT_ENGINE_SETTINGS.topNSigma,
      repeatPenalty: DEFAULT_ENGINE_SETTINGS.repeatPenalty,
      repeatPenaltyRange: DEFAULT_ENGINE_SETTINGS.repeatPenaltyRange,
      frequencyPenalty: DEFAULT_ENGINE_SETTINGS.frequencyPenalty,
      presencePenalty: DEFAULT_ENGINE_SETTINGS.presencePenalty,
      dryMultiplier: DEFAULT_ENGINE_SETTINGS.dryMultiplier,
      dryBase: DEFAULT_ENGINE_SETTINGS.dryBase,
      dryAllowedLength: DEFAULT_ENGINE_SETTINGS.dryAllowedLength,
      dryPenaltyLastN: DEFAULT_ENGINE_SETTINGS.dryPenaltyLastN,
      xtcProbability: DEFAULT_ENGINE_SETTINGS.xtcProbability,
      xtcThreshold: DEFAULT_ENGINE_SETTINGS.xtcThreshold,
      mirostat: DEFAULT_ENGINE_SETTINGS.mirostat,
      mirostatTau: DEFAULT_ENGINE_SETTINGS.mirostatTau,
      mirostatEta: DEFAULT_ENGINE_SETTINGS.mirostatEta,
      seed: DEFAULT_ENGINE_SETTINGS.seed,
      samplersOrder: DEFAULT_ENGINE_SETTINGS.samplersOrder,
      autoStopRoleTurns: DEFAULT_ENGINE_SETTINGS.autoStopRoleTurns,
      stopStrings: DEFAULT_ENGINE_SETTINGS.stopStrings,
    });
  };

  const handleImportBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const result = onImportBackup(text);
      if (result && !result.ok) {
        setBackupNotice(result.error || '백업 파일을 복원하지 못했습니다.');
      } else {
        setBackupNotice(`백업 파일(${file.name})을 복원했습니다.`);
      }
      setTimeout(() => setBackupNotice(null), 4000);
    } catch {
      setBackupNotice('백업 파일을 읽지 못했습니다.');
    }
  };

  const handleOneClickComponentUpdate = async () => {
    if (updatingComponents) return;
    setUpdatingComponents(true);
    setUpdateError(null);
    setUpdateStepText('구성요소 최신 버전 확인 중...');
    setUpdateProgressPct(null);

    if (componentUpdatePollRef.current !== null) {
      componentUpdatePollRef.current();
      componentUpdatePollRef.current = null;
    }
    if (isNative) {
      componentUpdatePollRef.current = createVisibilityAwareInterval(
        () => {
          void KoraOnDevice.getComponentUpdateProgress()
            .then((p) => {
              if (p.active) {
                if (p.message) setUpdateStepText(p.message);
                if (p.percent >= 0) setUpdateProgressPct(p.percent);
              }
            })
            .catch(() => {});
        },
        400,
        { runOnResume: true }
      );
    }

    try {
      const summary = await runOneClickComponentUpdate({
        manifestUrl: settings.componentManifestUrl || DEFAULT_COMPONENT_MANIFEST_URL,
        autoApplyOta: false,
        autoInstallApk: false,
        onStep: (msg) => setUpdateStepText(msg),
      });
      setUpdateSummary(summary);
      const apkRow = summary.rows.find((r) => r.id === 'apk');
      if (apkRow) {
        setInstalledVersionClean(apkRow.currentVersion);
        setInstalledOverview(
          summary.apkUpdateAvailable
            ? `${apkRow.currentVersion} → ${apkRow.latestVersion}`
            : `${apkRow.currentVersion} · 최신`
        );
      }
    } catch (err) {
      setUpdateError(
        err instanceof Error
          ? err.message
          : '구성요소 자동 업데이트 확인 중 오류가 발생했습니다.'
      );
    } finally {
      if (componentUpdatePollRef.current !== null) {
        componentUpdatePollRef.current();
        componentUpdatePollRef.current = null;
      }
      setUpdatingComponents(false);
      setUpdateStepText(null);
      setUpdateProgressPct(null);
    }
  };

  const handleInstallApkUpdate = async () => {
    if (!isNative || installingApk || !updateSummary?.apkUrl) return;
    setInstallingApk(true);
    setUpdateError(null);
    setUpdateStepText('통합 APK 다운로드 준비 중...');
    setUpdateProgressPct(0);

    if (apkInstallPollRef.current !== null) {
      apkInstallPollRef.current();
      apkInstallPollRef.current = null;
    }
    apkInstallPollRef.current = createVisibilityAwareInterval(
      () => {
        void KoraOnDevice.getComponentUpdateProgress()
          .then((p) => {
            if (p.active) {
              if (p.message) setUpdateStepText(p.message);
              if (p.percent >= 0) setUpdateProgressPct(p.percent);
            }
          })
          .catch(() => {});
      },
      400,
      { runOnResume: true }
    );

    try {
      const res = await KoraOnDevice.downloadAndInstallApkUpdate({
        apkUrl: updateSummary.apkUrl,
        fileName: `KoraStudio-${updateSummary.apkVersion || 'latest'}.apk`,
      });
      if (res.needsInstallPermission) {
        setUpdateError('알 수 없는 앱 설치 권한을 허용한 뒤 다시 눌러 주세요.');
      }
    } catch (err) {
      setUpdateError(
        err instanceof Error ? err.message : '통합 APK 다운로드/설치 실행에 실패했습니다.'
      );
    } finally {
      if (apkInstallPollRef.current !== null) {
        apkInstallPollRef.current();
        apkInstallPollRef.current = null;
      }
      setInstallingApk(false);
      setUpdateStepText(null);
      setUpdateProgressPct(null);
    }
  };

  const chatColors: ChatTextColorSettings = useMemo(
    () => ({
      ...DEFAULT_CHAT_TEXT_COLORS,
      ...(settings.chatTextColors || {}),
    }),
    [settings.chatTextColors]
  );

  const updateChatColors = (patch: Partial<ChatTextColorSettings>) => {
    onUpdateSettings({
      chatTextColors: {
        ...chatColors,
        ...patch,
      },
    });
  };
  const preventUserImpersonation = settings.preventUserImpersonation !== false;

  const handleClearAppCache = async () => {
    if (clearingCache) return;
    setClearingCache(true);
    setBackupNotice(null);
    try {
      // Strictly delete ephemeral Cache ONLY — never touch App Data (IndexedDB, localStorage, RisuAI DB, API keys)
      let clearedCaches = 0;
      if (typeof window !== 'undefined' && 'caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
        clearedCaches = keys.length;
      }
      try {
        window.sessionStorage?.clear();
      } catch {
        // Ignore restricted storage
      }
      clearRuntimeHttpCache();

      if (isNative) {
        const res = await KoraOnDevice.clearAppCache();
        setBackupNotice(
          `캐시만 안전하게 삭제했습니다 (${res.freedMB.toFixed(2)} MB 확보${
            clearedCaches > 0 ? ` · 웹 캐시 ${clearedCaches}개 정리` : ''
          } · 모든 앱 데이터·RisuAI DB·대화 기록·API 키 유지됨).`
        );
      } else {
        setBackupNotice(
          `임시 캐시만 삭제했습니다${
            clearedCaches > 0 ? ` (웹 캐시 ${clearedCaches}개 정리)` : ''
          } · 모든 앱 데이터·대화 기록·API 키는 유지됩니다.`
        );
      }
      void getStorageDiagnostics()
        .then((d) => setStorageDiag(d))
        .catch(() => {});
      setTimeout(() => setBackupNotice(null), 6000);
    } catch (err) {
      setBackupNotice(
        err instanceof Error ? err.message : '캐시 삭제 중 오류가 발생했습니다.'
      );
    } finally {
      setClearingCache(false);
    }
  };

  const numInputClass =
    'kora-input w-full h-10 px-3 rounded-xl text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100';

  const activeHeadline =
    activeEngineTab === 'aicore'
      ? `Android AICore (${aiCoreInfo?.modelName || 'Gemini Nano'})`
      : activeEngineTab === 'server'
        ? pcServerSummary
        : activeEngineTab === 'local'
          ? activeLocalModel
            ? activeLocalModel.name || activeLocalModel.fileName
            : fallbackSwitchLocalModel
              ? fallbackSwitchLocalModel.name || fallbackSwitchLocalModel.fileName
              : '기본 로컬 모델 선택 필요'
          : isRemoteApiConfigured
            ? `${settings.llmModelName} · ${settings.llmBaseUrl
                .replace(/^https?:\/\//, '')
                .split('/')[0]}`
            : settings.llmBaseUrl.trim()
              ? `모델 미선택 · ${settings.llmBaseUrl.replace(/^https?:\/\//, '').split('/')[0]}`
              : '엔드포인트와 모델을 설정해 주세요';

  const ramBadgeText =
    isNative && isAnyLocalLoadedInRam
      ? engineStatus?.liteRtLoaded && engineStatus.liteRtMaxTokens
        ? `LiteRT-LM 실행 중 · ${engineStatus.liteRtMaxTokens} ctx`
        : engineStatus?.llamaRunning && engineStatus?.llamaContextSize
          ? `llama.cpp 실행 중 · ${engineStatus.llamaContextSize} ctx`
          : '로컬 엔진 실행 중'
      : undefined;

  const aiCoreBadge =
    activeEngineTab === 'aicore' && aiCoreInfo
      ? {
          label:
            aiCoreInfo.status === 'available'
              ? '준비 완료'
              : aiCoreInfo.status === 'downloading'
                ? '다운로드 중'
                : aiCoreInfo.status === 'downloadable'
                  ? '다운로드 필요'
                  : '미지원',
          tone:
            aiCoreInfo.status === 'available'
              ? ('ok' as const)
              : aiCoreInfo.status === 'downloading'
                ? ('info' as const)
                : ('warn' as const),
        }
      : null;

  const effectiveImageBackendLabel =
    (
      {
        sd: '로컬 SD',
        comfyui: 'ComfyUI',
        forge: 'Forge Neo',
        openrouter: 'OpenRouter',
        novelai: 'NovelAI V5',
        custom_api: '커스텀 API',
        server: 'PC 서버',
      } as Record<string, string>
    )[getEffectiveImageBackend(settings)] || settings.imageBackend;

  const localEngineShortLabel = 'llama.cpp';

  const currentLangLabel =
    APP_LANGUAGE_OPTIONS.find(
      (o) => o.code === normalizeAppLanguage(settings.language)
    )?.nativeLabel || '한국어';

  const currentThemeLabel =
    settings.theme === 'system'
      ? t('theme.system')
      : settings.theme === 'dark'
        ? t('theme.dark')
        : t('theme.light');

  const homeCategoryGroups: SettingsCategoryGroup[] = [
    {
      id: 'ai',
      label: 'AI 모델 · 추론',
      items: [
        {
          id: 'ai_api',
          title: '원격 API · 엔드포인트',
          summary: isRemoteApiConfigured
            ? `${settings.llmBaseUrl.replace(/^https?:\/\//, '').split('/')[0]} · ${settings.llmModelName || '모델 미선택'}`
            : 'OpenRouter · OpenAI · 커스텀 API 연결',
          badge: isRemoteApiActive ? '활성' : undefined,
          keywords: ['api', 'openrouter', 'openai', 'gemini', 'deepseek', '토큰', '키', '모델'],
          icon: SETTINGS_DETAIL_ICONS.Globe,
        },
        {
          id: 'local_engine',
          title: '로컬 엔진 · 메모리',
          summary: `${localEngineShortLabel} · ctx ${settings.contextSize} · KV ${settings.kvCacheTypeK}/${settings.kvCacheTypeV}`,
          badge: engineStatus?.llamaRunning ? 'llama 실행' : undefined,
          keywords: ['local', 'llama', 'litert', 'vulkan', 'kv', 'mtp', '스레드', '메모리', '컨텍스트', '로컬'],
          icon: SETTINGS_DETAIL_ICONS.Cpu,
        },
        ...(!isDesktop && onOpenHwAccel
          ? [
              {
                id: 'hw_accel' as const,
                title: 'Hexagon NPU',
                summary:
                  '이미지 생성 NPU 가속 · 일반 온디바이스 모델 가속 설정',
                badge:
                  settings.llamaAccelerator === 'hexagon' ? 'NPU 우선' : undefined,
                keywords: [
                  'hexagon',
                  'npu',
                  'htp',
                  '이미지',
                  '가속',
                  '온디바이스',
                ],
                icon: SETTINGS_DETAIL_ICONS.Zap,
              },
            ]
          : []),
        {
          id: 'sampling_template',
          title: '샘플링 · 템플릿 · 추론',
          summary: `Temp ${settings.temperature} · ${settings.maxTokens <= 0 ? '토큰 무제한' : `${settings.maxTokens} tok`} · Thinking ${settings.enableThinking ? 'ON' : 'OFF'}`,
          keywords: ['sampling', 'temperature', 'top-p', 'dry', 'xtc', 'mirostat', 'jinja', 'template', 'thinking', '샘플링', '온도', '추론'],
          icon: SETTINGS_DETAIL_ICONS.Sliders,
        },
        {
          id: 'aux_routing',
          title: '보조 모델 · RAM 자동 전환',
          summary:
            settings.auxiliaryModelRouting?.autoRamGuard === false
              ? '수동 RAM 관리'
              : `RAM 보호 ON · ${settings.auxiliaryModelRouting?.ramThresholdGB ?? 3.5} GB`,
          keywords: ['aux', 'ram', 'guard', 'aicore', '보조', '자동', '전환', '메모리'],
          icon: SETTINGS_DETAIL_ICONS.Layers,
        },
        {
          id: 'stream_diag',
          title: '스트리밍 · 연결 진단',
          summary: `SSE ${settings.streamEnabled !== false ? 'ON' : 'OFF'} · 타임아웃 ${settings.requestTimeoutSec ?? 180}초`,
          keywords: ['stream', 'sse', 'timeout', 'vulkan', '진단', '스트리밍', '타임아웃'],
          icon: SETTINGS_DETAIL_ICONS.Activity,
        },
      ],
    },
    {
      id: 'media_memory',
      label: '이미지 · 기억 · 연동',
      items: [
        {
          id: 'image',
          title: '이미지 생성 엔진 · API',
          summary: `${effectiveImageBackendLabel}${selectedSdModel?.name ? ` · ${selectedSdModel.name}` : ''}`,
          keywords: ['image', 'sd', 'comfyui', 'forge', 'novelai', 'lora', 'htp', '이미지', '화풍', '프롬프트'],
          icon: SETTINGS_DETAIL_ICONS.ImageIcon,
        },
        {
          id: 'memory_rag',
          title: '장기기억 · 시맨틱 검색',
          summary: `기억 ${ltmMemoryCount}개 · ${clampLtmTurnInterval(ltmSettings.turnInterval)}턴 주기 · ${ltmSettings.enabled ? '주입 ON' : '주입 OFF'}`,
          keywords: ['ltm', 'rag', 'memory', '장기기억', '기억', '검색', '로어북'],
          icon: SETTINGS_DETAIL_ICONS.Brain,
        },
        ...(onOpenServerHub
          ? [
              {
                id: 'server_hub' as const,
                title: '서버 · 기기 동기화',
                summary: hasPcServerConfigured(settings)
                  ? `PC 서버 연결 (${pcServerHost})`
                  : 'PC GPU 서버 · 모바일 노드 · 양방향 동기화',
                badge: isPcServerLlm(settings) ? '활성' : undefined,
                keywords: ['server', 'pc', 'sync', '동기화', '서버', '데스크톱', '모바일 노드'],
                icon: SETTINGS_DETAIL_ICONS.Server,
              },
            ]
          : []),
      ],
    },
    {
      id: 'personalization',
      label: '화면 · 대화 · 페르소나',
      items: [
        {
          id: 'appearance',
          title: '테마 · 언어 · 배경 · 폰트',
          summary: `${currentThemeLabel} · ${currentLangLabel} · 타일 ${clampHomeTileOpacity(settings.homeTileOpacity)}%`,
          keywords: ['theme', 'dark', 'light', 'font', 'wallpaper', 'glass', 'opacity', 'tile', '테마', '언어', '폰트', '배경화면', '타일', '투명도', '불투명도'],
          icon: SETTINGS_DETAIL_ICONS.Palette,
        },
        {
          id: 'chat_display',
          title: '채팅 화면 · 입력 동작',
          summary: `글자 ${settings.chatFontSize ?? 15}px · 줄간격 ${settings.chatLineHeight ?? 1.65} · ${settings.enterToSend !== false ? 'Enter 전송' : '버튼 전송'}`,
          keywords: ['chat', 'display', 'font', 'enter', '채팅', '입력', '말풍선', '스크롤'],
          icon: SETTINGS_DETAIL_ICONS.MessageSquare,
        },
        {
          id: 'persona_colors',
          title: '페르소나 · 채팅 출력 색상',
          summary: `${activePersona?.name || settings.userPersonaName || '사용자'} · 색상 구분 ${chatColors.enabled ? 'ON' : 'OFF'}`,
          keywords: ['persona', 'color', 'risu', '페르소나', '색상', '출력', '사칭'],
          icon: SETTINGS_DETAIL_ICONS.Users,
        },
      ],
    },
    {
      id: 'system',
      label: '데이터 · 앱 정보',
      items: [
        {
          id: 'data_backup',
          title: '저장소 · 백업 · 초기화',
          summary: storageDiag
            ? `${(storageDiag.usageBytes / (1024 * 1024)).toFixed(1)} MB · 대화 ${messageCount}건 · 모델 ${modelCount}개`
            : `대화 ${messageCount}건 · 등록 모델 ${modelCount}개`,
          keywords: ['backup', 'storage', 'reset', 'cache', 'json', '백업', '저장소', '캐시', '초기화'],
          icon: SETTINGS_DETAIL_ICONS.Database,
        },
        {
          id: 'updates',
          title: '앱 버전 · 업데이트',
          summary: isDesktop
            ? desktopVersion
              ? `RONA Desktop v${desktopVersion}`
              : 'RONA Desktop'
            : installedOverview,
          keywords: ['update', 'version', 'ota', 'apk', '업데이트', '버전', '릴리스'],
          icon: SETTINGS_DETAIL_ICONS.Info,
        },
      ],
    },
  ];

  const DETAIL_PAGE_META: Record<SettingsDetailPage, { title: string; subtitle: string }> = {
    ai_api: { title: '원격 API · 엔드포인트', subtitle: 'OpenRouter · OpenAI · 커스텀 LLM 연결' },
    local_engine: { title: '로컬 엔진 · 메모리 · 가속', subtitle: 'llama.cpp · LiteRT-LM · KV · MTP' },
    sampling_template: { title: '샘플링 · 템플릿 · 추론', subtitle: '대화 템플릿 · Thinking · 기본/고급 샘플러' },
    aux_routing: { title: '보조 모델 · RAM 자동 전환', subtitle: '작업별 보조 모델 라우팅과 RAM 보호' },
    stream_diag: { title: '스트리밍 · 연결 진단', subtitle: 'SSE 스트리밍 · 타임아웃 · 안전 모드' },
    image: { title: '이미지 생성 엔진 · API', subtitle: '로컬 SD · ComfyUI · Forge · 원격 이미지 API' },
    memory_rag: { title: '장기기억 · 시맨틱 검색', subtitle: '자동 요약 · 기억 주입 · 시맨틱 검색 연동' },
    appearance: { title: '테마 · 언어 · 배경 · 폰트', subtitle: '앱 테마 · 언어 · 배경화면 · 커스텀 글꼴' },
    chat_display: { title: '채팅 화면 · 입력 동작', subtitle: '글자 크기 · 줄간격 · 말풍선 · 전송 단축키' },
    persona_colors: { title: '페르소나 · 채팅 출력 색상', subtitle: '사용자 페르소나 관리 및 RisuAI 스타일 서술 색상' },
    data_backup: { title: '저장소 · 백업 · 초기화', subtitle: 'IndexedDB 저장소 · JSON 백업 · 캐시 및 기록 관리' },
    updates: { title: '앱 버전 · 업데이트', subtitle: '컴포넌트 버전 확인 및 OTA/설치 업데이트' },
  };

  return (
    <div ref={scrollContainerRef} className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain">
      <input
        ref={backupInputRef}
        type="file"
        className="hidden"
        onChange={handleImportBackupFile}
      />

      <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-4 sm:py-6 pb-[max(3rem,var(--safe-bottom))] space-y-4">
        {activeDetailPage === null ? (
          <SettingsHomeMenu
            title={t('settings.title')}
            subtitle={t('settings.subtitle')}
            versionBadge={
              isDesktop
                ? desktopVersion
                  ? `v${desktopVersion}`
                  : undefined
                : installedOverview && !installedOverview.includes('확인')
                  ? installedOverview.split(' ')[0]
                  : undefined
            }
            hero={{
              activeEngineTab,
              isRemoteApiReady: isRemoteApiConfigured,
              isDesktop,
              isNative,
              isAnyLocalLoadedInRam,
              activeHeadline,
              ramBadgeText,
              aiCoreBadge,
              localModelHint: fallbackSwitchLocalModel
                ? `기본 로컬 모델: ${fallbackSwitchLocalModel.name || fallbackSwitchLocalModel.fileName}`
                : '등록된 로컬 채팅 모델이 없습니다',
              hasLocalModel: Boolean(fallbackSwitchLocalModel),
              switchingRuntime,
              unloadingRam,
              runtimeSwitchStatus,
              runtimeSwitchNotice,
              runtimeSwitchError,
              enginePulseRef,
              onDismissNotice: () => setRuntimeSwitchNotice(null),
              onDismissError: () => setRuntimeSwitchError(null),
              onActivateApi: () => void handleActivateRemoteApi(),
              onActivateServer: () => void handleActivatePcServer(),
              onActivateLocal: () => void handleActivateLocalQuick(),
              onActivateAiCore: () => void handleActivateAiCore(),
              onUnloadLocalRam: () => void handleUnloadLocalRamOnly(),
              onOpenQuickModelRouting,
              onOpenModelHub: onOpenModelHub
                ? () =>
                    onOpenModelHub({
                      tab: 'manage',
                      manageCategory: 'llm',
                      nonce: Date.now(),
                    })
                : undefined,
            }}
            groups={homeCategoryGroups}
            onSelectItem={(id) => {
              if (id === 'server_hub') {
                onOpenServerHub?.();
                return;
              }
              if (id === 'hw_accel') {
                onOpenHwAccel?.();
                return;
              }
              openDetailPage(id);
            }}
          />
        ) : (
          <SettingsDetailHeader
            title={DETAIL_PAGE_META[activeDetailPage].title}
            subtitle={DETAIL_PAGE_META[activeDetailPage].subtitle}
            onBack={handleBackToSettingsHome}
            rightSlot={
              currentKeys.length > 1 ? (
                <button
                  type="button"
                  onClick={toggleAllBlocks}
                  className="kora-btn-glass h-9 px-2.5 rounded-xl text-xs font-medium text-[var(--kora-text)] flex items-center gap-1.5 whitespace-nowrap"
                >
                  {allOpen ? (
                    <>
                      <ChevronsDownUp className="w-3.5 h-3.5 shrink-0" />
                      {t('settings.collapseAll')}
                    </>
                  ) : (
                    <>
                      <ChevronsUpDown className="w-3.5 h-3.5 shrink-0" />
                      {t('settings.expandAll')}
                    </>
                  )}
                </button>
              ) : undefined
            }
          />
        )}

        {/* INFERENCE TAB — Task-Specific Auxiliary Model Routing & RAM Guard */}
        {activeDetailPage === 'aux_routing' && (
          <CollapsibleBlock
            title="보조 모델 · RAM 자동 전환"
            subtitle={
              settings.auxiliaryModelRouting?.autoRamGuard === false
                ? '수동 RAM 관리'
                : `RAM 보호 ON · ${settings.auxiliaryModelRouting?.ramThresholdGB ?? 3.5} GB`
            }
            open={openBlocks.auxRouting}
            onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, auxRouting: v }))}
          >
            <div className="pt-2">
              <AuxiliaryRoutingSettingsCard
                settings={settings}
                models={models}
                onUpdateRouting={(next) =>
                  onUpdateSettings({ auxiliaryModelRouting: next })
                }
              />
            </div>
          </CollapsibleBlock>
        )}

        {/* SYSTEM TAB — App Version & Update (Desktop .exe / Android APK) */}
        {activeDetailPage === 'updates' && (
          <CollapsibleBlock
            title="앱 버전 · 업데이트"
            subtitle={
              isDesktop
                ? desktopVersion
                  ? `RONA Desktop v${desktopVersion}`
                  : 'RONA Desktop'
                : installedOverview
            }
            open={openBlocks.updates}
            onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, updates: v }))}
          >
            {isDesktop ? (
              <div className="space-y-3.5 pt-2" data-testid="desktop-update-panel">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-900/[0.04] dark:bg-white/[0.04] px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                      RONA Desktop {desktopVersion ? `v${desktopVersion}` : '버전 확인 중'}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Windows 설치 파일(.exe) 최신 릴리스를 확인하고 SHA-256 검증 후 바로 설치합니다.
                    </p>
                    {desktopUpdateInfo?.currentBuiltAt && (
                      <p className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                        현재 빌드: {new Date(desktopUpdateInfo.currentBuiltAt).toLocaleString('ko-KR')}
                      </p>
                    )}
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 ${
                      desktopUpdateInfo?.hasUpdate
                        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                        : desktopUpdateInfo?.ok
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-slate-500/12 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {desktopUpdateInfo?.hasUpdate
                      ? '업데이트 가능'
                      : desktopUpdateInfo?.ok
                        ? '최신'
                        : '확인 전'}
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    disabled={desktopCheckingUpdate || desktopInstallingUpdate}
                    onClick={() => void handleCheckDesktopUpdate()}
                    className="kora-btn-primary flex-1 min-h-[44px] px-4 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    {desktopCheckingUpdate ? (
                      <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <CloudDownload className="w-4 h-4 shrink-0" />
                    )}
                    <span>
                      {desktopCheckingUpdate
                        ? '최신 Windows 앱(.exe) 확인 중...'
                        : 'Windows 앱(.exe) 업데이트 확인'}
                    </span>
                  </button>

                  {desktopUpdateInfo?.ok &&
                    desktopUpdateInfo.hasUpdate &&
                    desktopUpdateInfo.downloadUrl && (
                      <button
                        type="button"
                        disabled={desktopInstallingUpdate}
                        onClick={() => void handleInstallDesktopUpdate()}
                        className="min-h-[44px] px-4 rounded-xl border border-[#3B9EFF]/50 bg-[#3B9EFF]/10 text-[#2563EB] dark:text-[#60A5FA] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                      >
                        {desktopInstallingUpdate ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        {desktopInstallingUpdate
                          ? '다운로드 · 설치 중...'
                          : '지금 다운로드 · 설치'}
                      </button>
                    )}
                </div>

                {(desktopInstallingUpdate || desktopUpdateProgress) && desktopUpdateProgress && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span className="truncate">{desktopUpdateProgress.message}</span>
                      <span className="font-mono font-semibold text-[#3B9EFF]">
                        {Math.min(100, Math.max(0, Math.round(desktopUpdateProgress.percent)))}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full bg-[#3B9EFF] transition-all duration-200"
                        style={{
                          width: `${Math.min(100, Math.max(0, Math.round(desktopUpdateProgress.percent)))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {desktopUpdateInfo?.ok && (
                  <div className="px-3.5 py-2.5 rounded-xl border bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-xs flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Check className="w-4 h-4 shrink-0" />
                      <span className="break-words">
                        {desktopUpdateInfo.hasUpdate
                          ? `새 Windows 릴리스(${desktopUpdateInfo.assetName || `v${desktopUpdateInfo.latestVersion}`})를 설치할 수 있습니다.`
                          : `현재 최신 RONA Desktop(v${desktopUpdateInfo.currentVersion})을 사용 중입니다.`}
                      </span>
                    </div>
                    {desktopUpdateInfo.releaseUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          void getDesktopBridge()?.openExternal(desktopUpdateInfo.releaseUrl)
                        }
                        className="text-[11px] font-semibold inline-flex items-center gap-1 underline shrink-0"
                      >
                        릴리스 보기
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}

                {desktopUpdateError && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span className="break-words">{desktopUpdateError}</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3.5 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-900/[0.04] dark:bg-white/[0.04] px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                      Rona AI {installedVersionClean || '버전 확인 중'}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Rona AI 설치 파일 업데이트를 확인합니다. 모듈과 데이터는 홈의 앱 관리에서 갱신할 수 있습니다.
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
                    {updateSummary?.apkUpdateAvailable
                      ? '업데이트 가능'
                      : updateSummary
                        ? '최신'
                        : '확인 전'}
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    disabled={updatingComponents}
                    onClick={() => void handleOneClickComponentUpdate()}
                    className="kora-btn-primary flex-1 min-h-[44px] px-4 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    {updatingComponents ? (
                      <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <CloudDownload className="w-4 h-4 shrink-0" />
                    )}
                    <span>
                      {updatingComponents
                        ? updateStepText || '최신 버전 확인 중...'
                        : '앱 업데이트 확인'}
                    </span>
                  </button>

                  {isNative && updateSummary?.apkUpdateAvailable && updateSummary.apkUrl && (
                    <button
                      type="button"
                      disabled={installingApk}
                      onClick={() => void handleInstallApkUpdate()}
                      className="min-h-[44px] px-4 rounded-xl border border-[#3B9EFF]/50 bg-[#3B9EFF]/10 text-[#2563EB] dark:text-[#60A5FA] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                    >
                      {installingApk ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CloudDownload className="w-3.5 h-3.5" />
                      )}
                      {installingApk
                        ? 'APK 다운로드 중...'
                        : `APK 설치 (v${updateSummary.apkVersion || '최신'})`}
                    </button>
                  )}
                </div>

                {(updatingComponents || installingApk) && updateProgressPct !== null && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span className="truncate">{updateStepText || '다운로드 중...'}</span>
                      <span className="font-mono font-semibold text-[#3B9EFF]">
                        {updateProgressPct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full bg-[#3B9EFF] transition-all duration-200"
                        style={{ width: `${Math.min(100, Math.max(0, updateProgressPct))}%` }}
                      />
                    </div>
                  </div>
                )}

                {updateSummary?.notice && (
                  <div
                    className={`px-3.5 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                      updateSummary.rows.some((r) => r.state === 'error')
                        ? 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-300'
                        : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {updateSummary.rows.some((r) => r.state === 'error') ? (
                        <AlertCircle className="w-4 h-4 shrink-0" />
                      ) : (
                        <Check className="w-4 h-4 shrink-0" />
                      )}
                      <span className="break-words">{updateSummary.notice}</span>
                    </div>
                    <span className="text-[11px] opacity-75 font-mono tabular-nums shrink-0">
                      {updateSummary.checkedAt}
                    </span>
                  </div>
                )}

                {updateError && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{updateError}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setShowManifestEditor((v) => !v)}
                    className="text-slate-500 dark:text-slate-400 hover:text-[#3B9EFF] font-medium"
                  >
                    {showManifestEditor ? '업데이트 주소 설정 닫기' : '업데이트 주소 설정'}
                  </button>
                </div>

                {showManifestEditor && (
                  <div className="kora-glass-tile space-y-2 p-3 rounded-xl">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      APK 업데이트 주소
                    </label>
                    <input
                      type="text"
                      value={settings.componentManifestUrl || ''}
                      onChange={(e) =>
                        onUpdateSettings({ componentManifestUrl: e.target.value })
                      }
                      placeholder={DEFAULT_COMPONENT_MANIFEST_URL}
                      spellCheck={false}
                      className="kora-input w-full h-10 px-3 rounded-xl text-xs font-mono text-slate-800 dark:text-slate-100"
                    />
                  </div>
                )}
              </div>
            )}
          </CollapsibleBlock>
        )}

        {/* SYSTEM TAB — Core App, Theme (System/Light/Dark) & Language Preferences */}
        {activeDetailPage === 'appearance' && (
          <CollapsibleBlock
            title={t('settings.systemPrefs.title')}
            subtitle={`${t('settings.themeLabel')}: ${
              settings.theme === 'system'
                ? t('theme.system')
                : settings.theme === 'dark'
                  ? t('theme.dark')
                  : t('theme.light')
            } · ${
              APP_LANGUAGE_OPTIONS.find(
                (o) => o.code === normalizeAppLanguage(settings.language)
              )?.nativeLabel || '한국어'
            }`}
            open={openBlocks.systemPrefs}
            onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, systemPrefs: v }))}
          >
            <div className="space-y-4 pt-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t('settings.themeLabel')}
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ theme: 'system' })}
                      className={`min-h-[42px] px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                        settings.theme === 'system'
                          ? 'kora-glass-pill border border-[var(--kora-accent)]/55 bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                          : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Monitor className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                      {t('theme.system')}
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ theme: 'light' })}
                      className={`min-h-[42px] px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                        settings.theme === 'light'
                          ? 'kora-glass-pill border border-[var(--kora-accent)]/55 bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                          : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Sun className="w-3.5 h-3.5 text-[#29B6F6] shrink-0" />
                      {t('theme.light')}
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ theme: 'dark' })}
                      className={`min-h-[42px] px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                        settings.theme === 'dark'
                          ? 'kora-glass-pill border border-[var(--kora-accent)]/55 bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                          : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Moon className="w-3.5 h-3.5 text-[#F472B6] shrink-0" />
                      {t('theme.dark')}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                    <Globe className="w-3.5 h-3.5 text-[#3B9EFF]" />
                    <span>{t('lang.label')}</span>
                  </label>
                  <select
                    value={normalizeAppLanguage(settings.language)}
                    onChange={(e) =>
                      onUpdateSettings({
                        language: e.target.value as AppLanguage,
                      })
                    }
                    className="kora-input w-full h-[42px] px-3 rounded-xl text-sm text-slate-900 dark:text-slate-100"
                  >
                    {APP_LANGUAGE_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {normalizeAppLanguage(settings.language) === 'ko'
                          ? `${opt.nativeLabel} — ${opt.koreanLabel}`
                          : opt.nativeLabel}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {t('lang.hint')}
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t('settings.defaultUserLabel')}
                </label>
                <input
                  type="text"
                  value={settings.userPersonaName}
                  onChange={(e) =>
                    onUpdateSettings({ userPersonaName: e.target.value })
                  }
                  placeholder="사용자"
                  className="kora-input w-full h-[42px] px-3 rounded-xl text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              {/* Wallpaper Selector: Unified Gallery or Device Gallery */}
              {onChangeWallpaper && (
                <div className="kora-glass-tile rounded-xl p-3 space-y-2.5">
                  <input
                    ref={wallpaperInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = () => {
                        const raw = String(reader.result || '');
                        if (!raw) return;
                        const img = new Image();
                        img.onload = () => {
                          const maxSide = 2160;
                          if (img.naturalWidth > maxSide || img.naturalHeight > maxSide) {
                            const scale = maxSide / Math.max(img.naturalWidth, img.naturalHeight);
                            const canvas = document.createElement('canvas');
                            canvas.width = Math.round(img.naturalWidth * scale);
                            canvas.height = Math.round(img.naturalHeight * scale);
                            const ctx = canvas.getContext('2d');
                            if (ctx) {
                              ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                              onChangeWallpaper(canvas.toDataURL('image/jpeg', 0.9));
                              return;
                            }
                          }
                          onChangeWallpaper(raw);
                        };
                        img.onerror = () => onChangeWallpaper(raw);
                        img.src = raw;
                      };
                      reader.readAsDataURL(file);
                    }}
                  />
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-11 h-11 rounded-xl overflow-hidden border border-slate-300/60 dark:border-white/15 bg-slate-900/15 dark:bg-black/40 flex items-center justify-center shrink-0">
                        {wallpaperDataUrl ? (
                          <img
                            src={wallpaperDataUrl}
                            alt="배경화면"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Images className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          배경화면
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {wallpaperDataUrl ? '사용자 지정 배경 적용 중' : '기본 배경'}
                        </p>
                      </div>
                    </div>

                    <div
                      className={`grid ${
                        wallpaperDataUrl ? 'grid-cols-3' : 'grid-cols-2'
                      } gap-1.5 w-full sm:w-auto shrink-0`}
                    >
                      <button
                        type="button"
                        onClick={() => setWallpaperPickerOpen(true)}
                        className="kora-btn-glass h-9 w-full px-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-100 flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                      >
                        <Images className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                        <span className="truncate">RONA 갤러리</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => wallpaperInputRef.current?.click()}
                        className="kora-btn-glass h-9 w-full px-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-100 flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                      >
                        <Upload className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                        <span className="truncate">기기 갤러리</span>
                      </button>
                      {wallpaperDataUrl && (
                        <button
                          type="button"
                          onClick={() => onChangeWallpaper('')}
                          className="h-9 w-full px-2 rounded-xl border border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-xs font-semibold flex items-center justify-center whitespace-nowrap min-w-0"
                        >
                          <span className="truncate">초기화</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {wallpaperDataUrl && (
                    <div className="space-y-1 pt-1">
                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span>배경 어둡기</span>
                        <span className="tabular-nums font-semibold">{wallpaperDim}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={80}
                        step={5}
                        value={wallpaperDim}
                        onChange={(e) =>
                          onChangeWallpaper(wallpaperDataUrl, Number(e.target.value))
                        }
                        className="studio-slider w-full"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* App Font Selector (Device System Font Auto or Custom .ttf/.otf/.woff2) */}
              {onChangeCustomFont && (
                <div className="kora-glass-tile rounded-xl p-3 space-y-2">
                  <input
                    ref={customFontInputRef}
                    type="file"
                    accept=".ttf,.otf,.woff,.woff2,font/*,application/x-font-ttf,application/x-font-otf,application/octet-stream"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      if (!/\.(ttf|otf|woff|woff2)$/i.test(file.name)) {
                        setFontNotice('지원하지 않는 형식입니다. (.ttf, .otf, .woff, .woff2 파일만 선택해 주세요)');
                        return;
                      }
                      setFontNotice(null);
                      const reader = new FileReader();
                      reader.onload = () => {
                        const raw = String(reader.result || '');
                        if (!raw) return;
                        onChangeCustomFont(file.name, raw);
                        setFontNotice(`"${file.name}" 서체를 적용했습니다.`);
                      };
                      reader.readAsDataURL(file);
                    }}
                  />
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        앱 서체 (글꼴)
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {customFontName
                          ? `사용자 서체: ${customFontName}`
                          : '기기 기본 서체'}
                      </p>
                    </div>
                    <div className="grid grid-cols-2 sm:flex items-center gap-1.5 w-full sm:w-auto shrink-0">
                      <button
                        type="button"
                        onClick={() => customFontInputRef.current?.click()}
                        className={`kora-btn-glass h-9 px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-100 flex items-center justify-center gap-1 whitespace-nowrap ${
                          customFontName ? '' : 'col-span-2 sm:col-span-1'
                        }`}
                      >
                        <Upload className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                        서체 파일 선택
                      </button>
                      {customFontName && (
                        <button
                          type="button"
                          onClick={() => {
                            onChangeCustomFont('', '');
                            setFontNotice('기기 기본 시스템 서체로 되돌렸습니다.');
                          }}
                          className="h-9 px-3 rounded-xl border border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-xs font-semibold flex items-center justify-center whitespace-nowrap"
                        >
                          초기화
                        </button>
                      )}
                    </div>
                  </div>
                  {fontNotice && (
                    <p className="text-[11px] text-[#3B9EFF]">{fontNotice}</p>
                  )}
                </div>
              )}

              {/* Global Liquid Glass UI Toggle */}
              <div className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl min-h-[56px]">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    리퀴드 글래스 UI
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    반투명 유리 굴절 · 스페큘러 림 하이라이트 · 앰비언트 배경 적용
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="리퀴드 글래스 UI"
                  aria-checked={settings.liquidGlassEnabled !== false}
                  data-checked={settings.liquidGlassEnabled !== false ? 'true' : 'false'}
                  onClick={() =>
                    onUpdateSettings({
                      liquidGlassEnabled: settings.liquidGlassEnabled === false,
                    })
                  }
                  className="kora-toggle shrink-0"
                >
                  <span
                    className={`inline-block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                      settings.liquidGlassEnabled !== false ? 'translate-x-5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Smooth Motion Animation Toggle */}
              <div className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl min-h-[56px]">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    부드러운 모션 애니메이션
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    카드 순차 등장 · 스프링 서랍/모달 · 유리 광택 모션 적용
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="부드러운 모션 애니메이션"
                  aria-checked={settings.smoothMotionEnabled !== false}
                  data-checked={settings.smoothMotionEnabled !== false ? 'true' : 'false'}
                  onClick={() =>
                    onUpdateSettings({
                      smoothMotionEnabled: settings.smoothMotionEnabled === false,
                    })
                  }
                  className="kora-toggle shrink-0"
                >
                  <span
                    className={`inline-block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                      settings.smoothMotionEnabled !== false ? 'translate-x-5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Home Tile Background Opacity Slider (0~100%) */}
              <HomeTileOpacityControl
                variant="settings"
                value={settings.homeTileOpacity}
                onCommit={(nextOpacity) =>
                  onUpdateSettings({ homeTileOpacity: nextOpacity })
                }
              />

              {/* Liquid Glass Surface Opacity Mode */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  UI 글래스 투명도
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { v: 'crystal', l: '투명 글래스' },
                      { v: 'balanced', l: '균형' },
                      { v: 'solid', l: '선명하게' },
                    ] as const
                  ).map((mode) => {
                    const active = (settings.uiGlassOpacity || 'crystal') === mode.v;
                    return (
                      <button
                        key={mode.v}
                        type="button"
                        onClick={() => onUpdateSettings({ uiGlassOpacity: mode.v })}
                        className={`min-h-[38px] px-2 rounded-xl text-xs font-semibold flex items-center justify-center whitespace-nowrap transition-colors ${
                          active
                            ? 'kora-glass-pill border border-[var(--kora-accent)]/55 bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                            : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {mode.l}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {t('settings.rememberTokensTitle')}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {t('settings.rememberTokensDesc')}
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.rememberTokens}
                  onChange={(e) =>
                    onUpdateSettings({ rememberTokens: e.target.checked })
                  }
                  className="accent-[#3B9EFF] w-4 h-4 shrink-0"
                />
              </label>
            </div>
          </CollapsibleBlock>
        )}

        {/* SYSTEM TAB — Granular Chat Display & Input Behavior */}
        {activeDetailPage === 'chat_display' && (
          <CollapsibleBlock
            title="채팅 화면 · 입력"
            subtitle={`글자 ${settings.chatFontSize ?? 15}px · 줄간격 ${settings.chatLineHeight ?? 1.65} · ${
              settings.enterToSend !== false ? 'Enter 전송' : '버튼 전송'
            }`}
            open={openBlocks.chatDisplay}
            onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, chatDisplay: v }))}
          >
            <div className="space-y-4 pt-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      대화 글자 크기
                    </span>
                    <span className="font-mono font-semibold text-[#3B9EFF] tabular-nums">
                      {settings.chatFontSize ?? 15}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={12}
                    max={22}
                    step={1}
                    value={settings.chatFontSize ?? 15}
                    onChange={(e) =>
                      onUpdateSettings({ chatFontSize: Number(e.target.value) })
                    }
                    className="studio-slider w-full"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      대화 줄 간격
                    </span>
                    <span className="font-mono font-semibold text-[#3B9EFF] tabular-nums">
                      {(settings.chatLineHeight ?? 1.65).toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1.3}
                    max={2.1}
                    step={0.05}
                    value={settings.chatLineHeight ?? 1.65}
                    onChange={(e) =>
                      onUpdateSettings({ chatLineHeight: Number(e.target.value) })
                    }
                    className="studio-slider w-full"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  말풍선 너비
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { v: 'compact', l: '좁게' },
                      { v: 'normal', l: '보통' },
                      { v: 'wide', l: '넓게' },
                    ] as const
                  ).map((w) => {
                    const active = (settings.chatBubbleWidth || 'normal') === w.v;
                    return (
                      <button
                        key={w.v}
                        type="button"
                        onClick={() => onUpdateSettings({ chatBubbleWidth: w.v })}
                        className={`min-h-[38px] px-2 rounded-xl text-xs font-semibold flex items-center justify-center whitespace-nowrap transition-colors ${
                          active
                            ? 'kora-btn-primary'
                            : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {w.l}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      Enter 키로 바로 전송
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      끄면 Enter는 줄바꿈, 전송 버튼 사용
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.enterToSend !== false}
                    onChange={(e) =>
                      onUpdateSettings({ enterToSend: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                  />
                </label>

                <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      스트리밍 중 자동 스크롤
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      실시간 답변 출력에 맞춰 화면 따라가기
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.autoScrollOnStream !== false}
                    onChange={(e) =>
                      onUpdateSettings({ autoScrollOnStream: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                  />
                </label>

                <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      추론 과정(Thinking) 자동 펼치기
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      응답 시작 시 추론 내용을 바로 펼쳐 표시
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.autoExpandThinking)}
                    onChange={(e) =>
                      onUpdateSettings({ autoExpandThinking: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                  />
                </label>

                <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      메시지 시간 표시
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      각 대사 상단에 생성 시각 표시
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.showMessageTimestamps !== false}
                    onChange={(e) =>
                      onUpdateSettings({ showMessageTimestamps: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                  />
                </label>

                <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      응답 모델명 배지 표시
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      캐릭터 답변 옆에 사용된 모델명 표시
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.showModelBadge !== false}
                    onChange={(e) =>
                      onUpdateSettings({ showModelBadge: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                  />
                </label>

                <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      메시지 삭제 전 확인
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      실수로 대화를 지우지 않도록 확인 창 표시
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.confirmBeforeDelete)}
                    onChange={(e) =>
                      onUpdateSettings({ confirmBeforeDelete: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                  />
                </label>
              </div>
            </div>
          </CollapsibleBlock>
        )}

        {/* SYSTEM TAB — User Persona Management (Synced with Chat, Group Chat & LTM) */}
        {activeDetailPage === 'persona_colors' && (
          <CollapsibleBlock
            title={t('persona.sectionTitle')}
            subtitle={`${t('persona.activeLabel')}: ${activePersona?.name || settings.userPersonaName || '사용자'} · ${personas.length}`}
            open={openBlocks.personas}
            onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, personas: v }))}
          >
            <div className="space-y-3.5 pt-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t('persona.syncedNote')}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    personaFormOpen ? setPersonaFormOpen(false) : openNewPersonaForm()
                  }
                  className="kora-btn-primary min-h-[36px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {personaFormOpen ? (
                    <>
                      <X className="w-3.5 h-3.5" />
                      {t('persona.cancelEdit')}
                    </>
                  ) : (
                    <>
                      <UserPlus className="w-3.5 h-3.5" />
                      {t('persona.newBtn')}
                    </>
                  )}
                </button>
              </div>

              {personaFormOpen && (
                <div className="kora-glass-tile rounded-xl p-3.5 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                        {t('persona.nameLabel')}
                      </label>
                      <input
                        type="text"
                        value={personaName}
                        onChange={(e) => setPersonaName(e.target.value)}
                        placeholder={t('persona.namePlaceholder')}
                        className="kora-input w-full h-10 px-3 rounded-xl text-xs sm:text-sm text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                        {t('persona.memoLabel')}
                      </label>
                      <input
                        type="text"
                        value={personaMemo}
                        onChange={(e) => setPersonaMemo(e.target.value)}
                        placeholder={t('persona.memoPlaceholder')}
                        className="kora-input w-full h-10 px-3 rounded-xl text-xs sm:text-sm text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      {t('persona.descLabel')}
                    </label>
                    <textarea
                      rows={3}
                      value={personaDesc}
                      onChange={(e) => setPersonaDesc(e.target.value)}
                      placeholder={t('persona.descPlaceholder')}
                      className="kora-input w-full p-3 rounded-xl text-xs sm:text-sm text-slate-900 dark:text-slate-100 resize-y"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPersonaFormOpen(false);
                        setEditingPersonaId(null);
                      }}
                      className="kora-btn-glass min-h-[38px] px-3.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      {t('persona.cancelEdit')}
                    </button>
                    <button
                      type="button"
                      disabled={!personaName.trim()}
                      onClick={handleSavePersonaForm}
                      className="kora-btn-primary min-h-[38px] px-4 rounded-xl text-xs font-semibold disabled:opacity-50"
                    >
                      {editingPersonaId ? t('persona.saveEdit') : t('persona.saveNew')}
                    </button>
                  </div>
                </div>
              )}

              {personaNotice && (
                <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>{personaNotice}</span>
                </div>
              )}

              <div className="space-y-2">
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {t('persona.savedList')} ({personas.length})
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {personas.map((p) => {
                    const isActive = p.id === activePersona?.id;
                    return (
                      <div
                        key={p.id}
                        className={`kora-glass-tile rounded-xl p-3 space-y-2 border transition-colors ${
                          isActive
                            ? '!border-[#3B9EFF]/65 bg-[#3B9EFF]/8'
                            : ''
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                data-no-i18n="true"
                                className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate"
                              >
                                {p.name}
                              </span>
                              {isActive && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#3B9EFF]/18 text-[#1A7FE8] dark:text-[#7CC4FF] text-[10px] font-semibold shrink-0">
                                  <UserCheck className="w-3 h-3" />
                                  {t('persona.inUse')}
                                </span>
                              )}
                            </div>
                            {p.memo && (
                              <p
                                data-no-i18n="true"
                                className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5"
                              >
                                {p.memo}
                              </p>
                            )}
                          </div>
                        </div>

                        {p.description && (
                          <p
                            data-no-i18n="true"
                            className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed"
                          >
                            {p.description}
                          </p>
                        )}

                        <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-slate-200/50 dark:border-white/[0.06]">
                          <button
                            type="button"
                            disabled={isActive}
                            onClick={() => {
                              onSelectPersona(p.id);
                              onUpdateSettings({ userPersonaName: p.name });
                              setPersonaNotice(`"${p.name}" 페르소나를 적용했습니다.`);
                            }}
                            className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold transition-colors ${
                              isActive
                                ? 'text-[#3B9EFF] opacity-70 cursor-default'
                                : 'kora-btn-primary'
                            }`}
                          >
                            {isActive ? t('persona.inUse') : t('persona.selectBtn')}
                          </button>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditPersonaForm(p)}
                              className="kora-btn-glass min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold text-slate-600 dark:text-slate-200 flex items-center justify-center gap-1"
                            >
                              <Edit3 className="w-3 h-3" />
                              {t('persona.editBtn')}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onDeletePersona(p.id);
                                if (editingPersonaId === p.id) {
                                  setPersonaFormOpen(false);
                                  setEditingPersonaId(null);
                                }
                              }}
                              className="kora-btn-glass min-h-[32px] px-2 rounded-lg text-[11px] font-semibold text-rose-500 hover:bg-rose-500/10 flex items-center justify-center gap-1"
                              aria-label={t('persona.deleteBtn')}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </CollapsibleBlock>
        )}

        {/* SYSTEM TAB — RisuAI-Style Chat Output Color Settings */}
        {activeDetailPage === 'persona_colors' && (
          <CollapsibleBlock
            title="채팅 텍스트 색상"
            subtitle={`${
              chatColors.enabled
                ? '서술 형식 · 색상 구분 활성'
                : '서술 형식 · 색상 구분 비활성'
            } · USER 사칭 방지 ${preventUserImpersonation ? 'ON' : 'OFF'}`}
            open={openBlocks.chatColors}
            onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, chatColors: v }))}
          >
            <div className="space-y-4 pt-2">
              <div className="space-y-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={chatColors.enabled}
                  onClick={() => updateChatColors({ enabled: !chatColors.enabled })}
                  className="kora-glass-tile w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B9EFF]/60"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      RisuAI 스타일 · 서술 형식 적용
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      색상 하이라이트 및 출력 형식·문체 규칙 프롬프트 자동 주입
                    </div>
                  </div>
                  <span
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                      chatColors.enabled
                        ? 'bg-[#3B9EFF]'
                        : 'bg-slate-300/80 dark:bg-white/15'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
                        chatColors.enabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </span>
                </button>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={chatColors.applyToUserMessages}
                    onClick={() =>
                      updateChatColors({
                        applyToUserMessages: !chatColors.applyToUserMessages,
                      })
                    }
                    className={`kora-glass-tile w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B9EFF]/60 ${
                      !chatColors.enabled ? 'opacity-60' : ''
                    }`}
                  >
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      내 입력에도 적용
                    </span>
                    <span
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                        chatColors.applyToUserMessages
                          ? 'bg-[#3B9EFF]'
                          : 'bg-slate-300/80 dark:bg-white/15'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
                          chatColors.applyToUserMessages ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </span>
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={chatColors.asteriskItalic}
                    onClick={() =>
                      updateChatColors({ asteriskItalic: !chatColors.asteriskItalic })
                    }
                    className={`kora-glass-tile w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B9EFF]/60 ${
                      !chatColors.enabled ? 'opacity-60' : ''
                    }`}
                  >
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      *별표* 기울임
                    </span>
                    <span
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                        chatColors.asteriskItalic
                          ? 'bg-[#3B9EFF]'
                          : 'bg-slate-300/80 dark:bg-white/15'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
                          chatColors.asteriskItalic ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </span>
                  </button>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={preventUserImpersonation}
                  onClick={() =>
                    onUpdateSettings({
                      preventUserImpersonation: !preventUserImpersonation,
                    })
                  }
                  className="kora-glass-tile w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B9EFF]/60"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      USER 사칭 방지
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      AI가 사용자의 행동·대사·속마음을 대신 서술하거나 반복하지 않도록 제한
                    </div>
                  </div>
                  <span
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                      preventUserImpersonation
                        ? 'bg-[#3B9EFF]'
                        : 'bg-slate-300/80 dark:bg-white/15'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
                        preventUserImpersonation ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </span>
                </button>
              </div>

              {/* RisuAI Style Presets */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Palette className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#3B9EFF]" />
                    RisuAI 스타일 프리셋
                  </span>
                  <button
                    type="button"
                    onClick={() => updateChatColors({ ...DEFAULT_CHAT_TEXT_COLORS, presetId: 'risu_classic' })}
                    className="min-h-[36px] px-2 rounded-lg text-[11px] font-semibold text-[#0369A1] dark:text-[#7DD3FC] hover:underline"
                  >
                    기본값 복원
                  </button>
                </div>
                {(() => {
                  const activePresetId = inferChatColorPresetId(chatColors);
                  const resolvedPreview = resolveChatColorsForTheme(chatColors, !effectiveIsDark, false);
                  return (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {CHAT_COLOR_PRESETS.map((preset) => {
                          const swatchPalette = effectiveIsDark
                            ? preset.darkColors
                            : preset.lightColors;
                          const isSelected = activePresetId === preset.id;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() =>
                                updateChatColors({
                                  enabled: true,
                                  presetId: preset.id,
                                  ...preset.darkColors,
                                })
                              }
                              aria-pressed={isSelected}
                              className={`kora-glass-tile min-h-[48px] px-3 py-2 rounded-xl text-left transition-colors ${
                                isSelected
                                  ? 'ring-2 ring-[var(--kora-accent)] border-[var(--kora-accent)]'
                                  : 'hover:border-[var(--kora-border-hover)]'
                              }`}
                            >
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: swatchPalette.doubleQuoteColor }}
                                />
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: swatchPalette.singleQuoteColor }}
                                />
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: swatchPalette.asteriskColor }}
                                />
                                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                  {preset.label}
                                </span>
                              </div>
                              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 truncate">
                                {preset.desc}
                              </p>
                            </button>
                          );
                        })}
                      </div>

                      {/* Per-Token Color Pickers */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                        {(
                          [
                            {
                              key: 'plainColor',
                              label: '일반 서술 텍스트',
                              hint: '비우면 테마 기본색',
                              effectiveHex:
                                resolvedPreview.plainColor ||
                                (effectiveIsDark ? '#ECEFF4' : '#1E293B'),
                            },
                            {
                              key: 'asteriskColor',
                              label: '*별표 입력* · 행동 · 지문',
                              hint: '예: *고개를 끄덕인다*',
                              effectiveHex: resolvedPreview.asteriskColor,
                            },
                            {
                              key: 'doubleQuoteColor',
                              label: '"큰 따옴표" · 대사 · 「」',
                              hint: '예: "여기서 기다리고 있었어."',
                              effectiveHex: resolvedPreview.doubleQuoteColor,
                            },
                            {
                              key: 'singleQuoteColor',
                              label: "'작은 따옴표' · 속마음 · 『』",
                              hint: "예: '조금 긴장되는데...'",
                              effectiveHex: resolvedPreview.singleQuoteColor,
                            },
                            {
                              key: 'boldColor',
                              label: '**굵은 별표** · 강조',
                              hint: '비우면 테마 기본색',
                              effectiveHex:
                                resolvedPreview.boldColor ||
                                (effectiveIsDark ? '#F8FAFC' : '#0F172A'),
                            },
                          ] as const
                        ).map((item) => {
                          const rawVal = chatColors[item.key] || '';
                          const displayedVal =
                            activePresetId === 'custom'
                              ? rawVal
                              : item.key === 'plainColor' && !resolvedPreview.plainColor
                                ? ''
                                : item.effectiveHex;
                          const pickerHex = /^#[0-9a-fA-F]{6}$/.test(displayedVal)
                            ? displayedVal
                            : item.effectiveHex;
                          return (
                            <div
                              key={item.key}
                              className="kora-glass-tile flex items-center justify-between gap-2.5 p-2.5 rounded-xl"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                  {item.label}
                                </div>
                                <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                  {item.hint}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <input
                                  type="color"
                                  value={pickerHex}
                                  onChange={(e) =>
                                    updateChatColors({
                                      presetId: 'custom',
                                      [item.key]: e.target.value,
                                    })
                                  }
                                  aria-label={`${item.label} 색상 선택`}
                                  className="w-9 h-9 rounded-lg border border-slate-300 dark:border-white/15 bg-transparent cursor-pointer p-0.5"
                                />
                                <input
                                  type="text"
                                  value={displayedVal}
                                  onChange={(e) =>
                                    updateChatColors({
                                      presetId: 'custom',
                                      [item.key]: e.target.value,
                                    })
                                  }
                                  placeholder="자동"
                                  aria-label={`${item.label} HEX 코드`}
                                  spellCheck={false}
                                  className="kora-input w-[78px] h-9 px-2 rounded-lg text-[11px] font-mono tabular-nums text-slate-800 dark:text-slate-100"
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  );
                })()}
              </div>

              {/* Live Preview Box */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  실시간 채팅 출력 미리보기 (1:1 · 그룹 채팅 공통 적용)
                </div>
                <div className="kora-glass-tile rounded-2xl p-3.5 space-y-2.5 text-sm leading-relaxed">
                  <div>
                    <ChatFormattedText
                      text={
                        '창밖으로 빗방울이 잔잔하게 떨어졌다. *그녀는 천천히 고개를 들어 미소 지었다.* "오래 기다렸지? 이제 바로 시작하자." \'오늘 대화는 꼭 기억해 두어야겠어.\' **중요한 약속**이었다.'
                      }
                      colors={chatColors}
                      theme={settings.theme}
                    />
                  </div>
                  {chatColors.applyToUserMessages && (
                    <div className="flex justify-end">
                      <div className="max-w-[90%] rounded-xl px-3 py-2 bg-[#3B9EFF]/14 border border-[#3B9EFF]/40 text-slate-900 dark:text-white text-xs sm:text-sm">
                        <ChatFormattedText
                          text={
                            '*우산을 접어두며* "괜찮아, 나도 방금 도착했어." \'생각보다 일찍 만났네.\''
                          }
                          colors={chatColors}
                          theme={settings.theme}
                          isUser
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </CollapsibleBlock>
        )}

        {/* Block 1: API Connection (Inference Tab) */}
        {activeDetailPage === 'ai_api' && (
        <>
        <div className="kora-glass-card rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Server className="w-4 h-4 text-[#3B9EFF] shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  간편 PC 서버 연결
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  주소와 사용 여부만 빠르게 전환하고, 상세 제어는 서버 · 기기 연동 미니앱에서 관리합니다.
                </p>
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={Boolean(settings.pcServerEnabled)}
                onChange={(e) =>
                  onUpdateSettings({
                    pcServerEnabled: e.target.checked,
                    ...(e.target.checked ? {} : { pcServerLlmActive: false, pcServerImageActive: false }),
                  })
                }
                className="accent-[#3B9EFF] w-4 h-4"
              />
              <span>PC 서버 사용</span>
            </label>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={settings.pcServerBaseUrl || ''}
              onChange={(e) => onUpdateSettings({ pcServerBaseUrl: e.target.value })}
              placeholder="http://192.168.0.10:19190"
              className="kora-input flex-1 min-w-0 h-10 px-3 rounded-xl text-xs font-mono"
            />
            {onOpenServerHub && (
              <button
                type="button"
                onClick={onOpenServerHub}
                className="kora-btn-primary min-h-[40px] px-4 rounded-xl text-xs font-semibold shrink-0 whitespace-nowrap"
              >
                서버 · 기기 연동 열기
              </button>
            )}
          </div>
        </div>
        <CollapsibleBlock
          title="API 연결"
          subtitle={
            settings.llmBaseUrl
              ? `${settings.llmBaseUrl.replace(/^https?:\/\//, '').split('/')[0]} · ${
                  settings.llmModelName || '모델 미선택'
                }`
              : '엔드포인트 미설정'
          }
          open={openBlocks.api}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, api: v }))}
          headerRight={
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${
                isRemoteApiActive
                  ? 'bg-emerald-500/18 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-500/12 text-slate-500 dark:text-[#9AA0A6]'
              }`}
            >
              {isRemoteApiActive ? '사용 중' : '대기'}
            </span>
          }
        >
          <div className="space-y-4 pt-2">
            {/* Symmetrical 1-Click Remote API Activation Bar */}
            <div
              className={`rounded-2xl p-3.5 border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                isRemoteApiActive
                  ? 'border-emerald-500/45 bg-emerald-500/10'
                  : 'border-slate-200/70 dark:border-white/[0.08] bg-[var(--kora-surface-2)]'
              }`}
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <Globe
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isRemoteApiActive ? 'text-emerald-500' : 'text-slate-400'
                    }`}
                  />
                  <span className="text-xs font-semibold text-slate-900 dark:text-white">
                    {isRemoteApiActive ? '현재 원격 API 사용 중' : '원격 API 즉시 전환'}
                  </span>
                </div>
                <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                  {settings.llmBaseUrl.trim()
                    ? `${settings.llmBaseUrl.replace(/^https?:\/\//, '').split('/')[0]} · ${
                        settings.llmModelName || '모델 미지정'
                      }`
                    : '아래에서 API 프리셋이나 주소를 입력해 주세요'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {isRemoteApiActive ? (
                  <button
                    type="button"
                    onClick={onOpenChat}
                    className="kora-btn-primary min-h-[40px] px-4 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    사용 중 · 채팅 열기
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!settings.llmBaseUrl.trim()}
                    onClick={() => void handleActivateRemoteApi()}
                    className="kora-btn-primary min-h-[40px] px-4 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-45"
                  >
                    <Play className="w-3.5 h-3.5" />
                    이 API 사용
                  </button>
                )}
              </div>
            </div>

            {isNative && (
              <label className="kora-glass-tile flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl cursor-pointer">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    원격 API 전환 시 백그라운드 로컬 모델 RAM 자동 해제
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    로컬(LiteRT-LM / llama.cpp)에서 API로 전환할 때 메모리를 즉시 정리해 발열과 RAM 점유를 줄입니다
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.unloadLocalOnApiSwitch !== false}
                  onChange={(e) =>
                    onUpdateSettings({ unloadLocalOnApiSwitch: e.target.checked })
                  }
                  className="accent-[#3B9EFF] w-4 h-4 shrink-0"
                />
              </label>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {API_PRESETS.map((preset) => {
                const normalizedCurrent = settings.llmBaseUrl.trim().replace(/\/+$/, '');
                const isKnownPreset = API_PRESETS.some(
                  (p) => p.url && p.url === normalizedCurrent
                );
                const isSelected = preset.url
                  ? normalizedCurrent === preset.url
                  : Boolean(normalizedCurrent) && !isKnownPreset;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      if (preset.url) {
                        onUpdateSettings({ llmBaseUrl: preset.url });
                      } else {
                        onUpdateSettings({ llmBaseUrl: '' });
                        setTimeout(() => baseUrlInputRef.current?.focus(), 0);
                      }
                    }}
                    className={`h-9 w-full min-w-0 px-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap overflow-hidden inline-flex items-center justify-center gap-1.5 ${
                      isSelected
                        ? 'border border-[#3B9EFF]/55 bg-[#3B9EFF]/14 text-[#1A7FE8] dark:text-[#7CC4FF]'
                        : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <span className="truncate">{preset.label}</span>
                    {isSelected && isRemoteApiActive && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 text-[10px] font-semibold shrink-0">
                        사용 중
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {(settings.customLlmApiPresets || []).length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {settings.customLlmApiPresets.map((cp) => (
                  <div
                    key={cp.id}
                    className="inline-flex w-full min-w-0 items-center justify-between rounded-lg border border-[#3B9EFF]/45 bg-[#3B9EFF]/12 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          llmBaseUrl: cp.baseUrl,
                          ...(cp.modelName ? { llmModelName: cp.modelName } : {}),
                          llmExtraHeadersJson: cp.extraHeadersJson || '',
                          activeLlmRuntime: 'api',
                        })
                      }
                      className="h-8 flex-1 min-w-0 px-2.5 text-left text-[11px] font-semibold text-[#1A7FE8] dark:text-[#7CC4FF] truncate"
                    >
                      {cp.name}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          customLlmApiPresets: (
                            settings.customLlmApiPresets || []
                          ).filter((x) => x.id !== cp.id),
                        })
                      }
                      className="h-8 px-1.5 text-slate-400 hover:text-rose-500 shrink-0"
                      aria-label="커스텀 API 프리셋 삭제"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  API 엔드포인트 URL (OpenAI 표준 · 리버스 프록시 · 자체 서버 주소 입력 가능)
                </label>
                <button
                  type="button"
                  onClick={() => setShowCustomHeaders((v) => !v)}
                  className="text-[11px] font-medium text-[#3B9EFF] hover:underline whitespace-nowrap shrink-0"
                >
                  {showCustomHeaders ? '추가 헤더 닫기' : '커스텀 헤더 / 프리셋 저장'}
                </button>
              </div>
              <input
                ref={baseUrlInputRef}
                type="text"
                inputMode="url"
                value={settings.llmBaseUrl}
                onChange={(e) => onUpdateSettings({ llmBaseUrl: e.target.value })}
                onInput={(e) =>
                  onUpdateSettings({ llmBaseUrl: e.currentTarget.value })
                }
                placeholder="openrouter.ai/api/v1 또는 IP:포트 (http/https 생략 가능)"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="kora-input w-full h-11 px-3.5 rounded-xl text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            {(showCustomHeaders || Boolean(settings.llmExtraHeadersJson?.trim())) && (
              <div className="kora-glass-tile p-3 rounded-xl space-y-2.5">
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    추가 커스텀 HTTP 헤더 JSON · 특수 게이트웨이·프록시용
                  </label>
                  <input
                    type="text"
                    value={settings.llmExtraHeadersJson || ''}
                    onChange={(e) =>
                      onUpdateSettings({ llmExtraHeadersJson: e.target.value })
                    }
                    placeholder='{"X-Custom-Header": "value"}'
                    autoComplete="off"
                    spellCheck={false}
                    className="kora-input w-full h-9 px-3 rounded-lg text-xs font-mono text-slate-800 dark:text-slate-200"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={customPresetName}
                    onChange={(e) => setCustomPresetName(e.target.value)}
                    placeholder="현재 주소·모델을 내 프리셋 버튼으로 저장 (별칭 입력)"
                    className="kora-input flex-1 min-w-0 h-9 px-3 rounded-lg text-xs text-slate-800 dark:text-slate-200"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const cleanUrl = (
                        baseUrlInputRef.current?.value ?? settings.llmBaseUrl
                      ).trim();
                      if (!cleanUrl) {
                        setApiError('저장할 엔드포인트 URL을 먼저 입력해 주세요.');
                        return;
                      }
                      const name =
                        customPresetName.trim() ||
                        cleanUrl.replace(/^https?:\/\//, '').split('/')[0] ||
                        '커스텀 API';
                      onUpdateSettings({
                        customLlmApiPresets: [
                          {
                            id: `cllm-${Date.now()}`,
                            name,
                            baseUrl: cleanUrl,
                            modelName: settings.llmModelName.trim(),
                            extraHeadersJson: (
                              settings.llmExtraHeadersJson || ''
                            ).trim(),
                          },
                          ...(settings.customLlmApiPresets || []),
                        ],
                      });
                      setCustomPresetName('');
                      setApiNotice(`내 커스텀 API 프리셋 '${name}' 저장 완료`);
                    }}
                    className="kora-btn-primary h-9 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    프리셋 저장
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  API 키 (OpenRouter / Bearer 토큰)
                </label>
                <label className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={settings.rememberTokens}
                    onChange={(e) =>
                      onUpdateSettings({ rememberTokens: e.target.checked })
                    }
                    className="accent-[#3B9EFF]"
                  />
                  기기에 안전하게 저장
                </label>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={tokenInputRef}
                  type={showToken ? 'text' : 'password'}
                  value={settings.llmAccessToken}
                  onChange={(e) => syncTokenFromInput(e.target.value)}
                  onInput={(e) => syncTokenFromInput(e.currentTarget.value)}
                  onPaste={(e) => {
                    const pasted = e.clipboardData?.getData('text');
                    if (pasted) {
                      setTimeout(() => syncTokenFromInput(), 0);
                    }
                  }}
                  onBlur={() => syncTokenFromInput()}
                  placeholder="sk-or-v1-..."
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="kora-input flex-1 min-w-0 h-11 px-3.5 rounded-xl text-sm font-mono text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    syncTokenFromInput();
                    setShowToken((v) => !v);
                  }}
                  className="kora-btn-glass h-11 w-11 shrink-0 flex items-center justify-center rounded-xl text-slate-500 hover:text-[#3B9EFF]"
                  aria-label={showToken ? '토큰 숨기기' : '토큰 보기'}
                >
                  {showToken ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
              {(() => {
                const cleaned = sanitizeBearerToken(settings.llmAccessToken);
                if (!cleaned) return null;
                const masked =
                  cleaned.length > 12
                    ? `${cleaned.slice(0, 8)}...${cleaned.slice(-4)}`
                    : `${cleaned.slice(0, 3)}***`;
                return (
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-mono flex items-center gap-1">
                    <Check className="w-3 h-3 shrink-0" />
                    <span>
                      키 입력 확인됨 ({masked} · {cleaned.length}자)
                    </span>
                  </p>
                );
              })()}
            </div>

            <button
              type="button"
              disabled={testingApi || !settings.llmBaseUrl.trim()}
              onClick={() => void handleTestAndFetchModels()}
              className="kora-btn-primary w-full min-h-[44px] px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${testingApi ? 'animate-spin' : ''}`} />
              {testingApi ? '모델 목록 조회 중...' : '연결 확인 · 모델 목록 불러오기'}
            </button>

            {apiNotice && (
              <div className="px-3 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                <Check className="w-4 h-4 shrink-0" />
                <span>{apiNotice}</span>
              </div>
            )}
            {apiError && (
              <div className="px-3 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{apiError}</span>
              </div>
            )}

            <div className="space-y-2 pt-1">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                사용할 API 모델 ({settings.llmFetchedModels.length}개 불러옴)
              </label>

              {settings.llmFetchedModels.length > 10 && (
                <input
                  type="text"
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder="모델 이름 필터 (예: claude, gemini, deepseek, qwen)..."
                  className="kora-input w-full h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100"
                />
              )}

              <select
                value={settings.llmModelName}
                disabled={settings.llmFetchedModels.length === 0 && !settings.llmModelName}
                onChange={(e) =>
                  onUpdateSettings({
                    llmModelName: e.target.value,
                    activeLlmRuntime: 'api',
                  })
                }
                className="kora-input w-full h-11 px-3 rounded-xl text-xs sm:text-sm font-mono text-slate-900 dark:text-slate-100 disabled:opacity-50"
              >
                {settings.llmFetchedModels.length === 0 && !settings.llmModelName && (
                  <option value="">
                    먼저 위에서 [연결 확인 · 모델 목록 불러오기]를 눌러주세요
                  </option>
                )}
                {settings.llmModelName &&
                  !filteredModels.includes(settings.llmModelName) && (
                    <option value={settings.llmModelName}>{settings.llmModelName}</option>
                  )}
                {filteredModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={settings.llmModelName}
                onChange={(e) =>
                  onUpdateSettings({
                    llmModelName: e.target.value,
                    activeLlmRuntime: 'api',
                  })
                }
                placeholder="또는 모델 ID 직접 입력 (예: google/gemini-3.1-pro-preview, anthropic/claude-sonnet-4.5, deepseek/deepseek-v3.2)"
                className="kora-input w-full h-10 px-3 rounded-xl text-xs font-mono text-slate-700 dark:text-slate-200"
              />
            </div>
          </div>
        </CollapsibleBlock>
        </>
        )}

        {/* Block 1B: Default Image Generation Tool & Centralized API Keys (Image Tab) */}
        {activeDetailPage === 'image' && (
        <CollapsibleBlock
          title="이미지 생성"
          subtitle={
            (
              {
                sd: '기본 도구: 온디바이스 이미지',
                comfyui: '기본 도구: ComfyUI',
                forge: '기본 도구: WebUI Forge Neo',
                openrouter: '기본 도구: OpenRouter',
                novelai: '기본 도구: NovelAI V5',
                custom_api: '기본 도구: 커스텀 API',
                server: '기본 도구: PC 서버',
              } as Record<string, string>
            )[getEffectiveImageBackend(settings)] || settings.imageBackend
          }
          open={openBlocks.imageApi}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, imageApi: v }))}
        >
          <div className="space-y-4 pt-2">
            {/* Explicit Default Image Generation Tool Selector (Dispatched from Chat & Studio) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-900 dark:text-white">
                  기본 이미지 생성 툴 (채팅방 [장면 생성] 연동)
                </label>
                <button
                  type="button"
                  onClick={() => setShowImageTokens((v) => !v)}
                  className="kora-btn-glass min-h-[34px] px-2.5 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
                >
                  {showImageTokens ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {showImageTokens ? '키 숨기기' : '키 보기'}
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'sd',
                      label: '온디바이스 이미지',
                      desc: '온디바이스 · SDAPI',
                    },
                    {
                      id: 'server',
                      label: 'PC 서버',
                      desc: 'PC GPU 서버',
                    },
                    {
                      id: 'comfyui',
                      label: 'ComfyUI',
                      desc: '워크플로우 원격 실행',
                    },
                    {
                      id: 'forge',
                      label: 'WebUI Forge Neo',
                      desc: 'Forge / A1111 API',
                    },
                    {
                      id: 'openrouter',
                      label: 'OpenRouter',
                      desc: '클라우드 멀티모달 생성',
                    },
                    {
                      id: 'novelai',
                      label: 'NovelAI V5',
                      desc: 'NovelAI 이미지 API',
                    },
                    {
                      id: 'custom_api',
                      label: '커스텀 API',
                      desc: 'OpenAI · Gemini · 사설',
                    },
                  ] as const
                ).map((tool) => {
                  const selected = getEffectiveImageBackend(settings) === tool.id;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() =>
                        tool.id === 'server'
                          ? onUpdateSettings({ imageBackend: 'custom_api', pcServerImageActive: true })
                          : onUpdateSettings({ imageBackend: tool.id, pcServerImageActive: false })
                      }
                      className={`text-left p-2.5 rounded-xl transition-colors ${
                        selected
                          ? 'border border-[#3B9EFF]/55 bg-[#3B9EFF]/14'
                          : 'kora-glass-tile hover:border-[#3B9EFF]/50'
                      }`}
                    >
                      <p
                        className={`text-xs font-semibold truncate ${
                          selected
                            ? 'text-[#1A7FE8] dark:text-[#7CC4FF]'
                            : 'text-slate-800 dark:text-slate-100'
                        }`}
                      >
                        {tool.label}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {tool.desc}
                      </p>
                    </button>
                  );
                })}
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400">
                채팅 장면 생성에 사용할 기본 툴과 API 키를 설정합니다.
              </p>
            </div>

            {isPcServerImage(settings) && onOpenServerHub && (
              <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/25 flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-700 dark:text-slate-200 truncate">
                  PC 서버 연결 · 모델 설정은 [서버 · 기기 연동]에서 관리합니다.
                </span>
                <button
                  type="button"
                  onClick={onOpenServerHub}
                  className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] font-semibold text-[#1A7FE8] dark:text-[#7CC4FF] shrink-0 whitespace-nowrap"
                >
                  서버 · 기기 연동 열기
                </button>
              </div>
            )}

            {/* 온디바이스 이미지 Connection */}
            <div className="p-3.5 rounded-xl bg-slate-900/[0.03] dark:bg-white/[0.03] border border-slate-200/75 dark:border-white/[0.08] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <label className="text-xs font-semibold text-slate-900 dark:text-white">
                    온디바이스 이미지
                  </label>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                    {/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(
                      (settings.sdBaseUrl || 'http://127.0.0.1:8081').trim()
                    )
                      ? engineStatus?.sdRunning
                        ? '내장 SD 실행 중'
                        : engineStatus?.hasSdBinary
                          ? '내장 SD 준비됨'
                          : '로컬 연결 대기'
                      : '사용자 주소 연결'}
                  </span>
                </div>
                <div className={`grid ${onOpenSdStudio ? 'grid-cols-2' : 'grid-cols-1'} gap-1.5 w-full sm:w-auto`}>
                  <button
                    type="button"
                    onClick={() => setShowSdServerAdvanced((v) => !v)}
                    className="kora-btn-glass h-8 w-full px-2.5 rounded-lg text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center justify-center whitespace-nowrap"
                  >
                    {showSdServerAdvanced ? '주소 접기' : '연결 설정'}
                  </button>
                  {onOpenSdStudio && (
                    <button
                      type="button"
                      onClick={onOpenSdStudio}
                      className="kora-btn-primary h-8 w-full px-2.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap"
                    >
                      <Sparkles className="w-3 h-3 shrink-0" />
                      <span className="truncate">Lana 열기</span>
                    </button>
                  )}
                </div>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                로컬 SDAPI 서버 및 원격 SD API 모델을 사용해 이미지를 생성합니다.
              </p>
              {showSdServerAdvanced && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <input
                    type="text"
                    inputMode="url"
                    value={settings.sdBaseUrl}
                    onChange={(e) => onUpdateSettings({ sdBaseUrl: e.target.value })}
                    placeholder="로컬 SD 엔드포인트 주소"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className={numInputClass}
                  />
                  <input
                    type={showImageTokens ? 'text' : 'password'}
                    value={settings.sdAccessToken}
                    onChange={(e) => onUpdateSettings({ sdAccessToken: e.target.value })}
                    onInput={(e) => onUpdateSettings({ sdAccessToken: e.currentTarget.value })}
                    placeholder="Bearer 토큰 (필요 시에만 입력)"
                    autoComplete="off"
                    spellCheck={false}
                    className={numInputClass}
                  />
                </div>
              )}
              {settings.imageBackend === 'sd' && (
                <div className="space-y-3 pt-1">
                  {/* Active Model Tile Picker Card */}
                  <div className="rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-slate-900/[0.03] dark:bg-white/[0.03] p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        활성 모델
                      </span>
                      <div className="flex items-center gap-2.5">
                        {onOpenModelHub && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenModelHub({
                                tab: 'manage',
                                manageCategory: 'image',
                              })
                            }
                            className="text-[11px] font-semibold text-[#1A7FE8] dark:text-[#7CC4FF] hover:underline flex items-center gap-1"
                          >
                            <Layers className="w-3 h-3" />
                            모델 허브 · 모델 관리 열기
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5">
                      {activeSdModelPoster ? (
                        <img
                          src={activeSdModelPoster}
                          alt={selectedSdModel?.name || settings.sdModelName || 'SD Model'}
                          className="w-11 h-11 rounded-xl object-cover shrink-0 border border-white/15"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-violet-600 to-indigo-800 flex items-center justify-center shrink-0">
                          <Sparkles className="w-4 h-4 text-white" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {selectedSdModel?.name || settings.sdModelName || '서버 기본 활성 모델'}
                        </p>
                        {selectedSdModel && (
                          <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            {selectedSdModel.kind === 'dit' ? 'DiT' : selectedSdModel.kind}
                            {selectedSdModel.weightType && selectedSdModel.weightType !== 'default'
                              ? ` · ${selectedSdModel.weightType}`
                              : ''}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSdPickerAdd(false);
                          setSdPickerOpen(true);
                        }}
                        className="kora-btn-primary h-8 px-3 rounded-xl text-[11px] font-semibold shrink-0"
                      >
                        모델 선택
                      </button>
                      {selectedSdModel && (
                        <button
                          type="button"
                          onClick={() => {
                            setSdEditingIsNew(false);
                            setSdEditingModel(selectedSdModel);
                          }}
                          className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-200 shrink-0"
                          aria-label="선택된 모델 설정"
                          title="모델 설정"
                        >
                          <Settings className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={settings.sdModelName}
                      onChange={(e) => onUpdateSettings({ sdModelName: e.target.value })}
                      placeholder="직접 모델명/경로 입력 (비워두면 서버 활성 모델 사용)"
                      className={numInputClass}
                    />
                    {selectedSdModel && selectedSdModel.kind !== 'api' && (
                      <div className="space-y-1.5 pt-1">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                            가속 백엔드
                          </span>
                          <div className="flex flex-wrap gap-1">
                            {(
                              isDesktopApp()
                                ? ([
                                    ['default', 'CUDA (자동)'],
                                    ['vulkan', 'Vulkan'],
                                    ['cpu', 'CPU'],
                                  ] as const)
                                : ([
                                    ['default', '자동'],
                                    ['opencl', 'OpenCL'],
                                    ['vulkan', 'Vulkan'],
                                    ['cpu', 'CPU'],
                                  ] as const)
                            ).map(([bKey, bLabel]) => {
                              const isBackendActive = (selectedSdModel.backend || 'default') === bKey;
                              return (
                                <button
                                  key={bKey}
                                  type="button"
                                  onClick={() => {
                                    const nextModels = sdStudio.models.map((m) =>
                                      m.id === selectedSdModel.id ? { ...m, backend: bKey } : m
                                    );
                                    onUpdateSettings({
                                      sdStudio: {
                                        ...sdStudio,
                                        models: nextModels,
                                      },
                                    });
                                    syncSdModelsRegistry(nextModels, settings.activeLoras || []);
                                  }}
                                  className={`px-2 py-1 rounded-lg text-[10.5px] font-semibold border transition-colors ${
                                    isBackendActive
                                      ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                                      : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  {bLabel}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        {selectedSdModel.backend === 'hexagon' && !isDesktop && onOpenHwAccel && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-mono font-semibold bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF]">
                              Hexagon NPU 활성
                            </span>
                            <button
                              type="button"
                              onClick={onOpenHwAccel}
                              className="text-[11px] font-semibold text-[#1A7FE8] dark:text-[#7CC4FF] hover:underline"
                            >
                              Hexagon NPU 타일에서 관리 →
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* LORAS Quick Section */}
                  <div className="rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-slate-900/[0.03] dark:bg-white/[0.03] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          LoRA ({(settings.activeLoras || []).filter((l) => l.enabled !== false).length})
                        </span>
                        {(settings.activeLoras || []).length > 1 && (
                          <span className="text-[10px] text-slate-400 truncate">
                            길게 눌러 순서 변경
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {onOpenModelHub && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenModelHub({
                                tab: 'manage',
                                manageCategory: 'lora',
                              })
                            }
                            className="kora-btn-glass h-7 px-2.5 rounded-lg text-[11px] font-semibold text-[#1A7FE8] dark:text-[#7CC4FF] flex items-center gap-1"
                          >
                            <Layers className="w-3 h-3" />
                            모델 허브
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSdLoraOpen((v) => !v)}
                          className="kora-btn-glass h-7 px-2.5 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 shrink-0"
                        >
                          <Plus className="w-3 h-3 text-[#3B9EFF]" />
                          + 추가
                        </button>
                      </div>
                    </div>
                    {sdLoraOpen && (
                      <div className="space-y-2 pt-0.5">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={sdLoraInput}
                            onChange={(e) => {
                              setSdLoraInput(e.target.value);
                              setSdLoraFilePath(e.target.value);
                            }}
                            placeholder="직접 입력하거나 아래 보관함 LoRA 선택"
                            className={`${numInputClass} flex-1 min-w-0`}
                          />
                          <input
                            type="text"
                            inputMode="text"
                            value={sdLoraWeight}
                            onChange={(e) => {
                              const clean = normalizeNumericDraftInput(e.target.value, true);
                              if (
                                clean === '' ||
                                clean === '-' ||
                                clean === '.' ||
                                clean === '-.' ||
                                /^-?\d*\.?\d*$/.test(clean)
                              ) {
                                setSdLoraWeight(clean);
                              }
                            }}
                            placeholder="1.0"
                            aria-label="새 LoRA 강도"
                            className="kora-input w-20 h-9 px-2 rounded-xl text-xs font-mono text-right text-slate-900 dark:text-white shrink-0"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const clean = sdLoraInput.trim() || sdLoraFilePath.trim();
                              if (!clean) return;
                              const parsedW = Number(sdLoraWeight);
                              const item: ActiveLoraItem = {
                                id: `sd-lora-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                                name: stripModelFileExtension(sdLoraInput.trim() || clean),
                                filePath: sdLoraFilePath.trim() || clean,
                                weight: Number.isFinite(parsedW) ? parsedW : 1,
                                enabled: true,
                              };
                              const nextLoras = [...(settings.activeLoras || []), item];
                              onUpdateSettings({ activeLoras: nextLoras });
                              syncSdModelsRegistry(sdStudio.models, nextLoras);
                              setSdLoraInput('');
                              setSdLoraFilePath('');
                              setSdLoraWeight('1.0');
                            }}
                            className="kora-btn-primary h-9 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            추가
                          </button>
                        </div>
                        {sdVaultFiles.some((f) => f.category === 'loras' && f.path) && (
                          <div className="space-y-1 max-h-40 overflow-y-auto">
                            {sdVaultFiles
                              .filter((f) => f.category === 'loras' && f.path)
                              .map((vf) => {
                                const fallbackName = stripModelFileExtension(vf.name);
                                const vfMeta = getLoraMetadata(
                                  { name: fallbackName, filePath: vf.path, fileName: vf.name },
                                  sdLoraMetaMap
                                );
                                const displayName = vfMeta?.displayName || fallbackName;
                                return (
                                  <button
                                    key={vf.path}
                                    type="button"
                                    onClick={() => {
                                      const parsedW = Number(sdLoraWeight);
                                      const recW =
                                        typeof vfMeta?.recommendedStrength === 'number' &&
                                        Number.isFinite(vfMeta.recommendedStrength) &&
                                        (sdLoraWeight.trim() === '' ||
                                          sdLoraWeight.trim() === '1' ||
                                          sdLoraWeight.trim() === '1.0')
                                          ? vfMeta.recommendedStrength
                                          : Number.isFinite(parsedW)
                                            ? parsedW
                                            : 1;
                                      const exists = (settings.activeLoras || []).some(
                                        (l) =>
                                          (l.filePath || '').trim().toLowerCase() ===
                                          vf.path.trim().toLowerCase()
                                      );
                                      if (exists) return;
                                      const nextLoras = [
                                        ...(settings.activeLoras || []),
                                        {
                                          id: `sd-lora-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                                          name: displayName,
                                          filePath: vf.path,
                                          weight: recW,
                                          enabled: true,
                                        },
                                      ];
                                      onUpdateSettings({ activeLoras: nextLoras });
                                      syncSdModelsRegistry(sdStudio.models, nextLoras);
                                    }}
                                    className="w-full text-left kora-glass-tile rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 hover:border-[#3B9EFF]/60"
                                  >
                                    <div className="min-w-0 space-y-0.5">
                                      <p className="text-xs font-mono text-slate-800 dark:text-slate-100 truncate">
                                        + {displayName}
                                      </p>
                                      {(vfMeta?.baseModel || resolveLoraVariantTag({ name: displayName, filePath: vf.path, fileName: vf.name }, vfMeta)) && (
                                        <div className="flex items-center gap-1 flex-wrap">
                                          {vfMeta?.baseModel && (
                                            <span className="inline-block px-1.5 py-0.2 rounded bg-violet-500/15 text-violet-700 dark:text-violet-300 text-[9.5px] font-semibold">
                                              {vfMeta.baseModel}
                                            </span>
                                          )}
                                          {(() => {
                                            const vt = resolveLoraVariantTag({ name: displayName, filePath: vf.path, fileName: vf.name }, vfMeta);
                                            return vt ? (
                                              <span
                                                className={`inline-block px-1.5 py-0.2 rounded text-[9.5px] font-mono font-bold uppercase ${
                                                  vt === 'sft'
                                                    ? 'bg-amber-500/18 text-amber-700 dark:text-amber-300'
                                                    : 'bg-sky-500/18 text-sky-700 dark:text-sky-300'
                                                }`}
                                              >
                                                {vt}
                                              </span>
                                            ) : null;
                                          })()}
                                        </div>
                                      )}
                                    </div>
                                  </button>
                                );
                              })}
                          </div>
                        )}
                      </div>
                    )}
                    {(settings.activeLoras || []).length > 0 && (
                      <div className="space-y-1.5">
                        {(settings.activeLoras || []).map((lora, idx) => {
                          const isEnabled = lora.enabled !== false;
                          const isDragging = sdQuickLoraDrag.draggingIndex === idx;
                          const dropPos = sdQuickLoraDrag.getDropIndicatorPosition(idx);
                          const loraMeta = getLoraMetadata(lora, sdLoraMetaMap);
                          const displayName = loraMeta?.displayName || lora.name;
                          return (
                            <div key={lora.id} className="space-y-1">
                              {dropPos === 'top' && (
                                <div className="h-1 rounded-full bg-[#3B9EFF] shadow-[0_0_8px_rgba(59,158,255,0.75)]" />
                              )}
                              <div
                                ref={(el) => sdQuickLoraDrag.registerItemRef(idx, el)}
                                {...sdQuickLoraDrag.getItemDragProps(idx)}
                                style={
                                  isDragging
                                    ? {
                                        transform: `translate3d(0, ${sdQuickLoraDrag.dragOffsetY}px, 0)`,
                                        transition: 'none',
                                      }
                                    : undefined
                                }
                                className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 border transition-colors ${
                                  isDragging
                                    ? 'relative z-30 scale-[1.02] shadow-xl ring-2 ring-[#3B9EFF]/75 border-[#3B9EFF] bg-white dark:bg-[#1B2230] select-none'
                                    : isEnabled
                                      ? 'bg-[#3B9EFF]/10 dark:bg-[#3B9EFF]/15 border-[#3B9EFF]/30'
                                      : 'bg-slate-900/[0.04] dark:bg-white/[0.04] border-transparent opacity-75'
                                }`}
                              >
                                <GripVertical
                                  className="w-3.5 h-3.5 text-slate-400 shrink-0 touch-none"
                                  aria-hidden="true"
                                />
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={isEnabled}
                                  aria-label={`${displayName} ${isEnabled ? '끄기' : '켜기'}`}
                                  onClick={() => {
                                    const nextLoras = [...(settings.activeLoras || [])];
                                    nextLoras[idx] = { ...lora, enabled: !isEnabled };
                                    onUpdateSettings({ activeLoras: nextLoras });
                                    syncSdModelsRegistry(sdStudio.models, nextLoras);
                                  }}
                                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                                    isEnabled ? 'bg-[#3B9EFF]' : 'bg-slate-300 dark:bg-slate-600'
                                  }`}
                                >
                                  <span
                                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                                      isEnabled ? 'translate-x-4' : 'translate-x-0.5'
                                    }`}
                                  />
                                </button>
                                <div className="flex-1 min-w-0">
                                  <span className="block text-xs font-mono truncate text-slate-800 dark:text-slate-100">
                                    {displayName}
                                  </span>
                                  {(loraMeta?.baseModel || resolveLoraVariantTag(lora, loraMeta)) && (
                                    <div className="flex items-center gap-1 flex-wrap">
                                      {loraMeta?.baseModel && (
                                        <span className="inline-block px-1.5 py-0.2 rounded bg-violet-500/15 text-violet-700 dark:text-violet-300 text-[9.5px] font-semibold">
                                          {loraMeta.baseModel}
                                        </span>
                                      )}
                                      {(() => {
                                        const vt = resolveLoraVariantTag(lora, loraMeta);
                                        return vt ? (
                                          <span
                                            className={`inline-block px-1.5 py-0.2 rounded text-[9.5px] font-mono font-bold uppercase ${
                                              vt === 'sft'
                                                ? 'bg-amber-500/18 text-amber-700 dark:text-amber-300'
                                                : 'bg-sky-500/18 text-sky-700 dark:text-sky-300'
                                            }`}
                                          >
                                            {vt}
                                          </span>
                                        ) : null;
                                      })()}
                                    </div>
                                  )}
                                </div>
                                <span
                                  className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                                    isEnabled
                                      ? 'bg-[#3B9EFF]/20 text-[#0B6CD9] dark:text-[#7CC4FF]'
                                      : 'bg-slate-200/80 dark:bg-white/10 text-slate-500 dark:text-slate-400'
                                  }`}
                                >
                                  {isEnabled ? 'ON' : 'OFF'}
                                </span>
                                <NumericInput
                                  value={lora.weight}
                                  allowFloat
                                  allowNegative
                                  fallbackOnEmpty={1}
                                  onChange={(v) => {
                                    const nextLoras = [...(settings.activeLoras || [])];
                                    nextLoras[idx] = {
                                      ...lora,
                                      weight: v,
                                    };
                                    onUpdateSettings({ activeLoras: nextLoras });
                                    syncSdModelsRegistry(sdStudio.models, nextLoras);
                                  }}
                                  ariaLabel={`${displayName} 가중치`}
                                  className="kora-input w-16 h-7 px-1.5 rounded-lg text-[11px] font-mono text-right text-slate-900 dark:text-white"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextLoras = (settings.activeLoras || []).filter(
                                      (_, i) => i !== idx
                                    );
                                    onUpdateSettings({ activeLoras: nextLoras });
                                    syncSdModelsRegistry(sdStudio.models, nextLoras);
                                  }}
                                  className="text-slate-400 hover:text-rose-500 p-1"
                                  aria-label={`${displayName} 목록에서 제거`}
                                  title="목록에서 빼기"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              {dropPos === 'bottom' && (
                                <div className="h-1 rounded-full bg-[#3B9EFF] shadow-[0_0_8px_rgba(59,158,255,0.75)]" />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        SD Positive 프롬프트
                      </label>
                      <ImagePromptRefineControl
                        value={settings.imgPositivePrompt}
                        onChange={(next) => onUpdateSettings({ imgPositivePrompt: next })}
                        settings={settings}
                        models={models}
                        stylePrefix={settings.imgPromptPrefix}
                        fixedAppearance={activeCharacter?.visualAppearance}
                        compact
                      />
                    </div>
                    <textarea
                      rows={2}
                      value={settings.imgPositivePrompt}
                      onFocus={(e) => handleImgPromptFocus('imgPositive', e.currentTarget)}
                      onBlur={() => handleImgPromptBlur('imgPositive')}
                      onClick={(e) => syncImgPromptCursor(e.currentTarget)}
                      onKeyUp={(e) => syncImgPromptCursor(e.currentTarget)}
                      onSelect={(e) => syncImgPromptCursor(e.currentTarget)}
                      onChange={(e) => {
                        syncImgPromptCursor(e.currentTarget);
                        onUpdateSettings({ imgPositivePrompt: e.target.value });
                      }}
                      placeholder="한글로 대충 입력 후 [AI 다듬기 & 영문 번역]을 누르거나 영문 프롬프트를 입력하세요"
                      className="kora-input w-full rounded-xl p-2.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                    <PromptTagAutocompleteDropdown
                      value={settings.imgPositivePrompt}
                      onChange={(next) => onUpdateSettings({ imgPositivePrompt: next })}
                      active={imgPromptFocusField === 'imgPositive'}
                      cursorPos={imgPromptCursorPos}
                      onCursorAdvance={setImgPromptCursorPos}
                      onInteract={markImgPromptDropdownInteraction}
                      onClose={() => setImgPromptFocusField(null)}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* OpenRouter Image Override + NovelAI V5 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  OpenRouter 이미지 전용 키 (비워두면 위 LLM 키 공유)
                </label>
                <input
                  type={showImageTokens ? 'text' : 'password'}
                  value={settings.imageAccessToken}
                  onChange={(e) => onUpdateSettings({ imageAccessToken: e.target.value })}
                  onInput={(e) => onUpdateSettings({ imageAccessToken: e.currentTarget.value })}
                  placeholder={settings.llmAccessToken ? '위 OpenRouter LLM 키 자동 공유 중' : 'sk-or-v1-...'}
                  autoComplete="off"
                  spellCheck={false}
                  className={numInputClass}
                />
                <select
                  value={
                    LATEST_OPENROUTER_IMAGE_MODELS.some((m) => m.id === settings.openRouterImageModel) ||
                    (fetchedImageModelsByBackend.openrouter || []).includes(settings.openRouterImageModel)
                      ? settings.openRouterImageModel
                      : '__custom__'
                  }
                  onChange={(e) => {
                    if (e.target.value !== '__custom__') {
                      onUpdateSettings({ openRouterImageModel: e.target.value });
                    }
                  }}
                  className={numInputClass}
                  aria-label="OpenRouter 이미지 모델 선택"
                >
                  {LATEST_OPENROUTER_IMAGE_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                  {(fetchedImageModelsByBackend.openrouter || [])
                    .filter((id) => !LATEST_OPENROUTER_IMAGE_MODELS.some((m) => m.id === id))
                    .map((id) => (
                      <option key={id} value={id}>
                        {id}
                      </option>
                    ))}
                  <option value="__custom__">직접 입력 ({settings.openRouterImageModel || '미지정'})</option>
                </select>
                <input
                  type="text"
                  value={settings.openRouterImageModel}
                  onChange={(e) => onUpdateSettings({ openRouterImageModel: e.target.value })}
                  placeholder="google/gemini-nano-banana-2.1"
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  NovelAI V5 / V4.5 Persistent API 토큰
                </label>
                <input
                  type={showImageTokens ? 'text' : 'password'}
                  value={settings.novelAiAccessToken}
                  onChange={(e) => onUpdateSettings({ novelAiAccessToken: e.target.value })}
                  onInput={(e) => onUpdateSettings({ novelAiAccessToken: e.currentTarget.value })}
                  placeholder="pst-..."
                  autoComplete="off"
                  spellCheck={false}
                  className={numInputClass}
                />
                <select
                  value={settings.novelAiModel}
                  onChange={(e) => onUpdateSettings({ novelAiModel: e.target.value })}
                  className={numInputClass}
                  aria-label="NovelAI 모델 선택"
                >
                  {LATEST_NOVELAI_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* PC WebUI Forge & ComfyUI Addresses + Optional Auth Tokens */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  WebUI Forge / A1111 주소 · 인증 토큰
                </label>
                <input
                  type="text"
                  inputMode="url"
                  value={settings.forgeBaseUrl}
                  onChange={(e) => onUpdateSettings({ forgeBaseUrl: e.target.value })}
                  placeholder="192.168.0.10:7860 · 프로토콜 생략 가능"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className={numInputClass}
                />
                <input
                  type={showImageTokens ? 'text' : 'password'}
                  value={settings.forgeAccessToken}
                  onChange={(e) => onUpdateSettings({ forgeAccessToken: e.target.value })}
                  onInput={(e) => onUpdateSettings({ forgeAccessToken: e.currentTarget.value })}
                  placeholder="Forge 인증 키"
                  autoComplete="off"
                  spellCheck={false}
                  className={numInputClass}
                />
                {(fetchedImageModelsByBackend.forge || []).length > 0 && (
                  <select
                    value={
                      (fetchedImageModelsByBackend.forge || []).includes(settings.forgeModelName)
                        ? settings.forgeModelName
                        : '__custom__'
                    }
                    onChange={(e) => {
                      if (e.target.value !== '__custom__') {
                        onUpdateSettings({ forgeModelName: e.target.value });
                      }
                    }}
                    className={numInputClass}
                    aria-label="Forge 체크포인트 선택"
                  >
                    <option value="__custom__">
                      직접 입력 ({settings.forgeModelName || '현재 로드된 모델'})
                    </option>
                    {(fetchedImageModelsByBackend.forge || []).map((id) => (
                      <option key={id} value={id}>
                        {id}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="text"
                  value={settings.forgeModelName}
                  onChange={(e) => onUpdateSettings({ forgeModelName: e.target.value })}
                  placeholder="Forge 체크포인트 모델명"
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  ComfyUI 주소 · 인증 토큰
                </label>
                <input
                  type="text"
                  inputMode="url"
                  value={settings.comfyBaseUrl}
                  onChange={(e) => onUpdateSettings({ comfyBaseUrl: e.target.value })}
                  placeholder="192.168.0.10:8188 · 프로토콜 생략 가능"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className={numInputClass}
                />
                <input
                  type={showImageTokens ? 'text' : 'password'}
                  value={settings.comfyAccessToken}
                  onChange={(e) => onUpdateSettings({ comfyAccessToken: e.target.value })}
                  onInput={(e) => onUpdateSettings({ comfyAccessToken: e.currentTarget.value })}
                  placeholder="ComfyUI 인증 키"
                  autoComplete="off"
                  spellCheck={false}
                  className={numInputClass}
                />
                {(fetchedImageModelsByBackend.comfyui || []).length > 0 && (
                  <select
                    value={
                      (fetchedImageModelsByBackend.comfyui || []).includes(settings.comfyModelName)
                        ? settings.comfyModelName
                        : '__custom__'
                    }
                    onChange={(e) => {
                      if (e.target.value !== '__custom__') {
                        onUpdateSettings({ comfyModelName: e.target.value });
                      }
                    }}
                    className={numInputClass}
                    aria-label="ComfyUI 모델 선택"
                  >
                    <option value="__custom__">
                      직접 입력 ({settings.comfyModelName || '워크플로우 기본 모델'})
                    </option>
                    {(fetchedImageModelsByBackend.comfyui || []).map((id) => (
                      <option key={id} value={id}>
                        {id}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="text"
                  value={settings.comfyModelName}
                  onChange={(e) => onUpdateSettings({ comfyModelName: e.target.value })}
                  placeholder="ComfyUI 체크포인트 / UNET 모델명"
                  className={numInputClass}
                />
              </div>
            </div>

            {/* ComfyUI Saved / Custom Workflow JSON Manager (P0-1) */}
            <div className="kora-glass-tile p-3.5 rounded-xl space-y-2.5 border border-cyan-500/20 dark:border-cyan-400/20">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    ComfyUI 워크플로우 JSON 관리
                  </span>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    API 포맷(Save API Format) JSON을 저장·전환하거나 기본 템플릿을 불러옵니다.
                  </p>
                </div>
                <select
                  value={settings.comfySelectedWorkflowId || ''}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    const matched = (settings.comfySavedWorkflows || []).find(
                      (w) => w.id === nextId
                    );
                    onUpdateSettings({
                      comfySelectedWorkflowId: nextId,
                      ...(matched ? { comfyCustomWorkflowJson: matched.workflowJson } : {}),
                    });
                    setComfyWfMsg(null);
                  }}
                  aria-label="활성 ComfyUI 워크플로우 선택"
                  className={`${numInputClass} sm:w-56`}
                >
                  <option value="">자동 · 최근 실행 /history</option>
                  <option value="__custom__">직접 입력한 커스텀 JSON</option>
                  {(settings.comfySavedWorkflows || []).map((wf) => (
                    <option key={wf.id} value={wf.id}>
                      {wf.name}
                    </option>
                  ))}
                </select>
              </div>

              {(settings.comfySavedWorkflows || []).length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {(settings.comfySavedWorkflows || []).map((wf) => {
                    const isSelected = settings.comfySelectedWorkflowId === wf.id;
                    return (
                      <div
                        key={wf.id}
                        className={`inline-flex w-full min-w-0 items-center justify-between gap-1 rounded-lg border px-2 h-8 text-[11px] ${
                          isSelected
                            ? 'border-[#3B9EFF]/60 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] font-semibold'
                            : 'border-slate-300/60 dark:border-white/10 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              comfySelectedWorkflowId: wf.id,
                              comfyCustomWorkflowJson: wf.workflowJson,
                            })
                          }
                          className="min-w-0 flex-1 truncate text-left"
                        >
                          {wf.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const nextList = (settings.comfySavedWorkflows || []).filter(
                              (x) => x.id !== wf.id
                            );
                            onUpdateSettings({
                              comfySavedWorkflows: nextList,
                              ...(isSelected ? { comfySelectedWorkflowId: '' } : {}),
                            });
                            setComfyWfMsg(`"${wf.name}" 워크플로우를 삭제했습니다.`);
                          }}
                          className="text-slate-400 hover:text-rose-500 ml-0.5 shrink-0"
                          aria-label={`${wf.name} 삭제`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <input
                ref={comfyWfFileRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  const text = await f.text();
                  const parsed = parseComfyWorkflowJson(text);
                  if (parsed.format !== 'api' || !parsed.apiGraph) {
                    setComfyWfMsg(
                      parsed.error ||
                        'ComfyUI API 포맷 JSON만 지원합니다. 개발자 메뉴의 Save API Format으로 내보내 주세요.'
                    );
                    return;
                  }
                  const pretty = JSON.stringify(parsed.apiGraph, null, 2);
                  onUpdateSettings({
                    comfyCustomWorkflowJson: pretty,
                    comfySelectedWorkflowId: '__custom__',
                  });
                  if (!comfyWfNameDraft.trim()) {
                    setComfyWfNameDraft(f.name.replace(/\.json$/i, ''));
                  }
                  setComfyWfMsg(
                    `노드 ${Object.keys(parsed.apiGraph).length}개 API 워크플로우를 불러왔습니다.`
                  );
                }}
              />
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => comfyWfFileRef.current?.click()}
                  className="kora-btn-glass h-8 w-full px-2 rounded-lg text-[11px] font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                >
                  <Upload className="w-3 h-3 text-[#3B9EFF] shrink-0" />
                  <span className="truncate">JSON 열기</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const tpl = buildComfyWorkflowTemplate('sdxl', {
                      checkpoint: settings.comfyModelName,
                      prompt: settings.imgPositivePrompt,
                      negativePrompt: settings.imgNegativePrompt,
                      width: settings.imgWidth,
                      height: settings.imgHeight,
                      steps: settings.imgSteps,
                      cfg: settings.imgCfgScale,
                    });
                    onUpdateSettings({
                      comfyCustomWorkflowJson: tpl,
                      comfySelectedWorkflowId: '__custom__',
                    });
                    setComfyWfMsg('SDXL 기본 API 템플릿을 불러왔습니다.');
                  }}
                  className="kora-btn-glass h-8 w-full px-2 rounded-lg text-[11px] font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center whitespace-nowrap min-w-0"
                >
                  <span className="truncate">SDXL 템플릿</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const tpl = buildComfyWorkflowTemplate('dit', {
                      unet: settings.comfyModelName,
                      clip: settings.comfyClipName,
                      clipType: settings.comfyClipType,
                      vae: settings.comfyVaeName,
                      prompt: settings.imgPositivePrompt,
                      negativePrompt: settings.imgNegativePrompt,
                      width: settings.imgWidth,
                      height: settings.imgHeight,
                      steps: settings.imgSteps,
                      cfg: settings.imgCfgScale,
                    });
                    onUpdateSettings({
                      comfyCustomWorkflowJson: tpl,
                      comfySelectedWorkflowId: '__custom__',
                    });
                    setComfyWfMsg('DiT/Flux 기본 API 템플릿을 불러왔습니다.');
                  }}
                  className="kora-btn-glass h-8 w-full px-2 rounded-lg text-[11px] font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center whitespace-nowrap min-w-0"
                >
                  <span className="truncate">DiT/Flux 템플릿</span>
                </button>
              </div>

              <textarea
                rows={4}
                value={settings.comfyCustomWorkflowJson}
                onChange={(e) =>
                  onUpdateSettings({
                    comfyCustomWorkflowJson: e.target.value,
                    ...(settings.comfySelectedWorkflowId === ''
                      ? { comfySelectedWorkflowId: '__custom__' }
                      : {}),
                  })
                }
                placeholder='{"3":{"class_type":"KSampler","inputs":{...}}}'
                spellCheck={false}
                className="kora-input w-full rounded-xl p-2.5 text-[11px] font-mono text-slate-900 dark:text-slate-100"
              />

              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="text"
                  value={comfyWfNameDraft}
                  onChange={(e) => setComfyWfNameDraft(e.target.value)}
                  placeholder="저장할 워크플로우 이름 (예: 일러스트 v3)"
                  className={`${numInputClass} flex-1 min-w-[160px]`}
                />
                <button
                  type="button"
                  onClick={() => {
                    const parsed = parseComfyWorkflowJson(settings.comfyCustomWorkflowJson);
                    if (parsed.format !== 'api' || !parsed.apiGraph) {
                      setComfyWfMsg(
                        parsed.error || '유효한 ComfyUI API 워크플로우 JSON이 아닙니다.'
                      );
                      return;
                    }
                    const name =
                      comfyWfNameDraft.trim() ||
                      `워크플로우 ${(settings.comfySavedWorkflows || []).length + 1}`;
                    const pretty = JSON.stringify(parsed.apiGraph, null, 2);
                    const newWf: SavedComfyWorkflow = {
                      id: `wf-${Date.now()}`,
                      name,
                      workflowJson: pretty,
                      updatedAt: new Date().toISOString(),
                    };
                    onUpdateSettings({
                      comfyCustomWorkflowJson: pretty,
                      comfySavedWorkflows: [
                        newWf,
                        ...(settings.comfySavedWorkflows || []),
                      ],
                      comfySelectedWorkflowId: newWf.id,
                    });
                    setComfyWfNameDraft('');
                    setComfyWfMsg(
                      `"${name}" (노드 ${Object.keys(parsed.apiGraph).length}개) 저장 및 활성화 완료`
                    );
                  }}
                  className="kora-btn-primary h-9 px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  목록에 저장 · 적용
                </button>
              </div>
              {comfyWfMsg && (
                <p className="text-[11px] text-[#1A7FE8] dark:text-[#7CC4FF] font-medium">
                  {comfyWfMsg}
                </p>
              )}
            </div>

            {/* 프롬프트 전송 설정 (ComfyUI & 이미지 API 공통 3단 조립 · 주입 옵션) */}
            <div className="kora-glass-tile p-3.5 rounded-xl space-y-3 border border-emerald-500/20 dark:border-emerald-400/20">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    프롬프트 전송 설정
                  </span>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    적용 Positive 프롬프트 맨 앞에 붙는 지정 프리픽스, 조립 미리보기 및 ComfyUI 노드 주입 방식을 설정합니다.
                  </p>
                </div>
              </div>

              {/* (1) 프리픽스 및 프리셋 관리 안내 (Lana 생성 탭으로 통합 이전) */}
              <div className="px-3 py-2 rounded-lg border border-slate-200/70 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.03] text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                프롬프트 접두사 및 프리셋 선택·저장·삭제는 <span className="font-semibold text-slate-800 dark:text-slate-100">Lana 생성 탭</span>에서 모델별로 바로 관리할 수 있습니다. 기존에 저장된 프리셋은 그대로 유지됩니다.
              </div>

              {/* 공통 이미지 생성 파라미터 & Negative 프롬프트 */}
              <div className="space-y-2 pt-1 border-t border-slate-200/60 dark:border-slate-800/60">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-600 dark:text-slate-300">가로</label>
                    <NumericInput
                      value={settings.imgWidth}
                      min={64}
                      max={4096}
                      fallbackOnEmpty={1024}
                      onChange={(v) => onUpdateSettings({ imgWidth: v })}
                      className={numInputClass}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-600 dark:text-slate-300">세로</label>
                    <NumericInput
                      value={settings.imgHeight}
                      min={64}
                      max={4096}
                      fallbackOnEmpty={1024}
                      onChange={(v) => onUpdateSettings({ imgHeight: v })}
                      className={numInputClass}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-600 dark:text-slate-300">스텝</label>
                    <NumericInput
                      value={settings.imgSteps}
                      min={1}
                      max={100}
                      fallbackOnEmpty={28}
                      onChange={(v) => onUpdateSettings({ imgSteps: v })}
                      className={numInputClass}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-600 dark:text-slate-300">CFG Scale</label>
                    <NumericInput
                      value={settings.imgCfgScale}
                      allowFloat
                      min={0}
                      max={30}
                      fallbackOnEmpty={6.5}
                      onChange={(v) => onUpdateSettings({ imgCfgScale: v })}
                      className={numInputClass}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-600 dark:text-slate-300">
                      샘플러
                    </label>
                    {(() => {
                      const samplerOpts =
                        fetchedSamplersByBackend[settings.imageBackend]?.length
                          ? fetchedSamplersByBackend[settings.imageBackend]
                          : ['euler', 'euler_ancestral', 'dpmpp_2m', 'dpmpp_sde', 'uni_pc', 'ddim'];
                      return (
                        <div className="space-y-1">
                          <select
                            value={samplerOpts.includes(settings.imgSampler) ? settings.imgSampler : '__custom__'}
                            onChange={(e) => {
                              if (e.target.value !== '__custom__') {
                                onUpdateSettings({ imgSampler: e.target.value });
                              }
                            }}
                            className={numInputClass}
                            aria-label="이미지 샘플러 선택"
                          >
                            {samplerOpts.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                            <option value="__custom__">
                              직접 입력 ({settings.imgSampler || '미지정'})
                            </option>
                          </select>
                          <input
                            type="text"
                            value={settings.imgSampler}
                            onChange={(e) => onUpdateSettings({ imgSampler: e.target.value })}
                            placeholder="euler / Euler a"
                            className={numInputClass}
                          />
                        </div>
                      );
                    })()}
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-600 dark:text-slate-300">
                      스케줄러
                    </label>
                    {(() => {
                      const schedulerOpts =
                        fetchedSchedulersByBackend[settings.imageBackend]?.length
                          ? fetchedSchedulersByBackend[settings.imageBackend]
                          : ['normal', 'karras', 'exponential', 'sgm_uniform', 'simple', 'beta'];
                      return (
                        <div className="space-y-1">
                          <select
                            value={schedulerOpts.includes(settings.imgScheduler) ? settings.imgScheduler : '__custom__'}
                            onChange={(e) => {
                              if (e.target.value !== '__custom__') {
                                onUpdateSettings({ imgScheduler: e.target.value });
                              }
                            }}
                            className={numInputClass}
                            aria-label="이미지 스케줄러 선택"
                          >
                            {schedulerOpts.map((sc) => (
                              <option key={sc} value={sc}>
                                {sc}
                              </option>
                            ))}
                            <option value="__custom__">
                              직접 입력 ({settings.imgScheduler || '미지정'})
                            </option>
                          </select>
                          <input
                            type="text"
                            value={settings.imgScheduler}
                            onChange={(e) => onUpdateSettings({ imgScheduler: e.target.value })}
                            placeholder="normal / karras"
                            className={numInputClass}
                          />
                        </div>
                      );
                    })()}
                  </div>
                </div>
                {(settings.imageBackend === 'sd' || isPcServerImage(settings)) && (() => {
                  const currentCacheMode = normalizeSdStepCacheMode(sdStudio.stepCache?.mode);
                  const isActiveCacheMode =
                    currentCacheMode !== 'default' && currentCacheMode !== 'disabled';
                  const isLowStepAutoBypass =
                    isActiveCacheMode &&
                    Number(settings.imgSteps) <= 8 &&
                    sdStudio.stepCache?.allowLowStepCache !== true;
                  const stepCacheLabels: Record<string, string> = {
                    default: '기본값',
                    disabled: '사용 안 함',
                    easycache: 'EasyCache',
                    ucache: 'UCache',
                    dbcache: 'DBCache',
                    taylorseer: 'TaylorSeer',
                    'cache-dit': 'Cache-DiT',
                    spectrum: 'Spectrum',
                  };
                  return (
                    <div className="space-y-1.5">
                      <label className="block text-[11px] text-slate-600 dark:text-slate-300">
                        DiT 스텝 캐시 (Step Cache)
                      </label>
                      <select
                        value={currentCacheMode}
                        onChange={(e) => {
                          const nextMode = normalizeSdStepCacheMode(e.target.value);
                          onUpdateSettings({
                            sdStudio: {
                              ...sdStudio,
                              stepCache: {
                                ...sdStudio.stepCache,
                                mode: nextMode,
                              },
                            },
                          });
                        }}
                        className={numInputClass}
                        aria-label="DiT 스텝 캐시 모드 선택"
                      >
                        {SD_STEP_CACHE_MODES.map((m) => (
                          <option key={m} value={m}>
                            {stepCacheLabels[m] || m}
                          </option>
                        ))}
                      </select>
                      {isLowStepAutoBypass && (
                        <p className="text-[10.5px] text-amber-600 dark:text-amber-300 leading-snug">
                          8스텝 이하 고속 모델에서는 화질 보호를 위해 스텝 캐시가 자동 생략됩니다
                        </p>
                      )}
                      {(() => {
                        const adv = sdStudio.advancedSampling || {};
                        const slg = sdStudio.slg || {};
                        const autoFlowShiftOn = adv.autoFlowShift === true;
                        const hasManualFlowShift =
                          typeof adv.flowShift === 'number' && Number.isFinite(adv.flowShift);
                        const adaptivePreview = computeAdaptiveDitFlowShift(
                          Number(settings.imgWidth) || 1024,
                          Number(settings.imgHeight) || 1024
                        );
                        const isMossSlgApplied =
                          slg.scale === MOSS_RECOMMENDED_SLG.scale &&
                          (slg.skipLayers || '').replace(/\s+/g, '') ===
                            MOSS_RECOMMENDED_SLG.skipLayers.replace(/\s+/g, '');
                        return (
                          <div
                            data-testid="dit-advanced-sampling-helpers"
                            className="mt-2.5 p-2.5 rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-slate-900/[0.025] dark:bg-white/[0.025] space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                                  해상도 비례 Flow Shift 자동 보정
                                </div>
                                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                  {hasManualFlowShift
                                    ? `수동 Flow Shift(${adv.flowShift})가 우선 적용됩니다`
                                    : autoFlowShiftOn
                                      ? `현재 해상도 계산값: ${adaptivePreview} (DiT 계열 자동 적용)`
                                      : `비활성 · 켜면 현재 해상도 기준 ${adaptivePreview}로 자동 보정`}
                                </div>
                              </div>
                              <label className="inline-flex items-center gap-1.5 shrink-0 cursor-pointer">
                                <input
                                  type="checkbox"
                                  data-testid="dit-auto-flow-shift-toggle"
                                  checked={autoFlowShiftOn}
                                  onChange={(e) => {
                                    onUpdateSettings({
                                      sdStudio: {
                                        ...sdStudio,
                                        advancedSampling: {
                                          ...adv,
                                          autoFlowShift: e.target.checked,
                                        },
                                      },
                                    });
                                  }}
                                  className="h-4 w-4 rounded accent-[#3B9EFF]"
                                />
                                <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                                  자동
                                </span>
                              </label>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/60 dark:border-white/[0.06]">
                              <div className="min-w-0">
                                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                                  SLG (Skip Layer Guidance)
                                </div>
                                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                  {typeof slg.scale === 'number' && slg.scale > 0
                                    ? `적용됨 · scale ${slg.scale} · layers ${slg.skipLayers || '기본'} (${slg.layerStart ?? 0.01}~${slg.layerEnd ?? 0.2})`
                                    : 'MOSS-Image(CFG > 1.0) 세부 묘사를 높이는 권장 SLG 프리셋'}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  data-testid="dit-moss-slg-apply-btn"
                                  onClick={() => {
                                    onUpdateSettings({
                                      sdStudio: {
                                        ...sdStudio,
                                        slg: {
                                          scale: MOSS_RECOMMENDED_SLG.scale,
                                          skipLayers: MOSS_RECOMMENDED_SLG.skipLayers,
                                          layerStart: MOSS_RECOMMENDED_SLG.layerStart,
                                          layerEnd: MOSS_RECOMMENDED_SLG.layerEnd,
                                        },
                                      },
                                    });
                                  }}
                                  className={`px-2.5 h-7 rounded-lg text-[10.5px] font-semibold border transition-colors whitespace-nowrap ${
                                    isMossSlgApplied
                                      ? 'bg-[#3B9EFF] border-[#3B9EFF] text-white'
                                      : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                                  }`}
                                >
                                  MOSS 권장 SLG · scale 2.5 · layers 22, 24, 26
                                </button>
                                {typeof slg.scale === 'number' && slg.scale > 0 && (
                                  <button
                                    type="button"
                                    data-testid="dit-slg-reset-btn"
                                    onClick={() => {
                                      onUpdateSettings({
                                        sdStudio: {
                                          ...sdStudio,
                                          slg: {},
                                        },
                                      });
                                    }}
                                    className="px-2 h-7 rounded-lg text-[10.5px] font-medium kora-btn-glass text-slate-500 dark:text-slate-400 whitespace-nowrap"
                                  >
                                    해제
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  );
                })()}
                <div className="space-y-1">
                  <label className="block text-[11px] text-slate-600 dark:text-slate-300">
                    기본 Negative 프롬프트 (비우거나 워크플로우 원본 유지 ON 시 미덮어쓰기)
                  </label>
                  <textarea
                    rows={2}
                    value={settings.imgNegativePrompt || ''}
                    onFocus={(e) => handleImgPromptFocus('imgNegative', e.currentTarget)}
                    onBlur={() => handleImgPromptBlur('imgNegative')}
                    onClick={(e) => syncImgPromptCursor(e.currentTarget)}
                    onKeyUp={(e) => syncImgPromptCursor(e.currentTarget)}
                    onSelect={(e) => syncImgPromptCursor(e.currentTarget)}
                    onChange={(e) => {
                      syncImgPromptCursor(e.currentTarget);
                      onUpdateSettings({ imgNegativePrompt: e.target.value });
                    }}
                    placeholder="lowres, worst quality, bad anatomy..."
                    className="w-full px-3 py-2 rounded-lg kora-glass-input text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 resize-y"
                  />
                  {Number(settings.imgCfgScale) <= 1.0 && (
                    <p className="text-[10.5px] text-amber-600 dark:text-amber-300 leading-snug">
                      CFG 1.0 이하에서는 부정 프롬프트가 반영되지 않습니다
                    </p>
                  )}
                  <PromptTagAutocompleteDropdown
                    value={settings.imgNegativePrompt || ''}
                    onChange={(next) => onUpdateSettings({ imgNegativePrompt: next })}
                    active={imgPromptFocusField === 'imgNegative'}
                    cursorPos={imgPromptCursorPos}
                    onCursorAdvance={setImgPromptCursorPos}
                    onInteract={markImgPromptDropdownInteraction}
                    onClose={() => setImgPromptFocusField(null)}
                  />
                </div>
              </div>

              {/* (2) 전송 프롬프트 실시간 미리보기 (프리픽스 입력칸 바로 아래 배치) */}
              <div className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/80 dark:bg-slate-950/50 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    전송 프롬프트 실시간 미리보기 (읽기 전용)
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    3단 조립: 프리픽스 → 고정 외형 → 장면 묘사
                  </span>
                </div>

                {/* 3단 구분 표시 */}
                <div className="space-y-1 text-[11px]">
                  <div className="flex items-start gap-1.5">
                    <span className="shrink-0 px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-medium text-[10px]">
                      [지정 프리픽스]
                    </span>
                    <span className="font-mono text-slate-700 dark:text-slate-300 break-all">
                      {previewPromptData.samplePrefix || '(없음 · 생략)'}
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5">
                    <span className="shrink-0 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-medium text-[10px]">
                      [캐릭터 고정 외형 · {previewPromptData.previewAppearanceSource}]
                    </span>
                    <span className="font-mono text-slate-700 dark:text-slate-300 break-all">
                      {previewPromptData.fixedStageDisplay}
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5">
                    <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium text-[10px]">
                      [LLM 장면 묘사 · 샘플]
                    </span>
                    <span className="font-mono text-slate-700 dark:text-slate-300 break-all">
                      {previewPromptData.previewSceneSample}
                    </span>
                  </div>
                </div>

                {/* 적용 Positive 결합 문자열 */}
                <div className="pt-1.5 border-t border-slate-200/70 dark:border-slate-800/80 space-y-1">
                  <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    적용 Positive 전송 문자열
                  </div>
                  <pre className="p-2 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-800 text-[11px] font-mono text-slate-800 dark:text-slate-100 whitespace-pre-wrap break-all leading-relaxed select-text">
                    {previewPromptData.previewFinalPositive}
                  </pre>
                </div>

                {/* 하단 Negative 처리 상태 요약 */}
                <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium ${
                      preserveWorkflowNegative
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    <ShieldCheck className="w-3 h-3" />
                    {preserveWorkflowNegative
                      ? '워크플로우 원본 Negative 유지 ON'
                      : '워크플로우 원본 Negative 유지 OFF (RONA Negative 덮어쓰기)'}
                  </span>
                </div>
              </div>

              {/* (3) ComfyUI 플레이스홀더 및 주입 옵션 */}
              <div className="pt-1 space-y-2.5 border-t border-slate-200/60 dark:border-slate-800/60">
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed flex-1 min-w-[200px]">
                    워크플로우 JSON 내 원하는 텍스트 노드에{' '}
                    <code className="px-1 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 font-mono text-[10px] text-indigo-700 dark:text-indigo-300">
                      {'{{positive}}'}
                    </code>
                    를 적어 두면 해당 위치가 적용 Positive 프롬프트로 자동 치환됩니다.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText('{{positive}}').catch(() => undefined);
                      setCopiedPositivePlaceholder(true);
                      window.setTimeout(() => setCopiedPositivePlaceholder(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-300/70 dark:hover:bg-slate-700 transition-colors shrink-0"
                  >
                    {copiedPositivePlaceholder ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-500" />
                        복사됨
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        {'{{positive}} 복사'}
                      </>
                    )}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      수동 Positive 노드 ID
                    </label>
                    <input
                      type="text"
                      value={settings.comfyPositiveNodeId || ''}
                      onChange={(e) => onUpdateSettings({ comfyPositiveNodeId: e.target.value })}
                      placeholder="자동 감지 (비워 두면 샘플러 역추적, 예: 6)"
                      className="w-full px-2.5 py-1.5 rounded-lg kora-glass-input text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-700/60 bg-white/40 dark:bg-slate-900/30">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-slate-800 dark:text-slate-200">
                        워크플로우 원본 Negative 유지
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        켜 두면 ComfyUI 워크플로우의 부정 프롬프트를 보호합니다.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={preserveWorkflowNegative}
                      onClick={() =>
                        onUpdateSettings({
                          comfyPreserveWorkflowNegative: !preserveWorkflowNegative,
                        })
                      }
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                        preserveWorkflowNegative
                          ? 'bg-emerald-500'
                          : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                          preserveWorkflowNegative ? 'translate-x-4' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Custom ("기타") Image API */}
            <div className="kora-glass-tile p-3.5 rounded-xl space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  기타 커스텀 이미지 API (OpenAI · Together · Gemini REST · 사설 서버)
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {CUSTOM_IMAGE_API_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        customImageApiUrl: tpl.url,
                        customImageApiProtocol: tpl.protocol,
                        ...(tpl.sampleModel ? { customImageApiModel: tpl.sampleModel } : {}),
                      })
                    }
                    className="kora-btn-glass h-8 w-full min-w-0 px-2 rounded-lg text-[11px] font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center whitespace-nowrap overflow-hidden"
                  >
                    <span className="truncate">
                      {tpl.label.replace(/완전\s*/g, '')}
                    </span>
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  inputMode="url"
                  value={settings.customImageApiUrl}
                  onChange={(e) => onUpdateSettings({ customImageApiUrl: e.target.value })}
                  placeholder="api.openai.com/v1/images/generations (프로토콜 생략 가능)"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className={numInputClass}
                />
                <input
                  type={showImageTokens ? 'text' : 'password'}
                  value={settings.customImageAccessToken}
                  onChange={(e) => onUpdateSettings({ customImageAccessToken: e.target.value })}
                  onInput={(e) => onUpdateSettings({ customImageAccessToken: e.currentTarget.value })}
                  placeholder="커스텀 이미지 API 키 (Bearer / Gemini 키)"
                  autoComplete="off"
                  spellCheck={false}
                  className={numInputClass}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  aria-label="커스텀 이미지 API 프로토콜"
                  value={settings.customImageApiProtocol}
                  onChange={(e) =>
                    onUpdateSettings({
                      customImageApiProtocol: e.target.value as EngineSettings['customImageApiProtocol'],
                    })
                  }
                  className={numInputClass}
                >
                  <option value="openai_images">OpenAI Images (/v1/images/generations)</option>
                  <option value="chat_multimodal">Chat 멀티모달 (/v1/chat/completions)</option>
                  <option value="gemini_rest">Google Gemini / Imagen REST</option>
                  <option value="sdapi">원격 SD WebUI (/sdapi/v1/txt2img)</option>
                </select>
                <input
                  type="text"
                  value={settings.customImageApiModel}
                  onChange={(e) => onUpdateSettings({ customImageApiModel: e.target.value })}
                  placeholder="기본 모델 ID (예: gpt-image-2.6-sunburst)"
                  className={numInputClass}
                />
              </div>
            </div>

            <button
              type="button"
              disabled={testingImageApi}
              onClick={async () => {
                setTestingImageApi(true);
                setImageApiNotice(null);
                setImageApiError(null);
                try {
                  const res = await testImageBackendConnection(settings);
                  if (res.models && res.models.length > 0) {
                    setFetchedImageModelsByBackend((prev) => ({
                      ...prev,
                      [settings.imageBackend]: res.models!,
                    }));
                  }
                  if (res.samplers && res.samplers.length > 0) {
                    setFetchedSamplersByBackend((prev) => ({
                      ...prev,
                      [settings.imageBackend]: res.samplers!,
                    }));
                  }
                  if (res.schedulers && res.schedulers.length > 0) {
                    setFetchedSchedulersByBackend((prev) => ({
                      ...prev,
                      [settings.imageBackend]: res.schedulers!,
                    }));
                  }
                  if (res.ok) setImageApiNotice(`${res.message} (${res.latencyMs}ms)`);
                  else setImageApiError(res.message);
                } finally {
                  setTestingImageApi(false);
                }
              }}
              className="w-full min-h-[42px] px-4 rounded-xl border border-[#3B9EFF]/50 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] hover:bg-[#3B9EFF]/20 text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testingImageApi ? 'animate-spin' : ''}`} />
              {testingImageApi
                ? '이미지 API 연결 확인 중...'
                : `현재 선택된 이미지 엔진(${settings.imageBackend}) 연결 확인`}
            </button>

            {imageApiNotice && (
              <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                <Check className="w-4 h-4 shrink-0" />
                <span>{imageApiNotice}</span>
              </div>
            )}
            {imageApiError && (
              <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{imageApiError}</span>
              </div>
            )}
          </div>
        </CollapsibleBlock>
        )}

        {/* Block 2: On-Device Loader, Context Size, KV Cache Quantization & Hardware Acceleration (Advanced Tab) */}
        {activeDetailPage === 'local_engine' && (
        <CollapsibleBlock
          title="로컬 엔진 · 메모리"
          subtitle={`${localEngineShortLabel} · 컨텍스트 ${settings.contextSize} · KV(${settings.kvCacheTypeK}/${settings.kvCacheTypeV}, ~${estimatedKvMB}MB) · FA ${settings.flashAttn.toUpperCase()}`}
          open={openBlocks.loader}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, loader: v }))}
        >
          <div className="space-y-4 pt-2">
            {/* 모바일 온디바이스 한국어 음성 모델 설치 → 보이스 스튜디오 모듈 진입 */}
            {!isDesktop && <VoiceStudioLauncherCard mode="android" />}

            {/* Compact Active Engine Badge + Direct Link to Dedicated Hexagon NPU Tile */}
            {!isDesktop && (
              <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Zap className="w-4 h-4 text-[#3B9EFF] shrink-0" />
                    <span className="text-xs font-semibold text-[var(--kora-text)]">
                      Hexagon NPU 설정 타일
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10.5px] font-semibold ${
                        engineStatus?.llamaRunning
                          ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                          : engineStatus?.liteRtLoaded
                            ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                            : 'bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)]'
                      }`}
                    >
                      {engineStatus?.llamaRunning
                        ? '실행 중: llama.cpp'
                        : engineStatus?.liteRtLoaded
                          ? '실행 중: LiteRT-LM'
                          : '선택 엔진: llama.cpp'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--kora-text-muted)]">
                    이미지 생성 Hexagon NPU 가속과 일반 온디바이스 모델 가속은 전용 타일에서 간편하게 설정할 수 있습니다.
                  </p>
                </div>
                {onOpenHwAccel && (
                  <button
                    type="button"
                    onClick={onOpenHwAccel}
                    className="kora-btn-primary h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Zap className="w-3.5 h-3.5 shrink-0" />
                    <span>Hexagon NPU 열기</span>
                  </button>
                )}
              </div>
            )}

            {/* llama.cpp (.gguf) Hardware Accelerator (Vulkan GPU · OpenCL · CPU) */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  llama.cpp (.gguf) 기본 가속 백엔드
                </p>
                {(llamaInfo?.backend || (engineStatus?.llamaRunning && engineStatus.llamaActiveBackend)) && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(() => {
                      const activeBackend =
                        llamaInfo?.backend || engineStatus?.llamaActiveBackend || 'CPU';
                      const activeFallback =
                        llamaInfo?.fallbackReason || engineStatus?.llamaFallbackReason || '';
                      return (
                        <>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold ${
                              /vulkan|hexagon|npu|htp|opencl|gpu/i.test(activeBackend)
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            실행 중: {activeBackend}
                          </span>
                          {llamaInfo && llamaInfo.effectiveContextSize > 0 && (
                            <span
                              className={`px-2 py-0.5 rounded-md text-[11px] font-mono ${
                                llamaInfo.contextReduced
                                  ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 font-semibold'
                                  : 'bg-[var(--kora-surface-2)] text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              ctx {llamaInfo.contextReduced
                                ? `${llamaInfo.requestedContextSize}→${llamaInfo.effectiveContextSize}`
                                : llamaInfo.effectiveContextSize}{' '}
                              · t {llamaInfo.threads}/{llamaInfo.threadsBatch} · b {llamaInfo.batchSize}/{llamaInfo.ubatchSize}
                              {engineStatus?.llamaSpecMtpActive
                                ? ` · MTP(${engineStatus.llamaSpecMtpType || 'draft-mtp'}${
                                    engineStatus.llamaLoadedMtpModelPath
                                      ? `:${engineStatus.llamaLoadedMtpModelPath.split(/[\\/]/).pop()}`
                                      : ''
                                  })`
                                : llamaInfo.draftModelPath
                                  ? ` · -md ${llamaInfo.draftModelPath.split(/[\\/]/).pop()}`
                                  : llamaInfo.specNgramActive
                                    ? ` · ${llamaInfo.specNgramType || 'ngram'}`
                                    : ''}
                              {llamaInfo.contextReduced ? ' (RAM 보호 조정)' : ''}
                            </span>
                          )}
                          {engineStatus?.llamaMemoryPressureWarning && (
                            <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300">
                              {engineStatus.llamaMemoryPressureWarning}
                            </span>
                          )}
                          {(llamaInfo?.extraArgsFallback || engineStatus?.llamaExtraArgsFallback) && (
                            <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-amber-500/15 text-amber-700 dark:text-amber-300">
                              커스텀 인자 오류로 안전 모드 폴백됨
                            </span>
                          )}
                          {activeFallback && (
                            <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-amber-500/12 text-amber-700 dark:text-amber-300">
                              폴백: {activeFallback}
                            </span>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}
              </div>
              <div className={`grid grid-cols-2 ${isDesktopApp() ? 'sm:grid-cols-3' : 'sm:grid-cols-4'} gap-2`}>
                {(
                  isDesktopApp()
                    ? ([
                        { id: 'auto', label: 'CUDA (자동)' },
                        { id: 'vulkan', label: 'Vulkan GPU' },
                        { id: 'cpu', label: 'CPU 전용' },
                      ] as const)
                    : ([
                        { id: 'auto', label: '자동' },
                        { id: 'vulkan', label: 'Vulkan GPU' },
                        { id: 'opencl', label: 'OpenCL' },
                        { id: 'cpu', label: 'CPU 전용' },
                      ] as const)
                ).map((acc) => {
                  const active = (settings.llamaAccelerator || 'auto') === acc.id;
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          llamaAccelerator: acc.id,
                          ...(acc.id !== 'cpu' && settings.nGpuLayers === 0
                            ? { nGpuLayers: -1 }
                            : {}),
                        })
                      }
                      className={`min-h-[40px] px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center text-center whitespace-nowrap transition-colors ${
                        active
                          ? 'kora-btn-primary'
                          : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {acc.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                현재 기기의 가용 메모리와 가속기를 런타임 감지해 자동 선택합니다.
              </p>
            </div>

            {/* LiteRT-LM Accelerator & Context Window (Mobile only) */}
            {!isDesktop && (
            <div className="space-y-2.5">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                LiteRT-LM (.litertlm / .task) 가속기 백엔드
              </p>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ liteRtBackend: 'npu' })}
                  className={`min-h-[42px] px-2 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-center text-center leading-tight transition-colors ${
                    settings.liteRtBackend === 'npu'
                      ? 'kora-btn-primary'
                      : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                  }`}
                >
                  NPU 우선 (자동 폴백)
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ liteRtBackend: 'gpu' })}
                  className={`min-h-[42px] px-2 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-center text-center leading-tight transition-colors ${
                    settings.liteRtBackend === 'gpu'
                      ? 'kora-btn-primary'
                      : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                  }`}
                >
                  GPU 우선 · 권장
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ liteRtBackend: 'cpu' })}
                  className={`min-h-[42px] px-2 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-center text-center leading-tight transition-colors ${
                    settings.liteRtBackend === 'cpu'
                      ? 'kora-btn-primary'
                      : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                  }`}
                >
                  CPU 전용
                </button>
              </div>

              <label className="kora-glass-tile rounded-xl px-3 py-2.5 flex items-center justify-between gap-3 cursor-pointer">
                <div className="min-w-0">
                  <span className="block text-xs font-semibold text-slate-800 dark:text-slate-100">
                    LiteRT-LM MTP 추측 디코딩 (Speculative Decoding)
                  </span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    실험적 기능 (기본 OFF 권장) · 활성화 시 일부 모델에서 반복 루프나 출력 저하가 발생할 수 있습니다
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(settings.liteRtSpeculativeDecoding)}
                  onChange={(e) =>
                    onUpdateSettings({ liteRtSpeculativeDecoding: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                />
              </label>

              {(() => {
                const requestedLiteRtCtx = getRequestedLiteRtContextSize(settings);
                const activeLiteRtMax =
                  liteRtInfo?.effectiveMaxTokens ||
                  (engineStatus?.liteRtLoaded ? engineStatus.liteRtMaxTokens : 0) ||
                  0;
                const fallbackApplied = Boolean(
                  liteRtInfo?.fallbackApplied || engineStatus?.liteRtContextFallbackApplied
                );
                const fallbackReason =
                  liteRtInfo?.fallbackReason ||
                  engineStatus?.liteRtContextFallbackReason ||
                  '';
                return (
                  <div className="kora-glass-tile rounded-xl p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        LiteRT-LM 컨텍스트 길이 (maxNumTokens)
                      </span>
                      {activeLiteRtMax > 0 && (
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold ${
                            fallbackApplied
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          실제 활성: {activeLiteRtMax.toLocaleString()} tokens
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {[4096, 8192, 16384, 32768, 65536].map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => onUpdateSettings({ liteRtContextSize: v })}
                          className={`h-8 w-full px-1 rounded-lg text-[11px] sm:text-xs font-mono tabular-nums flex items-center justify-center whitespace-nowrap min-w-0 transition-colors ${
                            requestedLiteRtCtx === v
                              ? 'border border-[#3B9EFF]/55 bg-[#3B9EFF]/14 text-[#1A7FE8] dark:text-[#7CC4FF] font-semibold'
                              : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      8192 이상 선택 시 모델이 지원하면 확장 컨텍스트로 로드되며, 4096으로 고정된 .litertlm 파일은 오류 시 즉시 4096으로 안전 폴백됩니다.
                    </p>
                    {fallbackApplied && fallbackReason && (
                      <div className="px-3 py-2 rounded-xl bg-amber-500/12 border border-amber-500/35 text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-2">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{fallbackReason}</span>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
            )}

            {/* Context Length */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  컨텍스트 크기 (-c / maxNumTokens)
                </label>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  예상 KV 캐시 점유: 약 {estimatedKvMB} MB
                </span>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 pb-1">
                {[2048, 4096, 8192, 16384, 32768, 65536].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => onUpdateSettings({ contextSize: v })}
                    className={`h-8 w-full px-1.5 rounded-lg text-xs font-mono tabular-nums flex items-center justify-center whitespace-nowrap min-w-0 transition-colors ${
                      settings.contextSize === v
                        ? 'border border-[#3B9EFF]/55 bg-[#3B9EFF]/14 text-[#1A7FE8] dark:text-[#7CC4FF] font-semibold'
                        : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {v}
                  </button>
                ))}
              </div>
              <NumericInput
                value={settings.contextSize}
                min={512}
                max={131072}
                fallbackOnEmpty={8192}
                onChange={(v) => onUpdateSettings({ contextSize: v })}
                ariaLabel="컨텍스트 크기 직접 입력"
                className={numInputClass}
              />

              {/* Context Overflow Protection & Response Reservation */}
              {(() => {
                const effCtx = getEffectiveContextSizeForRuntime(settings);
                const effReserve = Math.min(
                  Math.max(256, Math.round(settings.contextReserveTokens ?? 1024)),
                  Math.floor(effCtx * 0.55)
                );
                const effInputBudget = Math.max(512, effCtx - effReserve - 96);
                const strat = settings.contextOverflowStrategy || 'smart_trim';
                return (
                  <div className="kora-glass-tile rounded-xl p-3 space-y-3 mt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        컨텍스트 초과 방지 · 응답 공간 확보
                      </p>
                      <span className="text-[11px] font-mono tabular-nums text-[#3B9EFF]">
                        입력 허용 약 {effInputBudget.toLocaleString()} tok · 응답 예약 {effReserve.toLocaleString()} tok
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                          최근 전송 대화 수 (이전 대화는 LTM으로 기억)
                        </label>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {(settings.contextMaxHistoryMessages ?? 20) <= 0
                            ? '전체 전송'
                            : `최근 ${settings.contextMaxHistoryMessages ?? 20}개 (${Math.round((settings.contextMaxHistoryMessages ?? 20) / 2)}왕복)`}
                        </span>
                      </div>
                      <div className="grid grid-cols-5 gap-1.5">
                        {[
                          { v: 10, label: '10' },
                          { v: 16, label: '16' },
                          { v: 20, label: '20·기본' },
                          { v: 30, label: '30' },
                          { v: -1, label: '전체' },
                        ].map((chip) => (
                          <button
                            key={chip.v}
                            type="button"
                            onClick={() =>
                              onUpdateSettings({ contextMaxHistoryMessages: chip.v })
                            }
                            className={`h-8 w-full px-1 rounded-lg text-[11px] font-mono tabular-nums flex items-center justify-center whitespace-nowrap min-w-0 transition-colors ${
                              (settings.contextMaxHistoryMessages ?? 20) === chip.v
                                ? 'border border-[#3B9EFF]/55 bg-[#3B9EFF]/14 text-[#1A7FE8] dark:text-[#7CC4FF] font-semibold'
                                : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            <span className="truncate">{chip.label}</span>
                          </button>
                        ))}
                      </div>
                      <NumericInput
                        value={settings.contextMaxHistoryMessages ?? 20}
                        allowMinusOne
                        min={2}
                        max={500}
                        fallbackOnEmpty={20}
                        onChange={(v) =>
                          onUpdateSettings({ contextMaxHistoryMessages: v })
                        }
                        ariaLabel="최근 전송 대화 수"
                        className={numInputClass}
                      />
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        최근 N개 대화만 직접 전송하고, 그 이전 대화는 장기기억 요약으로 읽어 컨텍스트와 속도를 최적화합니다.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        응답 예약 토큰 (출력 잘림 방지)
                      </label>
                      <div className="grid grid-cols-4 gap-1.5">
                        {[512, 1024, 2048, 4096].map((rv) => (
                          <button
                            key={rv}
                            type="button"
                            onClick={() => onUpdateSettings({ contextReserveTokens: rv })}
                            className={`h-8 w-full px-1.5 rounded-lg text-xs font-mono tabular-nums flex items-center justify-center whitespace-nowrap min-w-0 transition-colors ${
                              (settings.contextReserveTokens ?? 1024) === rv
                                ? 'border border-[#3B9EFF]/55 bg-[#3B9EFF]/14 text-[#1A7FE8] dark:text-[#7CC4FF] font-semibold'
                                : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {rv}
                          </button>
                        ))}
                      </div>
                      <NumericInput
                        value={settings.contextReserveTokens ?? 1024}
                        min={256}
                        max={16384}
                        fallbackOnEmpty={1024}
                        onChange={(v) => onUpdateSettings({ contextReserveTokens: v })}
                        ariaLabel="응답 예약 토큰"
                        className={numInputClass}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        컨텍스트 초과 시 처리 방식
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                        {(
                          [
                            { id: 'smart_trim', label: '오래된 대화 정리 · 권장' },
                            { id: 'compact_system', label: '시스템까지 압축' },
                            { id: 'off', label: '자동 정리 끄기' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              onUpdateSettings({ contextOverflowStrategy: opt.id })
                            }
                            className={`min-h-[38px] px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center text-center transition-colors ${
                              strat === opt.id
                                ? 'kora-btn-primary'
                                : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-800 dark:text-slate-100">
                          오프닝(첫 대사) 항상 유지
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          기본 꺼짐 · 캐릭터 설명·성격·시나리오는 시스템 프롬프트에 항상 유지되며, 첫인사는 오래된 대화와 함께 자연스럽게 제외됩니다
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={Boolean(settings.contextKeepFirstMessage)}
                        onChange={(e) =>
                          onUpdateSettings({ contextKeepFirstMessage: e.target.checked })
                        }
                        className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                      />
                    </label>
                  </div>
                );
              })()}
            </div>

            {/* KV Cache Quantization K & V (llama.cpp -ctk / -ctv) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  KV 캐시 K 양자화 (-ctk)
                </label>
                <select
                  aria-label="KV 캐시 K 양자화"
                  value={settings.kvCacheTypeK}
                  onChange={(e) =>
                    onUpdateSettings({
                      kvCacheTypeK: e.target.value as KvCacheQuantType,
                    })
                  }
                  className="kora-input w-full h-10 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100"
                >
                  {KV_CACHE_TYPES.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  KV 캐시 V 양자화 (-ctv)
                </label>
                <select
                  aria-label="KV 캐시 V 양자화"
                  value={settings.kvCacheTypeV}
                  onChange={(e) =>
                    onUpdateSettings({
                      kvCacheTypeV: e.target.value as KvCacheQuantType,
                    })
                  }
                  className="kora-input w-full h-10 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100"
                >
                  {KV_CACHE_TYPES.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Flash Attention */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Flash Attention (--flash-attn)
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  V 캐시 양자화 사용 시 Auto 또는 ON 필수
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { v: 'auto', label: '자동' },
                    { v: 'on', label: '항상 켜기' },
                    { v: 'off', label: '끄기' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.v}
                    type="button"
                    onClick={() => onUpdateSettings({ flashAttn: item.v })}
                    className={`min-h-[38px] px-1.5 py-1 rounded-xl text-[11px] sm:text-xs font-semibold flex items-center justify-center text-center leading-tight transition-colors ${
                      settings.flashAttn === item.v
                        ? 'kora-btn-primary'
                        : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Decode / Prefill Threads (Auto or Manual) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(() => {
                const decodeThreads =
                  typeof settings.llamaThreads === 'number' && Number.isFinite(settings.llamaThreads)
                    ? Math.max(0, Math.round(settings.llamaThreads))
                    : 0;
                const prefillThreads =
                  typeof settings.llamaThreadsBatch === 'number' &&
                  Number.isFinite(settings.llamaThreadsBatch)
                    ? Math.max(0, Math.round(settings.llamaThreadsBatch))
                    : 0;
                const autoDecodeHint = Math.max(
                  2,
                  Math.min(6, Math.floor((engineStatus?.cpuCores || 8) / 2))
                );
                const autoPrefillHint = Math.max(
                  autoDecodeHint,
                  Math.min(8, engineStatus?.cpuCores || 8)
                );
                return (
                  <>
                    <div className="kora-glass-tile p-3 rounded-xl space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          디코드 스레드 (-t)
                        </label>
                        <div className="inline-flex items-center rounded-lg p-0.5 bg-black/5 dark:bg-white/[0.06]">
                          <button
                            type="button"
                            onClick={() => onUpdateSettings({ llamaThreads: 0 })}
                            className={`h-6 px-2 rounded-md text-[11px] font-semibold transition-colors ${
                              decodeThreads === 0
                                ? 'bg-[#3B9EFF] text-white shadow-sm'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            자동
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateSettings({
                                llamaThreads: decodeThreads > 0 ? decodeThreads : autoDecodeHint,
                              })
                            }
                            className={`h-6 px-2 rounded-md text-[11px] font-semibold transition-colors ${
                              decodeThreads > 0
                                ? 'bg-[#3B9EFF] text-white shadow-sm'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            수동
                          </button>
                        </div>
                      </div>
                      {decodeThreads === 0 ? (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          자동 · 성능 코어 우선 · 권장 {autoDecodeHint}스레드
                        </p>
                      ) : (
                        <NumericInput
                          value={decodeThreads}
                          min={1}
                          max={16}
                          fallbackOnEmpty={autoDecodeHint}
                          onChange={(v) =>
                            onUpdateSettings({
                              llamaThreads: Math.max(1, Math.min(16, Math.round(v))),
                            })
                          }
                          className={numInputClass}
                        />
                      )}
                    </div>

                    <div className="kora-glass-tile p-3 rounded-xl space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          프리필 스레드 (-tb)
                        </label>
                        <div className="inline-flex items-center rounded-lg p-0.5 bg-black/5 dark:bg-white/[0.06]">
                          <button
                            type="button"
                            onClick={() => onUpdateSettings({ llamaThreadsBatch: 0 })}
                            className={`h-6 px-2 rounded-md text-[11px] font-semibold transition-colors ${
                              prefillThreads === 0
                                ? 'bg-[#3B9EFF] text-white shadow-sm'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            자동
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateSettings({
                                llamaThreadsBatch:
                                  prefillThreads > 0 ? prefillThreads : autoPrefillHint,
                              })
                            }
                            className={`h-6 px-2 rounded-md text-[11px] font-semibold transition-colors ${
                              prefillThreads > 0
                                ? 'bg-[#3B9EFF] text-white shadow-sm'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            수동
                          </button>
                        </div>
                      </div>
                      {prefillThreads === 0 ? (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          자동 · 프롬프트 배치 가속 · 권장 {autoPrefillHint}스레드
                        </p>
                      ) : (
                        <NumericInput
                          value={prefillThreads}
                          min={1}
                          max={16}
                          fallbackOnEmpty={autoPrefillHint}
                          onChange={(v) =>
                            onUpdateSettings({
                              llamaThreadsBatch: Math.max(1, Math.min(16, Math.round(v))),
                            })
                          }
                          className={numInputClass}
                        />
                      )}
                    </div>
                  </>
                );
              })()}
            </div>

            {/* Batch, uBatch, GPU Layers, RoPE */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  GPU 레이어 (-ngl, -1=자동)
                </label>
                <NumericInput
                  value={settings.nGpuLayers}
                  allowMinusOne
                  min={0}
                  max={256}
                  fallbackOnEmpty={0}
                  onChange={(v) => onUpdateSettings({ nGpuLayers: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  논리 배치 크기 (-b)
                </label>
                <NumericInput
                  value={settings.batchSize}
                  min={32}
                  max={8192}
                  fallbackOnEmpty={512}
                  onChange={(v) => onUpdateSettings({ batchSize: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  물리 uBatch (-ub)
                </label>
                <NumericInput
                  value={settings.ubatchSize}
                  min={32}
                  max={4096}
                  fallbackOnEmpty={256}
                  onChange={(v) => onUpdateSettings({ ubatchSize: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  RoPE Freq Scale (0=자동)
                </label>
                <NumericInput
                  value={settings.ropeFreqScale}
                  allowFloat
                  min={0}
                  max={16}
                  fallbackOnEmpty={0}
                  onChange={(v) => onUpdateSettings({ ropeFreqScale: v })}
                  className={numInputClass}
                />
              </div>
            </div>

            {/* RONA Speculative Acceleration (MTP, N-gram & Draft Model -md) */}
            <div className="space-y-3 pt-1">
              {/* MTP Speculative Decoding Card (Embedded MTP + External Gemma 4 MTP Assistant) */}
              <div
                className={`kora-glass-tile p-3.5 rounded-xl space-y-3 ${
                  mtpBinaryUnsupported ? 'opacity-75' : ''
                }`}
              >
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        MTP 추측 디코딩
                      </p>
                      {isNative && engineStatus && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                            engineStatus.llamaSupportsMtpSpec
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {engineStatus.llamaSupportsMtpSpec
                            ? engineStatus.llamaBestMtpSpecType || 'draft-mtp'
                            : '바이너리 미지원'}
                        </span>
                      )}
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          activeMtpPath && !activeMtpSameAsMain
                            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                            : 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {activeMtpPath && !activeMtpSameAsMain
                          ? '외부 MTP 어시스턴트 사용(Gemma 4 등)'
                          : '내장 MTP 사용(Qwen 등)'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      {mtpBinaryUnsupported
                        ? '현재 내장 llama-server 바이너리가 MTP 추측 디코딩을 지원하지 않아 비활성 상태로 유지됩니다.'
                        : '추가 메모리(약 2~2.5 GB) 필요 · 부팅 실패 시 메인 모델 단독 실행으로 자동 폴백'}
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    disabled={mtpBinaryUnsupported}
                    checked={!mtpBinaryUnsupported && activeMtpEnabled}
                    onChange={(e) => {
                      setMtpError(null);
                      setMtpNotice(null);
                      onUpdateSettings({ llamaSpecMtpEnabled: e.target.checked });
                    }}
                    className="w-4 h-4 accent-[#3B9EFF] shrink-0 disabled:opacity-40"
                  />
                </label>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    MTP 드래프트 토큰 수 (1~4)
                  </span>
                  <div className="flex items-center gap-1">
                    {([1, 2, 3, 4] as const).map((n) => (
                      <button
                        key={n}
                        type="button"
                        disabled={mtpBinaryUnsupported}
                        onClick={() => onUpdateSettings({ llamaSpecMtpDraftMax: n })}
                        className={`h-7 w-8 rounded-lg text-[11px] font-mono font-semibold transition-colors disabled:opacity-40 ${
                          activeMtpDraftMax === n
                            ? 'bg-[#3B9EFF] text-white'
                            : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-medium text-slate-700 dark:text-slate-200">
                      외부 MTP 모델 (.gguf · Gemma 4 어시스턴트용)
                    </p>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap shrink-0 ${
                        activeMtpPath && !activeMtpSameAsMain
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {activeMtpPath && !activeMtpSameAsMain ? '선택됨' : '내장 MTP'}
                    </span>
                  </div>

                  <select
                    disabled={mtpBinaryUnsupported}
                    value={activeMtpSameAsMain ? '' : activeMtpPath}
                    onChange={(e) => {
                      setMtpError(null);
                      setMtpNotice(null);
                      onUpdateSettings({ llamaSpecMtpModelPath: e.target.value });
                    }}
                    aria-label="외부 MTP 모델 선택"
                    className="kora-input w-full h-10 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 disabled:opacity-50"
                  >
                    <option value="">[선택 안 함 · 내장 MTP 사용(Qwen 등)]</option>
                    {draftCandidateModels.map((m) => (
                      <option key={m.id} value={m.filePath}>
                        {m.fileName} ({m.sizeMB >= 1024 ? `${(m.sizeMB / 1024).toFixed(1)}GB` : `${m.sizeMB}MB`})
                      </option>
                    ))}
                    {activeMtpPath &&
                      !activeMtpSameAsMain &&
                      !draftCandidateModels.some(
                        (m) =>
                          (m.filePath || '').trim().toLowerCase() ===
                          activeMtpPath.toLowerCase()
                      ) && (
                        <option value={activeMtpPath}>
                          {activeMtpFileName} (외부 경로)
                        </option>
                      )}
                  </select>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={mtpBinaryUnsupported || pickingMtpFile || (!isNative && !isDesktopApp())}
                      onClick={() => void handlePickExternalMtpModel()}
                      className="kora-btn-glass h-9 w-full min-w-0 px-2 rounded-xl text-[11px] font-semibold text-slate-700 dark:text-slate-100 flex items-center justify-center gap-1 whitespace-nowrap overflow-hidden disabled:opacity-40"
                    >
                      <Upload className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                      <span className="truncate">{pickingMtpFile ? '선택 중...' : '파일 선택 (.gguf)'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={!activeMtpPath}
                      onClick={() => {
                        setMtpError(null);
                        onUpdateSettings({ llamaSpecMtpModelPath: '' });
                        setMtpNotice('외부 MTP 모델 선택을 해제했습니다. 내장 MTP 모드로 동작합니다.');
                      }}
                      className="kora-btn-glass h-9 px-2 rounded-xl text-[11px] font-semibold text-rose-600 dark:text-rose-300 flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40"
                    >
                      <X className="w-3.5 h-3.5 shrink-0" />
                      <span>선택 해제</span>
                    </button>
                  </div>

                  {activeMtpSameAsMain && (
                    <p className="text-[11px] text-amber-600 dark:text-amber-300">
                      현재 메인 모델과 같은 파일은 외부 MTP 모델로 사용할 수 없습니다. 별도의 MTP 어시스턴트 .gguf를 선택해 주세요.
                    </p>
                  )}
                  {engineStatus?.llamaMtpFallback && (
                    <p className="text-[11px] text-amber-600 dark:text-amber-300">
                      MTP 헤드 미지원, 어시스턴트 모델 불일치 또는 메모리 부족으로 메인 모델 단독 실행으로 자동 폴백되었습니다.
                    </p>
                  )}
                  {mtpNotice && (
                    <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                      {mtpNotice}
                    </p>
                  )}
                  {mtpError && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400">
                      {mtpError}
                    </p>
                  )}
                </div>
              </div>

              <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      RONA N-gram 추측 디코딩 (--spec-type)
                    </p>
                    {isNative && engineStatus && (
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                          engineStatus.llamaSpecNgramSupported
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {engineStatus.llamaSpecNgramSupported
                          ? engineStatus.llamaSpecNgramType || 'ngram'
                          : '바이너리 미지원'}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {activeMtpEnabled && !mtpBinaryUnsupported
                      ? 'MTP 추측 디코딩이 켜져 있어 N-gram 대신 MTP가 우선 적용됩니다.'
                      : activeDraftPath && !activeDraftSameAsMain
                        ? '드래프트 모델(-md)이 연결되어 있어 N-gram 대신 드래프트 추측 디코딩이 우선 적용됩니다.'
                        : isNative && engineStatus && !engineStatus.llamaSpecNgramSupported
                          ? '현재 내장 llama-server 바이너리가 N-gram 플래그를 지원하지 않아 활성화해도 크래시 없이 무시됩니다.'
                          : '모바일 안전 기본값(--draft-max 6 · --draft-min 1 · --spec-ngram-size-n 4)으로 반복·정형 문구 생성 가속'}
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(settings.llamaSpecNgramEnabled)}
                  onChange={(e) =>
                    onUpdateSettings({ llamaSpecNgramEnabled: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                />
              </label>

              {/* Dedicated Draft Model (-md) Card */}
              <div className="kora-glass-tile p-3.5 rounded-xl space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      RONA 드래프트 모델 (-md)
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      앱 내부 보관함 GGUF 연결 · 기본 --draft-max 6
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap shrink-0 ${
                      activeDraftPath && !activeDraftSameAsMain
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {activeDraftPath && !activeDraftSameAsMain ? '연결됨' : '미연결'}
                  </span>
                </div>

                <select
                  value={activeDraftSameAsMain ? '' : activeDraftPath}
                  onChange={(e) => {
                    setDraftError(null);
                    setDraftNotice(null);
                    onUpdateSettings({ llamaDraftModelPath: e.target.value });
                  }}
                  aria-label="RONA 드래프트 모델 선택"
                  className="kora-input w-full h-10 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100"
                >
                  <option value="">[사용 안 함]</option>
                  {draftCandidateModels.map((m) => (
                    <option key={m.id} value={m.filePath}>
                      {m.fileName} ({m.sizeMB >= 1024 ? `${(m.sizeMB / 1024).toFixed(1)}GB` : `${m.sizeMB}MB`})
                    </option>
                  ))}
                  {activeDraftPath &&
                    !activeDraftSameAsMain &&
                    !draftCandidateModels.some(
                      (m) =>
                        (m.filePath || '').trim().toLowerCase() ===
                        activeDraftPath.toLowerCase()
                    ) && (
                      <option value={activeDraftPath}>
                        {activeDraftFileName} (비공개 보관함/직접 경로)
                      </option>
                    )}
                </select>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!onOpenModelHub}
                    title="모델 허브 · 모델 관리 열기"
                    aria-label="모델 허브 · 모델 관리 열기"
                    onClick={() =>
                      onOpenModelHub?.({
                        tab: 'manage',
                        manageCategory: 'llm',
                      })
                    }
                    className="kora-btn-glass h-9 w-full min-w-0 px-2 rounded-xl text-[11px] font-semibold text-slate-700 dark:text-slate-100 flex items-center justify-center gap-1 whitespace-nowrap overflow-hidden disabled:opacity-50"
                  >
                    <Layers className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                    <span className="truncate">모델 허브 · 관리</span>
                  </button>

                  <button
                    type="button"
                    disabled={!activeDraftPath}
                    onClick={() => {
                      setDraftError(null);
                      onUpdateSettings({ llamaDraftModelPath: '' });
                      setDraftNotice('드래프트 모델(-md) 연결을 해제했습니다.');
                    }}
                    className="kora-btn-glass h-9 px-2 rounded-xl text-[11px] font-semibold text-rose-600 dark:text-rose-300 flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40"
                  >
                    <X className="w-3.5 h-3.5 shrink-0" />
                    <span>해제</span>
                  </button>
                </div>

                {activeDraftSameAsMain && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-300">
                    현재 활성 메인 모델과 동일 파일이 지정되어 드래프트(-md) 적용이 자동 차단됩니다. 다른 경량 GGUF를 선택해 주세요.
                  </p>
                )}
                {(llamaInfo?.draftFallback || engineStatus?.llamaDraftFallback) && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-300">
                    드래프트 모델(-md) 토크나이저 불일치 또는 메모리 부족으로 메인 모델 단독 실행으로 자동 폴백되었습니다.
                  </p>
                )}
                {draftNotice && (
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                    {draftNotice}
                  </p>
                )}
                {draftError && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400">
                    {draftError}
                  </p>
                )}
              </div>

              {/* Collapsible Extra Args Input + Safe Fallback */}
              <div className="kora-glass-tile rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setExtraArgsOpen((v) => !v)}
                  className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      추가 실행 인자
                    </span>
                    {(settings.llamaExtraArgs || '').trim() && (
                      <span className="px-1.5 py-0.5 rounded bg-[#3B9EFF]/15 text-[#1A7FE8] dark:text-[#7CC4FF] text-[10px] font-mono truncate max-w-[140px]">
                        {(settings.llamaExtraArgs || '').trim()}
                      </span>
                    )}
                  </div>
                  {extraArgsOpen ? (
                    <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </button>
                {extraArgsOpen && (
                  <div className="px-3 pb-3 pt-1 space-y-2 border-t border-slate-200/50 dark:border-white/[0.06]">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={settings.llamaExtraArgs || ''}
                        onChange={(e) =>
                          onUpdateSettings({ llamaExtraArgs: e.target.value })
                        }
                        placeholder="--draft-max 8 -ub 512"
                        aria-label="추가 실행 인자"
                        className="kora-input flex-1 min-w-0 h-9 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none"
                      />
                      {(settings.llamaExtraArgs || '').trim() && (
                        <button
                          type="button"
                          onClick={() => onUpdateSettings({ llamaExtraArgs: '' })}
                          className="kora-btn-glass h-9 px-2.5 rounded-xl text-[11px] font-semibold text-slate-600 dark:text-slate-300 shrink-0"
                        >
                          초기화
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      셸(sh -c) 없이 따옴표 안전 파서로 전달되며, --port · --host · -m · --model 인자는 자동 보호됩니다. 기동 실패 시 커스텀 인자를 제외하고 1회 안전 모드로 자동 재시도합니다.
                    </p>
                    {(llamaInfo?.extraArgsFallback || engineStatus?.llamaExtraArgsFallback) && (
                      <p className="text-[11px] font-medium text-amber-600 dark:text-amber-300">
                        커스텀 인자 오류로 안전 모드 폴백됨
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                RoPE Freq Base (0 = 모델 기본값 유지)
              </label>
              <NumericInput
                value={settings.ropeFreqBase}
                allowFloat
                min={0}
                max={10000000}
                fallbackOnEmpty={0}
                onChange={(v) => onUpdateSettings({ ropeFreqBase: v })}
                className={numInputClass}
              />
            </div>

            {/* On-Demand Idle Auto-Unload & Local Vision mmproj */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t('loader.idleUnloadLabel')}
                </label>
                <select
                  aria-label="유휴 모델 자동 언로드 시간"
                  value={
                    typeof settings.llmIdleUnloadSec === 'number'
                      ? settings.llmIdleUnloadSec
                      : 60
                  }
                  onChange={(e) => {
                    const sec = Number(e.target.value);
                    onUpdateSettings({ llmIdleUnloadSec: sec });
                    updateLocalLlmIdleUnloadSetting(sec);
                  }}
                  className="kora-input w-full h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value={0}>{t('loader.idle.0')}</option>
                  <option value={30}>{t('loader.idle.30')}</option>
                  <option value={60}>{t('loader.idle.60')}</option>
                  <option value={180}>{t('loader.idle.180')}</option>
                  <option value={300}>{t('loader.idle.300')}</option>
                  <option value={-1}>{t('loader.idle.-1')}</option>
                </select>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {t('loader.idleUnloadDesc')}
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t('loader.mmprojLabel')} ({installedMmprojModels.length})
                </label>
                <select
                  aria-label="비전 mmproj 모델 선택"
                  value={settings.llamaMmprojModelId || ''}
                  onChange={(e) =>
                    onUpdateSettings({ llamaMmprojModelId: e.target.value })
                  }
                  className="kora-input w-full h-10 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100"
                >
                  <option value="">{t('loader.mmprojAuto')}</option>
                  {installedMmprojModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.fileName}
                    </option>
                  ))}
                  <option value="off">{t('loader.mmprojOff')}</option>
                </select>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {t('loader.mmprojHint')}
                </p>
              </div>
            </div>

            {/* Loader Switches */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              {[
                {
                  key: 'llamaMaxMemoryMode' as const,
                  label: t('loader.maxMemLabel'),
                  desc: t('loader.maxMemDesc'),
                },
                {
                  key: 'useMmap' as const,
                  label: 'mmap 메모리 매핑 사용',
                  desc: '빠른 로드 · OS 페이지 캐시 공유',
                },
                {
                  key: 'useMlock' as const,
                  label: 'RAM 스왑 방지 잠금',
                  desc: '스와핑 방지 · 여유 RAM 충분할 때만',
                },
                {
                  key: 'contextShift' as const,
                  label: 'Context Shift 자동 슬라이딩',
                  desc: '컨텍스트 초과 시 앞부분 자동 이동',
                },
                {
                  key: 'cachePrompt' as const,
                  label: '프롬프트 KV 캐시 재사용',
                  desc: '매 턴 캐릭터 시트 재연산 생략',
                },
              ].map((sw) => (
                <label
                  key={sw.key}
                  className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {sw.label}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {sw.desc}
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={
                      sw.key === 'llamaMaxMemoryMode'
                        ? settings.llamaMaxMemoryMode !== false
                        : Boolean(settings[sw.key])
                    }
                    onChange={(e) =>
                      onUpdateSettings({ [sw.key]: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                  />
                </label>
              ))}
            </div>

            {isNative && activeLocalModel && (
              <div className="pt-1 space-y-2">
                <button
                  type="button"
                  disabled={reloadingLocal}
                  onClick={() => void handleReloadActiveLocalModel()}
                  className="kora-btn-primary w-full min-h-[44px] px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${reloadingLocal ? 'animate-spin' : ''}`}
                  />
                  {reloadingLocal
                    ? '로컬 엔진 재시작 중...'
                    : `변경된 로더·KV 캐시 설정으로 ${activeLocalModel.fileName} 재적용`}
                </button>
                {loaderNotice && (
                  <p className="text-xs text-emerald-600 dark:text-emerald-400">
                    {loaderNotice}
                  </p>
                )}
                {loaderError && (
                  <p className="text-xs text-rose-600 dark:text-rose-400">
                    {loaderError}
                  </p>
                )}
              </div>
            )}
          </div>
        </CollapsibleBlock>
        )}

        {/* Block 3: Chat Template & Reasoning / Thinking Controls (Advanced Tab) */}
        {activeDetailPage === 'sampling_template' && (
        <CollapsibleBlock
          title="대화 형식 · 추론"
          subtitle={`템플릿: ${settings.chatTemplateMode} · Jinja ${settings.useJinja ? 'ON' : 'OFF'} · Thinking ${settings.enableThinking ? 'ON' : 'OFF'}`}
          open={openBlocks.template}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, template: v }))}
        >
          <div className="space-y-4 pt-2">
            <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  Jinja2 챗 템플릿 엔진 활성화 (--jinja)
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Qwen3, Gemma 3/4, Llama 3.3, DeepSeek 등 최신 GGUF 포맷 정확도 향상
                </p>
              </div>
              <input
                type="checkbox"
                checked={settings.useJinja}
                onChange={(e) => {
                  const checked = e.target.checked;
                  const patch: Partial<EngineSettings> = { useJinja: checked };
                  if (
                    checked &&
                    settings.chatTemplateMode !== 'auto' &&
                    settings.chatTemplateMode !== 'custom'
                  ) {
                    patch.chatTemplateMode = 'auto';
                  }
                  onUpdateSettings(patch);
                }}
                className="w-4 h-4 accent-[#3B9EFF] shrink-0"
              />
            </label>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                llama.cpp 챗 템플릿 (--chat-template)
              </label>
              <select
                aria-label="llama.cpp 챗 템플릿"
                value={settings.chatTemplateMode}
                onChange={(e) => {
                  const nextMode = e.target.value as ChatTemplatePreset;
                  const patch: Partial<EngineSettings> = { chatTemplateMode: nextMode };
                  if (nextMode === 'auto' || nextMode === 'custom') {
                    patch.useJinja = true;
                  } else {
                    // Built-in template names must run with --no-jinja so llama-server does not interpret the name as a literal Jinja body
                    patch.useJinja = false;
                  }
                  onUpdateSettings(patch);
                }}
                className="kora-input w-full h-10 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100"
              >
                {CHAT_TEMPLATE_PRESETS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {settings.useJinja &&
                settings.chatTemplateMode !== 'auto' &&
                settings.chatTemplateMode !== 'custom' && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-300">
                    Jinja2 활성 시 내장 프리셋({settings.chatTemplateMode}) 대신 GGUF 모델 내장 템플릿이 자동 적용됩니다.
                  </p>
                )}
            </div>

            {settings.chatTemplateMode === 'custom' && (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  커스텀 Jinja2 챗 템플릿 (--chat-template-file로 전달)
                </label>
                <textarea
                  rows={6}
                  value={settings.customChatTemplate}
                  onChange={(e) =>
                    onUpdateSettings({ customChatTemplate: e.target.value })
                  }
                  placeholder="{%- for message in messages -%}\n<|im_start|>{{ message['role'] }}\n{{ message['content'] }}<|im_end|>\n{%- endfor -%}\n{%- if add_generation_prompt -%}<|im_start|>assistant\n{%- endif -%}"
                  className="kora-input w-full rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                시스템 프롬프트 역할 전달 방식
              </label>
              <select
                aria-label="시스템 프롬프트 역할 전달 방식"
                value={settings.systemRoleMode}
                onChange={(e) =>
                  onUpdateSettings({
                    systemRoleMode: e.target.value as EngineSettings['systemRoleMode'],
                  })
                }
                className="kora-input w-full h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="system">표준 system 역할 · 권장</option>
                <option value="developer">developer 역할로 전송 (OpenAI o-시리즈용)</option>
                <option value="merge_user">
                  첫 user 메시지에 병합 (구형 Gemma 등 system 미지원 모델용)
                </option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    추론/Thinking 허용 (enable_thinking)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Qwen3 · Gemma 4 · DeepSeek 등 추론 GGUF 제어 (OFF 시 enable_thinking=false + reasoning_budget=0 적용)
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.enableThinking}
                  onChange={(e) =>
                    onUpdateSettings({ enableThinking: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                />
              </label>

              <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    다중 턴 사칭 자동 차단
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    &lt;|im_end|&gt;, &lt;end_of_turn&gt; 자동 중단어 주입
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoStopRoleTurns}
                  onChange={(e) =>
                    onUpdateSettings({ autoStopRoleTurns: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Reasoning Effort (API / 추론 강도)
              </label>
              <div className="grid grid-cols-5 gap-1.5">
                {(
                  [
                    { v: 'auto', l: '자동' },
                    { v: 'none', l: '끔' },
                    { v: 'low', l: '낮음' },
                    { v: 'medium', l: '중간' },
                    { v: 'high', l: '높음' },
                  ] as const
                ).map((r) => (
                  <button
                    key={r.v}
                    type="button"
                    onClick={() => onUpdateSettings({ reasoningEffort: r.v })}
                    className={`min-h-[36px] px-1 rounded-xl text-xs font-medium flex items-center justify-center text-center whitespace-nowrap transition-colors ${
                      settings.reasoningEffort === r.v
                        ? 'kora-btn-primary'
                        : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {r.l}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </CollapsibleBlock>
        )}

        {/* Block 4: Core Sampling & Max Output Tokens (Advanced Tab) */}
        {activeDetailPage === 'sampling_template' && (
        <CollapsibleBlock
          title="응답 스타일"
          subtitle={`최대 토큰: ${
            settings.maxTokens <= 0 ? '제한 없음' : settings.maxTokens
          } · Temp ${settings.temperature} · Top-P ${settings.topP} · Min-P ${settings.minP}`}
          open={openBlocks.samplingBasic}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, samplingBasic: v }))}
          headerRight={
            <button
              type="button"
              onClick={handleResetSamplingDefaults}
              className="kora-btn-glass min-h-[32px] px-2.5 rounded-lg text-[11px] font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
              title="샘플링 기본값으로 초기화"
            >
              <RotateCcw className="w-3 h-3" />
              초기화
            </button>
          }
        >
          <div className="space-y-4 pt-2">
            {/* Max Output Tokens with full clear & -1 = unlimited */}
            <div className="kora-glass-tile p-3.5 rounded-xl space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  최대 출력 토큰 (-1 = 제한없음)
                </label>
                <span className="text-xs font-mono tabular-nums text-[#3B9EFF] font-semibold">
                  {settings.maxTokens <= 0 ? '제한 없음' : `${settings.maxTokens} tokens`}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                칸의 숫자를 모두 지우고 원하는 값을 자유롭게 입력할 수 있습니다. -1을 입력하면 출력 길이 제한을 두지 않습니다.
              </p>
              <div className="grid grid-cols-5 gap-1.5">
                {[
                  { v: -1, label: '제한없음' },
                  { v: 1024, label: '1024' },
                  { v: 2048, label: '2048' },
                  { v: 4096, label: '4096' },
                  { v: 8192, label: '8192' },
                ].map((chip) => (
                  <button
                    key={chip.v}
                    type="button"
                    onClick={() => onUpdateSettings({ maxTokens: chip.v })}
                    className={`h-8 w-full px-1 rounded-lg text-[11px] sm:text-xs font-mono tabular-nums flex items-center justify-center whitespace-nowrap min-w-0 transition-colors ${
                      settings.maxTokens === chip.v
                        ? 'border border-[#3B9EFF]/55 bg-[#3B9EFF]/14 text-[#1A7FE8] dark:text-[#7CC4FF] font-semibold'
                        : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <span className="truncate">{chip.label}</span>
                  </button>
                ))}
              </div>
              <NumericInput
                value={settings.maxTokens}
                allowMinusOne
                min={1}
                max={131072}
                fallbackOnEmpty={-1}
                placeholder="제한 없음"
                ariaLabel="최대 출력 토큰"
                onChange={(v) => onUpdateSettings({ maxTokens: v })}
                className={numInputClass}
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Temperature
                </label>
                <NumericInput
                  value={settings.temperature}
                  allowFloat
                  min={0}
                  max={5}
                  fallbackOnEmpty={0.8}
                  onChange={(v) => onUpdateSettings({ temperature: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Top-P
                </label>
                <NumericInput
                  value={settings.topP}
                  allowFloat
                  min={0}
                  max={1}
                  fallbackOnEmpty={0.95}
                  onChange={(v) => onUpdateSettings({ topP: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Top-K (0=비활성)
                </label>
                <NumericInput
                  value={settings.topK}
                  min={0}
                  max={500}
                  fallbackOnEmpty={40}
                  onChange={(v) => onUpdateSettings({ topK: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Min-P (Unsloth 권장 0.05)
                </label>
                <NumericInput
                  value={settings.minP}
                  allowFloat
                  min={0}
                  max={1}
                  fallbackOnEmpty={0.05}
                  onChange={(v) => onUpdateSettings({ minP: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Typical-P (1=비활성)
                </label>
                <NumericInput
                  value={settings.typicalP}
                  allowFloat
                  min={0}
                  max={1}
                  fallbackOnEmpty={1}
                  onChange={(v) => onUpdateSettings({ typicalP: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Top-N-Sigma (-1=비활성)
                </label>
                <NumericInput
                  value={settings.topNSigma}
                  allowMinusOne
                  allowFloat
                  min={-1}
                  max={10}
                  fallbackOnEmpty={-1}
                  onChange={(v) => onUpdateSettings({ topNSigma: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Repeat Penalty
                </label>
                <NumericInput
                  value={settings.repeatPenalty}
                  allowFloat
                  min={0.5}
                  max={3}
                  fallbackOnEmpty={1.08}
                  onChange={(v) => onUpdateSettings({ repeatPenalty: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Penalty 범위 (-1=전체)
                </label>
                <NumericInput
                  value={settings.repeatPenaltyRange}
                  allowMinusOne
                  min={0}
                  max={32768}
                  fallbackOnEmpty={128}
                  onChange={(v) => onUpdateSettings({ repeatPenaltyRange: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  시드 (Seed, -1=랜덤)
                </label>
                <NumericInput
                  value={settings.seed}
                  allowMinusOne
                  min={0}
                  max={2147483647}
                  fallbackOnEmpty={-1}
                  onChange={(v) => onUpdateSettings({ seed: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Frequency Penalty
                </label>
                <NumericInput
                  value={settings.frequencyPenalty}
                  allowFloat
                  min={-2}
                  max={2}
                  fallbackOnEmpty={0}
                  onChange={(v) => onUpdateSettings({ frequencyPenalty: v })}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Presence Penalty
                </label>
                <NumericInput
                  value={settings.presencePenalty}
                  allowFloat
                  min={-2}
                  max={2}
                  fallbackOnEmpty={0}
                  onChange={(v) => onUpdateSettings({ presencePenalty: v })}
                  className={numInputClass}
                />
              </div>
            </div>
          </div>
        </CollapsibleBlock>
        )}

        {/* Block 5: Advanced Samplers (Advanced Tab) */}
        {activeDetailPage === 'sampling_template' && (
        <CollapsibleBlock
          title="세부 응답 제어"
          subtitle={`DRY ${settings.dryMultiplier} · XTC ${settings.xtcProbability} · Mirostat ${settings.mirostat}`}
          open={openBlocks.samplingAdv}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, samplingAdv: v }))}
        >
          <div className="space-y-4 pt-2">
            {/* Dynamic Temperature */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Dynamic Temperature (동적 온도)
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                    Dynatemp 범위 (0=비활성)
                  </label>
                  <NumericInput
                    value={settings.dynatempRange}
                    allowFloat
                    min={0}
                    max={5}
                    fallbackOnEmpty={0}
                    onChange={(v) => onUpdateSettings({ dynatempRange: v })}
                    className={numInputClass}
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                    Dynatemp 지수 (Exponent)
                  </label>
                  <NumericInput
                    value={settings.dynatempExponent}
                    allowFloat
                    min={0.1}
                    max={5}
                    fallbackOnEmpty={1}
                    onChange={(v) => onUpdateSettings({ dynatempExponent: v })}
                    className={numInputClass}
                  />
                </div>
              </div>
            </div>

            {/* DRY Anti-Repetition Sampler */}
            <div className="space-y-2 pt-2 border-t border-slate-200/60 dark:border-white/[0.08]">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                DRY 반복 억제 샘플러 (문장·클리셰 복붙 방지 · 권장 배수 0.8)
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                    DRY 배수 (0=비활성)
                  </label>
                  <NumericInput
                    value={settings.dryMultiplier}
                    allowFloat
                    min={0}
                    max={5}
                    fallbackOnEmpty={0}
                    onChange={(v) => onUpdateSettings({ dryMultiplier: v })}
                    className={numInputClass}
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                    DRY Base
                  </label>
                  <NumericInput
                    value={settings.dryBase}
                    allowFloat
                    min={1}
                    max={5}
                    fallbackOnEmpty={1.75}
                    onChange={(v) => onUpdateSettings({ dryBase: v })}
                    className={numInputClass}
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                    허용 길이 (Allowed Len)
                  </label>
                  <NumericInput
                    value={settings.dryAllowedLength}
                    min={1}
                    max={32}
                    fallbackOnEmpty={2}
                    onChange={(v) => onUpdateSettings({ dryAllowedLength: v })}
                    className={numInputClass}
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                    탐색 범위 (-1=전체)
                  </label>
                  <NumericInput
                    value={settings.dryPenaltyLastN}
                    allowMinusOne
                    min={0}
                    max={65536}
                    fallbackOnEmpty={-1}
                    onChange={(v) => onUpdateSettings({ dryPenaltyLastN: v })}
                    className={numInputClass}
                  />
                </div>
              </div>
            </div>

            {/* XTC & Mirostat */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200/60 dark:border-white/[0.08]">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  XTC 창의성 샘플러 (뻔한 토큰 제거)
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                      확률 (0=비활성)
                    </label>
                    <NumericInput
                      value={settings.xtcProbability}
                      allowFloat
                      min={0}
                      max={1}
                      fallbackOnEmpty={0}
                      onChange={(v) => onUpdateSettings({ xtcProbability: v })}
                      className={numInputClass}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                      임계값 (Threshold)
                    </label>
                    <NumericInput
                      value={settings.xtcThreshold}
                      allowFloat
                      min={0}
                      max={0.5}
                      fallbackOnEmpty={0.1}
                      onChange={(v) => onUpdateSettings({ xtcThreshold: v })}
                      className={numInputClass}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Mirostat 엔트로피 제어
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                      모드
                    </label>
                    <select
                      aria-label="Mirostat 샘플링 모드"
                      value={settings.mirostat}
                      onChange={(e) =>
                        onUpdateSettings({
                          mirostat: Number(e.target.value) as 0 | 1 | 2,
                        })
                      }
                      className="kora-input w-full h-10 px-2 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100"
                    >
                      <option value={0}>OFF</option>
                      <option value={1}>v1</option>
                      <option value={2}>v2</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Tau
                    </label>
                    <NumericInput
                      value={settings.mirostatTau}
                      allowFloat
                      min={0}
                      max={20}
                      fallbackOnEmpty={5}
                      onChange={(v) => onUpdateSettings({ mirostatTau: v })}
                      className={numInputClass}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Eta
                    </label>
                    <NumericInput
                      value={settings.mirostatEta}
                      allowFloat
                      min={0}
                      max={2}
                      fallbackOnEmpty={0.1}
                      onChange={(v) => onUpdateSettings({ mirostatEta: v })}
                      className={numInputClass}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Sampler Chain Order & Stop Strings */}
            <div className="space-y-1.5 pt-2 border-t border-slate-200/60 dark:border-white/[0.08]">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                llama.cpp 샘플러 실행 순서 (세미콜론 `;` 구분)
              </label>
              <input
                type="text"
                value={settings.samplersOrder}
                onChange={(e) => onUpdateSettings({ samplersOrder: e.target.value })}
                placeholder="penalties;dry;top_n_sigma;top_k;typ_p;top_p;min_p;xtc;temperature"
                className="kora-input w-full h-10 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                추가 중단 문자열 (줄바꿈으로 구분)
              </label>
              <textarea
                rows={2}
                value={settings.stopStrings}
                onChange={(e) => onUpdateSettings({ stopStrings: e.target.value })}
                placeholder="예:&#10;사용자:&#10;###"
                className="kora-input w-full rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        </CollapsibleBlock>
        )}

        {activeDetailPage === 'stream_diag' && (
        <CollapsibleBlock
          title="연결 · 진단"
          subtitle={`SSE ${settings.streamEnabled !== false ? 'ON' : 'OFF'} · 대기 ${settings.requestTimeoutSec ?? 180}s · Vulkan 안전모드 ${settings.llamaVulkanSafeMode !== false ? 'ON' : 'OFF'}`}
          open={openBlocks.streamDiag}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, streamDiag: v }))}
        >
          <div className="space-y-4 pt-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    실시간 SSE 스트리밍 (stream)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    토큰을 실시간 수신해 대기 시간과 프리징 최소화
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.streamEnabled !== false}
                  onChange={(e) =>
                    onUpdateSettings({ streamEnabled: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                />
              </label>

              {!isDesktop && (
              <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    Android Vulkan 안전 모드
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Adreno COOPMAT 비활성화 · 1토큰 검증 실패 시 CPU 자동 전환
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.llamaVulkanSafeMode !== false}
                  onChange={(e) =>
                    onUpdateSettings({ llamaVulkanSafeMode: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#3B9EFF] shrink-0"
                />
              </label>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  초기 응답 대기 (초)
                </label>
                <NumericInput
                  value={settings.requestTimeoutSec ?? 180}
                  onChange={(v) =>
                    onUpdateSettings({
                      requestTimeoutSec: Math.max(30, Math.min(600, Math.round(v))),
                    })
                  }
                  min={30}
                  max={600}
                  fallbackOnEmpty={180}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  스트림 무응답 제한 (초)
                </label>
                <NumericInput
                  value={settings.streamIdleTimeoutSec ?? 90}
                  onChange={(v) =>
                    onUpdateSettings({
                      streamIdleTimeoutSec: Math.max(15, Math.min(300, Math.round(v))),
                    })
                  }
                  min={15}
                  max={300}
                  fallbackOnEmpty={90}
                  className={numInputClass}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  병렬 슬롯 (--parallel)
                </label>
                <NumericInput
                  value={settings.llamaParallelSlots ?? 1}
                  onChange={(v) =>
                    onUpdateSettings({
                      llamaParallelSlots: Math.max(1, Math.min(4, Math.round(v))),
                    })
                  }
                  min={1}
                  max={4}
                  fallbackOnEmpty={1}
                  className={numInputClass}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                llama.cpp 추론 분리 포맷 (--reasoning-format)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                {(
                  [
                    { v: 'deepseek', l: 'DeepSeek 분리 · 권장' },
                    { v: 'none', l: '원문 <think> 유지' },
                    { v: 'auto', l: '서버 기본값' },
                  ] as const
                ).map((fmt) => {
                  const active = (settings.llamaReasoningFormat || 'deepseek') === fmt.v;
                  return (
                    <button
                      key={fmt.v}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({ llamaReasoningFormat: fmt.v })
                      }
                      className={`min-h-[38px] px-2 rounded-xl text-xs font-semibold flex items-center justify-center text-center transition-colors ${
                        active
                          ? 'kora-btn-primary'
                          : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {fmt.l}
                    </button>
                  );
                })}
              </div>
            </div>

            {isNative && (
              <div className="kora-glass-tile rounded-xl p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      RONA llama.cpp 실시간 상태 · 출력 로그
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {engineStatus?.llamaRunning
                        ? `실행 중 (${engineStatus.llamaActiveBackend || 'CPU'}${
                            engineStatus.llamaContextSize
                              ? ` · ctx ${engineStatus.llamaContextSize}`
                              : ''
                          }${
                            engineStatus.llamaSpecMtpActive
                              ? ` · MTP(${engineStatus.llamaSpecMtpType || 'draft-mtp'}${
                                  engineStatus.llamaLoadedMtpModelPath
                                    ? `:${engineStatus.llamaLoadedMtpModelPath.split(/[\\/]/).pop()}`
                                    : ''
                                })`
                              : engineStatus.llamaLoadedDraftPath
                                ? ` · -md ${engineStatus.llamaLoadedDraftPath.split(/[\\/]/).pop()}`
                                : engineStatus.llamaSpecNgramActive
                                  ? ` · ${engineStatus.llamaSpecNgramType || 'ngram'}`
                                  : ''
                          }) · ${engineStatus.llamaLoadedModel || 'GGUF'}`
                        : '현재 실행 중인 llama-server 없음'}
                    </p>
                    {engineStatus?.llamaRunning && engineStatus.llamaMemoryPressureWarning && (
                      <p className="text-[11px] font-medium text-rose-600 dark:text-rose-300">
                        {engineStatus.llamaMemoryPressureWarning}
                      </p>
                    )}
                    {engineStatus?.llamaRunning && engineStatus.llamaExtraArgsFallback && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-300 truncate">
                        커스텀 인자 오류로 안전 모드 폴백됨
                      </p>
                    )}
                    {engineStatus?.llamaRunning && engineStatus.llamaFallbackReason && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-300 truncate">
                        폴백: {engineStatus.llamaFallbackReason}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void KoraOnDevice.getEngineStatus()
                        .then((s) => setEngineStatus(s))
                        .catch(() => {});
                    }}
                    className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-100 flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" />
                    상태 · 로그 새로고침
                  </button>
                </div>
                <pre className="p-2.5 rounded-lg bg-slate-900/[0.06] dark:bg-black/40 border border-slate-200/60 dark:border-white/[0.08] text-[10px] font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-all max-h-36 overflow-y-auto">
                  {engineStatus?.llamaLogTail || '(출력 로그 없음)'}
                </pre>
              </div>
            )}
          </div>
        </CollapsibleBlock>
        )}

        {/* MEMORY & RAG TAB */}
        {activeDetailPage === 'memory_rag' && (
          <>
            <CollapsibleBlock
              title="장기기억 자동 요약 · 주입"
              subtitle={`저장 ${ltmMemoryCount}개 · 주기 ${clampLtmTurnInterval(ltmSettings.turnInterval)}턴 · ${ltmSettings.enabled ? '주입 ON' : '주입 OFF'}`}
              open={openBlocks.ltmSettings}
              onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, ltmSettings: v }))}
            >
              <div className="space-y-3 pt-2">
                <div className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      대화 시 장기기억 자동 주입
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {ltmSettings.enabled
                        ? `질문과 관련된 기억 최대 ${ltmSettings.maxInjectedMemories}개 반영`
                        : '대화에 장기기억을 주입하지 않음'}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={ltmSettings.enabled}
                    data-checked={ltmSettings.enabled ? 'true' : 'false'}
                    onClick={() => onUpdateLtmSettings?.({ enabled: !ltmSettings.enabled })}
                    className="kora-toggle shrink-0"
                  >
                    <span
                      className={`inline-block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                        ltmSettings.enabled ? 'translate-x-5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      턴 주기 자동 기억 추출
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {ltmSettings.autoSummarize
                        ? `매 ${clampLtmTurnInterval(ltmSettings.turnInterval)}턴마다 사건·감정·관계·사실 자동 추출`
                        : '자동 요약 꺼짐 (수동·고정 기억만 유지)'}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={ltmSettings.autoSummarize}
                    data-checked={ltmSettings.autoSummarize ? 'true' : 'false'}
                    onClick={() =>
                      onUpdateLtmSettings?.({ autoSummarize: !ltmSettings.autoSummarize })
                    }
                    className="kora-toggle shrink-0"
                  >
                    <span
                      className={`inline-block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                        ltmSettings.autoSummarize ? 'translate-x-5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="kora-glass-tile p-3 rounded-xl flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        자동 추출 주기 (턴)
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        2 ~ 20턴 간격
                      </p>
                    </div>
                    <input
                      type="number"
                      min={2}
                      max={20}
                      value={clampLtmTurnInterval(ltmSettings.turnInterval)}
                      onChange={(e) =>
                        onUpdateLtmSettings?.({
                          turnInterval: clampLtmTurnInterval(Number(e.target.value)),
                        })
                      }
                      className="kora-input w-16 h-8 px-2 rounded-lg text-xs font-mono text-right text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="kora-glass-tile p-3 rounded-xl flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        최대 주입 기억 수
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        1 ~ 12개
                      </p>
                    </div>
                    <input
                      type="number"
                      min={1}
                      max={12}
                      value={ltmSettings.maxInjectedMemories}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) {
                          onUpdateLtmSettings?.({
                            maxInjectedMemories: Math.min(12, Math.max(1, Math.round(v))),
                          });
                        }
                      }}
                      className="kora-input w-16 h-8 px-2 rounded-lg text-xs font-mono text-right text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      1:1 채팅에 캐릭터 간 기억 포함
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      다른 캐릭터와 함께 쌓은 장기기억도 1:1 대화에 반영
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={ltmSettings.includeCharToCharInSolo}
                    data-checked={ltmSettings.includeCharToCharInSolo ? 'true' : 'false'}
                    onClick={() =>
                      onUpdateLtmSettings?.({
                        includeCharToCharInSolo: !ltmSettings.includeCharToCharInSolo,
                      })
                    }
                    className="kora-toggle shrink-0"
                  >
                    <span
                      className={`inline-block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                        ltmSettings.includeCharToCharInSolo ? 'translate-x-5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => openDetailPage('aux_routing')}
                    className="kora-btn-glass h-9 px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    보조 모델 라우팅 설정 ({settings.auxiliaryModelRouting?.ltm?.engine || 'main'})
                  </button>
                  {onOpenLtmView && (
                    <button
                      type="button"
                      onClick={onOpenLtmView}
                      className="kora-btn-primary h-9 px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Brain className="w-3.5 h-3.5" />
                      기억 별자리 관리 ({ltmMemoryCount})
                    </button>
                  )}
                </div>
              </div>
            </CollapsibleBlock>

            <CollapsibleBlock
              title="시맨틱 RAG · 검색 연동"
              subtitle={`로어북·기억·갤러리 벡터/키워드 하이브리드 검색`}
              open={openBlocks.ragSettings}
              onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, ragSettings: v }))}
            >
              <div className="space-y-2.5 pt-2">
                <div className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      로어북 · LTM 시맨틱 RAG 리랭킹
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      한국어 자모·바이그램 하이브리드 검색 + 시맨틱 관련도 정렬
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.mlKitGenAi?.enableSemanticRagRerank !== false}
                    data-checked={settings.mlKitGenAi?.enableSemanticRagRerank !== false ? 'true' : 'false'}
                    onClick={() => {
                      const prev = settings.mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;
                      onUpdateSettings({
                        mlKitGenAi: {
                          ...prev,
                          enableSemanticRagRerank: prev.enableSemanticRagRerank === false,
                        },
                      });
                    }}
                    className="kora-toggle shrink-0"
                  >
                    <span
                      className={`inline-block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                        settings.mlKitGenAi?.enableSemanticRagRerank !== false
                          ? 'translate-x-5'
                          : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      통합 갤러리 시맨틱 검색
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      자연어 의미 기반으로 저장된 이미지·프롬프트 검색
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.mlKitGenAi?.enableSemanticGallerySearch !== false}
                    data-checked={settings.mlKitGenAi?.enableSemanticGallerySearch !== false ? 'true' : 'false'}
                    onClick={() => {
                      const prev = settings.mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;
                      onUpdateSettings({
                        mlKitGenAi: {
                          ...prev,
                          enableSemanticGallerySearch:
                            prev.enableSemanticGallerySearch === false,
                        },
                      });
                    }}
                    className="kora-toggle shrink-0"
                  >
                    <span
                      className={`inline-block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                        settings.mlKitGenAi?.enableSemanticGallerySearch !== false
                          ? 'translate-x-5'
                          : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </CollapsibleBlock>

            <div className="kora-glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  참조 문서 지식베이스 및 장기 기억 관리
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  한국어 PDF·TXT·MD 문서 등록, 색인 검색 및 장기 기억 별자리는 장기 기억 · 문서 미니앱에서 관리합니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent('rona:navigate-tab', {
                      detail: { tab: 'ltm', launchPayload: { tab: 'documents' } },
                    })
                  )
                }
                className="kora-btn-primary min-h-[40px] px-4 rounded-xl text-xs font-semibold shrink-0"
              >
                장기 기억 · 문서 열기
              </button>
            </div>
          </>
        )}

        {/* Block 6: Backup, Storage & App Data vs. Cache Management (Data & Backup Tab) */}
        {activeDetailPage === 'data_backup' && (
        <CollapsibleBlock
          title="백업 · 초기화"
          subtitle={`대화 ${messageCount}건 · 등록 모델 ${modelCount}개 · 상한선 없음`}
          open={openBlocks.backup}
          onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, backup: v }))}
        >
          <div className="space-y-3.5 pt-2">
            {/* Live Unlimited Storage Diagnostics */}
            <div className="kora-glass-tile p-3 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-slate-800 dark:text-slate-100 font-semibold">
                <HardDrive className="w-4 h-4 text-[#3B9EFF] shrink-0" />
                <span>무제한 영구 저장소 (IndexedDB · 상한선 없음)</span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {storageDiag ? (
                  <>
                    <span>
                      사용 중 {(storageDiag.usageBytes / (1024 * 1024)).toFixed(1)} MB
                    </span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        storageDiag.persisted
                          ? 'font-sans font-semibold text-emerald-600 dark:text-emerald-400'
                          : 'font-sans text-slate-500 dark:text-slate-400'
                      }
                    >
                      {storageDiag.persisted ? '영구 보호 활성' : '기본 영구 저장'}
                    </span>
                  </>
                ) : (
                  <span>측정 중...</span>
                )}
              </div>
            </div>

            {/* Clear Separation: App Data vs. Deletable Cache */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
              <div className="p-3 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>앱 데이터 (영구 보존 · 캐시 삭제 시 절대 유지)</span>
                </div>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  RisuAI DB · 1:1 및 그룹 채팅 기록 · 장기기억 · 캐릭터 카드·에셋·로어북 · 세계관 · 프리셋·페르소나 · 통합 갤러리 · RPG Maker·Tyrano 게임·세이브 · 커스텀 CSV · 모듈 · API 키
                </p>
              </div>
              <div className="kora-glass-tile p-3 rounded-xl space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                  <RotateCcw className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                  <span>캐시 (임시 파일 · 캐시 삭제 시 정리)</span>
                </div>
                <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                  {isDesktop
                    ? 'HTTP 응답/이미지 디스크 캐시 · 웹 Cache Storage · 세션 임시 데이터'
                    : 'HTTP 응답/이미지 디스크 캐시 · 웹 Cache Storage · 세션 임시 데이터 · 설치 완료된 업데이트 APK 임시 파일'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await onExportBackup();
                    setBackupNotice('JSON 백업 파일을 내보냈습니다.');
                    setTimeout(() => setBackupNotice(null), 4000);
                  } catch (err) {
                    setBackupNotice(
                      err instanceof Error
                        ? err.message
                        : '백업 파일 내보내기에 실패했습니다.'
                    );
                  }
                }}
                className="kora-btn-glass min-h-[44px] px-4 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <Download className="w-4 h-4 text-[#3B9EFF] shrink-0" />
                JSON 백업 내보내기 (토큰 제외)
              </button>
              <button
                type="button"
                onClick={() => backupInputRef.current?.click()}
                className="kora-btn-glass min-h-[44px] px-4 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <Upload className="w-4 h-4 text-[#3B9EFF] shrink-0" />
                JSON 백업 복원
              </button>
            </div>

            {backupNotice && (
              <p className="text-xs text-emerald-600 dark:text-emerald-400">
                {backupNotice}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2.5 border-t border-slate-200/60 dark:border-white/[0.08]">
              {confirmClearHistory ? (
                <div className="w-full p-2.5 rounded-xl border border-rose-500/50 bg-rose-500/12 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-300 truncate">
                      초기화 대상 선택
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={!clearSoloHistory && !clearGroupHistory && !clearLtmHistory}
                        onClick={() => {
                          setConfirmClearHistory(false);
                          onClearHistory({
                            solo: clearSoloHistory,
                            group: clearGroupHistory,
                            ltm: clearLtmHistory,
                          });
                          const clearedParts = [
                            clearSoloHistory ? '1:1 채팅' : '',
                            clearGroupHistory ? '그룹 채팅' : '',
                            clearLtmHistory ? '장기기억' : '',
                          ].filter(Boolean);
                          setBackupNotice(
                            `${clearedParts.join(', ')} 기록을 초기화했습니다.`
                          );
                        }}
                        className="h-7 px-2.5 rounded-lg bg-rose-500 text-white text-[11px] font-semibold disabled:opacity-40"
                      >
                        확인
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearHistory(false)}
                        className="h-7 px-2 rounded-lg bg-slate-900/[0.06] dark:bg-white/[0.08] text-slate-600 dark:text-slate-300 text-[11px] font-medium"
                      >
                        취소
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-700 dark:text-slate-200">
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={clearSoloHistory}
                        onChange={(e) => setClearSoloHistory(e.target.checked)}
                        className="accent-rose-500"
                      />
                      1:1 채팅
                    </label>
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={clearGroupHistory}
                        onChange={(e) => setClearGroupHistory(e.target.checked)}
                        className="accent-rose-500"
                      />
                      그룹 채팅
                    </label>
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={clearLtmHistory}
                        onChange={(e) => setClearLtmHistory(e.target.checked)}
                        className="accent-rose-500"
                      />
                      장기기억
                    </label>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearHistory(true)}
                  className="w-full min-h-[44px] px-4 rounded-xl border border-rose-500/35 bg-rose-500/[0.07] text-rose-600 dark:text-rose-400 text-xs font-semibold hover:bg-rose-500/14 flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
                >
                  <Trash2 className="w-4 h-4 shrink-0" />
                  전체 대화 기록 초기화
                </button>
              )}
              <button
                type="button"
                disabled={clearingCache}
                onClick={() => void handleClearAppCache()}
                className="kora-btn-glass w-full min-h-[44px] px-4 rounded-xl text-slate-700 dark:text-slate-200 text-xs font-semibold disabled:opacity-50 flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <RotateCcw
                  className={`w-4 h-4 shrink-0 text-[#3B9EFF] ${
                    clearingCache ? 'animate-spin' : ''
                  }`}
                />
                {clearingCache ? '캐시 삭제 중...' : '캐시만 삭제'}
              </button>
              <button
                type="button"
                onClick={() => {
                  onClearSavedTokens();
                  setApiNotice('기기에 저장된 API 토큰을 삭제했습니다.');
                  setBackupNotice('기기에 저장된 API 토큰을 삭제했습니다.');
                  setTimeout(() => setBackupNotice(null), 4000);
                }}
                className="kora-btn-glass w-full min-h-[44px] px-4 rounded-xl text-slate-700 dark:text-slate-200 text-xs font-semibold hover:text-rose-500 flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <Trash2 className="w-4 h-4 shrink-0 text-slate-400" />
                저장된 API 키 삭제
              </button>
            </div>
          </div>
        </CollapsibleBlock>
        )}
        <UnifiedGalleryPickerModal
          isOpen={wallpaperPickerOpen}
          onClose={() => setWallpaperPickerOpen(false)}
          title="배경화면 선택"
          subtitle="RONA 통합 갤러리에서 배경으로 쓸 이미지를 선택하세요"
          currentImageUrl={wallpaperDataUrl}
          onSelect={(item) => {
            onChangeWallpaper?.(item.dataUrl);
            setWallpaperPickerOpen(false);
          }}
        />
        {sdPickerOpen && (
          <Suspense fallback={null}>
            <SdModelPickerSheet
              open={sdPickerOpen}
          initialShowAddModal={sdPickerAdd}
          models={sdStudio.models}
          serverModels={fetchedImageModelsByBackend.sd || []}
          vaultFiles={sdVaultFiles}
          apiBodyTemplatePresets={sdStudio.apiBodyTemplatePresets}
          onUpdateApiBodyTemplatePresets={(nextPresets) =>
            onUpdateSettings({
              sdStudio: {
                ...sdStudio,
                apiBodyTemplatePresets: nextPresets,
              },
            })
          }
          selectedModelId={sdStudio.selectedModelId}
          selectedModelName={settings.sdModelName}
          galleryLatestByModel={sdGalleryLatestByModel}
          galleryItems={sdGalleryItems}
          loadingServer={sdLoadingCatalog}
          onRefreshServer={() => void refreshSdServerCatalog()}
          onSelectModel={(model) => {
            const candidateFiles = buildHubComponentCandidates({
              vaultFiles: sdVaultFiles,
              localModels: models,
            });
            const cleaned = applyModelSwitchCleanSet(model, candidateFiles, sdStudio.models);
            const existing = sdStudio.models.some((m) => m.id === cleaned.id);
            const nextModels = existing
              ? sdStudio.models.map((m) => (m.id === cleaned.id ? cleaned : m))
              : [cleaned, ...sdStudio.models];
            const checkpointOrName =
              cleaned.apiModelName ||
              cleaned.checkpointPath ||
              cleaned.diffusionModelPath ||
              cleaned.name;
            onUpdateSettings({
              sdModelName: checkpointOrName,
              sdStudio: {
                ...sdStudio,
                models: nextModels,
                selectedModelId: cleaned.id,
              },
            });
            syncSdModelsRegistry(nextModels, settings.activeLoras || []);
          }}
          onOpenModelConfig={(model) => {
            setSdPickerOpen(false);
            setSdEditingIsNew(false);
            setSdEditingModel(model);
          }}
          onAddModel={(created) => {
            const exists = sdStudio.models.some(
              (x) => normalizeModelMatchKey(x.name) === normalizeModelMatchKey(created.name)
            );
            const nextModels = exists ? sdStudio.models : [created, ...sdStudio.models];
            onUpdateSettings({
              sdStudio: {
                ...sdStudio,
                models: nextModels,
                selectedModelId: created.id,
              },
            });
            syncSdModelsRegistry(nextModels, settings.activeLoras || []);
          }}
          onClose={() => {
            setSdPickerOpen(false);
            setSdPickerAdd(false);
          }}
          onOpenModelHub={onOpenModelHub}
        />
          </Suspense>
        )}
        {Boolean(sdEditingModel) && (
          <Suspense fallback={null}>
            <SdModelConfigModal
              open={Boolean(sdEditingModel)}
          model={sdEditingModel}
          isNew={sdEditingIsNew}
          sharedPaths={sdStudio.sharedPaths}
          existingModels={sdStudio.models}
          localModels={models}
          vaultFiles={sdVaultFiles}
          onVaultFilesUpdated={() => {
            if (isNativeAndroidApp()) {
              void KoraOnDevice.listSdVaultFiles()
                .then((res) => {
                  if (res) setSdVaultFiles(Array.isArray(res.files) ? res.files : []);
                })
                .catch(() => undefined);
            }
          }}
          onOpenModelHub={onOpenModelHub}
          onClose={() => setSdEditingModel(null)}
          onSave={(updated) => {
            const prevModel = sdStudio.models.find((m) => m.id === updated.id);
            const exists = Boolean(prevModel);
            const nextModels = exists
              ? sdStudio.models.map((m) => (m.id === updated.id ? updated : m))
              : [updated, ...sdStudio.models];
            const shouldSyncName =
              sdStudio.selectedModelId === updated.id || !sdStudio.selectedModelId;
            onUpdateSettings({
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
                ...sdStudio,
                models: nextModels,
                selectedModelId: shouldSyncName ? updated.id : sdStudio.selectedModelId,
              },
            });
            syncSdModelsRegistry(nextModels, settings.activeLoras || []);
            if (prevModel) {
              void cleanupUnusedSdVaultFiles(
                collectSdModelVaultPaths(prevModel),
                nextModels,
                settings.activeLoras || []
              );
            }
          }}
          onDelete={(id) => {
            const removedModel = sdStudio.models.find((m) => m.id === id);
            const nextModels = sdStudio.models.filter((m) => m.id !== id);
            const clearedSelection = sdStudio.selectedModelId === id;
            onUpdateSettings({
              ...(clearedSelection ? { sdModelName: '' } : {}),
              sdStudio: {
                ...sdStudio,
                models: nextModels,
                selectedModelId: clearedSelection ? '' : sdStudio.selectedModelId,
              },
            });
            syncSdModelsRegistry(nextModels, settings.activeLoras || []);
            if (removedModel) {
              void cleanupUnusedSdVaultFiles(
                collectSdModelVaultPaths(removedModel),
                nextModels,
                settings.activeLoras || []
              );
            }
          }}
        />
          </Suspense>
        )}
      </div>
    </div>
  );
};
