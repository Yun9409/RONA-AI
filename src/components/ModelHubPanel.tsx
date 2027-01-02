import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  EyeOff,
  FileText,
  Film,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Lock,
  Maximize2,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { EngineSettings, LocalModel } from '../types/studio';
import { BottomSheetSelect, SkeletonTile } from './ui/RonaPrimitives';
import {
  AnimatedCheckmark,
  BlurUpImage,
  CountUpNumber,
  MarqueeText,
  SkeletonRowList,
  SlidingSegmentedTrack,
  TypewriterText,
} from './MotionPrimitives';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/haptics';
import { useOverlayBackHandler } from '../utils/backNavigation';
import {
  buildRecommendedUpscalerDownloadItem,
  CIVITAI_CHECKPOINT_TYPE_OPTIONS,
  CIVITAI_LORA_TAG_OPTIONS,
  CIVITAI_MODEL_TYPE_OPTIONS,
  CIVITAI_PERIOD_OPTIONS,
  CIVITAI_SORT_OPTIONS,
  classifyNeodragonFile,
  CURATED_ONDEVICE_PACKAGES,
  fetchCivitaiModelPageDetail,
  fetchCivitaiModelVersionDetail,
  fetchHuggingFaceModelPageDetail,
  fetchHuggingFaceRepoFiles,
  formatHubBytesLabel,
  groupCivitaiBaseModels,
  hasGgufHint,
  inferVideoTaskBadges,
  isCivitaiLoraType,
  isGatedAccessErrorMessage,
  isNeodragonLiteRtRepo,
  loadMergedCivitaiBaseModels,
  RECOMMENDED_UPSCALER_SPECS,
  RECOMMENDED_VIDEO_MODELS,
  sanitizeModelHubHtml,
  searchCivitaiModelsPage,
  searchHuggingFaceModelsPage,
  syncCivitaiBaseModelsFromEnums,
  type CivitaiBaseModelFilter,
  type CivitaiCheckpointTypeFilter,
  type CivitaiLoraTagFilter,
  type CivitaiModelPageDetail,
  type CivitaiModelSearchItem,
  type CivitaiModelTypeFilter,
  type CivitaiPeriodOption,
  type CivitaiSortOption,
  type HubDownloadItem,
  type HuggingFaceModelPageDetail,
  type HuggingFaceRepoFile,
  type HuggingFaceRepoSearchItem,
  type HuggingFaceSearchFilter,
  type HuggingFaceSortOption,
  type ModelHubLaunchContext,
} from '../utils/modelHubAndComfy';
import {
  cancelActiveHubDownload,
  cancelPcServerSdConversion,
  clearHubDownloadFeedback,
  clearMobileHubQ4Feedback,
  clearQueuedHubDownloads,
  enqueueOrStartHubDownload,
  reconcileHubDownloadsNow,
  removeQueuedHubDownload,
  retryLastMobileHubQ4Conversion,
  setMobileHubAutoQ4Enabled,
  setPcHubAutoConvertEnabled,
  setPcHubConvertWeightType,
  setPcHubDeleteSourceAfterConvert,
  useHubDownloadManager,
} from '../utils/modelHubDownloader';
import { resolveCivitaiFileRuntimeBadge } from '../utils/modelHubQ4Convert';
import {
  fetchPcServerModels,
  hasPcServerConfigured,
  PC_SD_CONVERT_GRADE_OPTIONS,
} from '../utils/pcServerClient';
import type { RonaServerModelItem } from '../sdk/ronaSdkTypes';
import { isImageDiffusionGgufFile } from '../utils/onDeviceLifecycle';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type SdVaultFileEntry,
} from '../utils/nativeBridge';
import {
  buildMissingBundleDownloadItems,
  buildMissingCompanionItemsForRepoFile,
  evaluateRecommendedBundleStatus,
  RECOMMENDED_IMAGE_BUNDLES,
  type RecommendedModelBundleSpec,
} from '../utils/recommendedModelBundles';
import {
  inferLoraBaseModelFromHints,
  resolveSdStudioSettings,
  stripModelFileExtension,
} from '../utils/sdStudioHelpers';
import { ModelHubManageTab, type ModelManageCategory } from './ModelHubManageTab';
import { ModelHubTokenCard } from './ModelHubTokenCard';

export interface ModelHubPanelProps {
  settings: EngineSettings;
  models: LocalModel[];
  onAddModel: (model: LocalModel) => void;
  onUpdateModel?: (model: LocalModel) => void;
  onDeleteModel?: (id: string) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenSettingsApp?: () => void;
  onOpenTokenSettingsInApp?: () => void;
  onOpenChat?: () => void;
  onOpenSdStudio?: () => void;
  initialContext?: ModelHubLaunchContext | null;
  fullScreen?: boolean;
}

type PrimaryHubTab = 'huggingface' | 'civitai' | 'manage';

const MODEL_HUB_PREFS_STORAGE_KEY = 'kora_model_hub_prefs_v1';

interface ModelHubPersistedPrefs {
  primaryTab: 'huggingface' | 'civitai';
  hfFilter: HuggingFaceSearchFilter;
  hfSort: HuggingFaceSortOption;
  civitaiNsfw: boolean;
  civitaiType: CivitaiModelTypeFilter;
  civitaiBase: CivitaiBaseModelFilter;
  civitaiSort: CivitaiSortOption;
  civitaiPeriod: CivitaiPeriodOption;
  civitaiTag: CivitaiLoraTagFilter;
  civitaiCheckpointType: CivitaiCheckpointTypeFilter;
}

const DEFAULT_MODEL_HUB_PREFS: ModelHubPersistedPrefs = {
  primaryTab: 'huggingface',
  hfFilter: 'all',
  hfSort: 'downloads',
  civitaiNsfw: false,
  civitaiType: 'Checkpoint',
  civitaiBase: 'all',
  civitaiSort: 'Most Downloaded',
  civitaiPeriod: 'AllTime',
  civitaiTag: '',
  civitaiCheckpointType: 'all',
};

const VALID_HF_FILTERS = new Set<HuggingFaceSearchFilter>([
  'all',
  'gguf',
  'litert',
  'sd_dit',
  'video',
  'lora',
  'vae',
  'encoder',
  'upscaler',
  'onnx_tflite',
]);
const VALID_HF_SORTS = new Set<HuggingFaceSortOption>(['downloads', 'likes', 'lastModified']);
const VALID_CIVITAI_SORTS = new Set<CivitaiSortOption>(
  CIVITAI_SORT_OPTIONS.map((o) => o.value)
);
const VALID_CIVITAI_PERIODS = new Set<CivitaiPeriodOption>(
  CIVITAI_PERIOD_OPTIONS.map((o) => o.value)
);
const VALID_CIVITAI_TYPES = new Set<string>(CIVITAI_MODEL_TYPE_OPTIONS.map((o) => o.value));
const VALID_CIVITAI_LORA_TAGS = new Set<string>(CIVITAI_LORA_TAG_OPTIONS.map((o) => o.value));
const VALID_CIVITAI_CKPT_TYPES = new Set<string>(
  CIVITAI_CHECKPOINT_TYPE_OPTIONS.map((o) => o.value)
);

function loadModelHubPrefs(): ModelHubPersistedPrefs {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_MODEL_HUB_PREFS;
    const raw = localStorage.getItem(MODEL_HUB_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_MODEL_HUB_PREFS;
    const p = JSON.parse(raw) as Partial<ModelHubPersistedPrefs>;
    return {
      primaryTab: p.primaryTab === 'civitai' ? 'civitai' : 'huggingface',
      hfFilter:
        p.hfFilter && VALID_HF_FILTERS.has(p.hfFilter)
          ? p.hfFilter
          : DEFAULT_MODEL_HUB_PREFS.hfFilter,
      hfSort:
        p.hfSort && VALID_HF_SORTS.has(p.hfSort)
          ? p.hfSort
          : DEFAULT_MODEL_HUB_PREFS.hfSort,
      civitaiNsfw: Boolean(p.civitaiNsfw),
      civitaiType:
        p.civitaiType && VALID_CIVITAI_TYPES.has(p.civitaiType)
          ? p.civitaiType
          : DEFAULT_MODEL_HUB_PREFS.civitaiType,
      civitaiBase:
        typeof p.civitaiBase === 'string' && p.civitaiBase.trim()
          ? p.civitaiBase.trim()
          : DEFAULT_MODEL_HUB_PREFS.civitaiBase,
      civitaiSort:
        p.civitaiSort && VALID_CIVITAI_SORTS.has(p.civitaiSort)
          ? p.civitaiSort
          : DEFAULT_MODEL_HUB_PREFS.civitaiSort,
      civitaiPeriod:
        p.civitaiPeriod && VALID_CIVITAI_PERIODS.has(p.civitaiPeriod)
          ? p.civitaiPeriod
          : DEFAULT_MODEL_HUB_PREFS.civitaiPeriod,
      civitaiTag:
        typeof p.civitaiTag === 'string' && VALID_CIVITAI_LORA_TAGS.has(p.civitaiTag)
          ? (p.civitaiTag as CivitaiLoraTagFilter)
          : DEFAULT_MODEL_HUB_PREFS.civitaiTag,
      civitaiCheckpointType:
        p.civitaiCheckpointType && VALID_CIVITAI_CKPT_TYPES.has(p.civitaiCheckpointType)
          ? p.civitaiCheckpointType
          : DEFAULT_MODEL_HUB_PREFS.civitaiCheckpointType,
    };
  } catch {
    return DEFAULT_MODEL_HUB_PREFS;
  }
}

function saveModelHubPrefs(patch: Partial<ModelHubPersistedPrefs>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const next = { ...loadModelHubPrefs(), ...patch };
    localStorage.setItem(MODEL_HUB_PREFS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

export const ModelHubPanel: React.FC<ModelHubPanelProps> = ({
  settings,
  models,
  onAddModel,
  onUpdateModel,
  onDeleteModel,
  onUpdateSettings,
  onOpenSettingsApp: _onOpenSettingsApp,
  onOpenTokenSettingsInApp: _onOpenTokenSettingsInApp,
  onOpenChat,
  onOpenSdStudio,
  initialContext,
  fullScreen = false,
}) => {
  const dlSnap = useHubDownloadManager();
  const savedPrefs = useMemo(() => loadModelHubPrefs(), []);

  const [primaryTab, setPrimaryTab] = useState<PrimaryHubTab>(
    initialContext?.tab || savedPrefs.primaryTab
  );
  const [manageInitialCategory, setManageInitialCategory] = useState<ModelManageCategory>(
    initialContext?.manageCategory || 'all'
  );
  const [draftModeActive, setDraftModeActive] = useState<boolean>(
    initialContext?.mode === 'draft'
  );
  const [tokenModalOpen, setTokenModalOpen] = useState(false);
  const [queueDrawerOpen, setQueueDrawerOpen] = useState(false);
  const [curatedSheetOpen, setCuratedSheetOpen] = useState(false);
  const [selectedCuratedId, setSelectedCuratedId] = useState<string>(
    CURATED_ONDEVICE_PACKAGES[0]?.id || ''
  );

  useOverlayBackHandler(tokenModalOpen, () => setTokenModalOpen(false));
  useOverlayBackHandler(queueDrawerOpen, () => setQueueDrawerOpen(false));

  // HuggingFace state
  const [hfQuery, setHfQuery] = useState(
    initialContext?.tab === 'huggingface' ? initialContext.query || '' : ''
  );
  const [hfFilter, setHfFilter] = useState<HuggingFaceSearchFilter>(
    initialContext?.hfFilter ||
      (initialContext?.mode === 'video'
        ? 'video'
        : savedPrefs.hfFilter === 'video'
          ? 'all'
          : savedPrefs.hfFilter)
  );
  const [hfSort, setHfSort] = useState<HuggingFaceSortOption>(
    initialContext?.hfSort || savedPrefs.hfSort
  );
  const [hfSearching, setHfSearching] = useState(false);
  const [hfLoadingMore, setHfLoadingMore] = useState(false);
  const [hfRepos, setHfRepos] = useState<HuggingFaceRepoSearchItem[]>([]);
  const [hfNextCursor, setHfNextCursor] = useState<string | null>(null);
  const [hfHasMore, setHfHasMore] = useState(false);
  const hfReqSeqRef = useRef(0);
  const hfLimitStepRef = useRef(20);
  const hfLoadMoreRef = useRef<HTMLDivElement | null>(null);
  const [expandedRepo, setExpandedRepo] = useState<string | null>(null);
  const [hfFilesByRepo, setHfFilesByRepo] = useState<Record<string, HuggingFaceRepoFile[]>>(
    {}
  );
  const [loadingRepoFiles, setLoadingRepoFiles] = useState<string | null>(null);
  const [expandedHfDetailRepo, setExpandedHfDetailRepo] = useState<Record<string, boolean>>({});
  const [hfDetailsByRepo, setHfDetailsByRepo] = useState<
    Record<string, HuggingFaceModelPageDetail>
  >({});
  const [loadingHfDetailRepo, setLoadingHfDetailRepo] = useState<Record<string, boolean>>({});
  const [hfDetailErrorByRepo, setHfDetailErrorByRepo] = useState<Record<string, string>>({});

  // Civitai state
  const [civitaiQuery, setCivitaiQuery] = useState(
    initialContext?.tab === 'civitai' ? initialContext.query || '' : ''
  );
  const [civitaiType, setCivitaiType] = useState<CivitaiModelTypeFilter>(
    initialContext?.civitaiType || savedPrefs.civitaiType
  );
  const [civitaiBase, setCivitaiBase] = useState<CivitaiBaseModelFilter>(
    initialContext?.civitaiBase || savedPrefs.civitaiBase
  );
  const [civitaiSort, setCivitaiSort] = useState<CivitaiSortOption>(
    initialContext?.civitaiSort || savedPrefs.civitaiSort
  );
  const [civitaiPeriod, setCivitaiPeriod] = useState<CivitaiPeriodOption>(
    initialContext?.civitaiPeriod || savedPrefs.civitaiPeriod
  );
  const [civitaiTag, setCivitaiTag] = useState<CivitaiLoraTagFilter>(
    initialContext?.civitaiTag ?? savedPrefs.civitaiTag
  );
  const [civitaiCheckpointType, setCivitaiCheckpointType] = useState<CivitaiCheckpointTypeFilter>(
    initialContext?.civitaiCheckpointType || savedPrefs.civitaiCheckpointType
  );
  const [civitaiBaseModels, setCivitaiBaseModels] = useState<string[]>(() =>
    loadMergedCivitaiBaseModels()
  );
  const [baseComboOpen, setBaseComboOpen] = useState(false);
  const [baseSearchText, setBaseSearchText] = useState('');
  const [baseComboRect, setBaseComboRect] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const baseComboAnchorRef = useRef<HTMLDivElement | null>(null);
  const baseComboMenuRef = useRef<HTMLDivElement | null>(null);
  const baseComboInputRef = useRef<HTMLInputElement | null>(null);
  const [civitaiNsfw, setCivitaiNsfw] = useState<boolean>(savedPrefs.civitaiNsfw);
  const [civitaiSearching, setCivitaiSearching] = useState(false);
  const [civitaiLoadingMore, setCivitaiLoadingMore] = useState(false);
  const [civitaiItems, setCivitaiItems] = useState<CivitaiModelSearchItem[]>([]);
  const [civitaiNextCursor, setCivitaiNextCursor] = useState<string | null>(null);
  const [civitaiHasMore, setCivitaiHasMore] = useState(false);
  const civitaiReqSeqRef = useRef(0);
  const civitaiLoadMoreRef = useRef<HTMLDivElement | null>(null);
  const [previewImage, setPreviewImage] = useState<{
    url: string;
    title: string;
    subtitle?: string;
  } | null>(null);
  const previewDialogRef = useRef<HTMLDialogElement | null>(null);
  const previewBackdropPressedRef = useRef(false);
  const [selectedVersionByModel, setSelectedVersionByModel] = useState<
    Record<number, number>
  >({});
  const [expandedCivitaiIds, setExpandedCivitaiIds] = useState<Record<number, boolean>>({});
  const [civitaiDetailsById, setCivitaiDetailsById] = useState<
    Record<number, CivitaiModelPageDetail>
  >({});
  const [loadingCivitaiDetailId, setLoadingCivitaiDetailId] = useState<Record<number, boolean>>({});
  const [civitaiDetailErrorById, setCivitaiDetailErrorById] = useState<Record<number, string>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const closePreviewImage = useCallback(() => {
    setPreviewImage(null);
  }, []);

  useOverlayBackHandler(Boolean(previewImage), closePreviewImage);

  useEffect(() => {
    const dlg = previewDialogRef.current;
    if (!dlg) return;
    if (previewImage) {
      if (!dlg.open) {
        dlg.showModal();
      }
    } else if (dlg.open) {
      dlg.close();
    }
  }, [previewImage]);

  const closeBaseCombo = useCallback(() => {
    setBaseComboOpen(false);
    setBaseSearchText('');
  }, []);

  useOverlayBackHandler(baseComboOpen, closeBaseCombo);

  const updateBaseComboRect = useCallback(() => {
    const el = baseComboAnchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(vw - 16, Math.max(rect.width, 240));
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));
    const spaceBelow = vh - rect.bottom - 16;
    const spaceAbove = rect.top - 16;
    const openAbove = spaceBelow < 170 && spaceAbove > spaceBelow;
    const available = openAbove ? spaceAbove : spaceBelow;
    const maxHeight = Math.min(320, Math.max(150, available));
    const top = openAbove
      ? Math.max(8, rect.top - 6 - maxHeight)
      : rect.bottom + 6;
    setBaseComboRect({ top, left, width, maxHeight });
  }, []);

  useEffect(() => {
    if (!baseComboOpen) return;
    updateBaseComboRect();
    const handleReposition = (e: Event) => {
      if (
        e.type === 'scroll' &&
        baseComboMenuRef.current &&
        e.target instanceof Node &&
        baseComboMenuRef.current.contains(e.target)
      ) {
        return;
      }
      updateBaseComboRect();
    };
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (
        baseComboAnchorRef.current?.contains(target) ||
        baseComboMenuRef.current?.contains(target)
      ) {
        return;
      }
      closeBaseCombo();
    };
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
      document.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [baseComboOpen, closeBaseCombo, updateBaseComboRect]);

  useEffect(() => {
    if (primaryTab !== 'civitai') return;
    let cancelled = false;
    const effectiveKey = (settings.civitaiToken || '').trim();
    void syncCivitaiBaseModelsFromEnums(effectiveKey).then((list) => {
      if (!cancelled) setCivitaiBaseModels(list);
    });
    return () => {
      cancelled = true;
    };
  }, [primaryTab, settings.civitaiToken]);

  const groupedBaseModels = useMemo(
    () => groupCivitaiBaseModels(civitaiBaseModels),
    [civitaiBaseModels]
  );

  const filteredBaseGroups = useMemo(() => {
    const q = baseSearchText.trim().toLowerCase();
    if (!q) return groupedBaseModels;
    return groupedBaseModels
      .map((g) => ({
        group: g.group,
        models: g.models.filter((m) => m.toLowerCase().includes(q)),
      }))
      .filter((g) => g.models.length > 0);
  }, [baseSearchText, groupedBaseModels]);

  const showAllBaseOption = useMemo(() => {
    const q = baseSearchText.trim().toLowerCase();
    return !q || 'all base models'.includes(q) || '전체'.includes(q);
  }, [baseSearchText]);

  // Local feedback state
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const [localError, setLocalError] = useState<{
    message: string;
    isGated: boolean;
  } | null>(null);

  const sdStudio = useMemo(
    () => resolveSdStudioSettings(settings.sdStudio),
    [settings.sdStudio]
  );

  const [sdVaultFiles, setSdVaultFiles] = useState<SdVaultFileEntry[]>([]);
  const [pcServerModels, setPcServerModels] = useState<RonaServerModelItem[]>([]);

  const refreshSdVaultFiles = useCallback(async () => {
    if (isNativeAndroidApp()) {
      try {
        const res = await KoraOnDevice.listSdVaultFiles();
        setSdVaultFiles(Array.isArray(res?.files) ? res.files : []);
      } catch {
        // Ignore vault scan errors
      }
      return;
    }
    if (hasPcServerConfigured(settings)) {
      try {
        const cat = await fetchPcServerModels(settings, false);
        setPcServerModels(Array.isArray(cat?.models) ? cat.models : []);
      } catch {
        // Ignore server scan errors
      }
    }
  }, [settings]);

  // Reconcile any background-completed native download whenever Model Hub mounts
  useEffect(() => {
    void reconcileHubDownloadsNow();
    void refreshSdVaultFiles();
  }, [refreshSdVaultFiles]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onVaultUpdated = () => {
      void refreshSdVaultFiles();
    };
    window.addEventListener('kora:sd-vault-updated', onVaultUpdated);
    return () => {
      window.removeEventListener('kora:sd-vault-updated', onVaultUpdated);
    };
  }, [refreshSdVaultFiles]);

  useEffect(() => {
    if (!dlSnap.activeItem) {
      void refreshSdVaultFiles();
    }
  }, [dlSnap.activeItem, refreshSdVaultFiles]);

  const runHuggingFaceSearch = useCallback(
    async (
      overrideFilter?: HuggingFaceSearchFilter,
      overrideQuery?: string,
      overrideSort?: HuggingFaceSortOption
    ) => {
      const activeFilter = overrideFilter ?? hfFilter;
      const activeQuery = overrideQuery ?? hfQuery;
      const activeSort = overrideSort ?? hfSort;
      const seq = ++hfReqSeqRef.current;
      hfLimitStepRef.current = 20;
      setHfSearching(true);
      setHfLoadingMore(false);
      setHfNextCursor(null);
      setHfHasMore(false);
      setLocalError(null);
      setLocalNotice(null);
      try {
        // Strictly send ONLY hfToken to HuggingFace
        const effectiveToken = (settings.hfToken || '').trim();
        const page = await searchHuggingFaceModelsPage({
          query: activeQuery,
          hfToken: effectiveToken,
          limit: 20,
          filter: activeFilter,
          sort: activeSort,
          cursor: null,
        });
        if (hfReqSeqRef.current !== seq) return;
        setHfRepos(page.items);
        setHfNextCursor(page.nextCursor);
        setHfHasMore(page.hasMore && page.items.length > 0);
        setExpandedRepo(null);
        if (page.items.length === 0) {
          setLocalNotice(
            '일치하는 HuggingFace 모델이 없습니다. 다른 키워드(예: qwen3, gemma, flux, illustrious, litert)나 포맷 필터를 선택해 보세요.'
          );
        }
      } catch (err) {
        if (hfReqSeqRef.current !== seq) return;
        const gated = isGatedAccessErrorMessage(err);
        setLocalError({
          message: gated
            ? '접근 토큰이 필요한 모델입니다. 설정에서 토큰을 입력하거나 라이선스 동의를 확인해 주세요.'
            : err instanceof Error
              ? err.message
              : 'HuggingFace 검색 실패',
          isGated: gated,
        });
      } finally {
        if (hfReqSeqRef.current === seq) {
          setHfSearching(false);
        }
      }
    },
    [hfFilter, hfQuery, hfSort, settings.hfToken]
  );

  const loadMoreHuggingFace = useCallback(async () => {
    if (hfSearching || hfLoadingMore || !hfHasMore) return;
    const seq = hfReqSeqRef.current;
    setHfLoadingMore(true);
    try {
      const effectiveToken = (settings.hfToken || '').trim();
      const usingCursor = Boolean(hfNextCursor);
      const nextLimit = usingCursor ? 20 : Math.min(100, hfLimitStepRef.current + 20);
      const page = await searchHuggingFaceModelsPage({
        query: hfQuery,
        hfToken: effectiveToken,
        limit: nextLimit,
        filter: hfFilter,
        sort: hfSort,
        cursor: hfNextCursor,
      });
      if (hfReqSeqRef.current !== seq) return;
      if (!usingCursor) {
        hfLimitStepRef.current = nextLimit;
      }
      let addedCount = 0;
      setHfRepos((prev) => {
        const seen = new Set(prev.map((r) => r.repoId));
        const uniqueNext = page.items.filter((r) => !seen.has(r.repoId));
        addedCount = uniqueNext.length;
        return uniqueNext.length > 0 ? [...prev, ...uniqueNext] : prev;
      });
      setHfNextCursor(page.nextCursor);
      const canContinue = usingCursor
        ? Boolean(page.nextCursor) && addedCount > 0
        : addedCount > 0 && nextLimit < 100 && page.hasMore;
      setHfHasMore(canContinue);
    } catch (err) {
      if (hfReqSeqRef.current !== seq) return;
      const gated = isGatedAccessErrorMessage(err);
      setLocalError({
        message: gated
          ? '접근 토큰이 필요한 모델입니다. 설정에서 토큰을 입력하거나 라이선스 동의를 확인해 주세요.'
          : err instanceof Error
            ? err.message
            : '추가 목록을 불러오지 못했습니다.',
        isGated: gated,
      });
    } finally {
      if (hfReqSeqRef.current === seq) {
        setHfLoadingMore(false);
      }
    }
  }, [
    hfFilter,
    hfHasMore,
    hfLoadingMore,
    hfNextCursor,
    hfQuery,
    hfSearching,
    hfSort,
    settings.hfToken,
  ]);

  const runCivitaiSearch = useCallback(
    async (overrides?: {
      type?: CivitaiModelTypeFilter;
      baseModel?: CivitaiBaseModelFilter;
      sort?: CivitaiSortOption;
      period?: CivitaiPeriodOption;
      tag?: CivitaiLoraTagFilter;
      checkpointType?: CivitaiCheckpointTypeFilter;
      nsfw?: boolean;
      query?: string;
    }) => {
      const nextType = overrides?.type ?? civitaiType;
      const nextBase = overrides?.baseModel ?? civitaiBase;
      const nextSort = overrides?.sort ?? civitaiSort;
      const nextPeriod = overrides?.period ?? civitaiPeriod;
      const nextTag = overrides?.tag !== undefined ? overrides.tag : civitaiTag;
      const nextCkptType = overrides?.checkpointType ?? civitaiCheckpointType;
      const nextNsfw = overrides?.nsfw ?? civitaiNsfw;
      const nextQuery = overrides?.query ?? civitaiQuery;
      const seq = ++civitaiReqSeqRef.current;
      setCivitaiSearching(true);
      setCivitaiLoadingMore(false);
      setCivitaiNextCursor(null);
      setCivitaiHasMore(false);
      setLocalError(null);
      setLocalNotice(null);
      try {
        // Strictly send ONLY civitaiToken to Civitai
        const effectiveKey = (settings.civitaiToken || '').trim();
        const page = await searchCivitaiModelsPage({
          query: nextQuery,
          type: nextType,
          baseModel: nextBase,
          sort: nextSort,
          period: nextPeriod,
          tag: isCivitaiLoraType(nextType) ? nextTag : '',
          checkpointType: nextType === 'Checkpoint' ? nextCkptType : 'all',
          nsfw: nextNsfw,
          civitaiToken: effectiveKey,
          limit: 20,
          cursor: null,
        });
        if (civitaiReqSeqRef.current !== seq) return;
        setCivitaiItems(page.items);
        setCivitaiNextCursor(page.nextCursor);
        setCivitaiHasMore(page.hasMore && Boolean(page.nextCursor));
        setCivitaiBaseModels(loadMergedCivitaiBaseModels());
        if (page.items.length === 0) {
          setLocalNotice(
            '조건에 일치하는 Civitai 모델이 없습니다. 타입·베이스 모델·세부 필터를 변경해 보세요.'
          );
        }
      } catch (err) {
        if (civitaiReqSeqRef.current !== seq) return;
        const gated = isGatedAccessErrorMessage(err);
        setLocalError({
          message: gated
            ? '접근 토큰이 필요한 모델입니다. 설정에서 토큰을 입력하거나 라이선스 동의를 확인해 주세요.'
            : err instanceof Error
              ? err.message
              : 'Civitai 모델 조회 실패',
          isGated: gated,
        });
      } finally {
        if (civitaiReqSeqRef.current === seq) {
          setCivitaiSearching(false);
        }
      }
    },
    [
      civitaiBase,
      civitaiCheckpointType,
      civitaiNsfw,
      civitaiPeriod,
      civitaiQuery,
      civitaiSort,
      civitaiTag,
      civitaiType,
      settings.civitaiToken,
    ]
  );

  const loadMoreCivitai = useCallback(async () => {
    if (civitaiSearching || civitaiLoadingMore || !civitaiHasMore || !civitaiNextCursor) return;
    const seq = civitaiReqSeqRef.current;
    setCivitaiLoadingMore(true);
    try {
      const effectiveKey = (settings.civitaiToken || '').trim();
      const page = await searchCivitaiModelsPage({
        query: civitaiQuery,
        type: civitaiType,
        baseModel: civitaiBase,
        sort: civitaiSort,
        period: civitaiPeriod,
        tag: isCivitaiLoraType(civitaiType) ? civitaiTag : '',
        checkpointType: civitaiType === 'Checkpoint' ? civitaiCheckpointType : 'all',
        nsfw: civitaiNsfw,
        civitaiToken: effectiveKey,
        limit: 20,
        cursor: civitaiNextCursor,
      });
      if (civitaiReqSeqRef.current !== seq) return;
      let addedCount = 0;
      setCivitaiItems((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const uniqueNext = page.items.filter((m) => !seen.has(m.id));
        addedCount = uniqueNext.length;
        return uniqueNext.length > 0 ? [...prev, ...uniqueNext] : prev;
      });
      const sameCursor = page.nextCursor === civitaiNextCursor;
      setCivitaiNextCursor(sameCursor ? null : page.nextCursor);
      setCivitaiHasMore(Boolean(page.nextCursor) && !sameCursor && (addedCount > 0 || page.items.length > 0));
      setCivitaiBaseModels(loadMergedCivitaiBaseModels());
    } catch (err) {
      if (civitaiReqSeqRef.current !== seq) return;
      const gated = isGatedAccessErrorMessage(err);
      setLocalError({
        message: gated
          ? '접근 토큰이 필요한 모델입니다. 설정에서 토큰을 입력하거나 라이선스 동의를 확인해 주세요.'
          : err instanceof Error
            ? err.message
            : '추가 목록을 불러오지 못했습니다.',
        isGated: gated,
      });
    } finally {
      if (civitaiReqSeqRef.current === seq) {
        setCivitaiLoadingMore(false);
      }
    }
  }, [
    civitaiBase,
    civitaiCheckpointType,
    civitaiHasMore,
    civitaiLoadingMore,
    civitaiNextCursor,
    civitaiNsfw,
    civitaiPeriod,
    civitaiQuery,
    civitaiSearching,
    civitaiSort,
    civitaiTag,
    civitaiType,
    settings.civitaiToken,
  ]);

  useEffect(() => {
    if (primaryTab !== 'huggingface' || !hfHasMore || hfSearching || hfLoadingMore) return;
    const sentinel = hfLoadMoreRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadMoreHuggingFace();
        }
      },
      { rootMargin: '240px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [primaryTab, hfHasMore, hfSearching, hfLoadingMore, loadMoreHuggingFace]);

  useEffect(() => {
    if (primaryTab !== 'civitai' || !civitaiHasMore || civitaiSearching || civitaiLoadingMore) {
      return;
    }
    const sentinel = civitaiLoadMoreRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadMoreCivitai();
        }
      },
      { rootMargin: '240px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [primaryTab, civitaiHasMore, civitaiSearching, civitaiLoadingMore, loadMoreCivitai]);

  const selectCivitaiBaseModel = useCallback(
    (nextBase: string) => {
      setCivitaiBase(nextBase);
      saveModelHubPrefs({ civitaiBase: nextBase });
      closeBaseCombo();
      baseComboInputRef.current?.blur();
      void runCivitaiSearch({ baseModel: nextBase });
    },
    [closeBaseCombo, runCivitaiSearch]
  );

  const handleCopyText = useCallback((key: string, text: string) => {
    if (!text) return;
    void navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((cur) => (cur === key ? null : cur));
    }, 1500);
  }, []);

  const handleToggleCivitaiDetails = useCallback(
    async (item: CivitaiModelSearchItem) => {
      const willOpen = !expandedCivitaiIds[item.id];
      setExpandedCivitaiIds((prev) => ({ ...prev, [item.id]: willOpen }));
      if (!willOpen || civitaiDetailsById[item.id] || loadingCivitaiDetailId[item.id]) {
        return;
      }
      setLoadingCivitaiDetailId((prev) => ({ ...prev, [item.id]: true }));
      setCivitaiDetailErrorById((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      try {
        const effectiveKey = (settings.civitaiToken || '').trim();
        const detail = await fetchCivitaiModelPageDetail(item.id, effectiveKey);
        setCivitaiDetailsById((prev) => ({ ...prev, [item.id]: detail }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : '상세정보 조회 실패';
        setCivitaiDetailErrorById((prev) => ({ ...prev, [item.id]: msg }));
      } finally {
        setLoadingCivitaiDetailId((prev) => ({ ...prev, [item.id]: false }));
      }
    },
    [civitaiDetailsById, expandedCivitaiIds, loadingCivitaiDetailId, settings.civitaiToken]
  );

  const handleSelectCivitaiVersion = useCallback(
    (modelId: number, versionId: number) => {
      setSelectedVersionByModel((prev) => ({ ...prev, [modelId]: versionId }));
      const cachedDetail = civitaiDetailsById[modelId];
      if (expandedCivitaiIds[modelId] && cachedDetail && !cachedDetail.versionsById[versionId]) {
        const effectiveKey = (settings.civitaiToken || '').trim();
        void fetchCivitaiModelVersionDetail(versionId, effectiveKey)
          .then((verDetail) => {
            if (!verDetail) return;
            setCivitaiDetailsById((prev) => {
              const cur = prev[modelId];
              if (!cur) return prev;
              return {
                ...prev,
                [modelId]: {
                  ...cur,
                  versionsById: {
                    ...cur.versionsById,
                    [versionId]: verDetail,
                  },
                },
              };
            });
          })
          .catch(() => undefined);
      }
    },
    [civitaiDetailsById, expandedCivitaiIds, settings.civitaiToken]
  );

  const handleToggleHfDetail = useCallback(
    async (repo: HuggingFaceRepoSearchItem) => {
      const willOpen = !expandedHfDetailRepo[repo.repoId];
      setExpandedHfDetailRepo((prev) => ({ ...prev, [repo.repoId]: willOpen }));
      if (!willOpen || hfDetailsByRepo[repo.repoId] || loadingHfDetailRepo[repo.repoId]) {
        return;
      }
      setLoadingHfDetailRepo((prev) => ({ ...prev, [repo.repoId]: true }));
      setHfDetailErrorByRepo((prev) => {
        const next = { ...prev };
        delete next[repo.repoId];
        return next;
      });
      try {
        const effectiveToken = (settings.hfToken || '').trim();
        const detail = await fetchHuggingFaceModelPageDetail(
          repo.repoId,
          effectiveToken
        );
        setHfDetailsByRepo((prev) => ({ ...prev, [repo.repoId]: detail }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : '모델 카드(README) 조회 실패';
        setHfDetailErrorByRepo((prev) => ({ ...prev, [repo.repoId]: msg }));
      } finally {
        setLoadingHfDetailRepo((prev) => ({ ...prev, [repo.repoId]: false }));
      }
    },
    [expandedHfDetailRepo, hfDetailsByRepo, loadingHfDetailRepo, settings.hfToken]
  );

  // Sync launch context whenever entering from SD Studio / LoRA / Local LLM / Home
  const appliedNonceRef = useRef<number | string>('');
  useEffect(() => {
    const latestPrefs = loadModelHubPrefs();
    if (!initialContext) {
      if (appliedNonceRef.current === '') {
        appliedNonceRef.current = 'init';
        setPrimaryTab(latestPrefs.primaryTab);
        setHfFilter(latestPrefs.hfFilter);
        setHfSort(latestPrefs.hfSort);
        setCivitaiNsfw(latestPrefs.civitaiNsfw);
        setCivitaiType(latestPrefs.civitaiType);
        setCivitaiBase(latestPrefs.civitaiBase);
        setCivitaiSort(latestPrefs.civitaiSort);
        setCivitaiPeriod(latestPrefs.civitaiPeriod);
        setCivitaiTag(latestPrefs.civitaiTag);
        setCivitaiCheckpointType(latestPrefs.civitaiCheckpointType);
        if (latestPrefs.primaryTab === 'civitai') {
          void runCivitaiSearch({
            type: latestPrefs.civitaiType,
            baseModel: latestPrefs.civitaiBase,
            sort: latestPrefs.civitaiSort,
            period: latestPrefs.civitaiPeriod,
            tag: latestPrefs.civitaiTag,
            checkpointType: latestPrefs.civitaiCheckpointType,
            nsfw: latestPrefs.civitaiNsfw,
            query: '',
          });
        } else {
          void runHuggingFaceSearch(latestPrefs.hfFilter, '', latestPrefs.hfSort);
        }
      }
      return;
    }
    const ctxKey = `${initialContext.nonce || 0}|${initialContext.tab}|${initialContext.mode || ''}|${initialContext.manageCategory || ''}|${initialContext.hfFilter || ''}|${initialContext.hfSort || ''}|${initialContext.civitaiType || ''}|${initialContext.civitaiBase || ''}|${initialContext.civitaiSort || ''}|${initialContext.civitaiPeriod || ''}|${initialContext.civitaiTag || ''}|${initialContext.civitaiCheckpointType || ''}|${initialContext.query || ''}`;
    if (appliedNonceRef.current === ctxKey) return;
    appliedNonceRef.current = ctxKey;

    const nextTab = initialContext.tab || latestPrefs.primaryTab;
    setPrimaryTab(nextTab);
    if (initialContext.manageCategory) {
      setManageInitialCategory(initialContext.manageCategory);
    }
    setDraftModeActive(initialContext.mode === 'draft');
    setCivitaiNsfw(latestPrefs.civitaiNsfw);
    const resolvedHfFilter =
      initialContext.hfFilter || (initialContext.mode === 'video' ? 'video' : undefined);
    if (resolvedHfFilter) setHfFilter(resolvedHfFilter);
    if (initialContext.hfSort) setHfSort(initialContext.hfSort);
    if (initialContext.civitaiType) setCivitaiType(initialContext.civitaiType);
    if (initialContext.civitaiBase) setCivitaiBase(initialContext.civitaiBase);
    if (initialContext.civitaiSort) setCivitaiSort(initialContext.civitaiSort);
    if (initialContext.civitaiPeriod) setCivitaiPeriod(initialContext.civitaiPeriod);
    if (initialContext.civitaiTag !== undefined) setCivitaiTag(initialContext.civitaiTag);
    if (initialContext.civitaiCheckpointType) {
      setCivitaiCheckpointType(initialContext.civitaiCheckpointType);
    }

    if (nextTab === 'manage') {
      return;
    }
    if (nextTab === 'civitai') {
      const q = initialContext.query ?? '';
      setCivitaiQuery(q);
      void runCivitaiSearch({
        type: initialContext.civitaiType || latestPrefs.civitaiType,
        baseModel: initialContext.civitaiBase || latestPrefs.civitaiBase,
        sort: initialContext.civitaiSort || latestPrefs.civitaiSort,
        period: initialContext.civitaiPeriod || latestPrefs.civitaiPeriod,
        tag: initialContext.civitaiTag ?? latestPrefs.civitaiTag,
        checkpointType:
          initialContext.civitaiCheckpointType || latestPrefs.civitaiCheckpointType,
        nsfw: latestPrefs.civitaiNsfw,
        query: q,
      });
    } else {
      const q = initialContext.query ?? '';
      const f = resolvedHfFilter || latestPrefs.hfFilter;
      const s = initialContext.hfSort || latestPrefs.hfSort;
      setHfFilter(f);
      setHfQuery(q);
      void runHuggingFaceSearch(f, q, s);
    }
  }, [initialContext, fullScreen, runCivitaiSearch, runHuggingFaceSearch]);

  const handleSwitchPrimaryTab = (tab: PrimaryHubTab) => {
    setPrimaryTab(tab);
    if (tab === 'huggingface' || tab === 'civitai') {
      saveModelHubPrefs({ primaryTab: tab });
    }
    setLocalError(null);
    setLocalNotice(null);
    if (tab === 'civitai' && civitaiItems.length === 0 && !civitaiSearching) {
      void runCivitaiSearch();
    } else if (tab === 'huggingface' && hfRepos.length === 0 && !hfSearching) {
      void runHuggingFaceSearch();
    }
  };

  const handleExpandHfRepo = async (repo: HuggingFaceRepoSearchItem) => {
    if (expandedRepo === repo.repoId) {
      setExpandedRepo(null);
      return;
    }
    setExpandedRepo(repo.repoId);
    const cacheKey = `${repo.repoId}::${hfFilter}`;
    if (hfFilesByRepo[cacheKey]) return;
    setLoadingRepoFiles(repo.repoId);
    setLocalError(null);
    try {
      const effectiveToken = (settings.hfToken || '').trim();
      const files = await fetchHuggingFaceRepoFiles(
        repo.repoId,
        effectiveToken,
        hfFilter,
        repo.tags,
        undefined,
        undefined
      );
      setHfFilesByRepo((prev) => ({ ...prev, [cacheKey]: files }));
    } catch (err) {
      const gated = isGatedAccessErrorMessage(err);
      setLocalError({
        message: gated
          ? '접근 토큰이 필요한 모델입니다. 설정에서 토큰을 입력하거나 라이선스 동의를 확인해 주세요.'
          : err instanceof Error
            ? err.message
            : '저장소 파일 목록 조회 실패',
        isGated: gated,
      });
    } finally {
      setLoadingRepoFiles(null);
    }
  };

  const activeMainModelPath = useMemo(() => {
    const activeMain = models.find((m) => m.id === settings.activeLocalModelId);
    return (activeMain?.filePath || '').trim().toLowerCase();
  }, [models, settings.activeLocalModelId]);

  const isFileInstalled = useCallback(
    (fileName: string, targetVault?: 'sd_vault' | 'llm_vault' | 'kora_models', role?: string): boolean => {
      const lower = fileName.toLowerCase();
      const stemLower = stripModelFileExtension(fileName).toLowerCase();
      const convertedVariants = stemLower
        ? [
            `${stemLower}-q4_0.gguf`,
            `${stemLower}-q4_k_m.gguf`,
            `${stemLower}-q4_k.gguf`,
            `${stemLower}-q6_k.gguf`,
            `${stemLower}-q8_0.gguf`,
          ]
        : [];
      const matchesFileOrConverted = (candidate: string): boolean => {
        const c = candidate.toLowerCase();
        if (c === lower || c.endsWith(`/${lower}`)) return true;
        return convertedVariants.some((v) => c === v || c.endsWith(`/${v}`));
      };
      if (!isNativeAndroidApp() && pcServerModels.length > 0) {
        if (
          pcServerModels.some(
            (pm) =>
              matchesFileOrConverted(pm.filename || '') ||
              matchesFileOrConverted(pm.relativePath || '')
          )
        ) {
          return true;
        }
      }
      if (targetVault === 'sd_vault') {
        if (role === 'sd_lora') {
          return (
            (settings.activeLoras || []).some(
              (l) =>
                (l.filePath || '').toLowerCase().endsWith(lower) ||
                l.name.toLowerCase() === stemLower
            ) ||
            sdVaultFiles.some(
              (vf) => vf.category === 'loras' && vf.name.toLowerCase() === lower
            )
          );
        }
        if (
          sdVaultFiles.some(
            (vf) => matchesFileOrConverted(vf.name) || matchesFileOrConverted(vf.path)
          )
        ) {
          return true;
        }
        return sdStudio.models.some((m) =>
          [
            m.checkpointPath,
            m.diffusionModelPath,
            m.vaePath,
            m.taePath,
            m.clipLPath,
            m.clipGPath,
            m.t5xxlPath,
            m.llmPath,
            m.llmVisionPath,
            m.clipVisionPath,
            m.tokenizerPath,
          ]
            .filter(Boolean)
            .some((p) => matchesFileOrConverted(p || ''))
        );
      }
      return models.some((m) => m.fileName.toLowerCase() === lower);
    },
    [models, pcServerModels, sdStudio.models, sdVaultFiles, settings.activeLoras]
  );

  const handleInstallRecommendedBundle = useCallback(
    async (specOrKey: RecommendedModelBundleSpec | string) => {
      const { status, items, reusedSharedLabels } = buildMissingBundleDownloadItems(
        specOrKey,
        sdVaultFiles,
        sdStudio.models
      );
      if (!status) return;
      if (!status.bundle.directBundleDownloadable) {
        setHfQuery(status.bundle.searchQuery);
        void runHuggingFaceSearch(
          status.bundle.domain === 'video' ? 'video' : 'sd_dit',
          status.bundle.searchQuery,
          hfSort
        );
        setLocalNotice(
          `${status.bundle.title}은 대용량 분할 모델이므로 저장소 목록에서 확인해 주세요.`
        );
        return;
      }
      if (items.length === 0) {
        setLocalNotice(`${status.bundle.title} 필수 구성품이 이미 모두 설치되어 있습니다.`);
        return;
      }
      for (const item of items) {
        await enqueueOrStartHubDownload(item);
      }
      const reusedMsg =
        reusedSharedLabels.length > 0
          ? ` · 공용 구성품 ${reusedSharedLabels.length}개 자동 재사용`
          : '';
      setLocalNotice(
        `${status.bundle.title} 누락 구성품 ${items.length}개를 다운로드 대기열에 추가했습니다.${reusedMsg}`
      );
    },
    [hfSort, runHuggingFaceSearch, sdStudio.models, sdVaultFiles]
  );

  const hasHfToken = Boolean((settings.hfToken || '').trim());
  const hasCivitaiToken = Boolean((settings.civitaiToken || '').trim());
  const tokenBadgeLabel =
    hasHfToken && hasCivitaiToken
      ? 'HF·Civitai'
      : hasHfToken
        ? 'HF 등록됨'
        : hasCivitaiToken
          ? 'Civitai 등록됨'
          : '미등록';

  const isNative = isNativeAndroidApp();
  const pcServerReady = !isNative && hasPcServerConfigured(settings);
  const pcDl = dlSnap.pcDownload;
  const pcDlActive = Boolean(pcDl && (pcDl.status === 'queued' || pcDl.status === 'downloading'));
  const pcConv = dlSnap.pcConvert;
  const pcConvActive = Boolean(pcConv && (pcConv.status === 'queued' || pcConv.status === 'running'));
  const activeDownloading = Boolean(dlSnap.nativeStatus?.active || dlSnap.activeItem || pcDlActive);
  const q4Convert = dlSnap.q4Convert;
  const totalQueueCount = (activeDownloading ? 1 : 0) + dlSnap.queue.length;
  const speedMBps =
    pcDlActive && pcDl && pcDl.speedBytesPerSec > 0
      ? (pcDl.speedBytesPerSec / (1024 * 1024)).toFixed(1)
      : dlSnap.nativeStatus?.speedBytesPerSec && dlSnap.nativeStatus.speedBytesPerSec > 0
        ? (dlSnap.nativeStatus.speedBytesPerSec / (1024 * 1024)).toFixed(1)
        : null;

  const combinedError = dlSnap.error || localError;
  const combinedNotice = dlSnap.notice || localNotice;
  const prevNoticeRef = useRef<string | null>(null);
  useEffect(() => {
    if (combinedNotice && combinedNotice !== prevNoticeRef.current) {
      triggerSuccessHaptic(14);
    }
    prevNoticeRef.current = combinedNotice || null;
  }, [combinedNotice]);

  const content = (
    <div className="space-y-4">
      {/* Top Bar: HuggingFace | Civitai | 모델 관리 Full-Width Tabs + 2-Col Token & Queue Bar */}
      <div className="space-y-2">
        <SlidingSegmentedTrack<'huggingface' | 'civitai' | 'manage'>
          value={primaryTab}
          ariaLabel="모델 허브 탭"
          fullWidth
          onChange={handleSwitchPrimaryTab}
          options={[
            { value: 'huggingface', label: 'HuggingFace' },
            { value: 'civitai', label: 'Civitai' },
            {
              value: 'manage',
              label: '모델 관리',
              icon: <Layers className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />,
            },
          ]}
        />

        <div className="grid grid-cols-2 gap-2 w-full">
          <button
            type="button"
            onClick={() => setTokenModalOpen(true)}
            className="kora-btn-glass kora-press h-9 px-3 rounded-xl text-xs font-medium text-[var(--kora-text)] inline-flex items-center justify-center gap-1.5 whitespace-nowrap min-w-0"
          >
            <KeyRound className="w-3.5 h-3.5 text-amber-500 shrink-0" strokeWidth={1.75} />
            <span className="truncate">토큰 · 미러</span>
            <span
              className={`px-1.5 py-0.5 rounded-md text-[12px] font-medium shrink-0 ${
                hasHfToken || hasCivitaiToken
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-500/12 text-[var(--kora-text-muted)]'
              }`}
            >
              {tokenBadgeLabel}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setQueueDrawerOpen((v) => !v)}
            className={`kora-press h-9 px-3 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap min-w-0 transition-colors ${
              totalQueueCount > 0
                ? 'kora-glass-pill text-[var(--kora-accent-text)]'
                : 'kora-btn-glass text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
            }`}
          >
            <Download
              className={`w-3.5 h-3.5 shrink-0 ${
                activeDownloading ? 'text-[var(--kora-accent-text)]' : ''
              }`}
              strokeWidth={1.75}
            />
            <span className="truncate">다운로드 큐</span>
            <span className="px-1.5 py-0.5 rounded-md text-[12px] font-mono font-semibold tabular-nums bg-black/8 dark:bg-white/10 shrink-0">
              {totalQueueCount}
            </span>
          </button>
        </div>

        {isNative && (
          <div className="kora-glass-tile rounded-xl px-3 py-2.5 flex items-center justify-between gap-2.5">
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-[12px] font-semibold text-slate-800 dark:text-slate-100 leading-snug">
                다운로드 후 GGUF 자동 변환
              </p>
              <p className="text-[12px] text-slate-500 dark:text-slate-400 leading-snug">
                BF16·FP16 대용량 모델은 Q4_0으로 자동 압축하고 INT8·FP8 모델은 Q8_0 GGUF로 자동 변환합니다.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={dlSnap.autoConvertQ4}
              onClick={() => {
                triggerLightHaptic(9);
                setMobileHubAutoQ4Enabled(!dlSnap.autoConvertQ4);
              }}
              className={`min-h-[38px] px-3 rounded-xl text-[12px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                dlSnap.autoConvertQ4
                  ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                  : 'kora-btn-glass text-[var(--kora-text-secondary)]'
              }`}
            >
              {dlSnap.autoConvertQ4 ? '자동 변환 ON' : '자동 변환 OFF'}
            </button>
          </div>
        )}

        {pcServerReady && (
          <div
            data-testid="pc-hub-auto-gguf-panel"
            className="kora-glass-tile rounded-xl px-3 py-2.5 space-y-2"
          >
            <div className="flex items-center justify-between gap-2.5">
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-[12px] font-semibold text-slate-800 dark:text-slate-100 leading-snug">
                  PC 다운로드 후 GGUF 자동 변환
                </p>
                <p className="text-[12px] text-slate-500 dark:text-slate-400 leading-snug">
                  PC에서 받은 safetensors 모델을 지정 등급의 GGUF로 자동 변환합니다.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={dlSnap.pcAutoConvertGguf}
                onClick={() => {
                  triggerLightHaptic(9);
                  setPcHubAutoConvertEnabled(!dlSnap.pcAutoConvertGguf);
                }}
                className={`min-h-[38px] px-3 rounded-xl text-[12px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  dlSnap.pcAutoConvertGguf
                    ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                    : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                }`}
              >
                {dlSnap.pcAutoConvertGguf ? '자동 변환 ON' : '자동 변환 OFF'}
              </button>
            </div>

            {dlSnap.pcAutoConvertGguf && (
              <div className="space-y-2 pt-1 border-t border-slate-200/60 dark:border-white/[0.06]">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {PC_SD_CONVERT_GRADE_OPTIONS.map((opt) => {
                    const active = dlSnap.pcConvertWeightType === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPcHubConvertWeightType(opt.id)}
                        className={`px-2.5 py-1.5 rounded-lg text-left transition-colors border ${
                          active
                            ? 'bg-[var(--kora-accent)]/15 border-[var(--kora-accent)] text-[var(--kora-accent-text)]'
                            : 'kora-btn-glass border-transparent text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[12px] font-mono font-bold">{opt.label}</span>
                          <span className="text-[12px] text-slate-500 dark:text-slate-400">
                            {opt.sizeHint}
                          </span>
                        </div>
                        <p className="text-[12px] text-slate-500 dark:text-slate-400 truncate">
                          {opt.shortDesc}
                        </p>
                      </button>
                    );
                  })}
                </div>
                <label className="inline-flex items-center gap-2 text-[12px] text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={dlSnap.pcDeleteSourceAfterConvert}
                    onChange={(e) => setPcHubDeleteSourceAfterConvert(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600 accent-[var(--kora-accent)]"
                  />
                  <span>변환 완료 후 원본 safetensors 파일 자동 삭제 · 해제 시 원본 유지</span>
                </label>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Expandable Download Queue Panel */}
      {queueDrawerOpen && (
        <div className="rona-glass-card rounded-2xl p-4 space-y-3 border border-[var(--kora-accent-border)]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-[var(--kora-text)] flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5 text-[var(--kora-accent-text)]" />
              다운로드 큐 ({totalQueueCount})
            </h3>
            <div className="flex items-center gap-2">
              {dlSnap.queue.length > 0 && (
                <button
                  type="button"
                  onClick={() => clearQueuedHubDownloads()}
                  className="text-[12px] font-semibold text-rose-500 hover:underline"
                >
                  대기열 비우기
                </button>
              )}
              <button
                type="button"
                onClick={() => setQueueDrawerOpen(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {!activeDownloading && dlSnap.queue.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
              진행 중이거나 대기 중인 다운로드가 없습니다. 다운로드 중 다른 화면으로 이동해도 백그라운드에서 자동 분류·등록됩니다.
            </p>
          ) : (
            <div className="space-y-2">
              {dlSnap.activeItem && (
                <div className="rounded-xl bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      진행 중 · {dlSnap.activeItem.fileName}
                    </span>
                    <button
                      type="button"
                      onClick={() => void cancelActiveHubDownload(false)}
                      className="px-2.5 py-1 rounded-lg bg-rose-500 text-white text-[12px] font-semibold shrink-0"
                    >
                      취소
                    </button>
                  </div>
                  <p className="text-[12px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {dlSnap.nativeStatus?.percent ?? 0}%
                    {speedMBps ? ` · ${speedMBps} MB/s` : ''} ·{' '}
                    {dlSnap.activeItem.targetVault === 'sd_vault' ? '이미지 모델' : '언어 모델'}
                  </p>
                </div>
              )}
              {dlSnap.queue.map((qItem, idx) => (
                <div
                  key={qItem.id}
                  className="kora-glass-tile rounded-xl px-3 py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                      #{idx + 1} 대기 · {qItem.name}
                    </p>
                    <p className="text-[12px] font-mono text-slate-500 truncate">
                      {qItem.fileName} ({qItem.sizeLabel})
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeQueuedHubDownload(qItem.id)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 shrink-0"
                    aria-label="대기열에서 제거"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Live Active Native / PC Download Progress Banner */}
      {activeDownloading && (dlSnap.nativeStatus || dlSnap.activeItem || pcDlActive) && (
        <div className="rounded-2xl border border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                다운로드 중: {pcDlActive ? pcDl?.fileName : dlSnap.nativeStatus?.fileName || dlSnap.activeItem?.fileName}
              </p>
              <p className="text-[12px] text-slate-500 dark:text-slate-300 truncate">
                {pcDlActive && pcDl?.autoConvertGguf
                  ? `완료 후 자동으로 ${pcDl.convertWeightType} GGUF 변환 및 Lana 등록`
                  : '완료 시 모델 목록에 자동 등록'}
                {dlSnap.queue.length > 0 ? ` · 대기 ${dlSnap.queue.length}개` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void cancelActiveHubDownload(false)}
              className="min-h-[32px] px-2.5 rounded-lg bg-rose-500 text-white text-[12px] font-semibold flex items-center justify-center gap-1 shrink-0"
            >
              <Square className="w-3 h-3" />
              취소
            </button>
          </div>
          <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-[#1E2430] overflow-hidden">
            <div
              className="rona-progress-shimmer h-full bg-[var(--kora-accent)] transition-[width] duration-500 ease-[var(--rona-ease-out)]"
              style={{
                width: `${Math.max(3, pcDlActive ? pcDl?.percent ?? 3 : dlSnap.nativeStatus?.percent ?? 3)}%`,
              }}
            />
          </div>
          <p className="text-[12px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
            <CountUpNumber
              value={pcDlActive ? pcDl?.percent ?? 0 : dlSnap.nativeStatus?.percent ?? 0}
              suffix="%"
            />{' '}
            ·{' '}
            {(((pcDlActive ? pcDl?.downloadedBytes : dlSnap.nativeStatus?.downloadedBytes) ?? 0) / (1024 * 1024)).toFixed(1)} MB
            {(() => {
              const tot = pcDlActive ? pcDl?.totalBytes ?? 0 : dlSnap.nativeStatus?.totalBytes ?? 0;
              return tot > 0 ? ` / ${(tot / (1024 * 1024)).toFixed(1)} MB` : '';
            })()}
            {speedMBps ? ` · ${speedMBps} MB/s` : ''}
          </p>
        </div>
      )}

      {/* Live PC GGUF Quantization & INT8 Dequantization Progress Banner */}
      {pcConvActive && pcConv && (
        <div
          data-testid="pc-gguf-convert-progress"
          className="rounded-2xl border border-violet-500/40 bg-violet-500/10 p-4 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-violet-500 shrink-0" />
                <span className="truncate">
                  {pcConv.weightType} GGUF 변환 중: {pcConv.sourceDisplayName || pcConv.sourceFileName}
                </span>
              </p>
              <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[12px]">
                <span
                  className={`px-1.5 py-0.5 rounded-md font-semibold ${
                    pcConv.stage === 'dequantizing'
                      ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                      : pcConv.usedInt8Preprocess
                        ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  역양자화 전처리 중
                </span>
                <span className="text-slate-400">→</span>
                <span
                  className={`px-1.5 py-0.5 rounded-md font-semibold ${
                    pcConv.stage === 'quantizing' || pcConv.stage === 'verifying' || pcConv.stage === 'rescanning'
                      ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                      : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  GGUF 양자화 변환 중
                </span>
                <span className="text-slate-400">→</span>
                <span className="px-1.5 py-0.5 rounded-md font-semibold bg-slate-500/15 text-slate-500 dark:text-slate-400">
                  완료
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="px-2 py-0.5 rounded-md bg-violet-500/20 text-violet-700 dark:text-violet-200 text-[12px] font-mono font-semibold tabular-nums">
                <CountUpNumber value={pcConv.percent} suffix="%" />
              </span>
              <button
                type="button"
                onClick={() => void cancelPcServerSdConversion()}
                className="min-h-[30px] px-2.5 rounded-lg bg-rose-500 text-white text-[12px] font-semibold flex items-center gap-1"
              >
                <Square className="w-3 h-3" />
                취소
              </button>
            </div>
          </div>
          <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-[#1E2430] overflow-hidden">
            <div
              className="rona-progress-shimmer h-full bg-[var(--kora-accent)] transition-[width] duration-500 ease-[var(--rona-ease-out)]"
              style={{ width: `${Math.max(4, pcConv.percent)}%` }}
            />
          </div>
          {pcConv.message && (
            <p className="text-[12px] font-mono text-slate-600 dark:text-slate-300 break-words">
              <TypewriterText text={pcConv.message} />
            </p>
          )}
        </div>
      )}

      {/* Live GGUF Quantization Conversion Progress Banner */}
      {q4Convert.active && (
        <div className="rounded-2xl border border-violet-500/40 bg-violet-500/10 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-violet-500 shrink-0" />
                <span className="truncate">
                  {(q4Convert.weightType || 'q4_0').toUpperCase()} GGUF 변환 중: {q4Convert.displayName || q4Convert.fileName}
                </span>
              </p>
              <p className="text-[12px] text-slate-600 dark:text-slate-300 truncate">
                변환이 끝나면 {(q4Convert.weightType || 'q4_0').toUpperCase()} GGUF 파일이 로컬 모델 목록에 자동 등록됩니다
                {q4Convert.pendingCount > 0 ? ` · 변환 대기 ${q4Convert.pendingCount}개` : ''}
              </p>
            </div>
            <span className="px-2 py-0.5 rounded-md bg-violet-500/20 text-violet-700 dark:text-violet-200 text-[12px] font-mono font-semibold shrink-0 tabular-nums">
              {q4Convert.percent !== null ? (
                <CountUpNumber value={q4Convert.percent} suffix="%" />
              ) : (
                '진행 중'
              )}
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-[#1E2430] overflow-hidden">
            <div
              className={`rona-progress-shimmer h-full bg-[var(--kora-accent)] transition-[width] duration-500 ease-[var(--rona-ease-out)] ${
                q4Convert.percent === null ? 'animate-pulse' : ''
              }`}
              style={{ width: `${Math.max(8, q4Convert.percent ?? 28)}%` }}
            />
          </div>
          {q4Convert.progressLine && (
            <p className="text-[12px] font-mono text-slate-600 dark:text-slate-300 break-words">
              <TypewriterText text={q4Convert.progressLine} />
            </p>
          )}
        </div>
      )}

      {/* Notices & 401/403 Gated Model Guidance */}
      {combinedNotice && (
        <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AnimatedCheckmark size={16} />
            <span className="min-w-0 break-words">{combinedNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setLocalNotice(null);
              clearHubDownloadFeedback();
            }}
            className="text-emerald-600 dark:text-emerald-300 text-[12px] shrink-0"
          >
            닫기
          </button>
        </div>
      )}

      {combinedError && (
        <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/35 text-xs text-rose-700 dark:text-rose-200 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              {combinedError.isGated ? (
                <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1 min-w-0">
                <p className="font-semibold leading-relaxed">
                  {combinedError.isGated
                    ? '접근 토큰이 필요한 모델입니다. 설정에서 토큰을 입력하거나 라이선스 동의를 확인해 주세요.'
                    : combinedError.message}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setLocalError(null);
                clearHubDownloadFeedback();
              }}
              className="text-rose-500 shrink-0"
            >
              닫기
            </button>
          </div>
          {combinedError.isGated && (
            <div className="grid grid-cols-1 gap-2 pl-6">
              <button
                type="button"
                onClick={() => setTokenModalOpen(true)}
                className="kora-btn-primary h-8 w-full px-3 rounded-xl text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap min-w-0"
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">토큰 설정 열기</span>
              </button>
            </div>
          )}
          {!combinedError.isGated &&
            dlSnap.nativeStatus &&
            dlSnap.nativeStatus.status === 'error' &&
            typeof dlSnap.nativeStatus.resumableBytes === 'number' &&
            dlSnap.nativeStatus.resumableBytes > 0 && (
              <p className="pl-6 text-[12px] text-amber-700 dark:text-amber-200">
                이어받기 임시 데이터 보존됨 ({formatHubBytesLabel(dlSnap.nativeStatus.resumableBytes)}) · 같은 파일을 다시 누르면 끊긴 지점부터 자동 이어받기가 진행됩니다.
              </p>
            )}
          {!combinedError.isGated && combinedError.message.includes('미러') && (
            <div className="flex items-center gap-2 pl-6">
              <button
                type="button"
                onClick={() => setTokenModalOpen(true)}
                className="kora-btn-glass h-8 px-3 rounded-xl text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0 text-[var(--kora-accent)]" />
                <span>토큰 · 미러 설정 열기</span>
              </button>
            </div>
          )}
          {!combinedError.isGated && q4Convert.status === 'error' && dlSnap.canRetryQ4Convert && (
            <div className="flex items-center gap-2 pl-6">
              <button
                type="button"
                onClick={() => {
                  clearMobileHubQ4Feedback();
                  retryLastMobileHubQ4Conversion();
                }}
                className="kora-btn-primary h-8 px-3 rounded-xl text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                <span>{(q4Convert.weightType || 'q4_0').toUpperCase()} 변환 다시 시도</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: HUGGING FACE                                                   */}
      {/* ===================================================================== */}
      {primaryTab === 'huggingface' && (
        <div className="space-y-3.5">
          <div className="kora-surface rounded-2xl p-3.5 space-y-3">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={hfQuery}
                onChange={(e) => setHfQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter') void runHuggingFaceSearch();
                }}
                placeholder={
                  hfFilter === 'video'
                    ? '영상 모델 검색 (예: Neo_Dragon, Wan2.2-TI2V-5B-GGUF, MiniMax-H3)...'
                    : 'HuggingFace 모델 검색 (예: qwen3, gemma, flux, Neo_Dragon, wan2.2)...'
                }
                aria-label="HuggingFace 모델 검색"
                className="kora-input flex-1 min-w-0 h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
              />
              <button
                type="button"
                disabled={hfSearching}
                onClick={() => void runHuggingFaceSearch()}
                className="kora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Search className={`w-3.5 h-3.5 shrink-0 ${hfSearching ? 'animate-spin' : ''}`} />
                검색
              </button>
            </div>

            {/* Category/Format Horizontal Scroll Chips */}
            <div className="flex items-center justify-start gap-1.5 overflow-x-auto no-scrollbar px-0.5 pb-0.5">
              {(
                [
                  { id: 'all', label: '전체' },
                  { id: 'gguf', label: 'LLM' },
                  { id: 'litert', label: 'LiteRT' },
                  { id: 'sd_dit', label: '이미지 모델' },
                  { id: 'lora', label: 'LoRA' },
                  { id: 'vae', label: 'VAE' },
                  { id: 'encoder', label: '텍스트 인코더' },
                  { id: 'upscaler', label: '업스케일러' },
                ] as const
              ).map((chip) => {
                const active = hfFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => {
                      setHfFilter(chip.id);
                      saveModelHubPrefs({ hfFilter: chip.id });
                      void runHuggingFaceSearch(chip.id);
                    }}
                    className={`h-8 px-2.5 rounded-xl text-[12px] font-semibold whitespace-nowrap shrink-0 transition ${
                      active
                        ? 'kora-btn-primary'
                        : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>

            {/* Sort Segmented Bar & Compact Utility Actions */}
            <div className="space-y-2">
              <div className="kora-segmented-track grid grid-cols-3 gap-1 p-1 rounded-xl w-full">
                {(
                  [
                    { id: 'downloads', label: '다운로드순' },
                    { id: 'likes', label: '좋아요순' },
                    { id: 'lastModified', label: '최신순' },
                  ] as const
                ).map((opt) => {
                  const active = hfSort === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setHfSort(opt.id);
                        saveModelHubPrefs({ hfSort: opt.id });
                        void runHuggingFaceSearch(undefined, undefined, opt.id);
                      }}
                      className={`h-8 min-w-0 overflow-hidden px-2 rounded-lg text-[12px] font-semibold whitespace-nowrap transition ${
                        active
                          ? 'kora-segmented-thumb text-[var(--kora-text)]'
                          : 'text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-2 w-full">
                <button
                  type="button"
                  onClick={() => setCuratedSheetOpen(true)}
                  className="kora-btn-glass h-8 px-2.5 rounded-xl text-[12px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 min-w-0"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                  <span className="truncate">추천 온디바이스</span>
                  <ChevronDown className="w-3 h-3 shrink-0 opacity-70" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchPrimaryTab('manage')}
                  className="kora-btn-glass h-8 px-2.5 rounded-xl text-[12px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 min-w-0"
                >
                  <Layers className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                  <span className="truncate">모델 관리</span>
                </button>
              </div>
            </div>

            {draftModeActive && (
              <div className="rounded-xl bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-bold text-[var(--kora-accent-text)]">
                    RONA 드래프트 모델 선택 모드
                  </p>
                  <p className="text-[12px] text-slate-600 dark:text-slate-300 leading-snug">
                    GGUF 다운로드 시 활성 메인 모델
                    {initialContext?.draftForMainModel
                      ? ` (${initialContext.draftForMainModel})`
                      : ''}
                    을 유지한 채 드래프트 모델에 자동 연결합니다.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDraftModeActive(false)}
                  className="kora-btn-glass h-8 px-2.5 rounded-lg text-[12px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
                >
                  드래프트 모드 해제
                </button>
              </div>
            )}
          </div>

          {/* BottomSheetSelect for Curated On-Device Quick Packages */}
          <BottomSheetSelect<string>
            open={curatedSheetOpen}
            title="추천 온디바이스 모델"
            subtitle="항목을 선택하면 즉시 다운로드 큐에 추가되어 자동 등록됩니다"
            value={selectedCuratedId}
            options={CURATED_ONDEVICE_PACKAGES.map((item) => {
              const installed = isFileInstalled(item.fileName, 'llm_vault', 'llm');
              return {
                value: item.id,
                label: item.name,
                description: item.subtitle,
                meta: installed ? `${item.sizeLabel} · 보유 중` : item.sizeLabel,
              };
            })}
            onSelect={(pkgId) => {
              setSelectedCuratedId(pkgId);
              const found = CURATED_ONDEVICE_PACKAGES.find((p) => p.id === pkgId);
              if (found) {
                void enqueueOrStartHubDownload(found);
              }
            }}
            onClose={() => setCuratedSheetOpen(false)}
          />

          {/* Recommended Image Model Bundles (Download -> Ready to Generate) */}
          {hfFilter === 'sd_dit' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 px-0.5 min-w-0">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 min-w-0 truncate">
                  <ImageIcon className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                  <span className="truncate">추천 이미지 모델 묶음</span>
                </span>
                <span className="text-[12px] text-slate-500 dark:text-slate-400 shrink-0 whitespace-nowrap">
                  필수 구성품 자동 포함
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {RECOMMENDED_IMAGE_BUNDLES.map((spec) => {
                  const bundleEval = evaluateRecommendedBundleStatus(
                    spec,
                    sdVaultFiles,
                    sdStudio.models
                  );
                  const installState = bundleEval?.installState || 'not_installed';
                  const missingCount = bundleEval?.missingRequiredAssets.length || 0;
                  return (
                    <div
                      key={spec.id}
                      className="kora-surface rounded-2xl p-3 flex flex-col justify-between gap-2 min-w-0"
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-start justify-between gap-2 min-w-0">
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {spec.title}
                            </p>
                            <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 break-all">
                              {spec.repoId}
                            </p>
                          </div>
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[12px] font-semibold shrink-0 whitespace-nowrap ${
                              installState === 'installed'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : installState === 'partial'
                                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                  : 'bg-slate-500/12 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {installState === 'installed'
                              ? '설치됨'
                              : installState === 'partial'
                                ? `일부 누락 (${bundleEval?.installedRequiredCount}/${bundleEval?.totalRequiredCount})`
                                : '미설치'}
                          </span>
                        </div>
                        <p className="text-[12px] text-slate-600 dark:text-slate-300 leading-relaxed break-words">
                          {spec.summary}
                        </p>
                        <p className="text-[12px] text-slate-500 dark:text-slate-400 break-words">
                          기본 설정: {spec.defaultPreset.summaryLabel} · {spec.approxSizeLabel}
                        </p>
                        {installState === 'partial' && bundleEval && bundleEval.missingLabels.length > 0 && (
                          <p className="text-[12px] text-amber-700 dark:text-amber-300 break-words">
                            누락: {bundleEval.missingLabels.join(', ')}
                          </p>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 min-w-0">
                        <button
                          type="button"
                          disabled={installState === 'installed'}
                          onClick={() => void handleInstallRecommendedBundle(spec)}
                          className={`h-9 px-2.5 rounded-xl text-[12px] font-semibold inline-flex items-center justify-center gap-1 min-w-0 ${
                            installState === 'installed'
                              ? 'border border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                              : 'kora-btn-primary'
                          }`}
                        >
                          {installState === 'installed' ? (
                            <>
                              <Check className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">설치됨</span>
                            </>
                          ) : (
                            <>
                              <Download className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">
                                {installState === 'partial'
                                  ? `누락 구성품 받기 (${missingCount})`
                                  : `필수 번들 받기 (${missingCount})`}
                              </span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setHfQuery(spec.searchQuery);
                            void runHuggingFaceSearch('sd_dit', spec.searchQuery, hfSort);
                          }}
                          className="kora-btn-glass h-9 px-2.5 rounded-xl text-[12px] font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1 min-w-0"
                        >
                          <Search className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                          <span className="truncate">저장소 찾기</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Recommended ESRGAN Upscalers Quick Install */}
          {hfFilter === 'upscaler' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 px-0.5 min-w-0">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 min-w-0 truncate">
                  <Sparkles className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                  <span className="truncate">추천 ESRGAN 업스케일러</span>
                </span>
                <span className="text-[12px] text-slate-500 dark:text-slate-400 shrink-0 whitespace-nowrap">
                  sd_models/upscalers 자동 배치
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {RECOMMENDED_UPSCALER_SPECS.map((spec) => {
                  const installed = isFileInstalled(spec.fileName, 'sd_vault', 'sd_upscaler');
                  return (
                    <div
                      key={spec.id}
                      className="kora-surface rounded-2xl p-3 flex flex-col justify-between gap-2 min-w-0"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {spec.name}
                          </p>
                          <span className="px-1.5 py-0.5 rounded-md bg-violet-500/15 text-violet-700 dark:text-violet-300 text-[12px] font-mono font-semibold shrink-0">
                            {spec.scale}× · {spec.sizeLabel}
                          </span>
                        </div>
                        <p className="text-[12px] text-slate-600 dark:text-slate-300 break-words">
                          {spec.summary}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={installed}
                        onClick={() => {
                          void enqueueOrStartHubDownload(buildRecommendedUpscalerDownloadItem(spec));
                          setLocalNotice(`${spec.name} 업스케일러를 다운로드 대기열에 추가했습니다.`);
                        }}
                        className={`h-9 px-3 rounded-xl text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 min-w-0 ${
                          installed
                            ? 'border border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : 'kora-btn-primary'
                        }`}
                      >
                        {installed ? (
                          <>
                            <Check className="w-3.5 h-3.5 shrink-0" />
                            <span>보유 중</span>
                          </>
                        ) : (
                          <>
                            <Download className="w-3.5 h-3.5 shrink-0" />
                            <span>원탭 설치 ({spec.sizeLabel})</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Recommended Video Models Quick Browse */}
          {hfFilter === 'video' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 px-0.5 min-w-0">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 min-w-0 truncate">
                  <Film className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                  <span className="truncate">추천 영상 모델</span>
                </span>
                <span className="text-[12px] text-slate-500 dark:text-slate-400 shrink-0 whitespace-nowrap">
                  필수 구성품 자동 묶음 설치
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {RECOMMENDED_VIDEO_MODELS.map((item) => {
                  const isActiveSearch =
                    hfQuery.trim().toLowerCase() === item.searchQuery.toLowerCase();
                  const isOfficialBf16Card = item.id === 'neodragon-official-bf16';
                  const bundleEval = !isOfficialBf16Card
                    ? evaluateRecommendedBundleStatus(item.modelKey, sdVaultFiles, sdStudio.models)
                    : null;
                  const installState = bundleEval?.installState || 'not_installed';
                  const missingCount = bundleEval?.missingRequiredAssets.length || 0;
                  const canOneClickBundle = Boolean(bundleEval?.bundle.directBundleDownloadable);
                  return (
                    <div
                      key={item.id}
                      className={`kora-surface rounded-2xl p-3 flex flex-col justify-between gap-2 min-w-0 ${
                        isActiveSearch ? 'ring-1 ring-[var(--kora-accent)]' : ''
                      }`}
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-start justify-between gap-2 min-w-0">
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {item.title}
                            </p>
                            <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 break-all">
                              {item.repoId}
                            </p>
                          </div>
                          {bundleEval ? (
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[12px] font-semibold shrink-0 whitespace-nowrap ${
                                installState === 'installed'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : installState === 'partial'
                                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                    : 'bg-slate-500/12 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {installState === 'installed'
                                ? '설치됨'
                                : installState === 'partial'
                                  ? `일부 누락 ${bundleEval.installedRequiredCount}/${bundleEval.totalRequiredCount}`
                                  : '미설치'}
                            </span>
                          ) : (
                            item.isGguf && (
                              <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[12px] font-semibold shrink-0 whitespace-nowrap">
                                GGUF
                              </span>
                            )
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="px-1.5 py-0.5 rounded-md bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-[12px] font-semibold">
                            {item.taskBadge}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[12px] font-semibold ${
                              item.envTier === 'mobile_local'
                                ? 'bg-sky-500/12 text-sky-700 dark:text-sky-300'
                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {item.envBadge}
                          </span>
                          <span className="text-[12px] text-slate-500 dark:text-slate-400">
                            {item.approxSizeLabel}
                          </span>
                        </div>
                        <p className="text-[12px] text-slate-600 dark:text-slate-300 leading-relaxed break-words">
                          {item.summary}
                        </p>
                        {installState === 'partial' && bundleEval && bundleEval.missingLabels.length > 0 && (
                          <p className="text-[12px] text-amber-700 dark:text-amber-300 break-words">
                            누락: {bundleEval.missingLabels.slice(0, 4).join(', ')}
                            {bundleEval.missingLabels.length > 4
                              ? ` 외 ${bundleEval.missingLabels.length - 4}개`
                              : ''}
                          </p>
                        )}
                      </div>
                      <div className={`grid gap-1.5 min-w-0 ${canOneClickBundle ? 'grid-cols-2' : 'grid-cols-1'}`}>
                        {canOneClickBundle && (
                          <button
                            type="button"
                            disabled={installState === 'installed'}
                            onClick={() => void handleInstallRecommendedBundle(item.modelKey)}
                            className={`h-9 px-2.5 rounded-xl text-[12px] font-semibold inline-flex items-center justify-center gap-1 min-w-0 ${
                              installState === 'installed'
                                ? 'border border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                : 'kora-btn-primary'
                            }`}
                          >
                            {installState === 'installed' ? (
                              <>
                                <Check className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">설치됨</span>
                              </>
                            ) : (
                              <>
                                <Download className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">
                                  {installState === 'partial'
                                    ? `누락 ${missingCount}개 받기`
                                    : `필수 번들 ${missingCount}개 받기`}
                                </span>
                              </>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setHfQuery(item.searchQuery);
                            void runHuggingFaceSearch('video', item.searchQuery, hfSort);
                          }}
                          className="kora-btn-glass h-9 w-full px-2.5 rounded-xl text-[12px] font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1 min-w-0"
                        >
                          <Search className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                          <span className="truncate">저장소 찾기</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* HuggingFace Repo Search Results */}
          <div className="space-y-2.5">
            {hfSearching && hfRepos.length === 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <SkeletonTile lines={2} />
                <SkeletonTile lines={2} />
                <SkeletonTile lines={2} />
                <SkeletonTile lines={2} />
              </div>
            )}

            {hfRepos.map((repo, repoIdx) => {
              const isOpen = expandedRepo === repo.repoId;
              const isDetailOpen = Boolean(expandedHfDetailRepo[repo.repoId]);
              const hfDetail = hfDetailsByRepo[repo.repoId];
              const isLoadingDetail = Boolean(loadingHfDetailRepo[repo.repoId]);
              const hfDetailErr = hfDetailErrorByRepo[repo.repoId];
              const files = hfFilesByRepo[`${repo.repoId}::${hfFilter}`] || [];
              const videoTaskBadges =
                repo.videoTaskBadges && repo.videoTaskBadges.length > 0
                  ? repo.videoTaskBadges
                  : inferVideoTaskBadges(repo);
              const isGgufRepo = hasGgufHint(repo);
              return (
                <div
                  key={repo.repoId}
                  style={{ '--rona-stagger-idx': repoIdx } as React.CSSProperties}
                  className="rona-stagger-item kora-surface rounded-2xl overflow-hidden"
                >
                  <div className="w-full p-3.5 flex items-center justify-between gap-2 hover:bg-white/25 dark:hover:bg-white/[0.04]">
                    <button
                      type="button"
                      onClick={() => void handleExpandHfRepo(repo)}
                      className="min-w-0 flex-1 text-left space-y-1"
                    >
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <p className="text-xs sm:text-[13px] font-bold font-mono text-slate-900 dark:text-white truncate max-w-full">
                          {repo.repoId}
                        </p>
                        {Boolean(repo.gated) && (
                          <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[12px] font-semibold inline-flex items-center gap-0.5">
                            <Lock className="w-2.5 h-2.5" />
                            Gated
                          </span>
                        )}
                        {videoTaskBadges.map((task) => (
                          <span
                            key={task}
                            className="px-1.5 py-0.5 rounded-md bg-violet-500/15 text-violet-700 dark:text-violet-300 text-[12px] font-semibold"
                          >
                            {task}
                          </span>
                        ))}
                        {isGgufRepo && (
                          <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[12px] font-semibold">
                            GGUF
                          </span>
                        )}
                        {repo.pipelineTag && (
                          <span className="px-1.5 py-0.5 rounded-md bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-[12px] font-mono">
                            {repo.pipelineTag}
                          </span>
                        )}
                      </div>
                      <p className="text-[12px] text-slate-500 dark:text-slate-400 break-words">
                        다운로드 {repo.downloads.toLocaleString()} · 좋아요{' '}
                        {repo.likes.toLocaleString()}
                        {typeof repo.fileCount === 'number' && repo.fileCount > 0
                          ? ` · 파일 ${repo.fileCount}개`
                          : ''}
                        {typeof repo.approxSizeBytes === 'number' && repo.approxSizeBytes > 0
                          ? ` · ${formatHubBytesLabel(repo.approxSizeBytes)}`
                          : ''}
                        {repo.lastModified ? ` · ${repo.lastModified}` : ''}
                      </p>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleToggleHfDetail(repo)}
                        className={`h-8 px-2.5 rounded-xl text-[12px] font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                          isDetailOpen
                            ? 'kora-btn-primary'
                            : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                        }`}
                        aria-expanded={isDetailOpen}
                      >
                        <FileText className="w-3 h-3 shrink-0" />
                        <span>상세</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleExpandHfRepo(repo)}
                        className={`h-8 px-2.5 rounded-xl text-[12px] font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                          isOpen
                            ? 'kora-btn-primary'
                            : 'kora-btn-glass text-[var(--kora-accent-text)]'
                        }`}
                        aria-expanded={isOpen}
                      >
                        <span>{isOpen ? '접기' : '파일'}</span>
                      </button>
                    </div>
                  </div>

                  {isDetailOpen && (
                    <div className="border-t border-slate-200/70 dark:border-white/[0.08] p-3.5 space-y-2.5 bg-slate-50/85 dark:bg-black/25">
                      {isLoadingDetail ? (
                        <div role="status" aria-label="모델 문서 불러오는 중" className="space-y-2.5 py-1">
                          <div className="flex flex-wrap gap-1.5">
                            <div className="kora-skeleton h-5 w-20 rounded-md" />
                            <div className="kora-skeleton h-5 w-28 rounded-md" />
                            <div className="kora-skeleton h-5 w-16 rounded-md" />
                          </div>
                          <div className="space-y-1.5">
                            <div className="kora-skeleton h-3.5 w-full rounded-md" />
                            <div className="kora-skeleton h-3.5 w-11/12 rounded-md" />
                            <div className="kora-skeleton h-3.5 w-3/4 rounded-md" />
                          </div>
                        </div>
                      ) : hfDetailErr ? (
                        <p className="text-xs text-rose-500">{hfDetailErr}</p>
                      ) : hfDetail ? (
                        <div className="space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1">
                              {hfDetail.license && (
                                <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[12px] font-semibold">
                                  License: {hfDetail.license}
                                </span>
                              )}
                              {hfDetail.baseModels.map((bm) => (
                                <span
                                  key={bm}
                                  className="px-2 py-0.5 rounded-md bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-[12px] font-mono font-semibold"
                                >
                                  Base: {bm}
                                </span>
                              ))}
                              {hfDetail.libraryName && (
                                <span className="px-2 py-0.5 rounded-md bg-slate-500/15 text-slate-600 dark:text-slate-300 text-[12px] font-mono">
                                  {hfDetail.libraryName}
                                </span>
                              )}
                            </div>
                            <a
                              href={hfDetail.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--kora-accent-text)] hover:underline shrink-0"
                            >
                              <ExternalLink className="w-3 h-3" />
                              HuggingFace 원본 페이지 열기
                            </a>
                          </div>

                          {hfDetail.instancePrompt && (
                            <div className="rounded-xl bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] p-2.5 flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <span className="block text-[12px] font-bold text-[var(--kora-accent-text)]">
                                  Instance / Trigger Prompt
                                </span>
                                <span className="text-xs font-mono text-slate-900 dark:text-white break-all">
                                  {hfDetail.instancePrompt}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  handleCopyText(`hf-${repo.repoId}`, hfDetail.instancePrompt!)
                                }
                                className="kora-btn-glass h-7 px-2.5 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1 shrink-0"
                              >
                                <Copy className="w-3 h-3" />
                                {copiedKey === `hf-${repo.repoId}` ? '복사됨' : '복사'}
                              </button>
                            </div>
                          )}

                          {hfDetail.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {hfDetail.tags.map((tg) => (
                                <span
                                  key={tg}
                                  className="px-1.5 py-0.5 rounded-md bg-slate-900/[0.06] dark:bg-white/[0.08] text-[12px] font-mono text-slate-600 dark:text-slate-300"
                                >
                                  {tg}
                                </span>
                              ))}
                            </div>
                          )}

                          {hfDetail.readmeSafeHtml ? (
                            <div
                              className="max-h-72 overflow-y-auto overscroll-contain rounded-xl bg-white/80 dark:bg-black/30 border border-slate-200/70 dark:border-white/[0.08] p-3 text-xs text-slate-700 dark:text-slate-200 leading-relaxed [&_h1]:text-sm [&_h1]:font-bold [&_h1]:mb-1.5 [&_h2]:text-xs [&_h2]:font-bold [&_h2]:mt-2.5 [&_h2]:mb-1 [&_h3]:text-xs [&_h3]:font-semibold [&_h3]:mt-2 [&_h3]:mb-1 [&_p]:mb-1.5 [&_ul]:list-disc [&_ul]:pl-4 [&_ul]:mb-1.5 [&_ol]:list-decimal [&_ol]:pl-4 [&_ol]:mb-1.5 [&_pre]:bg-black/80 [&_pre]:text-slate-100 [&_pre]:p-2 [&_pre]:rounded-lg [&_pre]:overflow-x-auto [&_pre]:text-[12px] [&_code]:font-mono [&_code]:text-[12px] [&_a]:text-[var(--kora-accent-text)] [&_a]:underline break-words"
                              dangerouslySetInnerHTML={{ __html: hfDetail.readmeSafeHtml }}
                            />
                          ) : (
                            <p className="text-[12px] text-slate-500 dark:text-slate-400">
                              이 저장소에는 표시할 README.md 본문이 없습니다.
                            </p>
                          )}
                        </div>
                      ) : null}
                    </div>
                  )}

                  {isOpen && (
                    <div className="border-t border-slate-200/70 dark:border-white/[0.08] p-3 space-y-2 bg-slate-50/70 dark:bg-black/20">
                      {loadingRepoFiles === repo.repoId ? (
                        <SkeletonRowList rows={3} className="py-1" />
                      ) : files.length === 0 ? (
                        <p className="text-xs text-slate-500 py-1">
                          선택한 포맷 필터에 해당하는 모델 파일이 없습니다. [전체] 필터로 전환해 확인해 보세요.
                        </p>
                      ) : (
                        <>
                          {isNeodragonLiteRtRepo(repo.repoId) && (() => {
                            const coreFiles = files.filter((f) => classifyNeodragonFile(f.path)?.isCoreVideo);
                            const ssdFiles = files.filter((f) => classifyNeodragonFile(f.path)?.isSsd1bFirstFrame);
                            if (coreFiles.length === 0) return null;
                            const missingCore = coreFiles.filter((f) => {
                              const base = f.path.split('/').pop() || f.path;
                              return !isFileInstalled(base, f.targetVault, f.targetRole);
                            });
                            const missingSsd = ssdFiles.filter((f) => {
                              const base = f.path.split('/').pop() || f.path;
                              return !isFileInstalled(base, f.targetVault, f.targetRole);
                            });
                            const enqueueBatch = async (targetFiles: HuggingFaceRepoFile[], label: string) => {
                              for (const f of targetFiles) {
                                const baseName = f.path.split('/').pop() || f.path;
                                const sizeMB = Math.max(1, Math.round(f.size / (1024 * 1024)));
                                const sizeLabel = formatHubBytesLabel(f.size);
                                const cat: HubDownloadItem['category'] =
                                  f.targetRole === 'sd_vae'
                                    ? 'vae'
                                    : f.targetRole === 'sd_encoder'
                                      ? 'encoder'
                                      : 'image';
                                await enqueueOrStartHubDownload({
                                  id: `hf-${repo.repoId}-${f.path}`,
                                  name: `${repo.repoId.split('/').pop() || baseName} · ${stripModelFileExtension(baseName)}`,
                                  subtitle: repo.repoId,
                                  source: 'huggingface',
                                  category: cat,
                                  subdir: f.sdCategory || 'checkpoints',
                                  fileName: baseName,
                                  downloadUrl: f.downloadUrl,
                                  sizeLabel,
                                  sizeMB,
                                  baseArch: 'SDXL',
                                  autoSlot: 'llm',
                                  repoId: repo.repoId,
                                  targetRole: f.targetRole,
                                  targetVault: 'sd_vault',
                                  sdCategory: f.sdCategory,
                                  sourceUrl: `https://huggingface.co/${repo.repoId}`,
                                });
                              }
                              setLocalNotice(`${label} ${targetFiles.length}개 파일을 다운로드 대기열에 추가했습니다.`);
                            };
                            return (
                              <div className="rounded-xl border border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] p-2.5 space-y-2 min-w-0">
                                <p className="text-[12px] font-semibold text-slate-800 dark:text-slate-100 break-words">
                                  Neodragon LiteRT 일괄 설치 · 자동 보관함 배치
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 min-w-0">
                                  <button
                                    type="button"
                                    disabled={missingCore.length === 0}
                                    onClick={() => void enqueueBatch(missingCore, 'Neodragon 필수 세트')}
                                    className="kora-btn-primary h-9 px-3 rounded-xl text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 min-w-0 disabled:opacity-60"
                                  >
                                    <Download className="w-3.5 h-3.5 shrink-0" />
                                    <span className="truncate">
                                      {missingCore.length === 0
                                        ? `필수 세트 보유 중 · ${coreFiles.length}개`
                                        : `필수 세트 ${missingCore.length}개 일괄 받기`}
                                    </span>
                                  </button>
                                  {ssdFiles.length > 0 && (
                                    <button
                                      type="button"
                                      disabled={missingSsd.length === 0}
                                      onClick={() => void enqueueBatch(missingSsd, 'T2V 첫 프레임 세트')}
                                      className="kora-btn-glass h-9 px-3 rounded-xl text-[12px] font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1.5 min-w-0 disabled:opacity-60"
                                    >
                                      <Download className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                                      <span className="truncate">
                                        {missingSsd.length === 0
                                          ? `T2V 첫 프레임 보유 중 · ${ssdFiles.length}개`
                                          : `T2V 첫 프레임 ${missingSsd.length}개 받기`}
                                      </span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })()}
                          {files.map((f) => {
                          const baseName = f.path.split('/').pop() || f.path;
                          const sizeMB = Math.max(1, Math.round(f.size / (1024 * 1024)));
                          const sizeLabel = formatHubBytesLabel(f.size);
                          const installed = isFileInstalled(
                            baseName,
                            f.targetVault,
                            f.targetRole
                          );
                          const cat: HubDownloadItem['category'] =
                            f.targetRole === 'sd_upscaler'
                              ? 'upscaler'
                              : f.targetRole === 'sd_lora'
                                ? 'lora'
                                : f.targetRole === 'sd_vae'
                                  ? 'vae'
                                  : f.targetRole === 'sd_checkpoint' ||
                                      f.targetRole === 'sd_dit'
                                    ? 'image'
                                    : f.targetRole === 'mmproj' ||
                                        f.targetRole === 'sd_encoder'
                                      ? 'encoder'
                                      : 'llm';

                          const isDraftCandidateFile =
                            draftModeActive &&
                            f.targetVault !== 'sd_vault' &&
                            f.targetRole !== 'mmproj' &&
                            baseName.toLowerCase().endsWith('.gguf') &&
                            !isImageDiffusionGgufFile(baseName);
                          const matchedInstalledModel = installed
                            ? models.find(
                                (m) =>
                                  m.fileName.toLowerCase() === baseName.toLowerCase() &&
                                  Boolean(m.filePath)
                              )
                            : undefined;
                          const matchedPathNorm = (matchedInstalledModel?.filePath || '')
                            .trim()
                            .toLowerCase();
                          const isSameAsMainModel =
                            Boolean(matchedPathNorm) &&
                            Boolean(activeMainModelPath) &&
                            matchedPathNorm === activeMainModelPath;
                          const isAlreadyLinkedDraft =
                            Boolean(matchedPathNorm) &&
                            matchedPathNorm ===
                              (settings.llamaDraftModelPath || '').trim().toLowerCase();

                          return (
                            <div
                              key={f.path}
                              className="kora-glass-tile flex items-center justify-between gap-2 p-2.5 rounded-xl"
                            >
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <p className="text-xs font-mono text-slate-800 dark:text-slate-100 min-w-0">
                                  <MarqueeText text={f.path} />
                                </p>
                                <div className="flex flex-wrap items-center gap-1.5 text-[12px] font-mono text-slate-500">
                                  <span>{sizeLabel}</span>
                                  <span>·</span>
                                  <span
                                    className={`px-1.5 py-0.2 rounded text-[12px] font-sans font-semibold ${
                                      f.targetVault === 'sd_vault'
                                        ? 'bg-violet-500/15 text-violet-600 dark:text-violet-300'
                                        : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                    }`}
                                  >
                                    {f.roleBadge}
                                  </span>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {isDraftCandidateFile &&
                                  matchedInstalledModel?.filePath &&
                                  !isSameAsMainModel && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onUpdateSettings({
                                          llamaDraftModelPath: matchedInstalledModel.filePath,
                                        });
                                        setLocalNotice(
                                          `RONA 드래프트 모델(-md) 연결됨: ${matchedInstalledModel.fileName}`
                                        );
                                      }}
                                      className={`min-h-[34px] px-2.5 rounded-xl text-[12px] font-semibold whitespace-nowrap ${
                                        isAlreadyLinkedDraft
                                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40'
                                          : 'kora-btn-primary'
                                      }`}
                                    >
                                      {isAlreadyLinkedDraft ? '드래프트 연결됨' : '드래프트 연결'}
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    void (async () => {
                                      await enqueueOrStartHubDownload({
                                        id: `hf-${repo.repoId}-${f.path}`,
                                        name:
                                          f.targetVault === 'sd_vault'
                                            ? `${repo.repoId.split('/').pop() || baseName} · ${stripModelFileExtension(baseName)}`
                                            : baseName,
                                        subtitle: repo.repoId,
                                        source: 'huggingface',
                                        category: cat,
                                        subdir:
                                          f.targetVault === 'sd_vault'
                                            ? f.sdCategory || 'checkpoints'
                                            : 'llm_models',
                                        fileName: baseName,
                                        downloadUrl: f.downloadUrl,
                                        sizeLabel,
                                        sizeMB,
                                        baseArch: f.targetVault === 'sd_vault' ? 'SDXL' : 'LLM',
                                        autoSlot:
                                          f.targetRole === 'mmproj'
                                            ? 'mmproj'
                                            : isDraftCandidateFile
                                              ? 'draft'
                                              : 'llm',
                                        repoId: repo.repoId,
                                        targetRole: f.targetRole,
                                        targetVault:
                                          isDraftCandidateFile ? 'llm_vault' : f.targetVault,
                                        sdCategory: f.sdCategory,
                                        baseModel: inferLoraBaseModelFromHints({
                                          baseModels: hfDetail?.baseModels,
                                          tags: repo.tags,
                                          repoId: repo.repoId,
                                          fileName: baseName,
                                        }),
                                        sourceUrl: `https://huggingface.co/${repo.repoId}`,
                                        ...(hfDetail?.instancePrompt
                                          ? { trainedWords: [hfDetail.instancePrompt] }
                                          : {}),
                                      });
                                      if (f.targetVault === 'sd_vault' && !isDraftCandidateFile) {
                                        const { bundle, companionItems, reusedSharedLabels } =
                                          buildMissingCompanionItemsForRepoFile(
                                            repo.repoId,
                                            f.path,
                                            sdVaultFiles,
                                            sdStudio.models
                                          );
                                        if (bundle && companionItems.length > 0) {
                                          for (const comp of companionItems) {
                                            await enqueueOrStartHubDownload(comp);
                                          }
                                          const reusedHint =
                                            reusedSharedLabels.length > 0
                                              ? ` · 공용 ${reusedSharedLabels.length}개 재사용`
                                              : '';
                                          setLocalNotice(
                                            `${bundle.title} 필수 짝꿍 구성품 ${companionItems.length}개를 함께 대기열에 추가했습니다.${reusedHint}`
                                          );
                                        }
                                      }
                                    })();
                                  }}
                                  className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1 ${
                                    installed
                                      ? 'border border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                      : 'kora-btn-primary'
                                  }`}
                                >
                                  {installed ? (
                                    <>
                                      <Check className="w-3.5 h-3.5" />
                                      보유 중
                                    </>
                                  ) : (
                                    <>
                                      <Download className="w-3.5 h-3.5" />
                                      {activeDownloading ? '큐 추가' : '받기'}
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {hfRepos.length > 0 && (
              <div ref={hfLoadMoreRef} className="pt-2 flex justify-center">
                {hfHasMore ? (
                  <button
                    type="button"
                    disabled={hfLoadingMore}
                    onClick={() => void loadMoreHuggingFace()}
                    className="kora-btn-glass kora-press min-h-[40px] px-5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${hfLoadingMore ? 'animate-spin' : ''}`} />
                    <span>{hfLoadingMore ? '불러오는 중...' : '더 불러오기'}</span>
                  </button>
                ) : (
                  <span className="text-[12px] text-slate-400 dark:text-slate-500 py-1">
                    목록 끝입니다
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: CIVITAI                                                        */}
      {/* ===================================================================== */}
      {primaryTab === 'civitai' && (
        <div className="space-y-3.5">
          <div className="kora-surface rounded-2xl p-3.5 space-y-3">
            {/* Search Row + NSFW Toggle */}
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={civitaiQuery}
                onChange={(e) => setCivitaiQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter') void runCivitaiSearch();
                }}
                placeholder="Civitai 모델 검색 (예: illustrious, noobai, anime style, flux, detailer)..."
                aria-label="Civitai 모델 검색"
                className="kora-input flex-1 min-w-0 h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
              />
              <button
                type="button"
                disabled={civitaiSearching}
                onClick={() => void runCivitaiSearch()}
                className="kora-btn-primary h-10 px-3.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Search className={`w-3.5 h-3.5 shrink-0 ${civitaiSearching ? 'animate-spin' : ''}`} />
                검색
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = !civitaiNsfw;
                  setCivitaiNsfw(next);
                  saveModelHubPrefs({ civitaiNsfw: next });
                  void runCivitaiSearch({ nsfw: next });
                }}
                className={`h-10 px-2.5 rounded-xl text-xs font-semibold border inline-flex items-center justify-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                  civitaiNsfw
                    ? 'bg-rose-500/18 border-rose-500/55 text-rose-600 dark:text-rose-300'
                    : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                }`}
                aria-pressed={civitaiNsfw}
              >
                <EyeOff className="w-3.5 h-3.5" />
                NSFW 표시 {civitaiNsfw ? 'ON' : 'OFF'}
              </button>
            </div>

            {/* Compact 2x2 Filter Dropdown Grid */}
            <div className="grid grid-cols-2 gap-2">
              {/* 1. Type Dropdown */}
              <div className="space-y-1 min-w-0">
                <label
                  htmlFor="civitai-type-select"
                  className="block text-[12px] font-semibold text-slate-500 dark:text-slate-400 px-0.5"
                >
                  타입
                </label>
                <select
                  id="civitai-type-select"
                  value={civitaiType}
                  onChange={(e) => {
                    const nextType = e.target.value as CivitaiModelTypeFilter;
                    setCivitaiType(nextType);
                    saveModelHubPrefs({ civitaiType: nextType });
                    void runCivitaiSearch({ type: nextType });
                  }}
                  className="kora-input w-full h-9 px-2.5 rounded-xl text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none"
                >
                  {CIVITAI_MODEL_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* 2. Searchable Base Model Combobox */}
              <div className="space-y-1 min-w-0">
                <label
                  htmlFor="civitai-base-combobox"
                  className="block text-[12px] font-semibold text-slate-500 dark:text-slate-400 px-0.5"
                >
                  베이스 모델
                </label>
                <div ref={baseComboAnchorRef} className="relative">
                  <input
                    id="civitai-base-combobox"
                    ref={baseComboInputRef}
                    type="text"
                    role="combobox"
                    aria-expanded={baseComboOpen}
                    aria-autocomplete="list"
                    aria-label="베이스 모델 검색"
                    value={
                      baseComboOpen
                        ? baseSearchText
                        : civitaiBase === 'all'
                          ? ''
                          : civitaiBase
                    }
                    placeholder={
                      baseComboOpen && civitaiBase !== 'all'
                        ? civitaiBase
                        : '전체 베이스 모델'
                    }
                    onFocus={() => {
                      setBaseSearchText('');
                      setBaseComboOpen(true);
                    }}
                    onChange={(e) => {
                      if (!baseComboOpen) setBaseComboOpen(true);
                      setBaseSearchText(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (e.key === 'Escape') {
                        closeBaseCombo();
                        baseComboInputRef.current?.blur();
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        const firstMatch = filteredBaseGroups[0]?.models[0];
                        if (baseSearchText.trim() && firstMatch) {
                          selectCivitaiBaseModel(firstMatch);
                        } else if (!baseSearchText.trim() && showAllBaseOption) {
                          selectCivitaiBaseModel('all');
                        }
                      }
                    }}
                    className="kora-input w-full h-9 pl-2.5 pr-12 rounded-xl text-xs font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none truncate"
                  />
                  <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                    {(civitaiBase !== 'all' || baseSearchText.length > 0) && (
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setBaseSearchText('');
                          setBaseComboOpen(false);
                          if (civitaiBase !== 'all') {
                            setCivitaiBase('all');
                            saveModelHubPrefs({ civitaiBase: 'all' });
                            void runCivitaiSearch({ baseModel: 'all' });
                          }
                        }}
                        aria-label="베이스 모델 전체로 초기화"
                        className="h-6 w-6 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        if (baseComboOpen) {
                          closeBaseCombo();
                        } else {
                          setBaseSearchText('');
                          setBaseComboOpen(true);
                          baseComboInputRef.current?.focus();
                        }
                      }}
                      aria-label="베이스 모델 목록 열기"
                      className="h-6 w-6 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white"
                    >
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${
                          baseComboOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </div>

              {/* 3. Sort Dropdown */}
              <div className="space-y-1 min-w-0">
                <label
                  htmlFor="civitai-sort-select"
                  className="block text-[12px] font-semibold text-slate-500 dark:text-slate-400 px-0.5"
                >
                  정렬
                </label>
                <select
                  id="civitai-sort-select"
                  value={civitaiSort}
                  onChange={(e) => {
                    const nextSort = e.target.value as CivitaiSortOption;
                    setCivitaiSort(nextSort);
                    saveModelHubPrefs({ civitaiSort: nextSort });
                    void runCivitaiSearch({ sort: nextSort });
                  }}
                  className="kora-input w-full h-9 px-2.5 rounded-xl text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none"
                >
                  {CIVITAI_SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* 4. Period Dropdown */}
              <div className="space-y-1 min-w-0">
                <label
                  htmlFor="civitai-period-select"
                  className="block text-[12px] font-semibold text-slate-500 dark:text-slate-400 px-0.5"
                >
                  기간
                </label>
                <select
                  id="civitai-period-select"
                  value={civitaiPeriod}
                  onChange={(e) => {
                    const nextPeriod = e.target.value as CivitaiPeriodOption;
                    setCivitaiPeriod(nextPeriod);
                    saveModelHubPrefs({ civitaiPeriod: nextPeriod });
                    void runCivitaiSearch({ period: nextPeriod });
                  }}
                  className="kora-input w-full h-9 px-2.5 rounded-xl text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none"
                >
                  {CIVITAI_PERIOD_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* LoRA Sub-Category Tag Chips */}
            {isCivitaiLoraType(civitaiType) && (
              <div className="space-y-1.5 pt-1 border-t border-slate-200/70 dark:border-white/[0.06]">
                <span className="block text-[12px] font-semibold text-slate-500 dark:text-slate-400 px-0.5">
                  LoRA 세부 카테고리
                </span>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                  {CIVITAI_LORA_TAG_OPTIONS.map((opt) => {
                    const active = civitaiTag === opt.value;
                    return (
                      <button
                        key={opt.value || 'all'}
                        type="button"
                        onClick={() => {
                          setCivitaiTag(opt.value);
                          saveModelHubPrefs({ civitaiTag: opt.value });
                          void runCivitaiSearch({ tag: opt.value });
                        }}
                        className={`h-8 w-full px-2 rounded-lg text-[12px] font-semibold border flex items-center justify-center whitespace-nowrap min-w-0 transition-colors ${
                          active
                            ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                            : 'border-slate-200/80 dark:border-white/[0.1] bg-white/60 dark:bg-white/[0.04] text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-white/20'
                        }`}
                      >
                        <span className="truncate">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Checkpoint Type Chips */}
            {civitaiType === 'Checkpoint' && (
              <div className="space-y-1.5 pt-1 border-t border-slate-200/70 dark:border-white/[0.06]">
                <span className="block text-[12px] font-semibold text-slate-500 dark:text-slate-400 px-0.5">
                  Checkpoint 유형
                </span>
                <div className="grid grid-cols-4 gap-1.5">
                  {CIVITAI_CHECKPOINT_TYPE_OPTIONS.map((opt) => {
                    const active = civitaiCheckpointType === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                          setCivitaiCheckpointType(opt.value);
                          saveModelHubPrefs({ civitaiCheckpointType: opt.value });
                          void runCivitaiSearch({ checkpointType: opt.value });
                        }}
                        className={`h-8 w-full px-2 rounded-lg text-[12px] font-semibold border flex items-center justify-center whitespace-nowrap min-w-0 transition-colors ${
                          active
                            ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                            : 'border-slate-200/80 dark:border-white/[0.1] bg-white/60 dark:bg-white/[0.04] text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-white/20'
                        }`}
                      >
                        <span className="truncate">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {baseComboOpen &&
            baseComboRect &&
            typeof document !== 'undefined' &&
            createPortal(
              <div
                ref={baseComboMenuRef}
                role="listbox"
                aria-label="Civitai 베이스 모델 목록"
                style={{
                  position: 'fixed',
                  top: `${baseComboRect.top}px`,
                  left: `${baseComboRect.left}px`,
                  width: `${baseComboRect.width}px`,
                  maxHeight: `${baseComboRect.maxHeight}px`,
                }}
                className="z-[80] rounded-xl border border-slate-200 dark:border-white/[0.14] bg-white dark:bg-[#161A24] shadow-2xl overflow-y-auto overscroll-contain py-1"
              >
                {showAllBaseOption && (
                  <button
                    type="button"
                    role="option"
                    aria-selected={civitaiBase === 'all'}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => selectCivitaiBaseModel('all')}
                    className={`w-full px-3 py-2 text-left text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${
                      civitaiBase === 'all'
                        ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                        : 'text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <span>전체 베이스 모델</span>
                    {civitaiBase === 'all' && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                )}

                {filteredBaseGroups.length === 0 && !showAllBaseOption ? (
                  <p className="px-3 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                    일치하는 베이스 모델이 없습니다.
                  </p>
                ) : (
                  filteredBaseGroups.map((grp) => (
                    <div key={grp.group} className="mt-0.5 first:mt-0">
                      <div className="px-3 py-1.5 text-[12px] font-medium text-[var(--kora-text-muted)] bg-[var(--kora-surface-2)] sticky top-0 z-10">
                        {grp.group}
                      </div>
                      {grp.models.map((bm) => {
                        const isSelected = civitaiBase === bm;
                        return (
                          <button
                            key={bm}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => selectCivitaiBaseModel(bm)}
                            className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                              isSelected
                                ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] font-semibold'
                                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                            }`}
                          >
                            <span className="truncate">{bm}</span>
                            {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>,
              document.body
            )}

          {/* Civitai Model Cards Grid */}
          {civitaiSearching && civitaiItems.length === 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <SkeletonTile lines={3} />
              <SkeletonTile lines={3} />
              <SkeletonTile lines={3} />
              <SkeletonTile lines={3} />
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-start">
              {civitaiItems.map((item) => {
                const selectedVerId =
                  selectedVersionByModel[item.id] ?? item.versions[0]?.id;
                const activeVer =
                  item.versions.find((v) => v.id === selectedVerId) || item.versions[0];
                const poster = activeVer?.thumbnailUrl || item.thumbnailUrl;
                const isDetailOpen = Boolean(expandedCivitaiIds[item.id]);
                const detail = civitaiDetailsById[item.id];
                const isLoadingDetail = Boolean(loadingCivitaiDetailId[item.id]);
                const detailErr = civitaiDetailErrorById[item.id];
                const activeVerDetail = activeVer?.id
                  ? detail?.versionsById[activeVer.id]
                  : undefined;
                const displayTriggers =
                  activeVerDetail?.trainedWords && activeVerDetail.trainedWords.length > 0
                    ? activeVerDetail.trainedWords
                    : activeVer?.trainedWords || [];
                const activeVerNotesHtml =
                  activeVerDetail?.descriptionHtml ||
                  (activeVer?.description ? sanitizeModelHubHtml(activeVer.description) : '');
                const civitaiPageUrl = activeVer?.id
                  ? `https://civitai.com/models/${item.id}?modelVersionId=${activeVer.id}`
                  : `https://civitai.com/models/${item.id}`;

                return (
                  <div
                    key={item.id}
                    className="rona-stagger-item kora-surface rounded-2xl overflow-hidden flex flex-col justify-between border border-slate-200/70 dark:border-white/[0.08]"
                  >
                    <div>
                      {/* Natural Aspect Ratio Preview Image (full width, no fixed-height letterbox; tap for full preview) */}
                      <div className="relative w-full overflow-hidden group">
                        {poster ? (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewImage({
                                url: poster,
                                title: item.name,
                                subtitle: activeVer?.name || item.baseModel || undefined,
                              })
                            }
                            className="relative z-10 w-full block cursor-zoom-in focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kora-accent)]"
                            aria-label={`${item.name} 원본 이미지 미리보기`}
                            title="탭하여 원본 전체 보기"
                          >
                            <BlurUpImage
                              src={poster}
                              alt={item.name}
                              loading="lazy"
                              containerClassName="w-full"
                              className="w-full h-auto block group-hover:opacity-95"
                            />
                          </button>
                        ) : (
                          <div className="w-full h-44 bg-black/[0.04] dark:bg-white/[0.04] flex items-center justify-center text-[var(--kora-text-muted)]">
                            <ImageIcon className="w-9 h-9" />
                          </div>
                        )}

                        <div className="absolute top-2.5 left-2.5 right-2.5 z-20 flex items-start justify-between gap-2 pointer-events-none">
                          <div className="flex flex-wrap items-center gap-1 min-w-0">
                            <span className="px-2 py-0.5 rounded-md bg-black/70 backdrop-blur-sm border border-white/15 text-[12px] font-bold text-white">
                              {item.type}
                            </span>
                            {(activeVer?.baseModel || item.baseModel) && (
                              <span className="px-2 py-0.5 rounded-md bg-[var(--kora-accent)] text-[12px] font-bold text-[var(--kora-accent-ink)] truncate max-w-[150px]">
                                {activeVer?.baseModel || item.baseModel}
                              </span>
                            )}
                          </div>
                          {poster && (
                            <span className="w-7 h-7 rounded-lg bg-black/60 backdrop-blur-sm border border-white/15 text-white/90 inline-flex items-center justify-center shrink-0">
                              <Maximize2 className="w-3.5 h-3.5" />
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Card Title & Details Toggle Bar */}
                      <div className="px-3 pt-3 pb-2 flex items-start justify-between gap-2 border-t border-slate-200/70 dark:border-white/[0.08]">
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-snug truncate">
                            {item.name}
                          </h3>
                          <p className="text-[12px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                            @{item.creator} · 다운로드 {item.downloads.toLocaleString()} · 좋아요{' '}
                            {item.likes.toLocaleString()}
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-expanded={isDetailOpen}
                          onClick={() => void handleToggleCivitaiDetails(item)}
                          className={`min-h-[34px] px-2.5 rounded-xl border text-[12px] font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                            isDetailOpen
                              ? 'bg-[var(--kora-accent)] border-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <span>상세정보</span>
                          {isDetailOpen ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>

                      {/* Official Model Page Details Accordion */}
                      {isDetailOpen && (
                        <div className="border-t border-slate-200/70 dark:border-white/[0.08] bg-slate-50/90 dark:bg-[#0D1119] p-3 space-y-2.5">
                          {isLoadingDetail ? (
                            <div role="status" aria-label="Civitai 상세 정보 불러오는 중" className="space-y-2.5 py-1">
                              <div className="flex flex-wrap gap-1.5">
                                <div className="kora-skeleton h-6 w-20 rounded-lg" />
                                <div className="kora-skeleton h-6 w-24 rounded-lg" />
                                <div className="kora-skeleton h-6 w-16 rounded-lg" />
                              </div>
                              <div className="space-y-1.5">
                                <div className="kora-skeleton h-3.5 w-full rounded-md" />
                                <div className="kora-skeleton h-3.5 w-5/6 rounded-md" />
                                <div className="kora-skeleton h-3.5 w-2/3 rounded-md" />
                              </div>
                            </div>
                          ) : detailErr ? (
                            <p className="text-xs text-rose-500">{detailErr}</p>
                          ) : (
                            <>
                              {/* Official Trigger Words */}
                              {displayTriggers.length > 0 && (
                                <div className="rounded-xl bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] p-2.5 space-y-1.5">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[12px] font-bold text-[var(--kora-accent-text)]">
                                      트리거워드 {displayTriggers.length}개
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleCopyText(
                                          `civ-${item.id}-${activeVer?.id || 0}`,
                                          displayTriggers.join(', ')
                                        )
                                      }
                                      className="kora-btn-glass h-6 px-2 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1"
                                    >
                                      <Copy className="w-3 h-3" />
                                      {copiedKey === `civ-${item.id}-${activeVer?.id || 0}`
                                        ? '복사됨'
                                        : '전체 복사'}
                                    </button>
                                  </div>
                                  <div className="flex flex-wrap gap-1">
                                    {displayTriggers.map((tw) => (
                                      <button
                                        key={tw}
                                        type="button"
                                        onClick={() =>
                                          handleCopyText(`civ-tw-${item.id}-${tw}`, tw)
                                        }
                                        className="px-2 py-0.5 rounded-lg bg-white/80 dark:bg-white/[0.08] border border-[var(--kora-accent-border)] text-[12px] font-mono text-slate-800 dark:text-slate-100 hover:border-[var(--kora-accent)]"
                                        title="탭하여 복사"
                                      >
                                        {copiedKey === `civ-tw-${item.id}-${tw}` ? '✓ ' : ''}
                                        {tw}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {/* Selected Version Notes */}
                              {activeVerNotesHtml && (
                                <div className="space-y-1">
                                  <span className="block text-[12px] font-bold text-slate-600 dark:text-slate-300">
                                    버전 노트 ({activeVer?.name || '선택 버전'})
                                  </span>
                                  <div
                                    className="max-h-40 overflow-y-auto overscroll-contain rounded-xl bg-white/80 dark:bg-black/30 border border-slate-200/70 dark:border-white/[0.08] p-2.5 text-[12px] text-slate-700 dark:text-slate-200 leading-relaxed [&_p]:mb-1.5 [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4 [&_a]:text-[var(--kora-accent-text)] [&_a]:underline [&_code]:font-mono break-words"
                                    dangerouslySetInnerHTML={{ __html: activeVerNotesHtml }}
                                  />
                                </div>
                              )}

                              {/* Creator Official Model Description */}
                              {detail?.descriptionHtml ? (
                                <div className="space-y-1">
                                  <span className="block text-[12px] font-bold text-slate-600 dark:text-slate-300">
                                    제작자 모델 설명 · 권장 설정
                                  </span>
                                  <div
                                    className="max-h-60 overflow-y-auto overscroll-contain rounded-xl bg-white/80 dark:bg-black/30 border border-slate-200/70 dark:border-white/[0.08] p-2.5 text-[12px] text-slate-700 dark:text-slate-200 leading-relaxed [&_h1]:text-xs [&_h1]:font-bold [&_h1]:mb-1 [&_h2]:text-xs [&_h2]:font-bold [&_h2]:mt-2 [&_h2]:mb-1 [&_h3]:text-xs [&_h3]:font-semibold [&_p]:mb-1.5 [&_ul]:list-disc [&_ul]:pl-4 [&_ul]:mb-1.5 [&_ol]:list-decimal [&_ol]:pl-4 [&_ol]:mb-1.5 [&_a]:text-[var(--kora-accent-text)] [&_a]:underline [&_code]:font-mono break-words"
                                    dangerouslySetInnerHTML={{ __html: detail.descriptionHtml }}
                                  />
                                </div>
                              ) : (
                                !activeVerNotesHtml && (
                                  <p className="text-[12px] text-slate-500 dark:text-slate-400">
                                    제작자가 등록한 모델 설명이 없습니다.
                                  </p>
                                )
                              )}

                              {/* Aux Meta & Original Civitai Page Link */}
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                                <div className="flex flex-wrap items-center gap-1">
                                  <span className="px-1.5 py-0.5 rounded-md bg-slate-900/[0.06] dark:bg-white/[0.08] text-[12px] text-slate-600 dark:text-slate-300">
                                    @{detail?.creator || item.creator}
                                  </span>
                                  {(activeVer?.baseModel || item.baseModel) && (
                                    <span className="px-1.5 py-0.5 rounded-md bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-[12px] font-mono">
                                      {activeVer?.baseModel || item.baseModel}
                                    </span>
                                  )}
                                  {(detail?.tags || item.tags).slice(0, 6).map((tg) => (
                                    <span
                                      key={tg}
                                      className="px-1.5 py-0.5 rounded-md bg-slate-900/[0.05] dark:bg-white/[0.06] text-[12px] text-slate-500 dark:text-slate-400"
                                    >
                                      #{tg}
                                    </span>
                                  ))}
                                </div>
                                <a
                                  href={civitaiPageUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--kora-accent-text)] hover:underline shrink-0"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  Civitai 원본 페이지 열기
                                </a>
                              </div>
                            </>
                          )}
                        </div>
                      )}

                      {/* Version Pills */}
                      <div className="p-3 space-y-2.5">
                        {item.versions.length > 1 && (
                          <div className="rona-scroll-fade-x flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
                            {item.versions.map((ver) => {
                              const isVerActive = ver.id === activeVer?.id;
                              return (
                                <button
                                  key={ver.id}
                                  type="button"
                                  onClick={() => handleSelectCivitaiVersion(item.id, ver.id)}
                                  className={`px-2.5 py-1 rounded-lg text-[12px] font-semibold whitespace-nowrap transition-colors ${
                                    isVerActive
                                      ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                                      : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  {ver.name}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {/* Files in Selected Version */}
                        <div className="space-y-1.5">
                          {(activeVer?.files || []).map((file) => {
                            const installed = isFileInstalled(
                              file.name,
                              'sd_vault',
                              file.downloadItem.targetRole
                            );
                            const enrichedDownloadItem: HubDownloadItem = {
                              ...file.downloadItem,
                              trainedWords:
                                displayTriggers.length > 0
                                  ? displayTriggers
                                  : file.downloadItem.trainedWords,
                              recommendedStrength:
                                activeVerDetail?.recommendedStrength ??
                                file.downloadItem.recommendedStrength,
                              modelDescriptionSummary:
                                activeVerDetail?.descriptionPlain?.slice(0, 280) ||
                                detail?.descriptionPlain?.slice(0, 280) ||
                                file.downloadItem.modelDescriptionSummary,
                              sourceUrl: file.downloadItem.sourceUrl || civitaiPageUrl,
                            };
                            const civitaiRuntimeBadge = resolveCivitaiFileRuntimeBadge({
                              fileName: file.name,
                              fp: file.fp,
                              runtimeTag: file.downloadItem.runtimeTag,
                              isNative,
                              targetRole: file.downloadItem.targetRole,
                            });
                            return (
                              <div
                                key={`${activeVer.id}-${file.id}`}
                                className="kora-glass-tile rounded-xl p-2.5 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <p className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 min-w-0 w-full">
                                      <MarqueeText text={file.name} />
                                    </p>
                                  </div>
                                  <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                    {file.sizeLabel}
                                    {file.fp ? ` · ${file.fp}` : ''}
                                    {file.format ? ` · ${file.format}` : ''}
                                    {civitaiRuntimeBadge ? (
                                      <>
                                        {' · '}
                                        <span
                                          className={
                                            civitaiRuntimeBadge === 'Q8_0 자동 변환'
                                              ? 'text-emerald-700 dark:text-emerald-300 font-sans font-semibold'
                                              : 'text-violet-600 dark:text-violet-300 font-sans font-semibold'
                                          }
                                        >
                                          {civitaiRuntimeBadge}
                                        </span>
                                      </>
                                    ) : null}
                                  </p>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => {
                                    void enqueueOrStartHubDownload(enrichedDownloadItem);
                                  }}
                                  className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1 ${
                                    installed
                                      ? 'border border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                      : 'kora-btn-primary'
                                  }`}
                                >
                                  {installed ? (
                                    <>
                                      <Check className="w-3.5 h-3.5" />
                                      보유 중
                                    </>
                                  ) : (
                                    <>
                                      <Download className="w-3.5 h-3.5" />
                                      {activeDownloading ? '큐 추가' : '받기'}
                                    </>
                                  )}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {civitaiItems.length > 0 && (
            <div ref={civitaiLoadMoreRef} className="pt-2 flex justify-center">
              {civitaiHasMore ? (
                <button
                  type="button"
                  disabled={civitaiLoadingMore}
                  onClick={() => void loadMoreCivitai()}
                  className="kora-btn-glass kora-press min-h-[40px] px-5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${civitaiLoadingMore ? 'animate-spin' : ''}`} />
                  <span>{civitaiLoadingMore ? '불러오는 중...' : '더 불러오기'}</span>
                </button>
              ) : (
                <span className="text-[12px] text-slate-400 dark:text-slate-500 py-1">
                  목록 끝입니다
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: UNIFIED MODEL MANAGEMENT                                       */}
      {/* ===================================================================== */}
      {primaryTab === 'manage' && (
        <ModelHubManageTab
          settings={settings}
          models={models}
          onAddModel={onAddModel}
          onUpdateModel={onUpdateModel}
          onDeleteModel={onDeleteModel}
          onUpdateSettings={onUpdateSettings}
          initialCategory={manageInitialCategory}
          onOpenChat={onOpenChat}
          onOpenSdStudio={onOpenSdStudio}
        />
      )}

      {/* Shared Token Management Modal (linked 1:1 with Settings Token Store) */}
      {tokenModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="모델 허브 인증 토큰 설정"
          onClick={() => setTokenModalOpen(false)}
        >
          <div
            className="kora-glass-modal w-full sm:max-w-lg max-h-[88vh] rounded-t-[24px] sm:rounded-[24px] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <KeyRound className="w-4 h-4 text-amber-500 shrink-0" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  모델 허브 토큰 · 미러 설정
                </h2>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTokenModalOpen(false)}
                  className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-500"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-4 pb-[max(1.25rem,var(--safe-bottom))]">
              <ModelHubTokenCard
                settings={settings}
                onUpdateSettings={onUpdateSettings}
                compact
              />
            </div>
          </div>
        </div>
      )}

      <dialog
        ref={previewDialogRef}
        aria-label={previewImage ? `${previewImage.title} 원본 미리보기` : '원본 이미지 미리보기'}
        onClose={closePreviewImage}
        onPointerDown={(e) => {
          previewBackdropPressedRef.current = e.target === e.currentTarget;
        }}
        onPointerUp={(e) => {
          if (previewBackdropPressedRef.current && e.target === e.currentTarget) {
            closePreviewImage();
          }
          previewBackdropPressedRef.current = false;
        }}
        className="m-auto max-w-[95vw] max-h-[92dvh] w-fit rounded-2xl border border-white/15 bg-[#0B0E16]/95 p-0 text-white shadow-2xl overflow-hidden backdrop:bg-black/80 backdrop:backdrop-blur-sm"
      >
        {previewImage && (
          <div className="flex flex-col max-h-[92dvh]">
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10 shrink-0">
              <div className="min-w-0">
                <p className="text-sm font-bold text-white truncate">{previewImage.title}</p>
                {previewImage.subtitle && (
                  <p className="text-[12px] text-slate-300 truncate">{previewImage.subtitle}</p>
                )}
              </div>
              <button
                type="button"
                autoFocus
                onClick={closePreviewImage}
                className="min-h-[38px] min-w-[38px] rounded-xl bg-white/10 hover:bg-white/20 text-white inline-flex items-center justify-center shrink-0"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 flex items-center justify-center p-3 bg-black/50">
              <img
                src={previewImage.url}
                alt={previewImage.title}
                className="max-w-[90vw] max-h-[78dvh] w-auto h-auto object-contain rounded-lg"
              />
            </div>
          </div>
        )}
      </dialog>
    </div>
  );

  if (!fullScreen) {
    return content;
  }

  return (
    <div className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain">
      <div className="max-w-6xl xl:max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7 space-y-4 pb-[max(2.5rem,var(--safe-bottom))]">
        {content}
      </div>
    </div>
  );
};

export const ModelHubView: React.FC<Omit<ModelHubPanelProps, 'fullScreen'>> = (props) => (
  <ModelHubPanel {...props} fullScreen />
);
