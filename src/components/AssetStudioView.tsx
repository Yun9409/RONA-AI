import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckSquare,
  Code2,
  Copy,
  Dices,
  Download,
  FileJson,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Palette,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Store,
  Trash2,
  Unlock,
  Upload,
  User,
  Wand2,
  X,
} from 'lucide-react';
import type {
  CharacterCard,
  CharacterExpressionImage,
  CharxAsset,
  EngineSettings,
  GeneratedImageItem,
  LocalModel,
} from '../types/studio';
import {
  BASE_13_EMOTION_KEYS,
  BASE_EMOTION_DEFINITIONS,
  buildCharacterBasePromptDraft,
  CORE_6_EMOTION_KEYS,
  normalizeEmotionKey,
  SENSITIVE_7_EMOTION_KEYS,
  SENSITIVE_EMOTION_DEFINITIONS,
  SENSITIVE_OUTFIT_MOOD_PRESETS,
  type EmotionDefinition,
  type SensitiveOutfitMoodPreset,
} from '../utils/emotionEngine';
import {
  ASSET_STUDIO_DEFAULT_NEGATIVE_PROMPT,
  buildAssetStudioAiFillMessages,
  buildAssetStudioTemplate,
  clearSharedAssetStudioPrompts,
  loadCharBasePromptDraft,
  loadSharedAssetStudioPrompts,
  mergeAssetStudioTemplateIntoState,
  mergeSharedCustomEmotionsWithCharacter,
  mergeSharedScenesWithCharacterAssets,
  normalizeAssetStudioSceneKey,
  parseAndNormalizeAssetStudioTemplate,
  runAssetBatchQueueWithRetry,
  saveCharBasePromptDraft,
  saveSharedAssetStudioPrompts,
  type AssetBatchFailureItem,
  type AssetStudioAiScope,
  type AssetStudioImportScope,
  type AssetStudioSceneTemplateItem,
} from '../utils/assetStudioTemplate';
import {
  generateStudioImage,
  probeImageDimensions,
  resolveSdStudioSettings,
} from '../utils/imageBackends';
import {
  deleteCharAssetFromIdb,
  deleteCharExpressionImageFromIdb,
  ensureIndependentImageDataUrl,
  loadCharAvatarsOnlyFromIdb,
  loadSingleCharAssetsFromIdb,
  mergeDeletionTombstones,
  normalizeSceneAssetKey,
  resolveCharacterHydratedMedia,
  sanitizeExpressionEntry,
  syncAndMigrateCharacterExpressions,
  upsertCharAssetInIdb,
  upsertCharExpressionImageInIdb,
} from '../utils/assetStore';
import { getBundledDefaultCharMedia } from '../data/defaults';
import {
  loadGalleryImagesFromIdb,
  resolveFullGalleryItem,
  saveGalleryImageToIdb,
} from '../utils/imageGalleryIdb';
import { generateLightweightThumbnail } from '../utils/galleryThumbnail';
import {
  persistableImageDataUrlFromUrl,
  revokePcServerObjectUrl,
} from '../utils/pcServerClient';
import { downloadBlobCrossPlatform } from '../utils/nativeFileDownload';
import {
  runWithImageBackendLifecycle,
  runWithLocalLlmLifecycle,
} from '../utils/onDeviceLifecycle';
import {
  composePromptWithLanaPreset,
  resolveActiveLanaPrefixPreset,
  sendLocalLlmChat,
} from '../utils/pcServerRouting';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { CharacterAvatar } from './CharacterAvatar';
import { CountUpNumber, TypewriterText } from './MotionPrimitives';
import { triggerSuccessHaptic } from '../utils/haptics';

export interface AssetStudioViewProps {
  characters: CharacterCard[];
  activeCharId: string;
  isActive?: boolean;
  onSelectChar: (id: string) => void;
  onUpdateCharacter: (card: CharacterCard) => void;
  onHydrateCharacterMedia?: (
    charId: string,
    media: {
      avatar?: string;
      assets: CharxAsset[];
      expressionImages?: Record<string, CharacterExpressionImage>;
      deletedExpressionTombstones?: Record<string, number>;
      deletedAssetTombstones?: Record<string, number>;
    }
  ) => void;
  expressionCountsByChar?: Record<string, number>;
  models?: LocalModel[];
  settings: EngineSettings;
  lanaInstalled: boolean;
  onOpenStore: () => void;
  onOpenLana?: () => void;
  onBack?: () => void;
}

type HydratedCharIdbMedia = {
  avatar: string;
  assets: CharxAsset[];
  expressionImages?: Record<string, CharacterExpressionImage>;
  deletedExpressionTombstones?: Record<string, number>;
  deletedAssetTombstones?: Record<string, number>;
};

function hasCustomCharacterMedia(
  media?: {
    assets?: CharxAsset[];
    expressionImages?: Record<string, CharacterExpressionImage>;
    deletedExpressionTombstones?: Record<string, number>;
    deletedAssetTombstones?: Record<string, number>;
  } | null
): boolean {
  if (!media) return false;
  const hasCustomAssets = (media.assets || []).some(
    (a) => Boolean(a?.dataUrl && (a.dataUrl.startsWith('data:') || !a.dataUrl.startsWith('/assets/defaults/')))
  );
  const hasCustomExprs = Object.values(media.expressionImages || {}).some(
    (e) => Boolean(e?.dataUrl && (e.dataUrl.startsWith('data:') || !e.dataUrl.startsWith('/assets/defaults/')))
  );
  const hasTombs =
    Boolean(media.deletedExpressionTombstones && Object.keys(media.deletedExpressionTombstones).length > 0) ||
    Boolean(media.deletedAssetTombstones && Object.keys(media.deletedAssetTombstones).length > 0);
  return hasCustomAssets || hasCustomExprs || hasTombs;
}

const SAVE_TO_GALLERY_PREF_KEY = 'rona_asset_studio_save_gallery_v1';

function loadSaveToGalleryPref(): boolean {
  try {
    return localStorage.getItem(SAVE_TO_GALLERY_PREF_KEY) === 'true';
  } catch {
    return false;
  }
}

type BundlePresetMode = 'core6' | 'base13' | 'custom';

interface CustomEmotionEntry {
  key: string;
  labelKo: string;
  tags: string;
}

interface QueueProgressState {
  running: boolean;
  currentIndex: number;
  total: number;
  currentKey: string;
  currentLabel: string;
  percent: number;
  statusText: string;
  completedCount: number;
}

function generateRandomSeed(): number {
  return Math.floor(100000 + Math.random() * 899999999);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('이미지 파일을 읽지 못했습니다.'));
    reader.readAsDataURL(file);
  });
}

function buildCombinedExpressionPrompt(input: {
  appearancePrompt: string;
  outfitPrompt: string;
  expressionTags: string;
  moodVariationTags: string;
}): string {
  return [
    input.appearancePrompt.trim(),
    input.outfitPrompt.trim(),
    input.moodVariationTags.trim(),
    input.expressionTags.trim(),
    'upper body portrait, looking at viewer, consistent character design',
  ]
    .filter(Boolean)
    .join(', ');
}

function buildCombinedScenePrompt(input: {
  appearancePrompt: string;
  outfitPrompt: string;
  scenePrompt: string;
}): string {
  return [
    input.appearancePrompt.trim(),
    input.outfitPrompt.trim(),
    input.scenePrompt.trim(),
    'cinematic lighting, detailed environment, consistent character design',
  ]
    .filter(Boolean)
    .join(', ');
}

export const ASSET_STUDIO_INTER_CUT_YIELD_MS = 80;

export function pruneInactiveCharIdbMediaCache<T>(
  cache: Record<string, T>,
  activeCharId: string
): Record<string, T> {
  const keys = Object.keys(cache);
  if (keys.length === 0) return cache;
  if (!activeCharId) return {};
  if (keys.length === 1 && keys[0] === activeCharId) return cache;
  if (!(activeCharId in cache)) return {};
  return { [activeCharId]: cache[activeCharId] };
}

export function yieldForWebViewGc(
  ms = ASSET_STUDIO_INTER_CUT_YIELD_MS,
  signal?: AbortSignal
): Promise<void> {
  if (!Number.isFinite(ms) || ms <= 0 || signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve();
    };
    const onAbort = () => finish();
    const timer = setTimeout(finish, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const IMPORT_SCOPE_OPTIONS: ReadonlyArray<{ value: AssetStudioImportScope; label: string }> = [
  { value: 'all', label: '전체 반영' },
  { value: 'normal', label: '일반 표정만' },
  { value: 'extended', label: '확장 표정만' },
  { value: 'scenes', label: '장면 에셋만' },
];

export const AssetStudioView: React.FC<AssetStudioViewProps> = ({
  characters,
  activeCharId,
  isActive = true,
  onSelectChar,
  onUpdateCharacter,
  onHydrateCharacterMedia,
  expressionCountsByChar,
  models = [],
  settings,
  lanaInstalled,
  onOpenStore,
  onOpenLana,
  onBack,
}) => {
  const showSensitive = Boolean(settings.showSensitiveContent);
  const baseSelectedChar = useMemo(
    () => characters.find((c) => c.id === activeCharId) || characters[0] || null,
    [characters, activeCharId]
  );
  const selectedCharId = baseSelectedChar?.id || '';
  const [idbMediaByChar, setIdbMediaByChar] = useState<Record<string, HydratedCharIdbMedia>>({});

  const selectedChar = useMemo(() => {
    if (!baseSelectedChar) return null;
    const idbMedia = idbMediaByChar[baseSelectedChar.id];
    if (!idbMedia) return baseSelectedChar;
    const useBundled =
      hasCustomCharacterMedia(idbMedia) || hasCustomCharacterMedia(baseSelectedChar)
        ? null
        : getBundledDefaultCharMedia(baseSelectedChar.id);
    const resolved = resolveCharacterHydratedMedia(baseSelectedChar, idbMedia, useBundled);
    if (!resolved.changed) return baseSelectedChar;
    return {
      ...baseSelectedChar,
      avatar: resolved.avatar,
      assets: resolved.assets,
      expressionImages: resolved.expressionImages,
      ...(resolved.deletedExpressionTombstones
        ? { deletedExpressionTombstones: resolved.deletedExpressionTombstones }
        : { deletedExpressionTombstones: undefined }),
      ...(resolved.deletedAssetTombstones
        ? { deletedAssetTombstones: resolved.deletedAssetTombstones }
        : { deletedAssetTombstones: undefined }),
    };
  }, [baseSelectedChar, idbMediaByChar]);

  // Keep latest selected character ref so sequential queue updates never overwrite earlier cuts
  const latestCharRef = useRef<CharacterCard | null>(selectedChar);
  latestCharRef.current = selectedChar;

  const [charAvatarsById, setCharAvatarsById] = useState<Record<string, string>>({});

  // Lightweight pre-hydration of all character selector bar avatars from IndexedDB on entry
  useEffect(() => {
    if (!isActive || characters.length === 0) return;
    let cancelled = false;
    void loadCharAvatarsOnlyFromIdb()
      .then((avatarMap) => {
        if (cancelled || !avatarMap) return;
        const next: Record<string, string> = {};
        for (const [id, entry] of Object.entries(avatarMap)) {
          if (entry?.avatar) {
            next[id] = entry.avatar;
          }
        }
        if (Object.keys(next).length > 0) {
          setCharAvatarsById((prev) => ({ ...prev, ...next }));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isActive, characters.length]);

  // Directly hydrate the selected character's 20-cut expression & scene assets from IndexedDB
  // whenever entering Asset Studio or switching selectedCharId (independent of chat activeCharId).
  useEffect(() => {
    if (!isActive || !selectedCharId) return;
    let cancelled = false;
    void loadSingleCharAssetsFromIdb(selectedCharId).then((idbMedia) => {
      if (cancelled || !idbMedia) return;
      setIdbMediaByChar((prev) => ({ ...prev, [selectedCharId]: idbMedia }));
      const current = latestCharRef.current?.id === selectedCharId ? latestCharRef.current : null;
      const useBundled =
        hasCustomCharacterMedia(idbMedia) || hasCustomCharacterMedia(current)
          ? null
          : getBundledDefaultCharMedia(selectedCharId);
      const resolved = resolveCharacterHydratedMedia(current || {}, idbMedia, useBundled);
      onHydrateCharacterMedia?.(selectedCharId, {
        avatar: resolved.avatar,
        assets: resolved.assets,
        expressionImages: resolved.expressionImages,
        deletedExpressionTombstones: resolved.deletedExpressionTombstones,
        deletedAssetTombstones: resolved.deletedAssetTombstones,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [isActive, selectedCharId, onHydrateCharacterMedia]);

  // Evict inactive character IDB media caches on global memory cleanup signal
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onMemoryCleanup = () => {
      setIdbMediaByChar((prev) => pruneInactiveCharIdbMediaCache(prev, selectedCharId));
    };
    window.addEventListener('kora:memory-cleanup', onMemoryCleanup);
    return () => {
      window.removeEventListener('kora:memory-cleanup', onMemoryCleanup);
    };
  }, [selectedCharId]);

  const [initialSharedPrompts] = useState(() => loadSharedAssetStudioPrompts());

  const [appearancePrompt, setAppearancePrompt] = useState('');
  const [outfitPrompt, setOutfitPrompt] = useState('');
  const hydratedBaseCharIdRef = useRef<string | null>(null);
  const skipNextSharedSaveRef = useRef<boolean>(false);
  const [negativePrompt, setNegativePrompt] = useState(
    () =>
      initialSharedPrompts?.negativePrompt ??
      settings.imgNegativePrompt ??
      ASSET_STUDIO_DEFAULT_NEGATIVE_PROMPT
  );

  // Seed lock (default ON) & img2img reference consistency
  const [seedLocked, setSeedLocked] = useState<boolean>(
    () => initialSharedPrompts?.seedLocked ?? true
  );
  const [seedValue, setSeedValue] = useState<number>(() =>
    settings.imgSeed && settings.imgSeed > 0 ? settings.imgSeed : generateRandomSeed()
  );
  const [useRefImage, setUseRefImage] = useState(false);
  const [customRefImage, setCustomRefImage] = useState<string>('');
  const [denoisingStrength, setDenoisingStrength] = useState<number>(
    () => initialSharedPrompts?.denoisingStrength ?? 0.55
  );
  const [saveToGalleryOnGenerate, setSaveToGalleryOnGenerate] = useState<boolean>(() =>
    loadSaveToGalleryPref()
  );
  const [syncingAssets, setSyncingAssets] = useState(false);
  const migratedCharIdsRef = useRef<Set<string>>(new Set());

  const handleToggleSaveToGallery = useCallback(() => {
    setSaveToGalleryOnGenerate((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SAVE_TO_GALLERY_PREF_KEY, next ? 'true' : 'false');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  // Quick presets & selected emotion keys
  const [presetMode, setPresetMode] = useState<BundlePresetMode>(
    () => initialSharedPrompts?.presetMode ?? 'core6'
  );
  const [selectedKeys, setSelectedKeys] = useState<string[]>(() =>
    initialSharedPrompts && initialSharedPrompts.selectedKeys.length > 0
      ? [...initialSharedPrompts.selectedKeys]
      : [...CORE_6_EMOTION_KEYS]
  );
  const [tagOverrides, setTagOverrides] = useState<Record<string, string>>(
    () => ({ ...(initialSharedPrompts?.tagOverrides || {}) })
  );

  // Custom emotions added by user or already saved on character
  const [customEmotions, setCustomEmotions] = useState<CustomEmotionEntry[]>(
    () => [...(initialSharedPrompts?.customEmotions || [])]
  );
  const [addingCustomOpen, setAddingCustomOpen] = useState(false);
  const [newCustomKey, setNewCustomKey] = useState('');
  const [newCustomLabel, setNewCustomLabel] = useState('');
  const [newCustomTags, setNewCustomTags] = useState('');

  // Sensitive-only outfit/mood variation state
  const [moodPresetId, setMoodPresetId] = useState<SensitiveOutfitMoodPreset['id']>(
    () => initialSharedPrompts?.moodPresetId ?? 'default'
  );
  const [customMoodTags, setCustomMoodTags] = useState<string>(
    () => initialSharedPrompts?.customMoodTags ?? ''
  );

  // Queue & per-cut status
  const [queueState, setQueueState] = useState<QueueProgressState>({
    running: false,
    currentIndex: 0,
    total: 0,
    currentKey: '',
    currentLabel: '',
    percent: 0,
    statusText: '',
    completedCount: 0,
  });
  const [failedExpressionItems, setFailedExpressionItems] = useState<AssetBatchFailureItem[]>([]);
  const [failedSceneItems, setFailedSceneItems] = useState<AssetBatchFailureItem[]>([]);
  const [resetSharedConfirmOpen, setResetSharedConfirmOpen] = useState(false);
  const [regeneratingKey, setRegeneratingKey] = useState<string | null>(null);
  const [activeCutPreview, setActiveCutPreview] = useState<{
    key: string;
    dataUrl: string;
    percent?: number;
    phase?: string;
  } | null>(null);
  const [activeScenePreview, setActiveScenePreview] = useState<{
    key: string;
    dataUrl: string;
    percent?: number;
    phase?: string;
  } | null>(null);
  const [expressionThumbs, setExpressionThumbs] = useState<Record<string, string>>({});
  const [sceneThumbs, setSceneThumbs] = useState<Record<string, string>>({});
  const [imageAspectByKey, setImageAspectByKey] = useState<Record<string, string>>({});
  const configuredAspectRatio = useMemo(
    () =>
      `${Math.max(256, settings.imgWidth || 832)} / ${Math.max(256, settings.imgHeight || 1216)}`,
    [settings.imgWidth, settings.imgHeight]
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bottomToast, setBottomToast] = useState<{ message: string; isError: boolean } | null>(null);
  const bottomToastTimerRef = useRef<number | null>(null);

  // JSON template modal, selective import scope & 3-way isolated AI prompt generation state
  const [jsonModalOpen, setJsonModalOpen] = useState(false);
  const [jsonDraftText, setJsonDraftText] = useState('');
  const [jsonModalError, setJsonModalError] = useState<string | null>(null);
  const [jsonCopied, setJsonCopied] = useState(false);
  const [importScope, setImportScope] = useState<AssetStudioImportScope>('all');
  const [normalAiRequest, setNormalAiRequest] = useState(
    () => initialSharedPrompts?.normalAiRequest ?? ''
  );
  const [extendedAiRequest, setExtendedAiRequest] = useState(
    () => initialSharedPrompts?.extendedAiRequest ?? ''
  );
  const [sceneAiRequest, setSceneAiRequest] = useState(
    () => initialSharedPrompts?.sceneAiRequest ?? ''
  );
  const [aiFillingScope, setAiFillingScope] = useState<AssetStudioAiScope | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);

  // Scene assets management state
  const [sceneItems, setSceneItems] = useState<AssetStudioSceneTemplateItem[]>(
    () => (initialSharedPrompts?.sceneItems || []).map((sc) => ({ ...sc }))
  );
  const [addingSceneOpen, setAddingSceneOpen] = useState(false);
  const [newSceneName, setNewSceneName] = useState('');
  const [newSceneLabel, setNewSceneLabel] = useState('');
  const [newScenePrompt, setNewScenePrompt] = useState('');
  const [generatingSceneKey, setGeneratingSceneKey] = useState<string | null>(null);
  const [sceneQueueRunning, setSceneQueueRunning] = useState(false);
  const sceneUploadInputRef = useRef<HTMLInputElement | null>(null);
  const pendingSceneUploadKeyRef = useRef<string | null>(null);

  // 2-step confirmation modal for destructive expression/scene deletion
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<
    | { kind: 'expression'; key: string; label: string }
    | { kind: 'scene'; key: string; label: string }
    | null
  >(null);

  useOverlayBackHandler(jsonModalOpen, () => setJsonModalOpen(false));
  useOverlayBackHandler(Boolean(deleteConfirmTarget), () => setDeleteConfirmTarget(null));
  useOverlayBackHandler(resetSharedConfirmOpen, () => setResetSharedConfirmOpen(false));

  const showBottomToast = useCallback((message: string, isError = false) => {
    setBottomToast({ message, isError });
    if (bottomToastTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(bottomToastTimerRef.current);
      bottomToastTimerRef.current = null;
    }
    if (typeof window !== 'undefined') {
      bottomToastTimerRef.current = window.setTimeout(() => {
        bottomToastTimerRef.current = null;
        setBottomToast(null);
      }, isError ? 6500 : 4200);
    }
  }, []);

  useEffect(() => {
    if (errorMsg) showBottomToast(errorMsg, true);
  }, [errorMsg, showBottomToast]);

  useEffect(() => {
    if (notice) showBottomToast(notice, false);
  }, [notice, showBottomToast]);

  useEffect(() => {
    return () => {
      if (bottomToastTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(bottomToastTimerRef.current);
      }
      aiAbortRef.current?.abort();
    };
  }, []);

  const abortControllerRef = useRef<AbortController | null>(null);
  const abortedByUserRef = useRef<boolean>(false);
  const refImageInputRef = useRef<HTMLInputElement | null>(null);
  const cutUploadInputRef = useRef<HTMLInputElement | null>(null);
  const pendingUploadKeyRef = useRef<string | null>(null);

  // Persist shared prompt templates across characters & navigation (strictly excluding image dataUrls)
  useEffect(() => {
    if (skipNextSharedSaveRef.current) {
      skipNextSharedSaveRef.current = false;
      return;
    }
    saveSharedAssetStudioPrompts({
      tagOverrides,
      negativePrompt,
      presetMode,
      selectedKeys,
      customEmotions,
      moodPresetId,
      customMoodTags,
      sceneItems,
      normalAiRequest,
      extendedAiRequest,
      sceneAiRequest,
      seedLocked,
      denoisingStrength,
    });
  }, [
    tagOverrides,
    negativePrompt,
    presetMode,
    selectedKeys,
    customEmotions,
    moodPresetId,
    customMoodTags,
    sceneItems,
    normalAiRequest,
    extendedAiRequest,
    sceneAiRequest,
    seedLocked,
    denoisingStrength,
  ]);

  // Persist per-character appearance/outfit draft so leaving Asset Studio never loses edits
  useEffect(() => {
    if (!selectedChar?.id) return;
    if (hydratedBaseCharIdRef.current !== selectedChar.id) return;
    saveCharBasePromptDraft(selectedChar.id, {
      appearancePrompt,
      outfitPrompt,
    });
  }, [selectedChar?.id, appearancePrompt, outfitPrompt]);

  // Hydrate character-specific base prompt draft & match character images onto shared prompt items
  useEffect(() => {
    setExpressionThumbs({});
    setSceneThumbs({});
    setImageAspectByKey({});
    setActiveCutPreview(null);
    setActiveScenePreview(null);
    setFailedExpressionItems([]);
    setFailedSceneItems([]);
    if (!selectedChar) {
      hydratedBaseCharIdRef.current = null;
      setAppearancePrompt('');
      setOutfitPrompt('');
      return;
    }
    const savedDraft = loadCharBasePromptDraft(selectedChar.id);
    const baseDraft = savedDraft ?? buildCharacterBasePromptDraft(selectedChar);
    hydratedBaseCharIdRef.current = selectedChar.id;
    setAppearancePrompt(baseDraft.appearancePrompt);
    setOutfitPrompt(baseDraft.outfitPrompt);
    setCustomRefImage('');

    // Preserve shared custom emotion prompts; only append unknown custom keys from character
    setCustomEmotions((prev) =>
      mergeSharedCustomEmotionsWithCharacter(prev, selectedChar.expressionImages)
    );

    // Preserve shared scene prompt texts; attach ONLY this character's saved asset dataUrls
    setSceneItems((prev) => mergeSharedScenesWithCharacterAssets(prev, selectedChar.assets));
  }, [selectedChar?.id]);

  // Keep custom emotions synced when selectedChar.expressionImages hydrates asynchronously from IDB
  useEffect(() => {
    if (!selectedChar) return;
    setCustomEmotions((prev) => {
      const merged = mergeSharedCustomEmotionsWithCharacter(prev, selectedChar.expressionImages);
      return merged.length === prev.length ? prev : merged;
    });
  }, [selectedChar?.id, selectedChar?.expressionImages]);

  // Keep scene image dataUrls synced when selectedChar.assets hydrates from IDB (never overwrite shared prompts)
  useEffect(() => {
    if (!selectedChar) return;
    const assets = selectedChar.assets || [];
    if (assets.length === 0) return;
    setSceneItems((prev) => {
      const next = mergeSharedScenesWithCharacterAssets(prev, assets);
      if (
        next.length === prev.length &&
        next.every((item, idx) => item.key === prev[idx]?.key && item.dataUrl === prev[idx]?.dataUrl)
      ) {
        return prev;
      }
      return next;
    });
  }, [selectedChar?.assets, selectedChar?.id]);

  // Lazily build lightweight thumbnails for existing high-res expression/scene images to limit GPU texture memory
  useEffect(() => {
    const exprMap = selectedChar?.expressionImages;
    if (!exprMap) return;
    let cancelled = false;
    const targets = Object.entries(exprMap).filter(
      ([k, v]) =>
        Boolean(v?.dataUrl && v.dataUrl.startsWith('data:image/') && v.dataUrl.length > 48 * 1024) &&
        !expressionThumbs[k]
    );
    if (targets.length === 0) return;
    void (async () => {
      for (const [k, v] of targets) {
        if (cancelled) return;
        const thumb = await generateLightweightThumbnail(v.dataUrl, 360, 0.78).catch(() => '');
        if (cancelled || !thumb || thumb === v.dataUrl) continue;
        setExpressionThumbs((prev) => (prev[k] ? prev : { ...prev, [k]: thumb }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedChar?.id, selectedChar?.expressionImages]);

  useEffect(() => {
    if (sceneItems.length === 0) return;
    let cancelled = false;
    const targets = sceneItems.filter(
      (sc) =>
        Boolean(sc.dataUrl && sc.dataUrl.startsWith('data:image/') && sc.dataUrl.length > 48 * 1024) &&
        !sc.thumbnailDataUrl &&
        !sceneThumbs[sc.key]
    );
    if (targets.length === 0) return;
    void (async () => {
      for (const sc of targets) {
        if (cancelled || !sc.dataUrl) return;
        const thumb = await generateLightweightThumbnail(sc.dataUrl, 480, 0.78).catch(() => '');
        if (cancelled || !thumb || thumb === sc.dataUrl) continue;
        setSceneThumbs((prev) => (prev[sc.key] ? prev : { ...prev, [sc.key]: thumb }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedChar?.id, sceneItems]);

  // If showSensitiveContent is turned OFF, strip sensitive keys from active selection and reset mood preset
  useEffect(() => {
    if (!showSensitive) {
      const sensitiveSet = new Set<string>(SENSITIVE_7_EMOTION_KEYS);
      setSelectedKeys((prev) => prev.filter((k) => !sensitiveSet.has(k)));
      setMoodPresetId('default');
    }
  }, [showSensitive]);

  const allDisplayEmotions = useMemo(() => {
    const baseList: Array<{
      key: string;
      labelKo: string;
      shortLabelKo: string;
      sensitive: boolean;
      custom?: boolean;
      defaultTags: string;
    }> = BASE_EMOTION_DEFINITIONS.map((d: EmotionDefinition) => ({
      key: d.key,
      labelKo: d.labelKo,
      shortLabelKo: d.shortLabelKo,
      sensitive: false,
      defaultTags: d.defaultImageTags,
    }));

    const sensitiveList = showSensitive
      ? SENSITIVE_EMOTION_DEFINITIONS.map((d: EmotionDefinition) => ({
          key: d.key,
          labelKo: d.labelKo,
          shortLabelKo: d.shortLabelKo,
          sensitive: true,
          defaultTags: d.defaultImageTags,
        }))
      : [];

    const customList = customEmotions.map((c) => ({
      key: c.key,
      labelKo: c.labelKo,
      shortLabelKo: c.labelKo,
      sensitive: false,
      custom: true,
      defaultTags: c.tags,
    }));

    return {
      baseList,
      sensitiveList,
      customList,
      combined: [...baseList, ...sensitiveList, ...customList],
    };
  }, [showSensitive, customEmotions]);

  const emotionByKey = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        labelKo: string;
        shortLabelKo: string;
        sensitive: boolean;
        custom?: boolean;
        defaultTags: string;
      }
    >();
    for (const item of allDisplayEmotions.combined) {
      map.set(item.key, item);
    }
    return map;
  }, [allDisplayEmotions]);

  const getTagsForEmotion = useCallback(
    (key: string): string => {
      if (typeof tagOverrides[key] === 'string') return tagOverrides[key];
      const customHit = customEmotions.find((c) => c.key === key);
      if (customHit?.tags) return customHit.tags;
      const saved = selectedChar?.expressionImages?.[key]?.expressionTags;
      if (saved) return saved;
      return emotionByKey.get(key)?.defaultTags || `${key} expression`;
    },
    [tagOverrides, customEmotions, selectedChar?.expressionImages, emotionByKey]
  );

  const executeResetSharedPrompts = useCallback(() => {
    skipNextSharedSaveRef.current = true;
    clearSharedAssetStudioPrompts();
    setTagOverrides({});
    setNegativePrompt(settings.imgNegativePrompt || ASSET_STUDIO_DEFAULT_NEGATIVE_PROMPT);
    setPresetMode('core6');
    setSelectedKeys([...CORE_6_EMOTION_KEYS]);
    setCustomEmotions(
      mergeSharedCustomEmotionsWithCharacter([], latestCharRef.current?.expressionImages)
    );
    setMoodPresetId('default');
    setCustomMoodTags('');
    setSceneItems(mergeSharedScenesWithCharacterAssets([], latestCharRef.current?.assets));
    setNormalAiRequest('');
    setExtendedAiRequest('');
    setSceneAiRequest('');
    setSeedLocked(true);
    setDenoisingStrength(0.55);
    setFailedExpressionItems([]);
    setFailedSceneItems([]);
    setErrorMsg(null);
    setNotice('공용 프롬프트와 생성 옵션을 기본값으로 초기화했습니다.');
  }, [settings.imgNegativePrompt]);

  const effectiveMoodTags = useMemo(() => {
    if (!showSensitive) return '';
    if (moodPresetId === 'custom') return customMoodTags.trim();
    const preset = SENSITIVE_OUTFIT_MOOD_PRESETS.find((p) => p.id === moodPresetId);
    return preset?.tags || '';
  }, [showSensitive, moodPresetId, customMoodTags]);

  const activeReferenceDataUrl = useMemo(() => {
    if (!useRefImage) return '';
    if (customRefImage) return customRefImage;
    return selectedChar?.avatar || '';
  }, [useRefImage, customRefImage, selectedChar?.avatar]);

  const savedExpressions = selectedChar?.expressionImages || {};
  const savedCount = useMemo(() => {
    const sensitiveSet = new Set<string>(SENSITIVE_7_EMOTION_KEYS);
    return Object.entries(savedExpressions).filter(
      ([k, v]) => Boolean(v?.dataUrl) && (showSensitive || !sensitiveSet.has(k))
    ).length;
  }, [savedExpressions, showSensitive]);

  const applyPresetSelection = (mode: BundlePresetMode) => {
    setPresetMode(mode);
    if (mode === 'core6') {
      setSelectedKeys([...CORE_6_EMOTION_KEYS]);
    } else if (mode === 'base13') {
      setSelectedKeys([...BASE_13_EMOTION_KEYS]);
    }
  };

  const toggleEmotionKey = (key: string) => {
    setPresetMode('custom');
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleToggleAllSensitive = () => {
    if (!showSensitive) return;
    setPresetMode('custom');
    const allSelected = SENSITIVE_7_EMOTION_KEYS.every((k) => selectedKeys.includes(k));
    if (allSelected) {
      const set = new Set<string>(SENSITIVE_7_EMOTION_KEYS);
      setSelectedKeys((prev) => prev.filter((k) => !set.has(k)));
    } else {
      setSelectedKeys((prev) => Array.from(new Set([...prev, ...SENSITIVE_7_EMOTION_KEYS])));
    }
  };

  const handleAddCustomEmotion = () => {
    const key = normalizeEmotionKey(newCustomKey || newCustomLabel);
    if (!key || key === 'neutral') {
      setErrorMsg('새 표정의 고유 키를 입력해 주세요.');
      return;
    }
    if (emotionByKey.has(key)) {
      setErrorMsg(`'${key}' 표정이 이미 목록에 있습니다.`);
      return;
    }
    const labelKo = newCustomLabel.trim() || key;
    const tags = newCustomTags.trim() || `${key} expression, detailed face`;
    setCustomEmotions((prev) => [...prev, { key, labelKo, tags }]);
    setTagOverrides((prev) => ({ ...prev, [key]: tags }));
    setSelectedKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
    setPresetMode('custom');
    setNewCustomKey('');
    setNewCustomLabel('');
    setNewCustomTags('');
    setAddingCustomOpen(false);
    setErrorMsg(null);
    setNotice(`새 표정 '${labelKo}'(${key})을(를) 추가했습니다.`);
  };

  const persistSingleExpressionCut = useCallback(
    async (key: string, entry: CharacterExpressionImage): Promise<void> => {
      const current = latestCharRef.current;
      if (!current) return;
      const cleanEntry = sanitizeExpressionEntry(key, entry);
      const nextMap: Record<string, CharacterExpressionImage> = {
        ...(current.expressionImages || {}),
        [key]: cleanEntry,
      };
      const nextExprTombs = { ...(current.deletedExpressionTombstones || {}) };
      delete nextExprTombs[key.trim().toLowerCase()];
      const updatedCard: CharacterCard = {
        ...current,
        expressionImages: nextMap,
        deletedExpressionTombstones:
          Object.keys(nextExprTombs).length > 0 ? nextExprTombs : undefined,
        updatedAt: new Date().toISOString(),
      };
      latestCharRef.current = updatedCard;
      setIdbMediaByChar((prev) => ({
        ...prev,
        [current.id]: {
          avatar: updatedCard.avatar || prev[current.id]?.avatar || '',
          assets: updatedCard.assets || prev[current.id]?.assets || [],
          expressionImages: nextMap,
          deletedExpressionTombstones: updatedCard.deletedExpressionTombstones,
          deletedAssetTombstones: updatedCard.deletedAssetTombstones,
        },
      }));
      await upsertCharExpressionImageInIdb(current.id, key, cleanEntry);
      onUpdateCharacter(updatedCard);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('kora:char-expressions-updated', {
            detail: { charId: current.id, count: Object.keys(nextMap).length },
          })
        );
      }
    },
    [onUpdateCharacter]
  );

  const persistSingleSceneAsset = useCallback(
    async (
      scene: AssetStudioSceneTemplateItem,
      dataUrl: string,
      thumbnailDataUrl?: string
    ): Promise<void> => {
      const current = latestCharRef.current;
      if (!current) return;
      const nowIso = new Date().toISOString();
      const cleanKey = normalizeAssetStudioSceneKey(scene.key || scene.name || scene.label);
      if (!cleanKey) return;
      const nextAsset: CharxAsset = {
        name: scene.name.trim() || cleanKey,
        alias: scene.label.trim() || scene.name.trim() || cleanKey,
        type: 'image/png',
        ext: 'png',
        dataUrl,
        ...(scene.prompt.trim() ? { prompt: scene.prompt.trim() } : {}),
        updatedAt: nowIso,
      };
      const targetNorm = normalizeSceneAssetKey(nextAsset);
      const nextAssets = [
        ...(current.assets || []).filter((a) => normalizeSceneAssetKey(a) !== targetNorm),
        nextAsset,
      ];
      const nextAssetTombs = { ...(current.deletedAssetTombstones || {}) };
      delete nextAssetTombs[targetNorm];
      const updatedCard: CharacterCard = {
        ...current,
        assets: nextAssets,
        deletedAssetTombstones:
          Object.keys(nextAssetTombs).length > 0 ? nextAssetTombs : undefined,
        updatedAt: nowIso,
      };
      latestCharRef.current = updatedCard;
      setIdbMediaByChar((prev) => ({
        ...prev,
        [current.id]: {
          avatar: updatedCard.avatar || prev[current.id]?.avatar || '',
          assets: nextAssets,
          expressionImages: updatedCard.expressionImages || prev[current.id]?.expressionImages,
          deletedExpressionTombstones: updatedCard.deletedExpressionTombstones,
          deletedAssetTombstones: updatedCard.deletedAssetTombstones,
        },
      }));
      await upsertCharAssetInIdb(current.id, nextAsset);
      onUpdateCharacter(updatedCard);
      const cleanThumb =
        thumbnailDataUrl && thumbnailDataUrl.startsWith('data:image/') ? thumbnailDataUrl : '';
      if (cleanThumb) {
        setSceneThumbs((prev) => ({ ...prev, [cleanKey]: cleanThumb }));
      }
      setSceneItems((prev) =>
        prev.map((item) =>
          item.key === cleanKey
            ? {
                ...item,
                ...(cleanThumb ? { thumbnailDataUrl: cleanThumb, dataUrl: undefined } : { dataUrl }),
              }
            : item
        )
      );
    },
    [onUpdateCharacter]
  );

  const executeDeleteExpressionCut = (key: string) => {
    const current = latestCharRef.current;
    if (!current?.expressionImages?.[key]) return;
    const deletedAtMs = Date.now();
    const nextMap = { ...current.expressionImages };
    delete nextMap[key];
    const nextTombs = mergeDeletionTombstones(current.deletedExpressionTombstones, {
      [key.trim().toLowerCase()]: deletedAtMs,
    });
    const updatedCard: CharacterCard = {
      ...current,
      expressionImages: nextMap,
      deletedExpressionTombstones: nextTombs,
      updatedAt: new Date(deletedAtMs).toISOString(),
    };
    latestCharRef.current = updatedCard;
    setIdbMediaByChar((prev) => ({
      ...prev,
      [current.id]: {
        avatar: updatedCard.avatar || prev[current.id]?.avatar || '',
        assets: updatedCard.assets || prev[current.id]?.assets || [],
        expressionImages: nextMap,
        deletedExpressionTombstones: nextTombs,
        deletedAssetTombstones: updatedCard.deletedAssetTombstones,
      },
    }));
    void deleteCharExpressionImageFromIdb(current.id, key, deletedAtMs);
    onUpdateCharacter(updatedCard);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('kora:char-expressions-updated', {
          detail: { charId: current.id, count: Object.keys(nextMap).length },
        })
      );
    }
    setNotice(`${emotionByKey.get(key)?.labelKo || key} 표정 이미지를 삭제했습니다.`);
  };

  const executeDeleteSceneAsset = (sceneKey: string) => {
    const current = latestCharRef.current;
    const scene = sceneItems.find((s) => s.key === sceneKey);
    const label = scene?.label || sceneKey;
    const deletedAtMs = Date.now();
    const normKey = normalizeSceneAssetKey({ name: scene?.name || sceneKey, alias: scene?.label });
    setSceneItems((prev) => prev.filter((s) => s.key !== sceneKey));
    if (current && normKey) {
      const nextAssets = (current.assets || []).filter(
        (a) => normalizeSceneAssetKey(a) !== normKey
      );
      const nextTombs = mergeDeletionTombstones(current.deletedAssetTombstones, {
        [normKey]: deletedAtMs,
      });
      const updatedCard: CharacterCard = {
        ...current,
        assets: nextAssets,
        deletedAssetTombstones: nextTombs,
        updatedAt: new Date(deletedAtMs).toISOString(),
      };
      latestCharRef.current = updatedCard;
      setIdbMediaByChar((prev) => ({
        ...prev,
        [current.id]: {
          avatar: updatedCard.avatar || prev[current.id]?.avatar || '',
          assets: nextAssets,
          expressionImages: updatedCard.expressionImages || prev[current.id]?.expressionImages,
          deletedExpressionTombstones: updatedCard.deletedExpressionTombstones,
          deletedAssetTombstones: nextTombs,
        },
      }));
      void deleteCharAssetFromIdb(current.id, scene?.name || sceneKey, deletedAtMs);
      onUpdateCharacter(updatedCard);
    }
    setNotice(`${label} 장면 에셋을 삭제했습니다.`);
  };

  const handleAddSceneItem = () => {
    const cleanKey = normalizeAssetStudioSceneKey(newSceneName || newSceneLabel);
    if (!cleanKey) {
      setErrorMsg('새 장면 에셋의 키 또는 이름을 입력해 주세요.');
      return;
    }
    if (sceneItems.some((s) => s.key === cleanKey)) {
      setErrorMsg(`'${cleanKey}' 장면 에셋이 이미 목록에 있습니다.`);
      return;
    }
    const label = newSceneLabel.trim() || newSceneName.trim() || cleanKey;
    const prompt = newScenePrompt.trim() || `${label}, detailed background scene`;
    setSceneItems((prev) => [
      ...prev,
      { key: cleanKey, name: newSceneName.trim() || cleanKey, label, prompt, enabled: true },
    ]);
    setNewSceneName('');
    setNewSceneLabel('');
    setNewScenePrompt('');
    setAddingSceneOpen(false);
    setErrorMsg(null);
    setNotice(`새 장면 에셋 '${label}' 항목을 추가했습니다.`);
  };

  const runCharacterExpressionSync = useCallback(
    async (char: CharacterCard, opts?: { silent?: boolean }) => {
      if (!char?.id) return;
      setSyncingAssets(true);
      try {
        const galleryItems = await loadGalleryImagesFromIdb().catch(() => []);
        const knownKeys = [...BASE_13_EMOTION_KEYS, ...SENSITIVE_7_EMOTION_KEYS];
        const result = await syncAndMigrateCharacterExpressions({
          charId: char.id,
          inMemoryExpressions: latestCharRef.current?.id === char.id
            ? latestCharRef.current.expressionImages
            : char.expressionImages,
          charAssets: char.assets,
          knownEmotionKeys: knownKeys,
          legacyGalleryItems: galleryItems,
          resolveGalleryFullDataUrl: async (gItem) => {
            const full = await resolveFullGalleryItem(gItem as GeneratedImageItem).catch(() => null);
            return full?.dataUrl || gItem.dataUrl || gItem.thumbnailDataUrl || '';
          },
          labelForKey: (k) => emotionByKey.get(k)?.labelKo || k,
          persistToIdb: true,
        });

        const currentTarget = latestCharRef.current?.id === char.id ? latestCharRef.current : char;
        const currentCount = Object.keys(currentTarget.expressionImages || {}).length;
        const shouldPushToState =
          result.recoveredCount > 0 ||
          result.copiedCount > 0 ||
          result.totalCount !== currentCount ||
          !opts?.silent;

        if (shouldPushToState && result.totalCount > 0) {
          const updatedCard: CharacterCard = {
            ...currentTarget,
            expressionImages: result.expressionImages,
          };
          if (latestCharRef.current?.id === char.id) {
            latestCharRef.current = updatedCard;
          }
          setIdbMediaByChar((prev) => ({
            ...prev,
            [char.id]: {
              avatar: updatedCard.avatar || prev[char.id]?.avatar || '',
              assets: updatedCard.assets || prev[char.id]?.assets || [],
              expressionImages: result.expressionImages,
              deletedExpressionTombstones: updatedCard.deletedExpressionTombstones,
              deletedAssetTombstones: updatedCard.deletedAssetTombstones,
            },
          }));
          onUpdateCharacter(updatedCard);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('kora:char-expressions-updated', {
                detail: { charId: char.id, count: result.totalCount },
              })
            );
          }
        }

        if (!opts?.silent) {
          if (result.totalCount === 0) {
            setNotice(`'${char.name}'에 동기화할 표정 에셋이 아직 없습니다.`);
          } else {
            const extra =
              result.recoveredCount > 0
                ? ` (기존 에셋 ${result.recoveredCount}컷 자동 복구)`
                : result.copiedCount > 0
                  ? ` (독립 사본 ${result.copiedCount}컷 보호 완료)`
                  : '';
            setNotice(
              `'${char.name}'의 표정 에셋 ${result.totalCount}컷을 공방·채팅과 즉시 동기화했습니다.${extra}`
            );
          }
        } else if (result.recoveredCount > 0) {
          setNotice(
            `'${char.name}'의 기존 표정 에셋 ${result.recoveredCount}컷을 캐릭터 전용 저장소에 자동 동기화했습니다.`
          );
        }
      } catch (err) {
        if (!opts?.silent) {
          setErrorMsg(err instanceof Error ? err.message : '표정 에셋 동기화에 실패했습니다.');
        }
      } finally {
        setSyncingAssets(false);
      }
    },
    [emotionByKey, onUpdateCharacter]
  );

  // Automatic protection & migration of existing 20-cut expression assets on character select
  useEffect(() => {
    if (!selectedChar?.id) return;
    if (migratedCharIdsRef.current.has(selectedChar.id)) return;
    migratedCharIdsRef.current.add(selectedChar.id);
    void runCharacterExpressionSync(selectedChar, { silent: true });
  }, [selectedChar?.id, runCharacterExpressionSync]);

  const runLanaSingleCut = useCallback(
    async (
      emotionKey: string,
      signal: AbortSignal,
      onCutProgress?: (percent: number, phase: string, previewDataUrl?: string) => void
    ): Promise<CharacterExpressionImage> => {
      const char = latestCharRef.current;
      if (!char) {
        throw new Error('먼저 대상 캐릭터를 선택해 주세요.');
      }
      const meta = emotionByKey.get(emotionKey);
      const labelKo = meta?.labelKo || emotionKey;
      const expressionTags = getTagsForEmotion(emotionKey);
      const fullPrompt = buildCombinedExpressionPrompt({
        appearancePrompt: appearancePrompt || char.name,
        outfitPrompt,
        expressionTags,
        moodVariationTags: effectiveMoodTags,
      });

      const resolvedSeed = seedLocked ? seedValue : -1;
      // Preserve active Lana prefix/suffix/negative preset before isolating from Hires.fix upscaler.
      const activeLanaPreset = resolveActiveLanaPrefixPreset(settings);
      const effectivePromptForRecord = composePromptWithLanaPreset(fullPrompt, activeLanaPreset);
      const baseStudio = resolveSdStudioSettings(settings.sdStudio);
      const genSettings: EngineSettings = {
        ...settings,
        imgSeed: resolvedSeed,
        imgDenoisingStrength: activeReferenceDataUrl
          ? denoisingStrength
          : settings.imgDenoisingStrength,
        imgPromptPrefix: activeLanaPreset.prefix,
        imgPromptSuffix: activeLanaPreset.suffix,
        imgNegativePrompt: negativePrompt.trim() || activeLanaPreset.negative || settings.imgNegativePrompt,
        pcServerSdUpscalerModel: '',
        sdStudio: {
          ...baseStudio,
          autoUpscale: false,
          sdPerModelSettings: {},
          generationOptions: {
            ...baseStudio.generationOptions,
            batchCount: 1,
          },
          hiresFix: {
            ...baseStudio.hiresFix,
            enabled: 'off',
            upscaler: 'Latent (bicubic antialiased)',
            upscalerModel: '',
          },
        },
      };

      const res = await runWithImageBackendLifecycle(
        genSettings,
        () =>
          generateStudioImage(genSettings, {
            prompt: fullPrompt,
            negativePrompt: genSettings.imgNegativePrompt,
            initImageDataUrl: activeReferenceDataUrl || undefined,
            promptOnly: false,
            batchCount: 1,
            overrideComfyWorkflowJson: char.comfyWorkflowJson?.trim() || undefined,
            overrideComfyWorkflowName: char.comfyWorkflowName?.trim() || undefined,
            comfyPromptMode: char.comfyPromptMode || 'append',
            overrideComfyWorkflowOverrides: char.comfyWorkflowOverrides,
            signal,
            onProgress: (prog) => {
              if (signal.aborted) return;
              const pct =
                typeof prog.percent === 'number' && Number.isFinite(prog.percent)
                  ? Math.max(0, Math.min(100, Math.round(prog.percent)))
                  : prog.step && prog.totalSteps
                    ? Math.round((prog.step / Math.max(1, prog.totalSteps)) * 100)
                    : 0;
              onCutProgress?.(pct, prog.phase || 'Lana 이미지 생성 중...', prog.previewDataUrl);
            },
          }),
        {
          signal,
          activityLabel: `에셋 스튜디오 · ${labelKo}`,
          onStatus: (msg) => {
            if (!signal.aborted) onCutProgress?.(0, msg);
          },
        }
      );

      if (signal.aborted) {
        revokePcServerObjectUrl(res.dataUrl);
        const abortErr = new Error('생성이 중단되었습니다.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      let independentDataUrl: string;
      try {
        const rawUrl = typeof res.dataUrl === 'string' ? res.dataUrl.trim() : '';
        if (rawUrl.startsWith('data:image/')) {
          independentDataUrl = rawUrl;
        } else {
          const persisted = await persistableImageDataUrlFromUrl(rawUrl);
          independentDataUrl = persisted.startsWith('data:image/')
            ? persisted
            : await ensureIndependentImageDataUrl(persisted);
        }
      } finally {
        revokePcServerObjectUrl(res.dataUrl);
      }
      const nowIso = new Date().toISOString();
      const thumbnailDataUrl = await generateLightweightThumbnail(
        independentDataUrl,
        360,
        0.78
      ).catch(() => '');
      if (thumbnailDataUrl && thumbnailDataUrl.startsWith('data:image/')) {
        setExpressionThumbs((prev) => ({ ...prev, [emotionKey]: thumbnailDataUrl }));
      }
      if (res.width && res.height) {
        setImageAspectByKey((prev) => ({
          ...prev,
          [`expr:${emotionKey}`]: `${res.width} / ${res.height}`,
        }));
      }

      if (saveToGalleryOnGenerate) {
        const dims =
          res.width && res.height
            ? { width: res.width, height: res.height }
            : await probeImageDimensions(independentDataUrl);
        if (dims.width > 0 && dims.height > 0) {
          setImageAspectByKey((prev) => ({
            ...prev,
            [`expr:${emotionKey}`]: `${dims.width} / ${dims.height}`,
          }));
        }
        const resolvedSource =
          res.backend === 'comfyui' || res.backend === 'forge' || res.backend === 'sd'
            ? ('webui' as const)
            : ('chat' as const);
        const galleryItem: GeneratedImageItem = {
          id: `asset-studio-${char.id}-${emotionKey}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          dataUrl: independentDataUrl,
          ...(thumbnailDataUrl && thumbnailDataUrl !== independentDataUrl
            ? { thumbnailDataUrl }
            : {}),
          mediaType: 'image',
          prompt: effectivePromptForRecord,
          negativePrompt: genSettings.imgNegativePrompt,
          width: dims.width,
          height: dims.height,
          steps: genSettings.imgSteps,
          cfgScale: genSettings.imgCfgScale,
          sampler: genSettings.imgSampler,
          seed: res.seed,
          model: res.model,
          backend: res.backend,
          source: resolvedSource,
          createdAt: nowIso,
        };

        await saveGalleryImageToIdb(galleryItem, { force: true });
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('kora:gallery-updated', { detail: { addedCount: 1 } })
          );
        }
      }

      // Stored strictly in dedicated character expression store with independent copy (zero gallery linkage)
      const entry: CharacterExpressionImage = sanitizeExpressionEntry(emotionKey, {
        emotionKey,
        label: labelKo,
        dataUrl: independentDataUrl,
        prompt: effectivePromptForRecord,
        expressionTags,
        seed: res.seed,
        updatedAt: nowIso,
      });

      await persistSingleExpressionCut(emotionKey, entry);
      return entry;
    },
    [
      emotionByKey,
      getTagsForEmotion,
      appearancePrompt,
      outfitPrompt,
      effectiveMoodTags,
      seedLocked,
      seedValue,
      settings,
      activeReferenceDataUrl,
      denoisingStrength,
      negativePrompt,
      saveToGalleryOnGenerate,
      persistSingleExpressionCut,
    ]
  );

  const handleRunBatchQueue = async (overrideKeys?: string[]) => {
    if (!lanaInstalled) {
      setErrorMsg('표정 번들을 생성하려면 스토어에서 Lana를 먼저 설치해 주세요.');
      return;
    }
    if (!selectedChar) {
      setErrorMsg('먼저 캐릭터를 선택해 주세요.');
      return;
    }
    const sourceKeys = Array.isArray(overrideKeys) && overrideKeys.length > 0 ? overrideKeys : selectedKeys;
    const queueKeys = sourceKeys.filter((k) => emotionByKey.has(k));
    if (queueKeys.length === 0) {
      setErrorMsg('생성할 표정을 1개 이상 선택해 주세요.');
      return;
    }
    if (queueState.running || regeneratingKey) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    abortedByUserRef.current = false;
    setErrorMsg(null);
    setNotice(null);
    setFailedExpressionItems([]);

    const batchTargets = queueKeys.map((key) => ({
      key,
      label: emotionByKey.get(key)?.shortLabelKo || key,
    }));

    let completedCount = 0;
    try {
      const outcome = await runAssetBatchQueueWithRetry({
        items: batchTargets,
        signal: controller.signal,
        isUserAborted: () => abortedByUserRef.current,
        retryDelayMs: 1500,
        maxRetries: 1,
        runItem: async (item, i, attempt) => {
          if (i > 0 && attempt === 0) {
            await yieldForWebViewGc(ASSET_STUDIO_INTER_CUT_YIELD_MS, controller.signal);
            if (controller.signal.aborted || abortedByUserRef.current) {
              const abortErr = new Error('생성이 중단되었습니다.');
              abortErr.name = 'AbortError';
              throw abortErr;
            }
          }
          const retryPrefix = attempt > 0 ? '재시도 중 · ' : '생성 중 · ';
          setQueueState({
            running: true,
            currentIndex: i + 1,
            total: batchTargets.length,
            currentKey: item.key,
            currentLabel: item.label,
            percent: 0,
            statusText: `${i + 1}/${batchTargets.length} ${retryPrefix}${item.label}`,
            completedCount,
          });
          setActiveCutPreview({
            key: item.key,
            dataUrl: '',
            percent: 0,
            phase: attempt > 0 ? '일시 오류로 재시도 중...' : '생성 준비 중...',
          });
          try {
            await runLanaSingleCut(item.key, controller.signal, (pct, phase, previewDataUrl) => {
              setQueueState((prev) => ({
                ...prev,
                percent: pct,
                statusText: `${i + 1}/${batchTargets.length} ${retryPrefix}${item.label}${pct > 0 ? ` (${pct}%)` : phase ? ` · ${phase}` : ''}`,
              }));
              setActiveCutPreview((prev) => ({
                key: item.key,
                dataUrl: previewDataUrl || (prev?.key === item.key ? prev.dataUrl : ''),
                percent: pct,
                phase,
              }));
            });
          } finally {
            setActiveCutPreview((prev) => (prev && prev.dataUrl ? { ...prev, dataUrl: '' } : prev));
            setActiveCutPreview(null);
          }
        },
        onRetry: (item, i) => {
          setQueueState((prev) => ({
            ...prev,
            percent: 0,
            statusText: `${i + 1}/${batchTargets.length} 응답 지연 · 1.5초 후 자동 재시도 (${item.label})`,
          }));
          setActiveCutPreview({
            key: item.key,
            dataUrl: '',
            percent: 0,
            phase: '응답 지연으로 1.5초 후 자동 재시도 중...',
          });
        },
        onItemSuccess: () => {
          completedCount += 1;
          setActiveCutPreview((prev) => (prev && prev.dataUrl ? { ...prev, dataUrl: '' } : prev));
          setActiveCutPreview(null);
          setQueueState((prev) => ({ ...prev, completedCount, percent: 100 }));
        },
        onItemFailure: () => {
          setActiveCutPreview((prev) => (prev && prev.dataUrl ? { ...prev, dataUrl: '' } : prev));
          setActiveCutPreview(null);
        },
      });

      setFailedExpressionItems(outcome.failedItems);

      if (outcome.aborted) {
        setNotice(
          outcome.completedCount > 0
            ? `생성을 중단했습니다. 이미 완성된 ${outcome.completedCount}컷은 캐릭터 표정에 안전하게 보존되었습니다.`
            : '생성을 중단했습니다.'
        );
      } else if (outcome.failedItems.length > 0) {
        const failedNames = outcome.failedItems.map((f) => f.label).join(', ');
        setErrorMsg(
          `완료 ${outcome.completedCount}컷 · 실패 ${outcome.failedItems.length}컷 (${failedNames}). 아래 버튼으로 실패한 표정만 다시 생성할 수 있습니다.`
        );
      } else {
        if (outcome.completedCount > 0) {
          triggerSuccessHaptic(14);
        }
        setNotice(
          saveToGalleryOnGenerate
            ? `${selectedChar.name}의 표정 ${outcome.completedCount}컷을 캐릭터 전용 에셋과 갤러리에 자동 저장했습니다.`
            : `${selectedChar.name}의 표정 ${outcome.completedCount}컷을 생성해 공방·채팅에 즉시 자동 연동했습니다.`
        );
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setActiveCutPreview(null);
      setQueueState((prev) => ({ ...prev, running: false }));
    }
  };

  const handleStopQueue = () => {
    abortedByUserRef.current = true;
    abortControllerRef.current?.abort();
  };

  const handleRegenerateSingleCut = async (key: string) => {
    if (!lanaInstalled) {
      setErrorMsg('개별 재생성을 사용하려면 스토어에서 Lana를 먼저 설치해 주세요.');
      return;
    }
    if (!selectedChar || queueState.running || regeneratingKey) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    abortedByUserRef.current = false;
    setRegeneratingKey(key);
    setErrorMsg(null);
    setNotice(null);

    const label = emotionByKey.get(key)?.shortLabelKo || key;
    setActiveCutPreview({ key, dataUrl: '', percent: 0, phase: '생성 준비 중...' });
    try {
      await runLanaSingleCut(key, controller.signal, (pct, phase, previewDataUrl) => {
        setActiveCutPreview((prev) => ({
          key,
          dataUrl: previewDataUrl || (prev?.key === key ? prev.dataUrl : ''),
          percent: pct,
          phase,
        }));
      });
      setNotice(
        saveToGalleryOnGenerate
          ? `'${label}' 컷을 새로 생성해 캐릭터 전용 에셋과 갤러리에 반영했습니다.`
          : `'${label}' 컷을 새로 생성해 공방·채팅에 즉시 자동 연동했습니다.`
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setNotice(`'${label}' 개별 재생성을 중단했습니다.`);
      } else {
        setErrorMsg(err instanceof Error ? err.message : '개별 재생성에 실패했습니다.');
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setActiveCutPreview(null);
      setRegeneratingKey(null);
    }
  };

  const handleUploadCutFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const key = pendingUploadKeyRef.current;
    pendingUploadKeyRef.current = null;
    if (!file || !key || !selectedChar) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const labelKo = emotionByKey.get(key)?.labelKo || key;
      const thumb = await generateLightweightThumbnail(dataUrl, 360, 0.78).catch(() => '');
      setExpressionThumbs((prev) => {
        if (thumb && thumb.startsWith('data:image/')) {
          return { ...prev, [key]: thumb };
        }
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
      await persistSingleExpressionCut(key, {
        emotionKey: key,
        label: labelKo,
        dataUrl,
        expressionTags: getTagsForEmotion(key),
        updatedAt: new Date().toISOString(),
      });
      setNotice(`'${labelKo}' 표정 이미지를 직접 업로드해 교체했습니다.`);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '이미지 업로드에 실패했습니다.');
    }
  };

  const handleUploadCustomRef = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setCustomRefImage(dataUrl);
      setUseRefImage(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '참조 이미지를 읽지 못했습니다.');
    }
  };

  const handleUploadSceneFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const key = pendingSceneUploadKeyRef.current;
    pendingSceneUploadKeyRef.current = null;
    if (!file || !key || !selectedChar) return;
    const targetScene = sceneItems.find((s) => s.key === key);
    if (!targetScene) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const thumb = await generateLightweightThumbnail(dataUrl, 480, 0.78).catch(() => '');
      await persistSingleSceneAsset(targetScene, dataUrl, thumb || undefined);
      setNotice(`${targetScene.label} 장면 에셋 이미지를 업로드해 반영했습니다.`);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '장면 이미지 업로드에 실패했습니다.');
    }
  };

  const runLanaSingleScene = useCallback(
    async (
      scene: AssetStudioSceneTemplateItem,
      signal: AbortSignal,
      onProgress?: (percent: number, phase: string, previewDataUrl?: string) => void
    ): Promise<string> => {
      const char = latestCharRef.current;
      if (!char) throw new Error('먼저 대상 캐릭터를 선택해 주세요.');
      const fullPrompt = buildCombinedScenePrompt({
        appearancePrompt: appearancePrompt || char.name,
        outfitPrompt,
        scenePrompt: scene.prompt || scene.label,
      });
      const resolvedSeed = seedLocked ? seedValue : -1;
      const activeLanaPreset = resolveActiveLanaPrefixPreset(settings);
      const baseStudio = resolveSdStudioSettings(settings.sdStudio);
      const genSettings: EngineSettings = {
        ...settings,
        imgSeed: resolvedSeed,
        imgDenoisingStrength: activeReferenceDataUrl ? denoisingStrength : settings.imgDenoisingStrength,
        imgPromptPrefix: activeLanaPreset.prefix,
        imgPromptSuffix: activeLanaPreset.suffix,
        imgNegativePrompt: negativePrompt.trim() || activeLanaPreset.negative || settings.imgNegativePrompt,
        pcServerSdUpscalerModel: '',
        sdStudio: {
          ...baseStudio,
          autoUpscale: false,
          sdPerModelSettings: {},
          generationOptions: { ...baseStudio.generationOptions, batchCount: 1 },
          hiresFix: {
            ...baseStudio.hiresFix,
            enabled: 'off',
            upscaler: 'Latent (bicubic antialiased)',
            upscalerModel: '',
          },
        },
      };
      const res = await runWithImageBackendLifecycle(
        genSettings,
        () =>
          generateStudioImage(genSettings, {
            prompt: fullPrompt,
            negativePrompt: genSettings.imgNegativePrompt,
            initImageDataUrl: activeReferenceDataUrl || undefined,
            promptOnly: false,
            batchCount: 1,
            overrideComfyWorkflowJson: char.comfyWorkflowJson?.trim() || undefined,
            overrideComfyWorkflowName: char.comfyWorkflowName?.trim() || undefined,
            comfyPromptMode: char.comfyPromptMode || 'append',
            overrideComfyWorkflowOverrides: char.comfyWorkflowOverrides,
            signal,
            onProgress: (prog) => {
              if (signal.aborted) return;
              const pct =
                typeof prog.percent === 'number' && Number.isFinite(prog.percent)
                  ? Math.max(0, Math.min(100, Math.round(prog.percent)))
                  : prog.step && prog.totalSteps
                    ? Math.round((prog.step / Math.max(1, prog.totalSteps)) * 100)
                    : 0;
              onProgress?.(pct, prog.phase || '장면 에셋 생성 중', prog.previewDataUrl);
            },
          }),
        {
          signal,
          activityLabel: `에셋 스튜디오 · ${scene.label}`,
          onStatus: (msg) => {
            if (!signal.aborted) onProgress?.(0, msg);
          },
        }
      );
      if (signal.aborted) {
        revokePcServerObjectUrl(res.dataUrl);
        const abortErr = new Error('생성이 중단되었습니다.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      let independentDataUrl: string;
      try {
        const rawUrl = typeof res.dataUrl === 'string' ? res.dataUrl.trim() : '';
        if (rawUrl.startsWith('data:image/')) {
          independentDataUrl = rawUrl;
        } else {
          const persisted = await persistableImageDataUrlFromUrl(rawUrl);
          independentDataUrl = persisted.startsWith('data:image/')
            ? persisted
            : await ensureIndependentImageDataUrl(persisted);
        }
      } finally {
        revokePcServerObjectUrl(res.dataUrl);
      }
      const cleanSceneKey = normalizeAssetStudioSceneKey(scene.key || scene.name || scene.label);
      const thumbnailDataUrl = await generateLightweightThumbnail(
        independentDataUrl,
        480,
        0.78
      ).catch(() => '');
      if (res.width && res.height && cleanSceneKey) {
        setImageAspectByKey((prev) => ({
          ...prev,
          [`scene:${cleanSceneKey}`]: `${res.width} / ${res.height}`,
        }));
      }
      if (saveToGalleryOnGenerate) {
        const nowIso = new Date().toISOString();
        const dims =
          res.width && res.height
            ? { width: res.width, height: res.height }
            : await probeImageDimensions(independentDataUrl);
        if (dims.width > 0 && dims.height > 0 && cleanSceneKey) {
          setImageAspectByKey((prev) => ({
            ...prev,
            [`scene:${cleanSceneKey}`]: `${dims.width} / ${dims.height}`,
          }));
        }
        const resolvedSource =
          res.backend === 'comfyui' || res.backend === 'forge' || res.backend === 'sd'
            ? ('webui' as const)
            : ('chat' as const);
        const galleryItem: GeneratedImageItem = {
          id: `asset-studio-scene-${char.id}-${cleanSceneKey}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          dataUrl: independentDataUrl,
          ...(thumbnailDataUrl && thumbnailDataUrl !== independentDataUrl
            ? { thumbnailDataUrl }
            : {}),
          mediaType: 'image',
          prompt: fullPrompt,
          negativePrompt: genSettings.imgNegativePrompt,
          width: dims.width,
          height: dims.height,
          steps: genSettings.imgSteps,
          cfgScale: genSettings.imgCfgScale,
          sampler: genSettings.imgSampler,
          seed: res.seed,
          model: res.model,
          backend: res.backend,
          source: resolvedSource,
          createdAt: nowIso,
        };
        await saveGalleryImageToIdb(galleryItem, { force: true });
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('kora:gallery-updated', { detail: { addedCount: 1 } })
          );
        }
      }
      await persistSingleSceneAsset(scene, independentDataUrl, thumbnailDataUrl || undefined);
      return independentDataUrl;
    },
    [
      activeReferenceDataUrl,
      appearancePrompt,
      denoisingStrength,
      negativePrompt,
      outfitPrompt,
      persistSingleSceneAsset,
      saveToGalleryOnGenerate,
      seedLocked,
      seedValue,
      settings,
    ]
  );

  const handleGenerateSingleScene = async (scene: AssetStudioSceneTemplateItem) => {
    if (!lanaInstalled) {
      setErrorMsg('장면 에셋을 생성하려면 스토어에서 Lana를 먼저 설치해 주세요.');
      return;
    }
    if (!selectedChar || busy) return;
    const ctrl = new AbortController();
    abortControllerRef.current = ctrl;
    abortedByUserRef.current = false;
    setGeneratingSceneKey(scene.key);
    setActiveScenePreview({ key: scene.key, dataUrl: '', percent: 0, phase: '장면 생성 준비 중...' });
    setErrorMsg(null);
    setNotice(null);
    try {
      await runLanaSingleScene(scene, ctrl.signal, (pct, phase, previewDataUrl) => {
        setActiveScenePreview((prev) => ({
          key: scene.key,
          dataUrl: previewDataUrl || (prev?.key === scene.key ? prev.dataUrl : ''),
          percent: pct,
          phase,
        }));
      });
      setNotice(
        saveToGalleryOnGenerate
          ? `${scene.label} 장면 에셋을 생성해 캐릭터 전용 에셋과 갤러리에 함께 저장했습니다.`
          : `${scene.label} 장면 에셋을 생성해 캐릭터에 바로 저장했습니다.`
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setNotice(`${scene.label} 장면 생성을 중단했습니다.`);
      } else {
        setErrorMsg(err instanceof Error ? err.message : '장면 에셋 생성에 실패했습니다.');
      }
    } finally {
      if (abortControllerRef.current === ctrl) abortControllerRef.current = null;
      setActiveScenePreview(null);
      setGeneratingSceneKey(null);
    }
  };

  const handleRunSceneBatchQueue = async (overrideKeys?: string[]) => {
    if (!lanaInstalled) {
      setErrorMsg('장면 에셋을 생성하려면 스토어에서 Lana를 먼저 설치해 주세요.');
      return;
    }
    const targets =
      Array.isArray(overrideKeys) && overrideKeys.length > 0
        ? sceneItems.filter((s) => overrideKeys.includes(s.key))
        : sceneItems.filter((s) => s.enabled);
    if (!selectedChar || targets.length === 0 || busy) {
      if (targets.length === 0) setErrorMsg('생성할 장면 에셋을 1개 이상 선택해 주세요.');
      return;
    }
    const ctrl = new AbortController();
    abortControllerRef.current = ctrl;
    abortedByUserRef.current = false;
    setSceneQueueRunning(true);
    setErrorMsg(null);
    setNotice(null);
    setFailedSceneItems([]);

    try {
      const outcome = await runAssetBatchQueueWithRetry({
        items: targets.map((sc) => ({ key: sc.key, label: sc.label, scene: sc })),
        signal: ctrl.signal,
        isUserAborted: () => abortedByUserRef.current,
        retryDelayMs: 1500,
        maxRetries: 1,
        runItem: async (item, idx, attempt) => {
          if (idx > 0 && attempt === 0) {
            await yieldForWebViewGc(ASSET_STUDIO_INTER_CUT_YIELD_MS, ctrl.signal);
            if (ctrl.signal.aborted || abortedByUserRef.current) {
              const abortErr = new Error('생성이 중단되었습니다.');
              abortErr.name = 'AbortError';
              throw abortErr;
            }
          }
          setGeneratingSceneKey(item.key);
          setActiveScenePreview({
            key: item.key,
            dataUrl: '',
            percent: 0,
            phase: attempt > 0 ? '일시 오류로 재시도 중...' : '장면 생성 준비 중...',
          });
          try {
            await runLanaSingleScene(item.scene, ctrl.signal, (pct, phase, previewDataUrl) => {
              setActiveScenePreview((prev) => ({
                key: item.key,
                dataUrl: previewDataUrl || (prev?.key === item.key ? prev.dataUrl : ''),
                percent: pct,
                phase,
              }));
            });
          } finally {
            setActiveScenePreview((prev) => (prev && prev.dataUrl ? { ...prev, dataUrl: '' } : prev));
            setActiveScenePreview(null);
          }
        },
        onRetry: (item) => {
          setActiveScenePreview({
            key: item.key,
            dataUrl: '',
            percent: 0,
            phase: '응답 지연으로 1.5초 후 자동 재시도 중...',
          });
        },
        onItemSuccess: () => {
          setActiveScenePreview((prev) => (prev && prev.dataUrl ? { ...prev, dataUrl: '' } : prev));
          setActiveScenePreview(null);
        },
        onItemFailure: () => {
          setActiveScenePreview((prev) => (prev && prev.dataUrl ? { ...prev, dataUrl: '' } : prev));
          setActiveScenePreview(null);
        },
      });

      setFailedSceneItems(outcome.failedItems);

      if (outcome.aborted) {
        setNotice(`장면 생성을 중단했습니다 · 완성된 ${outcome.completedCount}장 보존됨`);
      } else if (outcome.failedItems.length > 0) {
        const failedNames = outcome.failedItems.map((f) => f.label).join(', ');
        setErrorMsg(
          `장면 완료 ${outcome.completedCount}장 · 실패 ${outcome.failedItems.length}장 (${failedNames}). 실패한 장면만 다시 생성할 수 있습니다.`
        );
      } else {
        setNotice(
          saveToGalleryOnGenerate
            ? `${selectedChar.name}의 장면 에셋 ${outcome.completedCount}장을 캐릭터 전용 에셋과 갤러리에 함께 저장했습니다.`
            : `${selectedChar.name}의 장면 에셋 ${outcome.completedCount}장을 생성해 저장했습니다.`
        );
      }
    } finally {
      if (abortControllerRef.current === ctrl) abortControllerRef.current = null;
      setActiveScenePreview(null);
      setGeneratingSceneKey(null);
      setSceneQueueRunning(false);
    }
  };

  const buildCurrentTemplateObject = useCallback(
    () =>
      buildAssetStudioTemplate({
        appearance: appearancePrompt,
        outfit: outfitPrompt,
        negativePrompt,
        seed: seedValue,
        seedLocked,
        showSensitive,
        moodPresetId,
        customMoodTags,
        selectedKeys,
        tagOverrides,
        customEmotions,
        savedExpressions: selectedChar?.expressionImages,
        scenes: sceneItems,
        savedAssets: selectedChar?.assets,
      }),
    [
      appearancePrompt,
      outfitPrompt,
      negativePrompt,
      seedValue,
      seedLocked,
      showSensitive,
      moodPresetId,
      customMoodTags,
      selectedKeys,
      tagOverrides,
      customEmotions,
      selectedChar?.expressionImages,
      selectedChar?.assets,
      sceneItems,
    ]
  );

  const applyTemplateFromRawJson = useCallback(
    (rawText: string, sourceLabel: string, scopeOverride?: AssetStudioImportScope): boolean => {
      const effectiveScope: AssetStudioImportScope = scopeOverride ?? importScope;
      const parsed = parseAndNormalizeAssetStudioTemplate(rawText, {
        showSensitive,
        fallbackAppearance: appearancePrompt,
        fallbackOutfit: outfitPrompt,
        fallbackNegativePrompt: negativePrompt,
        fallbackSeed: seedValue,
        fallbackSeedLocked: seedLocked,
      });
      if (!parsed.ok) {
        setErrorMsg(parsed.error);
        setJsonModalError(parsed.error);
        return false;
      }
      const merged = mergeAssetStudioTemplateIntoState(
        {
          appearance: appearancePrompt,
          outfit: outfitPrompt,
          negativePrompt,
          seed: seedValue,
          seedLocked,
          moodPresetId,
          customMoodTags,
          tagOverrides,
          customEmotions,
          selectedKeys,
          scenes: sceneItems,
        },
        parsed.template,
        showSensitive,
        effectiveScope
      );
      if (effectiveScope === 'all' || effectiveScope === 'normal') {
        setAppearancePrompt(merged.appearance);
        setOutfitPrompt(merged.outfit);
        setNegativePrompt(merged.negativePrompt);
        setSeedValue(merged.seed);
        setSeedLocked(merged.seedLocked);
        setCustomEmotions(merged.customEmotions);
      }
      if ((effectiveScope === 'all' || effectiveScope === 'extended') && showSensitive) {
        setMoodPresetId(merged.moodPresetId);
        setCustomMoodTags(merged.customMoodTags);
      }
      if (effectiveScope !== 'scenes') {
        setTagOverrides(merged.tagOverrides);
        setSelectedKeys(merged.selectedKeys);
        setPresetMode('custom');
      }
      if ((effectiveScope === 'all' || effectiveScope === 'scenes') && Array.isArray(merged.scenes)) {
        setSceneItems(merged.scenes);
        // Persist any imported scene items that include image dataUrls onto the character
        const current = latestCharRef.current;
        if (current) {
          const importedWithImages = merged.scenes.filter((s) => Boolean(s.dataUrl));
          if (importedWithImages.length > 0) {
            const nowIso = new Date().toISOString();
            const assetMap = new Map<string, CharxAsset>();
            for (const existingAsset of current.assets || []) {
              const nk = normalizeSceneAssetKey(existingAsset);
              if (nk) assetMap.set(nk, existingAsset);
            }
            for (const sc of importedWithImages) {
              const nextAsset: CharxAsset = {
                name: sc.name || sc.key,
                alias: sc.label || sc.name || sc.key,
                type: 'image/png',
                ext: 'png',
                dataUrl: sc.dataUrl!,
                ...(sc.prompt ? { prompt: sc.prompt } : {}),
                updatedAt: nowIso,
              };
              const nk = normalizeSceneAssetKey(nextAsset);
              if (nk) {
                assetMap.set(nk, nextAsset);
                void upsertCharAssetInIdb(current.id, nextAsset);
              }
            }
            const nextCard: CharacterCard = {
              ...current,
              assets: Array.from(assetMap.values()),
              updatedAt: nowIso,
            };
            latestCharRef.current = nextCard;
            onUpdateCharacter(nextCard);
          }
        }
      }
      setJsonModalError(null);
      setErrorMsg(null);
      const scopeLabel =
        IMPORT_SCOPE_OPTIONS.find((opt) => opt.value === effectiveScope)?.label || '전체 반영';
      const warnSuffix = parsed.warnings.length > 0 ? ` · ${parsed.warnings[0]}` : '';
      setNotice(`${sourceLabel} · ${scopeLabel} 완료${warnSuffix}`);
      return true;
    },
    [
      importScope,
      showSensitive,
      appearancePrompt,
      outfitPrompt,
      negativePrompt,
      seedValue,
      seedLocked,
      moodPresetId,
      customMoodTags,
      tagOverrides,
      customEmotions,
      selectedKeys,
      sceneItems,
      onUpdateCharacter,
    ]
  );

  const handleExportTemplateJson = async () => {
    try {
      const tpl = buildCurrentTemplateObject();
      const jsonStr = JSON.stringify(tpl, null, 2);
      const safeName = (selectedChar?.name || 'character')
        .replace(/[^a-zA-Z0-9가-힣_-]+/g, '_')
        .slice(0, 40);
      const fileName = `${safeName || 'character'}-asset-template.json`;
      const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
      await downloadBlobCrossPlatform(blob, fileName);
      setErrorMsg(null);
      setNotice(`JSON 템플릿 파일 ${fileName} 내보내기를 완료했습니다.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'JSON 템플릿 내보내기에 실패했습니다.');
    }
  };

  const handleImportTemplateFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      applyTemplateFromRawJson(text, `JSON 파일 ${file.name}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'JSON 파일을 읽지 못했습니다.');
    }
  };

  const handleOpenJsonModal = () => {
    const tpl = buildCurrentTemplateObject();
    setJsonDraftText(JSON.stringify(tpl, null, 2));
    setJsonModalError(null);
    setJsonCopied(false);
    setJsonModalOpen(true);
  };

  const handleCopyJsonText = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(jsonDraftText);
      } else if (typeof document !== 'undefined') {
        const ta = document.createElement('textarea');
        ta.value = jsonDraftText;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setJsonCopied(true);
      showBottomToast('JSON 템플릿 텍스트를 클립보드에 복사했습니다.');
      window.setTimeout(() => setJsonCopied(false), 1800);
    } catch {
      showBottomToast('클립보드 복사에 실패했습니다. 텍스트를 직접 선택해 복사해 주세요.', true);
    }
  };

  const handleAiAutoFillScoped = async (scope: AssetStudioAiScope) => {
    if (!selectedChar) {
      setErrorMsg('먼저 대상 캐릭터를 선택해 주세요.');
      return;
    }
    if (aiFillingScope === scope) {
      aiAbortRef.current?.abort();
      return;
    }
    if (aiFillingScope) return;
    const ctrl = new AbortController();
    aiAbortRef.current = ctrl;
    setAiFillingScope(scope);
    setErrorMsg(null);
    setNotice(null);
    const scopeTitle =
      scope === 'normal'
        ? '일반 표정 AI 생성'
        : scope === 'extended'
          ? '확장 표정 AI 생성'
          : '장면 에셋 AI 생성';
    const userRequest =
      scope === 'normal'
        ? normalAiRequest
        : scope === 'extended'
          ? extendedAiRequest
          : sceneAiRequest;
    try {
      const currentTpl = buildCurrentTemplateObject();
      const { systemInstruction, userPrompt } = buildAssetStudioAiFillMessages({
        character: selectedChar,
        currentTemplate: currentTpl,
        userRequest,
        showSensitive,
        scope,
      });
      const llmRes = await runWithLocalLlmLifecycle(
        settings,
        models,
        () =>
          sendLocalLlmChat(
            settings,
            systemInstruction,
            [{ role: 'user', content: userPrompt }],
            ctrl.signal
          ),
        { activityKind: 'llm', activityLabel: `에셋 스튜디오 · ${scopeTitle}` }
      );
      if (ctrl.signal.aborted) {
        setNotice(`${scopeTitle}을 중단했습니다.`);
        return;
      }
      const rawReply = (llmRes?.text || '').trim();
      if (!rawReply) {
        throw new Error('AI 응답이 비어 있습니다. 연결된 언어 모델 상태를 확인해 주세요.');
      }
      applyTemplateFromRawJson(rawReply, scopeTitle, scope);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setNotice(`${scopeTitle}을 중단했습니다.`);
      } else {
        setErrorMsg(
          err instanceof Error
            ? `${scopeTitle} 실패 · ${err.message}`
            : `${scopeTitle}에 실패했습니다. 연결된 언어 모델 설정을 확인해 주세요.`
        );
      }
    } finally {
      if (aiAbortRef.current === ctrl) {
        aiAbortRef.current = null;
      }
      setAiFillingScope(null);
    }
  };

  const busy =
    queueState.running ||
    sceneQueueRunning ||
    Boolean(regeneratingKey) ||
    Boolean(generatingSceneKey) ||
    Boolean(aiFillingScope);

  return (
    <div className="kora-studio-canvas relative flex-1 flex flex-col min-h-0 overflow-hidden">
      <input
        ref={cutUploadInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void handleUploadCutFile(e)}
      />
      <input
        ref={sceneUploadInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void handleUploadSceneFile(e)}
      />
      <input
        ref={refImageInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void handleUploadCustomRef(e)}
      />
      <input
        ref={jsonFileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => void handleImportTemplateFile(e)}
      />

      {/* Slim Header */}
      <header className="kora-header pt-[var(--safe-top)] px-3 sm:px-4 shrink-0 z-20">
        <div className="min-h-[56px] py-1.5 max-w-6xl xl:max-w-[1320px] mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="kora-press touch-target rounded-full flex items-center justify-center text-[var(--kora-text)] hover:bg-black/5 dark:hover:bg-white/[0.06] shrink-0"
                aria-label="뒤로 가기"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <Palette className="w-4 h-4 text-fuchsia-500 shrink-0" />
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-[var(--kora-text)] truncate">
                에셋 스튜디오
              </h1>
              <p className="text-[12px] text-[var(--kora-text-muted)] truncate">
                외형·의상 고정 표정 번들 생성 · 저장됨 <CountUpNumber value={savedCount} suffix="컷" />
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="asset-studio-reset-shared-btn"
              disabled={busy}
              onClick={() => setResetSharedConfirmOpen(true)}
              className="kora-btn-glass kora-press min-h-[42px] px-3 rounded-xl text-xs font-semibold text-[var(--kora-danger)] border-[var(--kora-danger)]/30 inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-45"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span>초기화</span>
            </button>
            {lanaInstalled && onOpenLana && (
              <button
                type="button"
                onClick={onOpenLana}
                className="kora-btn-glass kora-press min-h-[42px] px-3 rounded-xl text-xs font-semibold text-[var(--kora-text)] inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                <span>Lana 설정</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-4 pt-3 pb-[max(2.5rem,var(--safe-bottom))]">
        <div className="max-w-6xl xl:max-w-[1320px] mx-auto space-y-4">
          {/* Missing Lana Guidance Banner */}
          {!lanaInstalled && (
            <section
              data-testid="asset-studio-lana-missing"
              className="kora-surface rounded-2xl p-4 border border-amber-500/30 bg-amber-500/[0.06] space-y-2.5"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1 space-y-1">
                  <h2 className="text-xs font-bold text-[var(--kora-text)]">
                    Lana 이미지 생성 앱이 아직 설치되지 않았습니다
                  </h2>
                  <p className="text-xs text-[var(--kora-text-secondary)] leading-relaxed">
                    에셋 스튜디오는 Lana 이미지 생성 기능을 호출해 표정 번들을 제작합니다. 스토어에서 Lana를 설치하면 자동 생성을 바로 이용할 수 있으며, 그 전에도 직접 이미지 업로드·교체는 사용할 수 있습니다.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 pl-6">
                <button
                  type="button"
                  onClick={onOpenStore}
                  className="h-9 px-3.5 rounded-xl bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Store className="w-3.5 h-3.5" />
                  <span>스토어에서 Lana 설치하기</span>
                </button>
              </div>
            </section>
          )}

          {/* Notices & Errors */}
          {notice && (
            <div className="rounded-xl px-3.5 py-2.5 text-xs font-medium bg-emerald-500/12 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-[12px] opacity-75 hover:opacity-100 shrink-0"
              >
                닫기
              </button>
            </div>
          )}
          {errorMsg && (
            <div className="rounded-xl px-3.5 py-2.5 text-xs font-medium bg-rose-500/12 border border-rose-500/25 text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="text-[12px] opacity-75 hover:opacity-100 shrink-0"
              >
                닫기
              </button>
            </div>
          )}

          {/* 1. Target Character Selector */}
          <section className="kora-surface rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <User className="w-4 h-4 text-[var(--kora-accent)] shrink-0" />
                <h2 className="text-xs font-bold text-[var(--kora-text)]">
                  대상 캐릭터 선택
                </h2>
              </div>
              {selectedChar && (
                <button
                  type="button"
                  data-testid="asset-studio-sync-now-btn"
                  disabled={busy || syncingAssets}
                  onClick={() => void runCharacterExpressionSync(selectedChar, { silent: false })}
                  className="kora-btn-glass min-h-[36px] px-3 rounded-xl text-[12px] font-semibold text-[var(--kora-text)] inline-flex items-center gap-1.5 disabled:opacity-45 shrink-0"
                >
                  {syncingAssets ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--kora-accent)]" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5 text-[var(--kora-accent)]" />
                  )}
                  <span>현재 에셋 이 캐릭터에 즉시 동기화</span>
                </button>
              )}
            </div>
            <p className="text-[12px] text-[var(--kora-text-muted)] leading-relaxed">
              생성·업로드된 표정은 캐릭터 전용 독립 저장소에 즉시 저장되어 공방·채팅에 바로 반영되며, 갤러리에서 이미지를 삭제해도 절대 손실되지 않습니다.
            </p>

            {characters.length === 0 ? (
              <p className="text-xs text-[var(--kora-text-secondary)]">
                등록된 캐릭터가 없습니다. 먼저 캐릭터를 만들어 주세요.
              </p>
            ) : (
              <div className="rona-scroll-fade-x flex gap-2 overflow-x-auto pb-1 no-scrollbar">
                {characters.map((c) => {
                  const isSelected = selectedChar?.id === c.id;
                  const inMemCount = Object.keys(c.expressionImages || {}).length;
                  const count =
                    inMemCount > 0 ? inMemCount : expressionCountsByChar?.[c.id] || 0;
                  const resolvedCharAvatar =
                    idbMediaByChar[c.id]?.avatar || charAvatarsById[c.id] || c.avatar || '';
                  return (
                    <button
                      key={c.id}
                      type="button"
                      disabled={busy}
                      onClick={() => onSelectChar(c.id)}
                      className={`rona-spring-press shrink-0 min-h-[46px] px-2.5 py-1.5 rounded-xl border flex items-center gap-2 transition-colors ${
                        isSelected
                          ? 'bg-[var(--kora-accent-soft)] border-[var(--kora-accent)] text-[var(--kora-text)]'
                          : 'bg-black/[0.025] dark:bg-white/[0.03] border-[var(--kora-border)] text-[var(--kora-text-secondary)] hover:bg-black/[0.05] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      <CharacterAvatar
                        src={resolvedCharAvatar}
                        charId={c.id}
                        fallbackLabel={c.name}
                        alt={c.name}
                        position={c.avatarPosition}
                        className="w-7 h-7 rounded-lg shrink-0 text-[12px]"
                      />
                      <div className="text-left min-w-0">
                        <p className="text-xs font-semibold truncate max-w-[110px]">{c.name}</p>
                        <p className="text-[12px] text-[var(--kora-text-muted)] tabular-nums">
                          표정 <CountUpNumber value={count} suffix="컷" />
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* 1.5 JSON Template Export / Selective Import Toolbar */}
          {selectedChar && (
            <section
              data-testid="asset-studio-ai-autofill"
              className="kora-surface rounded-2xl p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FileJson className="w-4 h-4 text-[var(--kora-accent)] shrink-0" />
                  <h2 className="text-xs font-bold text-[var(--kora-text)]">
                    에셋 템플릿 JSON 내보내기 · 불러오기
                  </h2>
                </div>
                <span className="text-xs text-[var(--kora-text-muted)]">
                  일반 표정 · 확장 표정 · 장면 에셋 통합 지원
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="space-y-1 block">
                  <span className="block text-xs font-semibold text-[var(--kora-text-secondary)]">
                    불러오기 반영 범위
                  </span>
                  <select
                    data-testid="asset-studio-import-scope"
                    aria-label="불러오기 반영 범위"
                    value={importScope}
                    disabled={busy}
                    onChange={(e) => setImportScope(e.target.value as AssetStudioImportScope)}
                    className="kora-input w-full min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-xs font-semibold text-[var(--kora-text)]"
                  >
                    {IMPORT_SCOPE_OPTIONS.filter(
                      (opt) => showSensitive || opt.value !== 'extended'
                    ).map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="grid grid-cols-3 gap-1.5 items-end">
                  <button
                    type="button"
                    data-testid="asset-studio-export-json"
                    disabled={busy}
                    onClick={() => void handleExportTemplateJson()}
                    className="kora-btn-glass min-h-[44px] min-w-0 overflow-hidden px-2.5 rounded-xl text-xs font-semibold text-[var(--kora-text)] inline-flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-45"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>내보내기</span>
                  </button>
                  <button
                    type="button"
                    data-testid="asset-studio-import-json"
                    disabled={busy}
                    onClick={() => jsonFileInputRef.current?.click()}
                    className="kora-btn-glass min-h-[44px] min-w-0 overflow-hidden px-2.5 rounded-xl text-xs font-semibold text-[var(--kora-text)] inline-flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-45"
                  >
                    <Upload className="w-3.5 h-3.5 shrink-0" />
                    <span>불러오기</span>
                  </button>
                  <button
                    type="button"
                    data-testid="asset-studio-json-modal-btn"
                    disabled={busy}
                    onClick={handleOpenJsonModal}
                    className="kora-btn-glass min-h-[44px] min-w-0 overflow-hidden px-2.5 rounded-xl text-xs font-semibold text-[var(--kora-text)] inline-flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-45"
                  >
                    <Code2 className="w-3.5 h-3.5 shrink-0" />
                    <span>JSON 편집</span>
                  </button>
                </div>
              </div>
              <p className="text-xs text-[var(--kora-text-muted)]">
                반영 범위를 선택해 불러오면 지정한 영역만 안전하게 갱신되고 다른 영역 데이터는 그대로 유지됩니다.
              </p>
            </section>
          )}

          {/* 2. Fixed Appearance & Outfit Base Prompt + Consistency Controls */}
          {selectedChar && (
            <section className="kora-surface rounded-2xl p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-fuchsia-500 shrink-0" />
                  <h2 className="text-xs font-bold text-[var(--kora-text)]">
                    외형 · 의상 공통 베이스 프롬프트
                  </h2>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const draft = buildCharacterBasePromptDraft(selectedChar);
                    setAppearancePrompt(draft.appearancePrompt);
                    setOutfitPrompt(draft.outfitPrompt);
                    setNotice('캐릭터 카드의 외형·의상 초안을 다시 불러왔습니다.');
                  }}
                  className="kora-btn-glass h-7 px-2.5 rounded-lg text-[12px] font-medium text-[var(--kora-text-secondary)] inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>캐릭터 정보에서 불러오기</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[12px] font-semibold text-[var(--kora-text-secondary)]">
                    고정 외형 (얼굴 · 헤어 · 눈동자)
                  </label>
                  <textarea
                    rows={3}
                    value={appearancePrompt}
                    disabled={busy}
                    onChange={(e) => setAppearancePrompt(e.target.value)}
                    placeholder="예: 1girl, silver long hair, blue eyes, gentle features, detailed anime portrait"
                    className="kora-input w-full min-h-[88px] rounded-xl px-3.5 py-2.5 text-xs text-[var(--kora-text)]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[12px] font-semibold text-[var(--kora-text-secondary)]">
                    고정 의상
                  </label>
                  <textarea
                    rows={3}
                    value={outfitPrompt}
                    disabled={busy}
                    onChange={(e) => setOutfitPrompt(e.target.value)}
                    placeholder="예: white blouse, navy blazer, ribbon tie"
                    className="kora-input w-full min-h-[88px] rounded-xl px-3.5 py-2.5 text-xs text-[var(--kora-text)]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[12px] font-semibold text-[var(--kora-text-secondary)]">
                  네거티브 프롬프트 (공통)
                </label>
                <input
                  type="text"
                  value={negativePrompt}
                  disabled={busy}
                  onChange={(e) => setNegativePrompt(e.target.value)}
                  className="kora-input w-full min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-xs text-[var(--kora-text)]"
                />
              </div>

              {/* Consistency Row: Seed Lock + Reference img2img */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="kora-glass-tile rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--kora-text)] flex items-center gap-1.5">
                      {seedLocked ? (
                        <Lock className="w-3.5 h-3.5 text-[var(--kora-accent)]" />
                      ) : (
                        <Unlock className="w-3.5 h-3.5 text-[var(--kora-text-muted)]" />
                      )}
                      시드(Seed) 고정
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      role="switch"
                      aria-checked={seedLocked}
                      onClick={() => setSeedLocked((v) => !v)}
                      className={`h-6 w-11 rounded-full transition-colors p-0.5 ${
                        seedLocked ? 'bg-[var(--kora-accent)]' : 'bg-slate-400/35'
                      }`}
                    >
                      <span
                        className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                          seedLocked ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      disabled={busy || !seedLocked}
                      value={seedValue}
                      onChange={(e) => {
                        const parsed = parseInt(e.target.value, 10);
                        if (Number.isFinite(parsed) && parsed >= 0) setSeedValue(parsed);
                      }}
                      className="kora-input flex-1 min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-xs font-mono text-[var(--kora-text)] disabled:opacity-50"
                    />
                    <button
                      type="button"
                      disabled={busy || !seedLocked}
                      onClick={() => setSeedValue(generateRandomSeed())}
                      className="kora-btn-glass min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs text-[var(--kora-text)] inline-flex items-center gap-1 disabled:opacity-50"
                      title="새 랜덤 시드 뽑기"
                    >
                      <Dices className="w-3.5 h-3.5" />
                      <span>랜덤</span>
                    </button>
                  </div>
                </div>

                <div className="kora-glass-tile rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--kora-text)] flex items-center gap-1.5">
                      <ImageIcon className="w-3.5 h-3.5 text-[var(--kora-accent)]" />
                      대표 이미지 참조 (img2img 일관성)
                    </span>
                    <button
                      type="button"
                      disabled={busy || (!selectedChar.avatar && !customRefImage)}
                      role="switch"
                      aria-checked={useRefImage}
                      onClick={() => setUseRefImage((v) => !v)}
                      className={`h-6 w-11 rounded-full transition-colors p-0.5 disabled:opacity-45 ${
                        useRefImage ? 'bg-[var(--kora-accent)]' : 'bg-slate-400/35'
                      }`}
                    >
                      <span
                        className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                          useRefImage ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-[12px] text-[var(--kora-text-muted)] shrink-0">
                        변화 강도 {denoisingStrength.toFixed(2)}
                      </span>
                      <input
                        type="range"
                        min={0.35}
                        max={0.75}
                        step={0.05}
                        disabled={busy || !useRefImage}
                        value={denoisingStrength}
                        onChange={(e) => setDenoisingStrength(parseFloat(e.target.value))}
                        className="lana-range-slider flex-1 min-w-0"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => refImageInputRef.current?.click()}
                      className="kora-btn-glass min-h-[36px] px-2.5 rounded-lg text-[12px] text-[var(--kora-text-secondary)] shrink-0"
                    >
                      참조 교체
                    </button>
                  </div>
                </div>
              </div>

              {/* Isolated Character Storage vs Optional Gallery Copy Toggle */}
              <div className="kora-glass-tile rounded-xl p-3 flex items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <span className="block text-xs font-semibold text-[var(--kora-text)]">
                    생성 시 갤러리에도 함께 저장
                  </span>
                  <p className="text-[12px] text-[var(--kora-text-muted)]">
                    표정과 장면 에셋을 생성할 때 통합 갤러리에도 함께 보관합니다. 꺼두면 캐릭터 전용 에셋에만 저장되며, 갤러리에서 삭제해도 캐릭터 에셋은 유지됩니다.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="asset-studio-save-gallery-toggle"
                  disabled={busy}
                  role="switch"
                  aria-checked={saveToGalleryOnGenerate}
                  aria-label="생성 시 갤러리에도 함께 저장"
                  onClick={handleToggleSaveToGallery}
                  className={`h-6 w-11 rounded-full transition-colors p-0.5 shrink-0 disabled:opacity-45 ${
                    saveToGalleryOnGenerate ? 'bg-[var(--kora-accent)]' : 'bg-slate-400/35'
                  }`}
                >
                  <span
                    className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                      saveToGalleryOnGenerate ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </section>
          )}

          {/* 3. Normal Expressions Section (with isolated Normal AI prompt generation) */}
          {selectedChar && (
            <section className="kora-surface rounded-2xl p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-bold text-[var(--kora-text)]">
                  일반 표정 에셋 · {selectedKeys.length}종 선택됨
                </h2>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'core6', label: '핵심 6종' },
                      { id: 'base13', label: '기본 13종 전체' },
                      { id: 'custom', label: '직접 선택' },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={busy}
                      onClick={() => applyPresetSelection(preset.id)}
                      className={`min-h-[42px] px-3 rounded-xl text-xs font-semibold border whitespace-nowrap transition-colors ${
                        presetMode === preset.id
                          ? 'bg-[var(--kora-accent-soft)] border-[var(--kora-accent)] text-[var(--kora-accent-text)]'
                          : 'bg-black/[0.025] dark:bg-white/[0.03] border-[var(--kora-border)] text-[var(--kora-text-secondary)]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setAddingCustomOpen((v) => !v)}
                    className="kora-btn-glass min-h-[42px] px-3 rounded-xl text-xs font-semibold text-[var(--kora-text)] inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 text-[var(--kora-accent)]" />
                    <span>새 표정 추가</span>
                  </button>
                </div>
              </div>

              {/* Isolated AI Prompt Generation for Normal Expressions Only */}
              <div className="kora-glass-tile rounded-xl p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--kora-text)]">
                  <Wand2 className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                  <span>일반 표정 전용 AI 프롬프트 생성</span>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    data-testid="asset-studio-ai-normal-input"
                    disabled={busy && aiFillingScope !== 'normal'}
                    value={normalAiRequest}
                    onChange={(e) => setNormalAiRequest(e.target.value)}
                    placeholder="예: 수채화 애니풍, 단정한 교복, 밝고 섬세한 일반 표정 강조"
                    className="kora-input w-full sm:flex-1 min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-xs text-[var(--kora-text)]"
                  />
                  <button
                    type="button"
                    data-testid="asset-studio-ai-normal-btn"
                    disabled={busy && aiFillingScope !== 'normal'}
                    onClick={() => void handleAiAutoFillScoped('normal')}
                    className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45 ${
                      aiFillingScope === 'normal'
                        ? 'bg-[var(--kora-danger)] text-[var(--kora-accent-ink)]'
                        : 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                    }`}
                  >
                    {aiFillingScope === 'normal' ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>생성 중 · 중단</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>일반 표정 AI 생성</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="text-xs text-[var(--kora-text-muted)]">
                  일반 표정 항목만 갱신하며 확장 표정과 장면 에셋은 변경하지 않습니다.
                </p>
              </div>

              {addingCustomOpen && (
                <div className="kora-glass-tile rounded-xl p-3 space-y-2">
                  <p className="text-[12px] font-semibold text-[var(--kora-text)]">
                    사용자 커스텀 표정 추가
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={newCustomKey}
                      onChange={(e) => setNewCustomKey(e.target.value)}
                      placeholder="표정 키 (예: smug_wink)"
                      className="kora-input min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-xs text-[var(--kora-text)]"
                    />
                    <input
                      type="text"
                      value={newCustomLabel}
                      onChange={(e) => setNewCustomLabel(e.target.value)}
                      placeholder="표시 이름 (예: 도도한 미소)"
                      className="kora-input min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-xs text-[var(--kora-text)]"
                    />
                    <input
                      type="text"
                      value={newCustomTags}
                      onChange={(e) => setNewCustomTags(e.target.value)}
                      placeholder="영문 표정 태그 (예: smug grin, tilted head)"
                      className="kora-input min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-xs text-[var(--kora-text)]"
                    />
                  </div>
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setAddingCustomOpen(false)}
                      className="kora-btn-glass h-7 px-3 rounded-lg text-[12px] text-[var(--kora-text-secondary)]"
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      onClick={handleAddCustomEmotion}
                      className="h-7 px-3 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-[12px] font-semibold"
                    >
                      추가
                    </button>
                  </div>
                </div>
              )}

              {/* Base 13 + Custom Emotions List */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {[...allDisplayEmotions.baseList, ...allDisplayEmotions.customList].map((item) => {
                  const checked = selectedKeys.includes(item.key);
                  const hasSaved = Boolean(savedExpressions[item.key]?.dataUrl);
                  return (
                    <div
                      key={item.key}
                      className={`rounded-xl p-2.5 border space-y-1.5 transition-colors ${
                        checked
                          ? 'bg-[var(--kora-accent-soft)]/50 border-[var(--kora-accent)]/45'
                          : 'bg-black/[0.02] dark:bg-white/[0.02] border-[var(--kora-border)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => toggleEmotionKey(item.key)}
                          className="flex items-center gap-2 min-w-0 text-left flex-1"
                        >
                          {checked ? (
                            <CheckSquare className="w-4 h-4 text-[var(--kora-accent)] shrink-0" />
                          ) : (
                            <Square className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
                          )}
                          <span className="text-xs font-semibold text-[var(--kora-text)] truncate">
                            {item.labelKo}
                          </span>
                          <span className="text-[12px] font-mono text-[var(--kora-text-muted)] shrink-0">
                            {item.key}
                          </span>
                        </button>
                        {hasSaved && (
                          <span className="text-[12px] font-semibold px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 shrink-0">
                            보유
                          </span>
                        )}
                      </div>
                      <input
                        type="text"
                        disabled={busy}
                        value={getTagsForEmotion(item.key)}
                        onChange={(e) =>
                          setTagOverrides((prev) => ({ ...prev, [item.key]: e.target.value }))
                        }
                        placeholder="영문 표정 태그"
                        className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[12px] font-mono text-[var(--kora-text)]"
                      />
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 4. Sensitive Content ON-Only Expansion Bundle Section (with isolated Extended AI prompt generation) */}
          {selectedChar && showSensitive && (
            <section
              data-testid="asset-studio-sensitive-section"
              className="kora-surface rounded-2xl p-4 border border-rose-500/25 space-y-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h2 className="text-xs font-bold text-[var(--kora-text)]">
                    성인 · 로맨스 확장 표정 에셋 · 7종
                  </h2>
                  <p className="text-[12px] text-[var(--kora-text-muted)]">
                    민감 콘텐츠 표시가 켜져 있어 확장 감정 7종과 의상·분위기 변형 옵션을 사용할 수 있습니다.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleToggleAllSensitive}
                  className="kora-btn-glass min-h-[42px] px-3 rounded-xl text-xs font-semibold text-[var(--kora-text)] whitespace-nowrap"
                >
                  {SENSITIVE_7_EMOTION_KEYS.every((k) => selectedKeys.includes(k))
                    ? '확장 7종 전체 해제'
                    : '확장 7종 전체 선택'}
                </button>
              </div>

              {/* Isolated AI Prompt Generation for Extended Expressions Only */}
              <div className="kora-glass-tile rounded-xl p-3 space-y-2 border border-rose-500/20">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--kora-text)]">
                  <Wand2 className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                  <span>성인 · 로맨스 확장 전용 AI 프롬프트 생성</span>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    data-testid="asset-studio-ai-extended-input"
                    disabled={busy && aiFillingScope !== 'extended'}
                    value={extendedAiRequest}
                    onChange={(e) => setExtendedAiRequest(e.target.value)}
                    placeholder="예: 은은한 달빛, 실크 홈웨어, 몽환적이고 친밀한 눈빛 강조"
                    className="kora-input w-full sm:flex-1 min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-xs text-[var(--kora-text)]"
                  />
                  <button
                    type="button"
                    data-testid="asset-studio-ai-extended-btn"
                    disabled={busy && aiFillingScope !== 'extended'}
                    onClick={() => void handleAiAutoFillScoped('extended')}
                    className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45 ${
                      aiFillingScope === 'extended'
                        ? 'bg-[var(--kora-danger)] text-[var(--kora-accent-ink)]'
                        : 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                    }`}
                  >
                    {aiFillingScope === 'extended' ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>생성 중 · 중단</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>확장 표정 AI 생성</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="text-xs text-[var(--kora-text-muted)]">
                  확장 표정 7종과 분위기 변형만 갱신하며 일반 표정과 장면 에셋은 변경하지 않습니다.
                </p>
              </div>

              {/* Outfit & Mood Variation Set */}
              <div className="space-y-2">
                <span className="block text-[12px] font-semibold text-[var(--kora-text-secondary)]">
                  의상 · 분위기 변형 세트
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {SENSITIVE_OUTFIT_MOOD_PRESETS.map((preset) => {
                    const active = moodPresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        disabled={busy}
                        onClick={() => setMoodPresetId(preset.id)}
                        className={`p-2 rounded-xl border text-left transition-colors ${
                          active
                            ? 'bg-rose-500/12 border-rose-500/45 text-[var(--kora-text)]'
                            : 'bg-black/[0.02] dark:bg-white/[0.02] border-[var(--kora-border)] text-[var(--kora-text-secondary)]'
                        }`}
                      >
                        <p className="text-xs font-semibold truncate">{preset.labelKo}</p>
                        <p className="text-[12px] text-[var(--kora-text-muted)] truncate mt-0.5">
                          {preset.descriptionKo}
                        </p>
                      </button>
                    );
                  })}
                </div>
                {moodPresetId === 'custom' && (
                  <input
                    type="text"
                    disabled={busy}
                    value={customMoodTags}
                    onChange={(e) => setCustomMoodTags(e.target.value)}
                    placeholder="커스텀 의상·조명 영문 태그 입력 (예: silk nightgown, moonlight window glow)"
                    className="kora-input w-full min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-xs text-[var(--kora-text)]"
                  />
                )}
              </div>

              {/* 7 Sensitive Emotions Checklist */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {allDisplayEmotions.sensitiveList.map((item) => {
                  const checked = selectedKeys.includes(item.key);
                  const hasSaved = Boolean(savedExpressions[item.key]?.dataUrl);
                  return (
                    <div
                      key={item.key}
                      className={`rounded-xl p-2.5 border space-y-1.5 transition-colors ${
                        checked
                          ? 'bg-rose-500/10 border-rose-500/40'
                          : 'bg-black/[0.02] dark:bg-white/[0.02] border-[var(--kora-border)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => toggleEmotionKey(item.key)}
                          className="flex items-center gap-2 min-w-0 text-left flex-1"
                        >
                          {checked ? (
                            <CheckSquare className="w-4 h-4 text-rose-500 shrink-0" />
                          ) : (
                            <Square className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
                          )}
                          <span className="text-xs font-semibold text-[var(--kora-text)] truncate">
                            {item.labelKo}
                          </span>
                          <span className="text-[12px] font-mono text-[var(--kora-text-muted)] shrink-0">
                            {item.key}
                          </span>
                        </button>
                        {hasSaved && (
                          <span className="text-[12px] font-semibold px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 shrink-0">
                            보유
                          </span>
                        )}
                      </div>
                      <input
                        type="text"
                        disabled={busy}
                        value={getTagsForEmotion(item.key)}
                        onChange={(e) =>
                          setTagOverrides((prev) => ({ ...prev, [item.key]: e.target.value }))
                        }
                        placeholder="영문 표정 태그"
                        className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[12px] font-mono text-[var(--kora-text)]"
                      />
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 5. Sequential Queue Action Bar & Live Progress */}
          {selectedChar && (
            <section className="kora-surface rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[var(--kora-text)]">
                    순차 안전 생성 큐
                  </p>
                  <p className="text-[12px] text-[var(--kora-text-muted)]">
                    한 장씩 순차 생성해 메모리 과부하를 방지하며, 완성된 컷부터 즉시 캐릭터에 자동 저장됩니다.
                  </p>
                </div>

                {queueState.running ? (
                  <button
                    type="button"
                    onClick={handleStopQueue}
                    className="h-10 px-4 rounded-xl bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>중단 (완성본 보존)</span>
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {failedExpressionItems.length > 0 && (
                      <button
                        type="button"
                        data-testid="asset-studio-retry-failed-expr-btn"
                        disabled={!lanaInstalled || Boolean(regeneratingKey)}
                        onClick={() =>
                          void handleRunBatchQueue(failedExpressionItems.map((f) => f.key))
                        }
                        className="kora-btn-glass kora-press min-h-[42px] px-3.5 rounded-xl text-xs font-semibold text-[var(--kora-danger)] border-[var(--kora-danger)]/35 inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-45"
                      >
                        <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                        <span>실패 항목만 재시도 ({failedExpressionItems.length}컷)</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!lanaInstalled || selectedKeys.length === 0 || Boolean(regeneratingKey)}
                      onClick={() => void handleRunBatchQueue()}
                      className="kora-press min-h-[42px] px-4 rounded-xl bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45 shrink-0"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>선택한 번들 한 번에 생성 ({selectedKeys.length}종)</span>
                    </button>
                  </div>
                )}
              </div>

              {queueState.running && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[var(--kora-accent-text)] flex items-center gap-1.5 min-w-0">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <TypewriterText text={queueState.statusText} className="truncate" />
                    </span>
                    <span className="font-mono text-[12px] text-[var(--kora-text-muted)] tabular-nums shrink-0">
                      <CountUpNumber value={queueState.completedCount} />/{queueState.total} 완료
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className="rona-progress-shimmer h-full rounded-full bg-[var(--kora-accent)] transition-[width] duration-500 ease-[var(--rona-ease-out)]"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            ((queueState.completedCount + queueState.percent / 100) /
                              Math.max(1, queueState.total)) *
                              100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </section>
          )}

          {/* 6. Expression Preview Grid (Individual Regenerate + Direct Upload/Replace) */}
          {selectedChar && (
            <section className="kora-surface rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold text-[var(--kora-text)]">
                  {selectedChar.name} 표정 에셋 미리보기 ({savedCount} / {allDisplayEmotions.combined.length})
                </h2>
                <span className="text-[12px] text-[var(--kora-text-muted)]">
                  채팅 시 감지된 감정에 따라 크로스페이드로 자동 전환
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {allDisplayEmotions.combined.map((item, idx) => {
                  const saved = savedExpressions[item.key];
                  const isActiveCut =
                    (queueState.running && queueState.currentKey === item.key) ||
                    regeneratingKey === item.key;
                  const livePreviewUrl =
                    isActiveCut && activeCutPreview?.key === item.key && activeCutPreview.dataUrl
                      ? activeCutPreview.dataUrl
                      : '';
                  const displaySrc = expressionThumbs[item.key] || saved?.dataUrl || '';
                  const cardAspect = isActiveCut
                    ? configuredAspectRatio
                    : imageAspectByKey[`expr:${item.key}`] || configuredAspectRatio;

                  return (
                    <div
                      key={item.key}
                      style={{ '--rona-stagger-idx': idx } as React.CSSProperties}
                      className="rona-stagger-item kora-glass-tile rounded-xl overflow-hidden flex flex-col border border-[var(--kora-border)]"
                    >
                      <div
                        className="relative w-full max-h-[380px] bg-black/[0.04] dark:bg-white/[0.04] flex items-center justify-center overflow-hidden"
                        style={{ aspectRatio: cardAspect }}
                      >
                        {livePreviewUrl ? (
                          <img
                            src={livePreviewUrl}
                            alt={`${selectedChar.name} - ${item.labelKo} 실시간 미리보기`}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-contain"
                          />
                        ) : displaySrc ? (
                          <img
                            src={displaySrc}
                            alt={`${selectedChar.name} - ${item.labelKo}`}
                            loading="lazy"
                            decoding="async"
                            onLoad={(e) => {
                              const { naturalWidth, naturalHeight } = e.currentTarget;
                              if (naturalWidth > 0 && naturalHeight > 0) {
                                const ratio = `${naturalWidth} / ${naturalHeight}`;
                                setImageAspectByKey((prev) =>
                                  prev[`expr:${item.key}`] === ratio
                                    ? prev
                                    : { ...prev, [`expr:${item.key}`]: ratio }
                                );
                              }
                            }}
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <div className="text-center px-2 space-y-1">
                            <ImageIcon className="w-6 h-6 mx-auto text-[var(--kora-text-muted)] opacity-50" />
                            <p className="text-[12px] text-[var(--kora-text-muted)]">미생성</p>
                          </div>
                        )}
                        {isActiveCut &&
                          (livePreviewUrl ? (
                            <div className="absolute inset-x-0 bottom-0 px-2 py-1 bg-black/65 text-white flex items-center justify-between gap-1.5 text-[12px]">
                              <div className="flex items-center gap-1 min-w-0">
                                <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                                <span className="truncate font-medium">생성 중</span>
                              </div>
                              {typeof activeCutPreview?.percent === 'number' &&
                                activeCutPreview.percent > 0 && (
                                  <span className="font-mono font-semibold tabular-nums shrink-0">
                                    {activeCutPreview.percent}%
                                  </span>
                                )}
                            </div>
                          ) : (
                            <div className="absolute inset-0 bg-black/55 backdrop-blur-[2px] flex flex-col items-center justify-center gap-1 text-white">
                              <Loader2 className="w-5 h-5 animate-spin" />
                              <span className="text-[12px] font-semibold">생성 중...</span>
                            </div>
                          ))}
                        {saved?.dataUrl && !isActiveCut && (
                          <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-emerald-600/85 text-white text-[12px] font-semibold inline-flex items-center gap-0.5">
                            <Check className="w-2.5 h-2.5" />
                            적용됨
                          </span>
                        )}
                      </div>

                      <div className="p-2 space-y-2 flex-1 flex flex-col justify-between">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[var(--kora-text)] truncate">
                            {item.labelKo}
                          </p>
                          <p className="text-[12px] font-mono text-[var(--kora-text-muted)] truncate">
                            {item.key}
                          </p>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={!lanaInstalled || busy}
                            onClick={() => void handleRegenerateSingleCut(item.key)}
                            className="kora-btn-glass flex-1 h-7 px-2 rounded-lg text-[12px] font-semibold text-[var(--kora-text)] inline-flex items-center justify-center gap-1 disabled:opacity-45"
                            title="이 컷만 1장 다시 생성"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>개별 재생성</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              pendingUploadKeyRef.current = item.key;
                              cutUploadInputRef.current?.click();
                            }}
                            className="kora-btn-glass h-7 w-7 rounded-lg text-[var(--kora-text-secondary)] inline-flex items-center justify-center shrink-0 disabled:opacity-45"
                            title="이미지 직접 업로드 · 교체"
                            aria-label={`${item.labelKo} 이미지 직접 업로드`}
                          >
                            <Upload className="w-3 h-3" />
                          </button>
                          {saved?.dataUrl && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setDeleteConfirmTarget({
                                  kind: 'expression',
                                  key: item.key,
                                  label: item.labelKo,
                                })
                              }
                              className="min-h-[42px] min-w-[42px] rounded-xl text-[var(--kora-danger)] hover:bg-[var(--kora-danger)]/12 inline-flex items-center justify-center shrink-0 disabled:opacity-45"
                              title="표정 이미지 삭제"
                              aria-label={`${item.labelKo} 표정 이미지 삭제`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 7. Scene Assets Management & Isolated AI Prompt Generation Section */}
          {selectedChar && (
            <section
              data-testid="asset-studio-scenes-section"
              className="kora-surface rounded-2xl p-4 space-y-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h2 className="text-xs font-bold text-[var(--kora-text)]">
                    장면 에셋 · {sceneItems.length}개 항목
                  </h2>
                  <p className="text-xs text-[var(--kora-text-muted)]">
                    캐릭터 상황 배경과 이벤트 장면을 관리하고 생성해 기기 간 동기화합니다.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setAddingSceneOpen((v) => !v)}
                    className="kora-btn-glass min-h-[42px] px-3 rounded-xl text-xs font-semibold text-[var(--kora-text)] inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 text-[var(--kora-accent)]" />
                    <span>새 장면 추가</span>
                  </button>
                  {sceneQueueRunning ? (
                    <button
                      type="button"
                      onClick={handleStopQueue}
                      className="min-h-[42px] px-3.5 rounded-xl bg-[var(--kora-danger)] text-[var(--kora-accent-ink)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>장면 생성 중단</span>
                    </button>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {failedSceneItems.length > 0 && (
                        <button
                          type="button"
                          data-testid="asset-studio-retry-failed-scene-btn"
                          disabled={!lanaInstalled || busy}
                          onClick={() =>
                            void handleRunSceneBatchQueue(failedSceneItems.map((f) => f.key))
                          }
                          className="kora-btn-glass kora-press min-h-[42px] px-3.5 rounded-xl text-xs font-semibold text-[var(--kora-danger)] border-[var(--kora-danger)]/35 inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-45"
                        >
                          <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                          <span>실패 장면만 재시도 ({failedSceneItems.length}장)</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={!lanaInstalled || sceneItems.filter((s) => s.enabled).length === 0 || busy}
                        onClick={() => void handleRunSceneBatchQueue()}
                        className="kora-btn-primary kora-press min-h-[42px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>선택 장면 일괄 생성</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Isolated AI Prompt Generation for Scene Assets Only */}
              <div className="kora-glass-tile rounded-xl p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--kora-text)]">
                  <Wand2 className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                  <span>장면 에셋 전용 AI 프롬프트 생성</span>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    data-testid="asset-studio-ai-scene-input"
                    disabled={busy && aiFillingScope !== 'scenes'}
                    value={sceneAiRequest}
                    onChange={(e) => setSceneAiRequest(e.target.value)}
                    placeholder="예: 비 오는 골목 우산 씬, 노을 지는 방파제, 밤 도서관 등 일상 장면 구성"
                    className="kora-input w-full sm:flex-1 min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-xs text-[var(--kora-text)]"
                  />
                  <button
                    type="button"
                    data-testid="asset-studio-ai-scene-btn"
                    disabled={busy && aiFillingScope !== 'scenes'}
                    onClick={() => void handleAiAutoFillScoped('scenes')}
                    className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45 ${
                      aiFillingScope === 'scenes'
                        ? 'bg-[var(--kora-danger)] text-[var(--kora-accent-ink)]'
                        : 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                    }`}
                  >
                    {aiFillingScope === 'scenes' ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>생성 중 · 중단</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>장면 에셋 AI 생성</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="text-xs text-[var(--kora-text-muted)]">
                  장면 에셋 항목만 갱신하며 일반 표정과 확장 표정은 변경하지 않습니다.
                </p>
              </div>

              {addingSceneOpen && (
                <div className="kora-glass-tile rounded-xl p-3 space-y-2">
                  <p className="text-xs font-semibold text-[var(--kora-text)]">새 장면 에셋 추가</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={newSceneName}
                      onChange={(e) => setNewSceneName(e.target.value)}
                      placeholder="장면 키 · 예: scene_sunset_walk"
                      className="kora-input min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-xs text-[var(--kora-text)]"
                    />
                    <input
                      type="text"
                      value={newSceneLabel}
                      onChange={(e) => setNewSceneLabel(e.target.value)}
                      placeholder="장면 이름 · 예: 노을 산책길"
                      className="kora-input min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-xs text-[var(--kora-text)]"
                    />
                    <input
                      type="text"
                      value={newScenePrompt}
                      onChange={(e) => setNewScenePrompt(e.target.value)}
                      placeholder="영문 장면 프롬프트"
                      className="kora-input min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-xs text-[var(--kora-text)]"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setAddingSceneOpen(false)}
                      className="kora-btn-glass min-h-[42px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap"
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      onClick={handleAddSceneItem}
                      className="kora-btn-primary min-h-[42px] px-4 rounded-xl text-xs font-semibold whitespace-nowrap"
                    >
                      장면 추가
                    </button>
                  </div>
                </div>
              )}

              {sceneItems.length === 0 ? (
                <div className="kora-glass-tile rounded-xl p-5 text-center space-y-1.5">
                  <p className="text-xs font-semibold text-[var(--kora-text)]">
                    등록된 장면 에셋이 아직 없습니다
                  </p>
                  <p className="text-xs text-[var(--kora-text-muted)]">
                    새 장면 추가 또는 장면 에셋 AI 생성 버튼으로 장면 구성을 만들어 보세요.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {sceneItems.map((sc) => {
                    const isGenThis = generatingSceneKey === sc.key;
                    const liveScenePreviewUrl =
                      isGenThis && activeScenePreview?.key === sc.key && activeScenePreview.dataUrl
                        ? activeScenePreview.dataUrl
                        : '';
                    const sceneDisplaySrc =
                      sceneThumbs[sc.key] || sc.thumbnailDataUrl || sc.dataUrl || '';
                    const sceneAspect = isGenThis
                      ? configuredAspectRatio
                      : imageAspectByKey[`scene:${sc.key}`] || configuredAspectRatio;
                    return (
                      <div
                        key={sc.key}
                        className="kora-glass-tile rounded-xl overflow-hidden border border-[var(--kora-border)] flex flex-col"
                      >
                        <div
                          className="relative w-full max-h-[420px] bg-black/[0.04] dark:bg-white/[0.04] flex items-center justify-center overflow-hidden"
                          style={{ aspectRatio: sceneAspect }}
                        >
                          {liveScenePreviewUrl ? (
                            <img
                              src={liveScenePreviewUrl}
                              alt={`${selectedChar.name} - ${sc.label} 실시간 미리보기`}
                              loading="lazy"
                              decoding="async"
                              className="w-full h-full object-contain"
                            />
                          ) : sceneDisplaySrc ? (
                            <img
                              src={sceneDisplaySrc}
                              alt={`${selectedChar.name} - ${sc.label}`}
                              loading="lazy"
                              decoding="async"
                              onLoad={(e) => {
                                const { naturalWidth, naturalHeight } = e.currentTarget;
                                if (naturalWidth > 0 && naturalHeight > 0) {
                                  const ratio = `${naturalWidth} / ${naturalHeight}`;
                                  setImageAspectByKey((prev) =>
                                    prev[`scene:${sc.key}`] === ratio
                                      ? prev
                                      : { ...prev, [`scene:${sc.key}`]: ratio }
                                  );
                                }
                              }}
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            <div className="text-center px-2 space-y-1">
                              <ImageIcon className="w-6 h-6 mx-auto text-[var(--kora-text-muted)] opacity-50" />
                              <p className="text-xs text-[var(--kora-text-muted)]">장면 이미지 미생성</p>
                            </div>
                          )}
                          {isGenThis &&
                            (liveScenePreviewUrl ? (
                              <div className="absolute inset-x-0 bottom-0 px-2.5 py-1.5 bg-black/65 text-white flex items-center justify-between gap-2 text-[12px]">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                  <span className="truncate font-medium">
                                    {activeScenePreview?.phase || '장면 생성 중'}
                                  </span>
                                </div>
                                {typeof activeScenePreview?.percent === 'number' &&
                                  activeScenePreview.percent > 0 && (
                                    <span className="font-mono font-semibold tabular-nums shrink-0">
                                      {activeScenePreview.percent}%
                                    </span>
                                  )}
                              </div>
                            ) : (
                              <div className="absolute inset-0 bg-black/55 backdrop-blur-[2px] flex flex-col items-center justify-center gap-1 text-white">
                                <Loader2 className="w-5 h-5 animate-spin" />
                                <span className="text-xs font-semibold">장면 생성 중</span>
                              </div>
                            ))}
                        </div>
                        <div className="p-3 space-y-2 flex-1 flex flex-col justify-between">
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  setSceneItems((prev) =>
                                    prev.map((x) =>
                                      x.key === sc.key ? { ...x, enabled: !x.enabled } : x
                                    )
                                  )
                                }
                                className="flex items-center gap-2 min-w-0 flex-1 text-left"
                              >
                                {sc.enabled ? (
                                  <CheckSquare className="w-4 h-4 text-[var(--kora-accent)] shrink-0" />
                                ) : (
                                  <Square className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
                                )}
                                <span className="text-xs font-bold text-[var(--kora-text)] truncate">
                                  {sc.label}
                                </span>
                              </button>
                              <span className="text-xs font-mono text-[var(--kora-text-muted)] truncate max-w-[110px]">
                                {sc.key}
                              </span>
                            </div>
                            <input
                              type="text"
                              disabled={busy}
                              value={sc.prompt}
                              onChange={(e) =>
                                setSceneItems((prev) =>
                                  prev.map((x) =>
                                    x.key === sc.key ? { ...x, prompt: e.target.value } : x
                                  )
                                )
                              }
                              placeholder="영문 장면 프롬프트 입력"
                              className="kora-input w-full min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-xs font-mono text-[var(--kora-text)]"
                            />
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={!lanaInstalled || busy}
                              onClick={() => void handleGenerateSingleScene(sc)}
                              className="kora-btn-glass flex-1 min-h-[42px] px-3 rounded-xl text-xs font-semibold text-[var(--kora-text)] inline-flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-45"
                            >
                              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                              <span>장면 생성</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                pendingSceneUploadKeyRef.current = sc.key;
                                sceneUploadInputRef.current?.click();
                              }}
                              className="kora-btn-glass min-h-[42px] min-w-[42px] rounded-xl text-[var(--kora-text-secondary)] inline-flex items-center justify-center shrink-0 disabled:opacity-45"
                              aria-label={`${sc.label} 장면 이미지 업로드`}
                            >
                              <Upload className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setDeleteConfirmTarget({
                                  kind: 'scene',
                                  key: sc.key,
                                  label: sc.label,
                                })
                              }
                              className="min-h-[42px] min-w-[42px] rounded-xl border border-[var(--kora-danger)]/35 bg-[var(--kora-danger)]/10 text-[var(--kora-danger)] inline-flex items-center justify-center shrink-0 disabled:opacity-45"
                              aria-label={`${sc.label} 장면 에셋 삭제`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {/* JSON Template Copy / Paste Modal */}
      {jsonModalOpen && (
        <div
          data-testid="asset-studio-json-modal"
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 sm:p-4"
          onClick={() => setJsonModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="에셋 스튜디오 JSON 템플릿"
            className="w-full max-w-2xl max-h-[88dvh] flex flex-col rounded-2xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <FileJson className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                <h3 className="text-sm font-bold text-[var(--kora-text)] truncate">
                  JSON 템플릿 복사 · 붙여넣기
                </h3>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  data-testid="asset-studio-json-copy-btn"
                  onClick={() => void handleCopyJsonText()}
                  className="kora-btn-glass h-8 px-2.5 rounded-lg text-xs font-medium text-[var(--kora-text)] inline-flex items-center gap-1"
                >
                  {jsonCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                      <span>복사됨</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>전체 복사</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setJsonModalOpen(false)}
                  className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--kora-text-muted)] hover:bg-black/5 dark:hover:bg-white/10"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <p className="text-[12px] text-[var(--kora-text-secondary)] shrink-0">
              현재 템플릿을 복사해 외부에서 편집한 뒤 붙여넣으면 선택한 영역만 안전하게 반영합니다.
            </p>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <label className="text-xs font-semibold text-[var(--kora-text-secondary)] shrink-0">
                반영 범위
              </label>
              <select
                data-testid="asset-studio-json-modal-scope"
                aria-label="JSON 반영 범위"
                value={importScope}
                onChange={(e) => setImportScope(e.target.value as AssetStudioImportScope)}
                className="kora-input min-h-[44px] flex-1 px-3.5 py-[11px] leading-[20px] rounded-xl text-xs font-semibold text-[var(--kora-text)]"
              >
                {IMPORT_SCOPE_OPTIONS.filter(
                  (opt) => showSensitive || opt.value !== 'extended'
                ).map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <textarea
              data-testid="asset-studio-json-textarea"
              value={jsonDraftText}
              onChange={(e) => {
                setJsonDraftText(e.target.value);
                if (jsonModalError) setJsonModalError(null);
              }}
              rows={14}
              spellCheck={false}
              className="kora-input flex-1 min-h-[220px] w-full rounded-xl p-3 font-mono text-[12px] leading-relaxed text-[var(--kora-text)] resize-y"
            />

            {jsonModalError && (
              <div className="rounded-xl px-3 py-2 text-xs font-medium bg-[var(--kora-danger)]/12 border border-[var(--kora-danger)]/30 text-[var(--kora-danger)] shrink-0">
                {jsonModalError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setJsonModalOpen(false)}
                className="kora-btn-glass min-h-[42px] min-w-0 overflow-hidden px-3.5 rounded-xl text-xs font-semibold text-[var(--kora-text-secondary)] whitespace-nowrap"
              >
                취소
              </button>
              <button
                type="button"
                data-testid="asset-studio-json-apply-btn"
                onClick={() => {
                  const ok = applyTemplateFromRawJson(jsonDraftText, '붙여넣은 JSON 템플릿');
                  if (ok) setJsonModalOpen(false);
                }}
                className="min-h-[42px] min-w-0 overflow-hidden px-4 rounded-xl bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold whitespace-nowrap"
              >
                선택 범위 적용
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2-Step Confirmation Modal for Resetting Shared Prompts */}
      {resetSharedConfirmOpen && (
        <div
          data-testid="asset-studio-reset-shared-modal"
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="공용 프롬프트 초기화 확인"
          onClick={() => setResetSharedConfirmOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[var(--kora-danger)]/40 bg-[var(--kora-surface-modal)] p-4 sm:p-5 space-y-3.5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[var(--kora-danger)]/15 text-[var(--kora-danger)] flex items-center justify-center shrink-0">
                <RotateCcw className="w-4 h-4" />
              </div>
              <div className="min-w-0 space-y-1">
                <h3 className="text-sm font-bold text-[var(--kora-text)]">
                  공용 프롬프트를 초기화할까요?
                </h3>
                <p className="text-xs text-[var(--kora-text-muted)] leading-relaxed">
                  모든 캐릭터가 공유하는 항목별 표정·장면 프롬프트, 네거티브 프롬프트, AI 요청문과 생성 옵션이 기본값으로 되돌아갑니다. 이미 생성된 캐릭터 이미지는 삭제되지 않습니다.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setResetSharedConfirmOpen(false)}
                className="kora-btn-glass kora-press min-h-[42px] min-w-0 overflow-hidden px-3 rounded-xl text-xs font-semibold text-[var(--kora-text)] whitespace-nowrap"
              >
                취소
              </button>
              <button
                type="button"
                data-testid="asset-studio-reset-shared-confirm-btn"
                onClick={() => {
                  setResetSharedConfirmOpen(false);
                  executeResetSharedPrompts();
                }}
                className="kora-press min-h-[42px] min-w-0 overflow-hidden px-3 rounded-xl bg-[var(--kora-danger)] text-[var(--kora-accent-ink)] text-xs font-bold whitespace-nowrap"
              >
                초기화 실행
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2-Step Confirmation Modal for Expression / Scene Asset Deletion */}
      {deleteConfirmTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="에셋 영구 삭제 확인"
          onClick={() => setDeleteConfirmTarget(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[var(--kora-danger)]/40 bg-[var(--kora-surface-modal)] p-4 sm:p-5 space-y-3.5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[var(--kora-danger)]/15 text-[var(--kora-danger)] flex items-center justify-center shrink-0">
                <Trash2 className="w-4 h-4" />
              </div>
              <div className="min-w-0 space-y-1">
                <h3 className="text-sm font-bold text-[var(--kora-text)]">
                  {deleteConfirmTarget.kind === 'scene'
                    ? '장면 에셋을 삭제할까요?'
                    : '표정 이미지를 삭제할까요?'}
                </h3>
                <p className="text-xs font-semibold text-[var(--kora-text)] truncate">
                  {deleteConfirmTarget.label}
                </p>
                <p className="text-xs text-[var(--kora-text-muted)] leading-relaxed">
                  삭제 시각이 기록되어 다른 기기와 동기화해도 다시 복원되지 않습니다.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmTarget(null)}
                className="kora-btn-glass min-h-[42px] min-w-0 overflow-hidden px-3 rounded-xl text-xs font-semibold whitespace-nowrap"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = deleteConfirmTarget;
                  setDeleteConfirmTarget(null);
                  if (target.kind === 'scene') executeDeleteSceneAsset(target.key);
                  else executeDeleteExpressionCut(target.key);
                }}
                className="min-h-[42px] min-w-0 overflow-hidden px-3 rounded-xl bg-[var(--kora-danger)] text-[var(--kora-accent-ink)] text-xs font-bold whitespace-nowrap"
              >
                영구 삭제
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Viewport-Fixed Bottom Toast / Snackbar (Always visible regardless of scroll position) */}
      {bottomToast && (
        <div
          role="status"
          aria-live="polite"
          data-testid="asset-studio-bottom-toast"
          className={`fixed bottom-[max(1.25rem,var(--safe-bottom))] left-1/2 -translate-x-1/2 z-50 w-[calc(100%-1.5rem)] max-w-lg rounded-2xl px-4 py-3 text-xs font-semibold shadow-2xl border backdrop-blur-md flex items-center justify-between gap-3 ${
            bottomToast.isError
              ? 'bg-rose-600/95 border-rose-400/40 text-white'
              : 'bg-slate-900/92 dark:bg-slate-800/95 border-white/15 text-white'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {bottomToast.isError ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <Check className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span className="break-words">{bottomToast.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setBottomToast(null)}
            className="p-1 rounded-lg hover:bg-white/15 shrink-0"
            aria-label="알림 닫기"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
