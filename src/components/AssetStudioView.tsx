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
  buildAssetStudioAiFillMessages,
  buildAssetStudioTemplate,
  mergeAssetStudioTemplateIntoState,
  parseAndNormalizeAssetStudioTemplate,
} from '../utils/assetStudioTemplate';
import {
  generateStudioImage,
  probeImageDimensions,
  resolveSdStudioSettings,
} from '../utils/imageBackends';
import {
  deleteCharExpressionImageFromIdb,
  ensureIndependentImageDataUrl,
  sanitizeExpressionEntry,
  syncAndMigrateCharacterExpressions,
  upsertCharExpressionImageInIdb,
} from '../utils/assetStore';
import {
  loadGalleryImagesFromIdb,
  resolveFullGalleryItem,
  saveGalleryImageToIdb,
} from '../utils/imageGalleryIdb';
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

export interface AssetStudioViewProps {
  characters: CharacterCard[];
  activeCharId: string;
  onSelectChar: (id: string) => void;
  onUpdateCharacter: (card: CharacterCard) => void;
  expressionCountsByChar?: Record<string, number>;
  models?: LocalModel[];
  settings: EngineSettings;
  lanaInstalled: boolean;
  onOpenStore: () => void;
  onOpenLana?: () => void;
  onBack?: () => void;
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

export const AssetStudioView: React.FC<AssetStudioViewProps> = ({
  characters,
  activeCharId,
  onSelectChar,
  onUpdateCharacter,
  expressionCountsByChar,
  models = [],
  settings,
  lanaInstalled,
  onOpenStore,
  onOpenLana,
  onBack,
}) => {
  const showSensitive = Boolean(settings.showSensitiveContent);
  const selectedChar = useMemo(
    () => characters.find((c) => c.id === activeCharId) || characters[0] || null,
    [characters, activeCharId]
  );

  // Keep latest selected character ref so sequential queue updates never overwrite earlier cuts
  const latestCharRef = useRef<CharacterCard | null>(selectedChar);
  latestCharRef.current = selectedChar;

  const [appearancePrompt, setAppearancePrompt] = useState('');
  const [outfitPrompt, setOutfitPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState(
    () => settings.imgNegativePrompt || 'lowres, bad anatomy, extra fingers, text, watermark, blurry'
  );

  // Seed lock (default ON) & img2img reference consistency
  const [seedLocked, setSeedLocked] = useState(true);
  const [seedValue, setSeedValue] = useState<number>(() =>
    settings.imgSeed && settings.imgSeed > 0 ? settings.imgSeed : generateRandomSeed()
  );
  const [useRefImage, setUseRefImage] = useState(false);
  const [customRefImage, setCustomRefImage] = useState<string>('');
  const [denoisingStrength, setDenoisingStrength] = useState<number>(0.55);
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
  const [presetMode, setPresetMode] = useState<BundlePresetMode>('core6');
  const [selectedKeys, setSelectedKeys] = useState<string[]>(() => [...CORE_6_EMOTION_KEYS]);
  const [tagOverrides, setTagOverrides] = useState<Record<string, string>>({});

  // Custom emotions added by user or already saved on character
  const [customEmotions, setCustomEmotions] = useState<CustomEmotionEntry[]>([]);
  const [addingCustomOpen, setAddingCustomOpen] = useState(false);
  const [newCustomKey, setNewCustomKey] = useState('');
  const [newCustomLabel, setNewCustomLabel] = useState('');
  const [newCustomTags, setNewCustomTags] = useState('');

  // Sensitive-only outfit/mood variation state
  const [moodPresetId, setMoodPresetId] = useState<SensitiveOutfitMoodPreset['id']>('default');
  const [customMoodTags, setCustomMoodTags] = useState('');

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
  const [regeneratingKey, setRegeneratingKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bottomToast, setBottomToast] = useState<{ message: string; isError: boolean } | null>(null);
  const bottomToastTimerRef = useRef<number | null>(null);

  // JSON template modal & AI auto-fill state
  const [jsonModalOpen, setJsonModalOpen] = useState(false);
  const [jsonDraftText, setJsonDraftText] = useState('');
  const [jsonModalError, setJsonModalError] = useState<string | null>(null);
  const [jsonCopied, setJsonCopied] = useState(false);
  const [aiRequestText, setAiRequestText] = useState('');
  const [aiFilling, setAiFilling] = useState(false);
  const aiAbortRef = useRef<AbortController | null>(null);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);

  useOverlayBackHandler(jsonModalOpen, () => setJsonModalOpen(false));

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

  // Auto-fill appearance & outfit base prompt when switching characters
  useEffect(() => {
    if (!selectedChar) {
      setAppearancePrompt('');
      setOutfitPrompt('');
      return;
    }
    const draft = buildCharacterBasePromptDraft(selectedChar);
    setAppearancePrompt(draft.appearancePrompt);
    setOutfitPrompt(draft.outfitPrompt);
    setCustomRefImage('');

    // Hydrate any custom emotion keys already saved on this character
    const savedMap = selectedChar.expressionImages || {};
    const builtinSet = new Set<string>([...BASE_13_EMOTION_KEYS, ...SENSITIVE_7_EMOTION_KEYS]);
    const discoveredCustom: CustomEmotionEntry[] = [];
    for (const [k, item] of Object.entries(savedMap)) {
      const norm = normalizeEmotionKey(k);
      if (!norm || builtinSet.has(norm)) continue;
      discoveredCustom.push({
        key: norm,
        labelKo: item.label || norm,
        tags: item.expressionTags || `${norm} expression`,
      });
    }
    setCustomEmotions(discoveredCustom);
  }, [selectedChar?.id]);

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
      const saved = selectedChar?.expressionImages?.[key]?.expressionTags;
      if (saved) return saved;
      return emotionByKey.get(key)?.defaultTags || `${key} expression`;
    },
    [tagOverrides, selectedChar?.expressionImages, emotionByKey]
  );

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
    (key: string, entry: CharacterExpressionImage) => {
      const current = latestCharRef.current;
      if (!current) return;
      const cleanEntry = sanitizeExpressionEntry(key, entry);
      const nextMap: Record<string, CharacterExpressionImage> = {
        ...(current.expressionImages || {}),
        [key]: cleanEntry,
      };
      const updatedCard: CharacterCard = {
        ...current,
        expressionImages: nextMap,
      };
      latestCharRef.current = updatedCard;
      void upsertCharExpressionImageInIdb(current.id, key, cleanEntry);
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

  const handleDeleteExpressionCut = (key: string) => {
    const current = latestCharRef.current;
    if (!current?.expressionImages?.[key]) return;
    const nextMap = { ...current.expressionImages };
    delete nextMap[key];
    const updatedCard: CharacterCard = {
      ...current,
      expressionImages: nextMap,
    };
    latestCharRef.current = updatedCard;
    void deleteCharExpressionImageFromIdb(current.id, key);
    onUpdateCharacter(updatedCard);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('kora:char-expressions-updated', {
          detail: { charId: current.id, count: Object.keys(nextMap).length },
        })
      );
    }
    setNotice(`'${emotionByKey.get(key)?.labelKo || key}' 표정 이미지를 삭제했습니다.`);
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
      onCutProgress?: (percent: number, phase: string) => void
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
              onCutProgress?.(pct, prog.phase || 'Lana 이미지 생성 중...');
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
        const abortErr = new Error('생성이 중단되었습니다.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      const independentDataUrl = await ensureIndependentImageDataUrl(res.dataUrl);
      const nowIso = new Date().toISOString();

      if (saveToGalleryOnGenerate) {
        const dims = await probeImageDimensions(independentDataUrl);
        const resolvedSource =
          res.backend === 'comfyui' || res.backend === 'forge' || res.backend === 'sd'
            ? ('webui' as const)
            : ('chat' as const);
        const galleryItem: GeneratedImageItem = {
          id: `asset-studio-${char.id}-${emotionKey}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          dataUrl: independentDataUrl,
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

      persistSingleExpressionCut(emotionKey, entry);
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

  const handleRunBatchQueue = async () => {
    if (!lanaInstalled) {
      setErrorMsg('표정 번들을 생성하려면 스토어에서 Lana를 먼저 설치해 주세요.');
      return;
    }
    if (!selectedChar) {
      setErrorMsg('먼저 캐릭터를 선택해 주세요.');
      return;
    }
    const queueKeys = selectedKeys.filter((k) => emotionByKey.has(k));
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

    let completedCount = 0;
    try {
      for (let i = 0; i < queueKeys.length; i += 1) {
        if (controller.signal.aborted || abortedByUserRef.current) break;
        const key = queueKeys[i];
        const label = emotionByKey.get(key)?.shortLabelKo || key;
        setQueueState({
          running: true,
          currentIndex: i + 1,
          total: queueKeys.length,
          currentKey: key,
          currentLabel: label,
          percent: 0,
          statusText: `${i + 1}/${queueKeys.length} 생성 중 · ${label}`,
          completedCount,
        });

        await runLanaSingleCut(key, controller.signal, (pct, phase) => {
          setQueueState((prev) => ({
            ...prev,
            percent: pct,
            statusText: `${i + 1}/${queueKeys.length} 생성 중 · ${label}${pct > 0 ? ` (${pct}%)` : phase ? ` · ${phase}` : ''}`,
          }));
        });
        completedCount += 1;
        setQueueState((prev) => ({ ...prev, completedCount, percent: 100 }));
      }

      if (abortedByUserRef.current || controller.signal.aborted) {
        setNotice(
          completedCount > 0
            ? `생성을 중단했습니다. 이미 완성된 ${completedCount}컷은 캐릭터 표정에 안전하게 보존되었습니다.`
            : '생성을 중단했습니다.'
        );
      } else {
        setNotice(
          saveToGalleryOnGenerate
            ? `${selectedChar.name}의 표정 ${completedCount}컷을 캐릭터 전용 에셋과 갤러리에 자동 저장했습니다.`
            : `${selectedChar.name}의 표정 ${completedCount}컷을 생성해 공방·채팅에 즉시 자동 연동했습니다.`
        );
      }
    } catch (err) {
      if ((err instanceof Error && err.name === 'AbortError') || abortedByUserRef.current) {
        setNotice(
          completedCount > 0
            ? `생성을 중단했습니다. 이미 완성된 ${completedCount}컷은 그대로 보존되었습니다.`
            : '생성을 중단했습니다.'
        );
      } else {
        const msg = err instanceof Error ? err.message : '번들 생성 중 오류가 발생했습니다.';
        setErrorMsg(
          completedCount > 0
            ? `${msg} (이미 완성된 ${completedCount}컷은 보존되었습니다.)`
            : msg
        );
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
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
    try {
      await runLanaSingleCut(key, controller.signal);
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
      persistSingleExpressionCut(key, {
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
    ]
  );

  const applyTemplateFromRawJson = useCallback(
    (rawText: string, sourceLabel: string): boolean => {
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
        },
        parsed.template,
        showSensitive
      );
      setAppearancePrompt(merged.appearance);
      setOutfitPrompt(merged.outfit);
      setNegativePrompt(merged.negativePrompt);
      setSeedValue(merged.seed);
      setSeedLocked(merged.seedLocked);
      setMoodPresetId(merged.moodPresetId);
      setCustomMoodTags(merged.customMoodTags);
      setTagOverrides(merged.tagOverrides);
      setCustomEmotions(merged.customEmotions);
      setSelectedKeys(merged.selectedKeys);
      setPresetMode('custom');
      setJsonModalError(null);
      setErrorMsg(null);
      const warnSuffix = parsed.warnings.length > 0 ? ` (${parsed.warnings[0]})` : '';
      setNotice(`${sourceLabel} 반영을 완료했습니다 (선택 표정 ${merged.selectedKeys.length}종).${warnSuffix}`);
      return true;
    },
    [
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
      setNotice(`JSON 템플릿 파일(${fileName})을 내보냈습니다.`);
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
      applyTemplateFromRawJson(text, `JSON 파일(${file.name})`);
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

  const handleAiAutoFillTemplate = async () => {
    if (!selectedChar) {
      setErrorMsg('먼저 대상 캐릭터를 선택해 주세요.');
      return;
    }
    if (aiFilling) {
      aiAbortRef.current?.abort();
      return;
    }
    const ctrl = new AbortController();
    aiAbortRef.current = ctrl;
    setAiFilling(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const currentTpl = buildCurrentTemplateObject();
      const { systemInstruction, userPrompt } = buildAssetStudioAiFillMessages({
        character: selectedChar,
        currentTemplate: currentTpl,
        userRequest: aiRequestText,
        showSensitive,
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
        { activityKind: 'llm', activityLabel: '에셋 스튜디오 · AI 자동 작성' }
      );
      if (ctrl.signal.aborted) {
        setNotice('AI 자동 작성을 중단했습니다.');
        return;
      }
      const rawReply = (llmRes?.text || '').trim();
      if (!rawReply) {
        throw new Error('AI 응답이 비어 있습니다. 연결된 언어 모델 상태를 확인해 주세요.');
      }
      applyTemplateFromRawJson(rawReply, 'AI 자동 작성 템플릿');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setNotice('AI 자동 작성을 중단했습니다.');
      } else {
        setErrorMsg(
          err instanceof Error
            ? `AI 자동 작성 실패: ${err.message}`
            : 'AI 자동 작성에 실패했습니다. 연결된 언어 모델 설정을 확인해 주세요.'
        );
      }
    } finally {
      if (aiAbortRef.current === ctrl) {
        aiAbortRef.current = null;
      }
      setAiFilling(false);
    }
  };

  const busy = queueState.running || Boolean(regeneratingKey) || aiFilling;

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
        <div className="h-[54px] max-w-4xl mx-auto flex items-center justify-between gap-2">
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
              <p className="text-[11px] text-[var(--kora-text-muted)] truncate">
                외형·의상 고정 표정 번들 생성 · 저장됨 {savedCount}컷
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {lanaInstalled && onOpenLana && (
              <button
                type="button"
                onClick={onOpenLana}
                className="kora-btn-glass h-8 px-2.5 rounded-lg text-xs font-medium text-[var(--kora-text)] inline-flex items-center gap-1"
              >
                <Sparkles className="w-3.5 h-3.5 text-sky-500" />
                <span>Lana 설정</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-4 pt-3 pb-[max(2.5rem,var(--safe-bottom))]">
        <div className="max-w-4xl mx-auto space-y-4">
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
                className="text-[11px] opacity-75 hover:opacity-100 shrink-0"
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
                className="text-[11px] opacity-75 hover:opacity-100 shrink-0"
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
                  className="kora-btn-glass min-h-[36px] px-3 rounded-xl text-[11px] font-semibold text-[var(--kora-text)] inline-flex items-center gap-1.5 disabled:opacity-45 shrink-0"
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
            <p className="text-[11px] text-[var(--kora-text-muted)] leading-relaxed">
              생성·업로드된 표정은 캐릭터 전용 독립 저장소에 즉시 저장되어 공방·채팅에 바로 반영되며, 갤러리에서 이미지를 삭제해도 절대 손실되지 않습니다.
            </p>

            {characters.length === 0 ? (
              <p className="text-xs text-[var(--kora-text-secondary)]">
                등록된 캐릭터가 없습니다. 먼저 캐릭터를 만들어 주세요.
              </p>
            ) : (
              <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
                {characters.map((c) => {
                  const isSelected = selectedChar?.id === c.id;
                  const inMemCount = Object.keys(c.expressionImages || {}).length;
                  const count =
                    inMemCount > 0 ? inMemCount : expressionCountsByChar?.[c.id] || 0;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      disabled={busy}
                      onClick={() => onSelectChar(c.id)}
                      className={`shrink-0 min-h-[46px] px-2.5 py-1.5 rounded-xl border flex items-center gap-2 transition-colors ${
                        isSelected
                          ? 'bg-[var(--kora-accent-soft)] border-[var(--kora-accent)] text-[var(--kora-text)]'
                          : 'bg-black/[0.025] dark:bg-white/[0.03] border-[var(--kora-border)] text-[var(--kora-text-secondary)] hover:bg-black/[0.05] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      {c.avatar ? (
                        <CharacterAvatar
                          src={c.avatar}
                          alt={c.name}
                          position={c.avatarPosition}
                          className="w-7 h-7 rounded-lg shrink-0"
                        />
                      ) : (
                        <div className="w-7 h-7 rounded-lg bg-slate-500/15 flex items-center justify-center shrink-0">
                          <User className="w-3.5 h-3.5 text-slate-400" />
                        </div>
                      )}
                      <div className="text-left min-w-0">
                        <p className="text-xs font-semibold truncate max-w-[110px]">{c.name}</p>
                        <p className="text-[10px] text-[var(--kora-text-muted)] tabular-nums">
                          표정 {count}컷
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* 1.5 LLM AI Auto-Fill & JSON Template Toolbar */}
          {selectedChar && (
            <section
              data-testid="asset-studio-ai-autofill"
              className="kora-surface rounded-2xl p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Wand2 className="w-4 h-4 text-[var(--kora-accent)] shrink-0" />
                  <h2 className="text-xs font-bold text-[var(--kora-text)]">
                    AI 자동 작성 · JSON 템플릿
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="asset-studio-export-json"
                    disabled={busy}
                    onClick={() => void handleExportTemplateJson()}
                    className="kora-btn-glass h-7 px-2.5 rounded-lg text-[11px] font-medium text-[var(--kora-text)] inline-flex items-center gap-1 disabled:opacity-45"
                  >
                    <Download className="w-3 h-3" />
                    <span>.json 내보내기</span>
                  </button>
                  <button
                    type="button"
                    data-testid="asset-studio-import-json"
                    disabled={busy}
                    onClick={() => jsonFileInputRef.current?.click()}
                    className="kora-btn-glass h-7 px-2.5 rounded-lg text-[11px] font-medium text-[var(--kora-text)] inline-flex items-center gap-1 disabled:opacity-45"
                  >
                    <Upload className="w-3 h-3" />
                    <span>.json 가져오기</span>
                  </button>
                  <button
                    type="button"
                    data-testid="asset-studio-json-modal-btn"
                    disabled={busy}
                    onClick={handleOpenJsonModal}
                    className="kora-btn-glass h-7 px-2.5 rounded-lg text-[11px] font-medium text-[var(--kora-text)] inline-flex items-center gap-1 disabled:opacity-45"
                  >
                    <Code2 className="w-3 h-3" />
                    <span>JSON 복사 · 붙여넣기</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  data-testid="asset-studio-ai-request-input"
                  disabled={aiFilling || queueState.running || Boolean(regeneratingKey)}
                  value={aiRequestText}
                  onChange={(e) => setAiRequestText(e.target.value)}
                  placeholder="요청사항 입력 (예: 수채화 애니풍, 세일러 교복, 도도하고 차가운 표정 강조)"
                  className="kora-input w-full sm:flex-1 min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs text-[var(--kora-text)]"
                />
                <button
                  type="button"
                  data-testid="asset-studio-ai-autofill-btn"
                  disabled={queueState.running || Boolean(regeneratingKey)}
                  onClick={() => void handleAiAutoFillTemplate()}
                  className={`min-h-[44px] px-4 py-2.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-45 ${
                    aiFilling
                      ? 'bg-rose-500 text-white'
                      : 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                  }`}
                >
                  {aiFilling ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>작성 중 · 중단</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>AI 자동 작성</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-[11px] text-[var(--kora-text-muted)]">
                캐릭터 정보와 요청사항을 연결된 AI 모델로 보내 외형·의상·전체 표정 태그를 한 번에 채우거나, JSON으로 외부 편집 후 가져올 수 있습니다.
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
                  className="kora-btn-glass h-7 px-2.5 rounded-lg text-[11px] font-medium text-[var(--kora-text-secondary)] inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>캐릭터 정보에서 불러오기</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[var(--kora-text-secondary)]">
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
                  <label className="block text-[11px] font-semibold text-[var(--kora-text-secondary)]">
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
                <label className="block text-[11px] font-semibold text-[var(--kora-text-secondary)]">
                  네거티브 프롬프트 (공통)
                </label>
                <input
                  type="text"
                  value={negativePrompt}
                  disabled={busy}
                  onChange={(e) => setNegativePrompt(e.target.value)}
                  className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs text-[var(--kora-text)]"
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
                      className="kora-input flex-1 min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-mono text-[var(--kora-text)] disabled:opacity-50"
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
                      <span className="text-[11px] text-[var(--kora-text-muted)] shrink-0">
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
                      className="kora-btn-glass min-h-[36px] px-2.5 rounded-lg text-[11px] text-[var(--kora-text-secondary)] shrink-0"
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
                  <p className="text-[11px] text-[var(--kora-text-muted)]">
                    꺼두면 갤러리 목록을 채우지 않고 캐릭터 전용 에셋에만 깔끔하게 저장됩니다. (켜도 갤러리 삭제 시 캐릭터 표정은 유지됩니다)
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

          {/* 3. Quick Selection Presets & Base 13 + Custom Emotions Checklist */}
          {selectedChar && (
            <section className="kora-surface rounded-2xl p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-bold text-[var(--kora-text)]">
                  표정 선택 ({selectedKeys.length}종 선택됨)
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
                      className={`h-8 px-3 rounded-lg text-xs font-semibold border transition-colors ${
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
                    className="kora-btn-glass h-8 px-2.5 rounded-lg text-xs font-medium text-[var(--kora-text)] inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5 text-[var(--kora-accent)]" />
                    <span>새 표정 추가</span>
                  </button>
                </div>
              </div>

              {addingCustomOpen && (
                <div className="kora-glass-tile rounded-xl p-3 space-y-2">
                  <p className="text-[11px] font-semibold text-[var(--kora-text)]">
                    사용자 커스텀 표정 추가
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={newCustomKey}
                      onChange={(e) => setNewCustomKey(e.target.value)}
                      placeholder="표정 키 (예: smug_wink)"
                      className="kora-input min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs text-[var(--kora-text)]"
                    />
                    <input
                      type="text"
                      value={newCustomLabel}
                      onChange={(e) => setNewCustomLabel(e.target.value)}
                      placeholder="표시 이름 (예: 도도한 미소)"
                      className="kora-input min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs text-[var(--kora-text)]"
                    />
                    <input
                      type="text"
                      value={newCustomTags}
                      onChange={(e) => setNewCustomTags(e.target.value)}
                      placeholder="영문 표정 태그 (예: smug grin, tilted head)"
                      className="kora-input min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs text-[var(--kora-text)]"
                    />
                  </div>
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setAddingCustomOpen(false)}
                      className="kora-btn-glass h-7 px-3 rounded-lg text-[11px] text-[var(--kora-text-secondary)]"
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      onClick={handleAddCustomEmotion}
                      className="h-7 px-3 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-[11px] font-semibold"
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
                          <span className="text-[10px] font-mono text-[var(--kora-text-muted)] shrink-0">
                            {item.key}
                          </span>
                        </button>
                        {hasSaved && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 shrink-0">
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
                        className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[11px] font-mono text-[var(--kora-text)]"
                      />
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 4. Sensitive Content ON-Only Expansion Bundle Section (Strictly hidden when OFF) */}
          {selectedChar && showSensitive && (
            <section
              data-testid="asset-studio-sensitive-section"
              className="kora-surface rounded-2xl p-4 border border-rose-500/25 space-y-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h2 className="text-xs font-bold text-[var(--kora-text)]">
                    성인 · 로맨스 확장 감정 번들 (7종)
                  </h2>
                  <p className="text-[11px] text-[var(--kora-text-muted)]">
                    민감 콘텐츠 표시가 켜져 있어 확장 감정 7종과 의상·분위기 변형 옵션을 사용할 수 있습니다.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleToggleAllSensitive}
                  className="kora-btn-glass h-8 px-3 rounded-lg text-xs font-semibold text-[var(--kora-text)]"
                >
                  {SENSITIVE_7_EMOTION_KEYS.every((k) => selectedKeys.includes(k))
                    ? '확장 7종 전체 해제'
                    : '확장 7종 전체 선택'}
                </button>
              </div>

              {/* Outfit & Mood Variation Set */}
              <div className="space-y-2">
                <span className="block text-[11px] font-semibold text-[var(--kora-text-secondary)]">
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
                        <p className="text-[10px] text-[var(--kora-text-muted)] truncate mt-0.5">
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
                    className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs text-[var(--kora-text)]"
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
                          <span className="text-[10px] font-mono text-[var(--kora-text-muted)] shrink-0">
                            {item.key}
                          </span>
                        </button>
                        {hasSaved && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 shrink-0">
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
                        className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[11px] font-mono text-[var(--kora-text)]"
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
                  <p className="text-[11px] text-[var(--kora-text-muted)]">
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
                  <button
                    type="button"
                    disabled={!lanaInstalled || selectedKeys.length === 0 || Boolean(regeneratingKey)}
                    onClick={() => void handleRunBatchQueue()}
                    className="h-10 px-4 rounded-xl bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 shrink-0"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>선택한 번들 한 번에 생성 ({selectedKeys.length}종)</span>
                  </button>
                )}
              </div>

              {queueState.running && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[var(--kora-accent-text)] flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{queueState.statusText}</span>
                    </span>
                    <span className="font-mono text-[11px] text-[var(--kora-text-muted)] tabular-nums">
                      {queueState.completedCount}/{queueState.total} 완료
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[var(--kora-accent)] transition-all duration-300"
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
                <span className="text-[11px] text-[var(--kora-text-muted)]">
                  채팅 시 감지된 감정에 따라 크로스페이드로 자동 전환
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {allDisplayEmotions.combined.map((item) => {
                  const saved = savedExpressions[item.key];
                  const isActiveCut =
                    (queueState.running && queueState.currentKey === item.key) ||
                    regeneratingKey === item.key;

                  return (
                    <div
                      key={item.key}
                      className="kora-glass-tile rounded-xl overflow-hidden flex flex-col border border-[var(--kora-border)]"
                    >
                      <div className="relative aspect-square bg-black/[0.04] dark:bg-white/[0.04] flex items-center justify-center overflow-hidden">
                        {saved?.dataUrl ? (
                          <img
                            src={saved.dataUrl}
                            alt={`${selectedChar.name} - ${item.labelKo}`}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="text-center px-2 space-y-1">
                            <ImageIcon className="w-6 h-6 mx-auto text-[var(--kora-text-muted)] opacity-50" />
                            <p className="text-[10px] text-[var(--kora-text-muted)]">미생성</p>
                          </div>
                        )}
                        {isActiveCut && (
                          <div className="absolute inset-0 bg-black/55 backdrop-blur-[2px] flex flex-col items-center justify-center gap-1 text-white">
                            <Loader2 className="w-5 h-5 animate-spin" />
                            <span className="text-[10px] font-semibold">생성 중...</span>
                          </div>
                        )}
                        {saved?.dataUrl && !isActiveCut && (
                          <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-emerald-600/85 text-white text-[9px] font-semibold inline-flex items-center gap-0.5">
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
                          <p className="text-[10px] font-mono text-[var(--kora-text-muted)] truncate">
                            {item.key}
                          </p>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={!lanaInstalled || busy}
                            onClick={() => void handleRegenerateSingleCut(item.key)}
                            className="kora-btn-glass flex-1 h-7 px-2 rounded-lg text-[10.5px] font-semibold text-[var(--kora-text)] inline-flex items-center justify-center gap-1 disabled:opacity-45"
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
                              onClick={() => handleDeleteExpressionCut(item.key)}
                              className="h-7 w-7 rounded-lg text-rose-500 hover:bg-rose-500/12 inline-flex items-center justify-center shrink-0 disabled:opacity-45"
                              title="표정 이미지 삭제"
                              aria-label={`${item.labelKo} 표정 이미지 삭제`}
                            >
                              <Trash2 className="w-3 h-3" />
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

            <p className="text-[11px] text-[var(--kora-text-secondary)] shrink-0">
              현재 템플릿을 복사해 외부 AI에서 편집한 뒤 붙여넣으면 외형·의상·표정 배열을 한 번에 적용합니다.
            </p>

            <textarea
              data-testid="asset-studio-json-textarea"
              value={jsonDraftText}
              onChange={(e) => {
                setJsonDraftText(e.target.value);
                if (jsonModalError) setJsonModalError(null);
              }}
              rows={14}
              spellCheck={false}
              className="kora-input flex-1 min-h-[220px] w-full rounded-xl p-3 font-mono text-[11.5px] leading-relaxed text-[var(--kora-text)] resize-y"
            />

            {jsonModalError && (
              <div className="rounded-xl px-3 py-2 text-xs font-medium bg-rose-500/12 border border-rose-500/30 text-rose-600 dark:text-rose-300 shrink-0">
                {jsonModalError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setJsonModalOpen(false)}
                className="kora-btn-glass h-9 px-3.5 rounded-xl text-xs font-medium text-[var(--kora-text-secondary)]"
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
                className="h-9 px-4 rounded-xl bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold"
              >
                템플릿 적용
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
