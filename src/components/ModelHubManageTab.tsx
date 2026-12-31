import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  Edit3,
  FileWarning,
  FolderInput,
  HardDrive,
  Layers,
  Loader2,
  Mic,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  ActiveLoraItem,
  EngineSettings,
  LocalModel,
  LoraMetadataEntry,
  SdModelConfig,
  SdModelVariantTag,
} from '../types/studio';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { formatHubBytesLabel } from '../utils/modelHubAndComfy';
import {
  deleteNativeVoiceModel,
  downloadSherpaVoiceModel,
  downloadZonosVoiceModel,
  getSherpaVoiceStatus,
  getZonosVoiceStatus,
  isDesktopApp,
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
  type SdVaultFileEntry,
  type SdVaultPartialFileEntry,
  type SherpaVoiceStatusResult,
  type VaultStorageInspectionResult,
  type ZonosVoiceStatusResult,
} from '../utils/nativeBridge';
import {
  fetchPcServerModels,
  hasPcServerConfigured,
  PC_SD_CONVERT_GRADE_OPTIONS,
  resolvePcServerBase,
  type PcSdConvertWeightType,
} from '../utils/pcServerClient';
import {
  cancelPcServerSdConversion,
  startPcServerManualSdConversion,
  useHubDownloadManager,
} from '../utils/modelHubDownloader';
import {
  fetchMobileNodeModels,
  fetchMobileNodeStatus,
  fetchPcAudioCatalog,
  fetchPcAudioStatus,
  startPcAudioInstall,
  uninstallPcAudioArtifact,
  type MobileNodeModelItem,
  type PcAudioArtifactItem,
} from '../utils/mobileNodeClient';
import type { RonaServerModelItem } from '../sdk/ronaSdkTypes';
import {
  isImageDiffusionGgufFile,
  isMmprojModelFile,
  unloadAllLocalLlm,
} from '../utils/onDeviceLifecycle';
import { isMobileHubQ4ConvertibleFilePath } from '../utils/modelHubQ4Convert';
import {
  autoPairFamilyEncodersAndVae,
  buildHubComponentCandidates,
  collectSdModelVaultPaths,
  createSdModelConfig,
  deleteLoraMetadata,
  deleteVaultAssetDisplayName,
  extractLoraBaseModelFromSafetensorsMetadata,
  extractLoraTriggersFromSafetensorsMetadata,
  getAutoPairedComponentFields,
  getLoraMetadata,
  getVaultAssetDisplayName,
  getVaultIsolationStatus,
  inferSdCheckpointArchFromText,
  inferSdDitArchFromText,
  isDitModelCandidate,
  isExcludedImageModelPath,
  loadLoraMetadataMap,
  loadVaultAssetDisplayNames,
  resolveLoraVariantTag,
  resolveSdModelDisplayName,
  resolveSdModelVariantTag,
  normalizeModelMatchKey,
  pickSdFilesWithVaultFallback,
  pickSdFileWithVaultFallback,
  resolveSdStudioSettings,
  saveLoraMetadata,
  setVaultAssetDisplayName,
  stripModelFileExtension,
  syncSdModelsRegistry,
  type SdCandidateFile,
} from '../utils/sdStudioHelpers';

export type ModelManageCategory =
  | 'all'
  | 'llm'
  | 'mmproj'
  | 'image'
  | 'lora'
  | 'vae'
  | 'encoder'
  | 'upscaler'
  | 'voice';

interface ModelHubManageTabProps {
  settings: EngineSettings;
  models: LocalModel[];
  onAddModel: (model: LocalModel) => void;
  onUpdateModel?: (model: LocalModel) => void;
  onDeleteModel?: (id: string) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  initialCategory?: ModelManageCategory;
  onOpenChat?: () => void;
  onOpenSdStudio?: () => void;
}

interface UnifiedManageItem {
  key: string;
  category: Exclude<ModelManageCategory, 'all'>;
  displayName: string;
  fileName: string;
  filePath: string;
  sizeBytes: number;
  isolation: 'rona_vault' | 'kora_vault' | 'external' | 'api' | 'pc_server' | 'mobile_node';
  subtitle: string;
  baseModel?: string;
  modelVariant?: SdModelVariantTag;
  isRunning?: boolean;
  isActive?: boolean;
  incomplete?: boolean;
  localModel?: LocalModel;
  sdModel?: SdModelConfig;
  serverModel?: RonaServerModelItem;
  voiceModel?: {
    id: string;
    target: 'pc' | 'android';
    kind: string;
    installed: boolean;
    sizeHint?: string;
    description?: string;
  };
  loraRef?: {
    name: string;
    filePath: string;
    fileName: string;
  };
}

const LORA_BASE_MODEL_PRESETS = [
  'Illustrious',
  'NoobAI',
  'Pony',
  'SDXL 1.0',
  'Flux.1 D',
  'Anima',
  'SD 1.5',
] as const;

const CATEGORY_TABS: Array<{ id: ModelManageCategory; label: string }> = [
  { id: 'all', label: '전체' },
  { id: 'llm', label: 'LLM' },
  { id: 'mmproj', label: '비전' },
  { id: 'image', label: '이미지' },
  { id: 'lora', label: 'LoRA' },
  { id: 'vae', label: 'VAE' },
  { id: 'encoder', label: '인코더' },
  { id: 'upscaler', label: '업스케일러' },
  { id: 'voice', label: '음성 모델' },
];

function formatCompactVaultPath(
  filePath: string,
  isolation: UnifiedManageItem['isolation']
): string {
  const clean = (filePath || '').trim().replace(/\\/g, '/');
  if (!clean) return '';
  if (isolation === 'api' || isolation === 'pc_server' || isolation === 'mobile_node') return clean;
  const parts = clean.split('/').filter(Boolean);
  const tail = parts.length >= 2 ? `${parts[parts.length - 2]}/${parts[parts.length - 1]}` : parts[0] || clean;
  const prefix =
    isolation === 'rona_vault' || isolation === 'kora_vault' ? '내부 보관함' : '외부 경로';
  return `${prefix} · ${tail}`;
}

function inferLocalQuantFromName(name: string): LocalModel['quantization'] {
  const upper = name.toUpperCase();
  if (upper.includes('Q4_K')) return 'Q4_K_M';
  if (upper.includes('Q5_K')) return 'Q5_K_M';
  if (upper.includes('Q4_0')) return 'Q4_0';
  if (upper.includes('IQ4')) return 'IQ4_XS';
  if (upper.includes('Q8')) return 'Q8_0';
  if (upper.includes('FP16')) return 'FP16';
  if (upper.includes('BF16')) return 'BF16';
  return 'INT4';
}

export const ModelHubManageTab: React.FC<ModelHubManageTabProps> = ({
  settings,
  models,
  onAddModel,
  onUpdateModel,
  onDeleteModel,
  onUpdateSettings,
  initialCategory = 'all',
  onOpenChat,
  onOpenSdStudio,
}) => {
  const isNative = isNativeAndroidApp();
  const isDesktop = isDesktopApp();
  const pcServerReady = hasPcServerConfigured(settings);
  const [manageSource, setManageSource] = useState<'pc' | 'mobile'>(() =>
    isDesktop && pcServerReady ? 'pc' : 'mobile'
  );
  const userToggledSourceRef = useRef(false);
  useEffect(() => {
    if (isDesktop && pcServerReady && !userToggledSourceRef.current) {
      setManageSource('pc');
    }
  }, [isDesktop, pcServerReady]);
  const [pcServerModels, setPcServerModels] = useState<RonaServerModelItem[]>([]);
  const [pcVoiceArtifacts, setPcVoiceArtifacts] = useState<PcAudioArtifactItem[]>([]);
  const [pcZonosRunning, setPcZonosRunning] = useState(false);
  const [androidZonosStatus, setAndroidZonosStatus] = useState<ZonosVoiceStatusResult | null>(null);
  const [androidSherpaStatus, setAndroidSherpaStatus] = useState<SherpaVoiceStatusResult | null>(null);
  const [pcRescanning, setPcRescanning] = useState(false);
  const [mobileNodeReachable, setMobileNodeReachable] = useState(false);
  const [mobileNodeLabel, setMobileNodeLabel] = useState('');
  const [mobileNodeModels, setMobileNodeModels] = useState<MobileNodeModelItem[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<ModelManageCategory>(initialCategory);
  const [searchQuery, setSearchQuery] = useState('');
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);
  const [vaultFiles, setVaultFiles] = useState<SdVaultFileEntry[]>([]);
  const [partialVaultFiles, setPartialVaultFiles] = useState<SdVaultPartialFileEntry[]>([]);
  const [storageInfo, setStorageInfo] = useState<VaultStorageInspectionResult | null>(null);
  const [loraMetaMap, setLoraMetaMap] = useState<Record<string, LoraMetadataEntry>>(() =>
    loadLoraMetadataMap()
  );
  const [assetNameMap, setAssetNameMap] = useState<Record<string, string>>(() =>
    loadVaultAssetDisplayNames()
  );
  const [localRefreshing, setLocalRefreshing] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [registerModalOpen, setRegisterModalOpen] = useState(false);
  const [pendingWebRole, setPendingWebRole] = useState<'llm' | 'mmproj' | null>(null);
  const webLlmInputRef = useRef<HTMLInputElement | null>(null);

  const [renameTarget, setRenameTarget] = useState<UnifiedManageItem | null>(null);
  const [renameNameInput, setRenameNameInput] = useState('');
  const [renameBaseModelInput, setRenameBaseModelInput] = useState('');
  const [renameVariantInput, setRenameVariantInput] = useState<'' | SdModelVariantTag>('');

  const [deleteTarget, setDeleteTarget] = useState<UnifiedManageItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [cleanupModalOpen, setCleanupModalOpen] = useState(false);
  const [cleaningJunk, setCleaningJunk] = useState(false);

  const hubDlSnap = useHubDownloadManager();
  const [pcConvertTarget, setPcConvertTarget] = useState<UnifiedManageItem | null>(null);
  const [pcConvertGrade, setPcConvertGrade] = useState<PcSdConvertWeightType>(
    () => hubDlSnap.pcConvertWeightType || 'q8_0'
  );
  const [pcConvertDeleteSource, setPcConvertDeleteSource] = useState<boolean>(
    () => Boolean(hubDlSnap.pcDeleteSourceAfterConvert)
  );
  const [pcConvertStarting, setPcConvertStarting] = useState(false);

  useOverlayBackHandler(registerModalOpen, () => setRegisterModalOpen(false));
  useOverlayBackHandler(Boolean(pcConvertTarget), () => {
    if (!pcConvertStarting) setPcConvertTarget(null);
  });
  useOverlayBackHandler(Boolean(renameTarget), () => setRenameTarget(null));
  useOverlayBackHandler(Boolean(deleteTarget), () => {
    if (!deleting) setDeleteTarget(null);
  });
  useOverlayBackHandler(cleanupModalOpen, () => {
    if (!cleaningJunk) setCleanupModalOpen(false);
  });

  useEffect(() => {
    setCategoryFilter(initialCategory);
  }, [initialCategory]);

  const sdStudio = useMemo(
    () => resolveSdStudioSettings(settings.sdStudio),
    [settings.sdStudio]
  );

  const modelsRef = useRef(models);
  modelsRef.current = models;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const collectAllReferencedPaths = useCallback((excludePaths?: string[]): string[] => {
    const cur = settingsRef.current;
    const curStudio = resolveSdStudioSettings(cur.sdStudio);
    const excluded = new Set(
      (excludePaths || []).map((p) => p.trim().toLowerCase()).filter(Boolean)
    );
    const out = new Set<string>();
    const addIfNotExcluded = (raw?: string) => {
      const clean = (raw || '').trim();
      if (!clean) return;
      if (excluded.has(clean.toLowerCase())) return;
      out.add(clean);
    };
    for (const m of modelsRef.current) {
      addIfNotExcluded(m.filePath);
    }
    addIfNotExcluded(cur.llamaDraftModelPath);
    addIfNotExcluded(cur.llamaSpecMtpModelPath);
    if (cur.mlKitGenAi?.customFeatureModels) {
      for (const slot of Object.values(cur.mlKitGenAi.customFeatureModels)) {
        addIfNotExcluded(slot?.path);
      }
    }
    for (const sm of curStudio.models) {
      for (const p of collectSdModelVaultPaths(sm)) {
        addIfNotExcluded(p);
      }
      for (const pl of sm.pinnedLoras || []) {
        addIfNotExcluded(pl.filePath);
      }
    }
    for (const al of cur.activeLoras || []) {
      addIfNotExcluded(al.filePath);
    }
    for (const ws of Object.values(curStudio.sdPerModelSettings || {})) {
      for (const l of ws?.loras || []) {
        addIfNotExcluded(l.filePath);
      }
    }
    return Array.from(out);
  }, []);

  const refreshPcModels = useCallback(async (rescan = false) => {
    const cur = settingsRef.current;
    if (!hasPcServerConfigured(cur)) {
      setPcServerModels([]);
      return;
    }
    setPcRescanning(true);
    setError(null);
    try {
      const [cat, audioCat, audioSt] = await Promise.all([
        fetchPcServerModels(cur, rescan),
        fetchPcAudioCatalog(cur).catch(() => null),
        fetchPcAudioStatus(cur).catch(() => null),
      ]);
      setPcServerModels(Array.isArray(cat?.models) ? cat.models : []);
      setPcVoiceArtifacts(audioCat?.ok && Array.isArray(audioCat.artifacts) ? audioCat.artifacts : []);
      setPcZonosRunning(Boolean((audioSt as unknown as { zonosServerRunning?: boolean } | null)?.zonosServerRunning));
      if (rescan) {
        setNotice(`PC 서버 폴더 재스캔 완료 · ${(cat?.models || []).length}개 모델 감지됨`);
      }
      if (isDesktop) {
        const mobSt = await fetchMobileNodeStatus(cur).catch(() => null);
        const reachable = Boolean(mobSt?.ping?.reachable);
        setMobileNodeReachable(reachable);
        setMobileNodeLabel(mobSt?.ping?.deviceName || mobSt?.config?.label || '모바일 보관함');
        if (reachable) {
          const mobRes = await fetchMobileNodeModels(cur).catch(() => null);
          setMobileNodeModels(Array.isArray(mobRes?.models) ? mobRes.models : []);
        } else {
          setMobileNodeModels([]);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PC 서버 모델 목록을 불러오지 못했습니다.');
    } finally {
      setPcRescanning(false);
    }
  }, [isDesktop]);

  const refreshLocalVault = useCallback(async (excludePaths?: string[]) => {
    if (!isNative) return;
    setLocalRefreshing(true);
    try {
      const [statusRes, sdVaultRes, storageRes, zonosRes, sherpaRes] = await Promise.all([
        KoraOnDevice.getEngineStatus({ light: true }).catch(() => null),
        KoraOnDevice.listSdVaultFiles().catch(() => ({
          files: [] as SdVaultFileEntry[],
          partialFiles: [] as SdVaultPartialFileEntry[],
        })),
        KoraOnDevice.inspectVaultStorage({
          referencedPaths: collectAllReferencedPaths(excludePaths),
        }).catch(() => null),
        getZonosVoiceStatus().catch(() => null),
        getSherpaVoiceStatus().catch(() => null),
      ]);
      if (statusRes) setEngineStatus(statusRes);
      if (sdVaultRes?.files) setVaultFiles(sdVaultRes.files);
      setPartialVaultFiles(Array.isArray(sdVaultRes?.partialFiles) ? sdVaultRes.partialFiles : []);
      if (storageRes) setStorageInfo(storageRes);
      setAndroidZonosStatus(zonosRes);
      setAndroidSherpaStatus(sherpaRes);
    } finally {
      setLocalRefreshing(false);
    }
  }, [collectAllReferencedPaths, isNative]);

  const refreshAll = useCallback(async (excludePaths?: string[]) => {
    setLoraMetaMap(loadLoraMetadataMap());
    setAssetNameMap(loadVaultAssetDisplayNames());
    const tasks: Array<Promise<unknown>> = [];
    if (isNative) {
      tasks.push(refreshLocalVault(excludePaths));
    }
    if (hasPcServerConfigured(settingsRef.current)) {
      tasks.push(refreshPcModels(false));
    }
    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }
  }, [isNative, refreshLocalVault, refreshPcModels]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll, models.length, sdStudio.models.length, settings.pcServerBaseUrl]);

  useEffect(() => {
    const onMeta = () => setLoraMetaMap(loadLoraMetadataMap());
    const onAssetNames = () => setAssetNameMap(loadVaultAssetDisplayNames());
    const onVaultOrEngine = () => {
      void refreshAll();
    };
    window.addEventListener('kora:lora-metadata-updated', onMeta);
    window.addEventListener('kora:vault-asset-names-updated', onAssetNames);
    window.addEventListener('kora:sd-vault-updated', onVaultOrEngine);
    window.addEventListener('kora:engine-unloaded', onVaultOrEngine);
    window.addEventListener('kora:llama-runtime-updated', onVaultOrEngine);
    window.addEventListener('kora:litert-runtime-updated', onVaultOrEngine);
    return () => {
      window.removeEventListener('kora:lora-metadata-updated', onMeta);
      window.removeEventListener('kora:vault-asset-names-updated', onAssetNames);
      window.removeEventListener('kora:sd-vault-updated', onVaultOrEngine);
      window.removeEventListener('kora:engine-unloaded', onVaultOrEngine);
      window.removeEventListener('kora:llama-runtime-updated', onVaultOrEngine);
      window.removeEventListener('kora:litert-runtime-updated', onVaultOrEngine);
    };
  }, [refreshAll]);

  const diskBytesByPath = useMemo(() => {
    const map = new Map<string, number>();
    for (const vf of vaultFiles) {
      if (vf.path) map.set(vf.path.trim().toLowerCase(), vf.sizeBytes || 0);
    }
    for (const lf of storageInfo?.llmFiles || []) {
      if (lf.path) map.set(lf.path.trim().toLowerCase(), lf.sizeBytes || 0);
    }
    return map;
  }, [storageInfo?.llmFiles, vaultFiles]);

  const pcUnifiedItems = useMemo<UnifiedManageItem[]>(() => {
    const out: UnifiedManageItem[] = [];
    for (const m of pcServerModels) {
      let category: UnifiedManageItem['category'] = 'image';
      let subtitle = 'PC 모델';
      if (m.category === 'llm' || m.category === 'draft_mtp') {
        category = 'llm';
        subtitle = m.category === 'draft_mtp' ? 'Draft / MTP' : 'GGUF LLM';
      } else if (m.category === 'checkpoints') {
        category = 'image';
        subtitle = 'Checkpoint';
      } else if (m.category === 'diffusion_models') {
        category = 'image';
        subtitle = 'DiT / Diffusion';
      } else if (m.category === 'loras') {
        category = 'lora';
        subtitle = 'LoRA';
      } else if (m.category === 'vae') {
        category = 'vae';
        subtitle = 'VAE';
      } else if (m.category === 'text_encoders') {
        const isMmproj = isMmprojModelFile(m.filename);
        category = isMmproj ? 'mmproj' : 'encoder';
        subtitle = isMmproj
          ? '비전 프로젝터'
          : m.filename.toLowerCase().endsWith('.json')
            ? 'Tokenizer · json'
            : '텍스트 인코더';
      } else if (m.category === 'upscalers') {
        category = 'upscaler';
        subtitle = '업스케일러';
      }
      const isActive =
        (category === 'llm' && settings.pcServerLlmModelId === m.id) ||
        (category === 'image' && settings.pcServerSdModelId === m.id) ||
        (category === 'vae' && settings.pcServerSdVaeId === m.id) ||
        (category === 'upscaler' &&
          (settings.pcServerSdUpscalerModel === m.id ||
            settings.pcServerSdUpscalerModel === m.displayName ||
            settings.pcServerSdUpscalerModel === m.filename));
      out.push({
        key: `pc:${m.id}`,
        category,
        displayName: m.displayName || stripModelFileExtension(m.filename),
        fileName: m.filename,
        filePath: m.relativePath || m.filename,
        sizeBytes: m.sizeBytes || 0,
        isolation: 'pc_server',
        subtitle,
        baseModel: m.ontology?.architectureLabel,
        modelVariant: m.ontology?.variant,
        isActive,
        serverModel: m,
      });
    }
    for (const a of pcVoiceArtifacts) {
      const sizeBytes = Number((a as unknown as { sizeBytes?: number }).sizeBytes) || 0;
      const running =
        pcZonosRunning && (a.id === 'tts-zonos3-mini' || a.id === 'runtime-audiocpp');
      const kindLabel =
        a.category === 'tts'
          ? '음성 합성'
          : a.category === 'stt'
            ? '음성 인식'
            : a.category === 'vad'
              ? '음성 감지'
              : '음성 엔진';
      out.push({
        key: `pc-voice:${a.id}`,
        category: 'voice',
        displayName: a.name,
        fileName: a.id,
        filePath: a.targetPath || '',
        sizeBytes,
        isolation: 'pc_server',
        subtitle: `${kindLabel} · ${a.installed ? '설치됨' : '미설치'}`,
        isRunning: running,
        isActive: Boolean(a.installed),
        voiceModel: {
          id: a.id,
          target: 'pc',
          kind: a.category || 'tts',
          installed: Boolean(a.installed),
          sizeHint: a.sizeHint,
          description: a.description,
        },
      });
    }
    return out;
  }, [
    pcServerModels,
    pcVoiceArtifacts,
    pcZonosRunning,
    settings.pcServerLlmModelId,
    settings.pcServerSdModelId,
    settings.pcServerSdUpscalerModel,
    settings.pcServerSdVaeId,
  ]);

  const mobileNodeUnifiedItems = useMemo<UnifiedManageItem[]>(() => {
    return mobileNodeModels.map((m) => {
      const rawCat = (m.category || '').toLowerCase();
      let category: UnifiedManageItem['category'] = 'image';
      if (rawCat === 'llm') category = 'llm';
      else if (rawCat === 'loras' || rawCat === 'lora') category = 'lora';
      else if (rawCat === 'vae') category = 'vae';
      else if (rawCat === 'upscalers' || rawCat === 'upscaler') category = 'upscaler';
      else if (rawCat === 'encoders' || rawCat === 'text_encoders') {
        category = isMmprojModelFile(m.name) ? 'mmproj' : 'encoder';
      }
      return {
        key: `mob:${m.id}`,
        category,
        displayName: stripModelFileExtension(m.name),
        fileName: m.name,
        filePath: m.path || m.name,
        sizeBytes: m.sizeBytes || 0,
        isolation: 'mobile_node',
        subtitle: mobileNodeLabel || '모바일 보관함',
      };
    });
  }, [mobileNodeLabel, mobileNodeModels]);

  const unifiedItems = useMemo<UnifiedManageItem[]>(() => {
    if (manageSource === 'pc' && pcServerReady) {
      return pcUnifiedItems;
    }
    if (isDesktop && manageSource === 'mobile' && mobileNodeReachable) {
      return mobileNodeUnifiedItems;
    }
    const out: UnifiedManageItem[] = [];

    // 1 & 2. LLM / mmproj models
    for (const m of models) {
      if (!m.filePath || isExcludedImageModelPath(m.filePath)) continue;
      const lower = (m.fileName || '').toLowerCase();
      if (!/\.(gguf|litertlm|task|tflite|onnx)$/i.test(lower)) continue;
      if (lower.endsWith('.gguf') && !isMmprojModelFile(lower) && isImageDiffusionGgufFile(lower)) {
        continue;
      }
      const isMmproj = m.category === 'encoder' || isMmprojModelFile(lower);
      const normPath = m.filePath.trim().toLowerCase();
      const diskBytes = diskBytesByPath.get(normPath) ?? Math.max(1, m.sizeMB || 1) * 1024 * 1024;
      const isRunning = Boolean(
        (engineStatus?.llamaRunning &&
          (engineStatus.llamaLoadedPath === m.filePath ||
            engineStatus.llamaLoadedMmprojPath === m.filePath)) ||
          (engineStatus?.liteRtLoaded && engineStatus.liteRtLoadedPath === m.filePath)
      );
      const isActive = Boolean(
        (!isMmproj && settings.activeLocalModelId === m.id) ||
          (isMmproj && settings.llamaMmprojModelId === m.id) ||
          (settings.llamaDraftModelPath &&
            settings.llamaDraftModelPath.trim().toLowerCase() === normPath) ||
          (settings.llamaSpecMtpModelPath &&
            settings.llamaSpecMtpModelPath.trim().toLowerCase() === normPath)
      );
      out.push({
        key: `local:${m.id}`,
        category: isMmproj ? 'mmproj' : 'llm',
        displayName: m.name || m.fileName,
        fileName: m.fileName,
        filePath: m.filePath,
        sizeBytes: diskBytes,
        isolation: getVaultIsolationStatus(m.filePath),
        subtitle: `${m.format} · ${m.quantization}`,
        isRunning,
        isActive,
        localModel: m,
      });
    }

    // 3. Image Models (Checkpoint / DiT / API)
    for (const sm of sdStudio.models) {
      const primaryPath = (
        sm.diffusionModelPath ||
        sm.checkpointPath ||
        sm.apiEndpoint ||
        ''
      ).trim();
      const fileName = primaryPath ? primaryPath.split(/[\\/]/).pop() || sm.name : sm.name;
      const diskBytes =
        sm.kind === 'api'
          ? 0
          : diskBytesByPath.get(primaryPath.toLowerCase()) ??
            vaultFiles.find(
              (vf) =>
                vf.category === 'checkpoints' &&
                primaryPath &&
                vf.name.toLowerCase() === fileName.toLowerCase()
            )?.sizeBytes ??
            0;
      const isActive = sdStudio.selectedModelId === sm.id;
      const isRunning = Boolean(
        isActive && engineStatus?.sdRunning
      );
      out.push({
        key: `sd:${sm.id}`,
        category: 'image',
        displayName: resolveSdModelDisplayName(sm, assetNameMap),
        fileName,
        filePath: primaryPath,
        sizeBytes: diskBytes,
        isolation: sm.kind === 'api' ? 'api' : getVaultIsolationStatus(primaryPath),
        subtitle:
          sm.kind === 'api'
            ? '원격 API'
            : `${sm.kind === 'dit' ? 'DiT' : 'Checkpoint'}${
                sm.weightType && sm.weightType !== 'default' ? ` · ${sm.weightType}` : ''
              }`,
        modelVariant: resolveSdModelVariantTag(sm),
        isRunning,
        isActive,
        sdModel: sm,
      });
    }

    // 4. LoRA (vaultFiles + activeLoras + pinnedLoras + per-model loras, deduplicated)
    const seenLoraKeys = new Set<string>();
    const addLoraCandidate = (
      rawName: string,
      rawPath: string,
      sizeBytes: number
    ) => {
      const cleanPath = (rawPath || '').trim();
      const fileName = (cleanPath || rawName).split(/[\\/]/).pop() || rawName;
      const dedupKey =
        normalizeModelMatchKey(cleanPath || fileName) ||
        (cleanPath || fileName).toLowerCase();
      if (!dedupKey || seenLoraKeys.has(dedupKey)) return;
      seenLoraKeys.add(dedupKey);
      const fallbackDisplay = stripModelFileExtension(rawName || fileName);
      const meta = getLoraMetadata(
        { name: fallbackDisplay, filePath: cleanPath, fileName },
        loraMetaMap
      );
      const displayName = meta?.displayName || fallbackDisplay;
      const isActiveInLana = (settings.activeLoras || []).some(
        (l) =>
          (l.filePath && cleanPath && l.filePath.trim().toLowerCase() === cleanPath.toLowerCase()) ||
          normalizeModelMatchKey(l.name) === normalizeModelMatchKey(fallbackDisplay)
      );
      out.push({
        key: `lora:${dedupKey}`,
        category: 'lora',
        displayName,
        fileName,
        filePath: cleanPath,
        sizeBytes,
        isolation: cleanPath ? getVaultIsolationStatus(cleanPath) : 'external',
        subtitle:
          meta?.triggerWords && meta.triggerWords.length > 0
            ? `트리거 ${meta.triggerWords.length}개`
            : 'LoRA',
        baseModel: meta?.baseModel,
        modelVariant: resolveLoraVariantTag({ name: fallbackDisplay, filePath: cleanPath, fileName }, meta),
        isActive: isActiveInLana,
        loraRef: {
          name: displayName,
          filePath: cleanPath,
          fileName,
        },
      });
    };

    for (const vf of vaultFiles) {
      if (vf.category === 'loras') {
        addLoraCandidate(stripModelFileExtension(vf.name), vf.path, vf.sizeBytes || 0);
      }
    }
    for (const al of settings.activeLoras || []) {
      const path = (al.filePath || '').trim();
      const size = path ? diskBytesByPath.get(path.toLowerCase()) ?? 0 : 0;
      addLoraCandidate(al.name, path, size);
    }
    for (const sm of sdStudio.models) {
      for (const pl of sm.pinnedLoras || []) {
        const path = (pl.filePath || '').trim();
        const size = path ? diskBytesByPath.get(path.toLowerCase()) ?? 0 : 0;
        addLoraCandidate(pl.name, path, size);
      }
    }
    for (const ws of Object.values(sdStudio.sdPerModelSettings || {})) {
      for (const l of ws?.loras || []) {
        const path = (l.filePath || '').trim();
        const size = path ? diskBytesByPath.get(path.toLowerCase()) ?? 0 : 0;
        addLoraCandidate(l.name, path, size);
      }
    }

    // 5, 6 & 7. VAE, Encoders, Tokenizers, and Upscalers from vaultFiles + referenced external accessories
    const seenAccessoryPaths = new Set<string>();
    for (const m of models) {
      if (m.filePath?.trim()) {
        seenAccessoryPaths.add(m.filePath.trim().replace(/\\/g, '/').toLowerCase());
      }
    }
    const activeUpscalerKey = (sdStudio.hiresFix?.upscalerModel || '').trim().toLowerCase();
    for (const vf of vaultFiles) {
      if (vf.category === 'upscalers') {
        seenAccessoryPaths.add(vf.path.trim().replace(/\\/g, '/').toLowerCase());
        const fallback = stripModelFileExtension(vf.name);
        const displayName = getVaultAssetDisplayName(vf.path, fallback, assetNameMap);
        const isActiveUpscaler = Boolean(
          activeUpscalerKey &&
            (vf.name.toLowerCase() === activeUpscalerKey ||
              fallback.toLowerCase() === activeUpscalerKey ||
              vf.path.trim().toLowerCase() === activeUpscalerKey)
        );
        out.push({
          key: `upscalers:${vf.path}`,
          category: 'upscaler',
          displayName,
          fileName: vf.name,
          filePath: vf.path,
          sizeBytes: vf.sizeBytes || 0,
          isolation: getVaultIsolationStatus(vf.path),
          subtitle: '업스케일러',
          isActive: isActiveUpscaler,
          ...(vf.incomplete ? { incomplete: true } : {}),
        });
        continue;
      }
      if (vf.category !== 'vae' && vf.category !== 'encoders') continue;
      seenAccessoryPaths.add(vf.path.trim().replace(/\\/g, '/').toLowerCase());
      const fallback = stripModelFileExtension(vf.name);
      const displayName = getVaultAssetDisplayName(vf.path, fallback, assetNameMap);
      const lowerName = vf.name.toLowerCase();
      const subtitle =
        vf.category === 'vae'
          ? 'VAE'
          : lowerName.endsWith('.json')
            ? 'Tokenizer · json'
            : isMmprojModelFile(vf.name)
              ? '비전 프로젝터'
              : '텍스트·비전 인코더';
      out.push({
        key: `${vf.category}:${vf.path}`,
        category: vf.category === 'vae' ? 'vae' : 'encoder',
        displayName,
        fileName: vf.name,
        filePath: vf.path,
        sizeBytes: vf.sizeBytes || 0,
        isolation: getVaultIsolationStatus(vf.path),
        subtitle,
        ...(vf.incomplete ? { incomplete: true } : {}),
      });
    }
    for (const sm of sdStudio.models) {
      if (sm.kind === 'api') continue;
      const accessorySlots: Array<{ rawPath?: string; cat: 'vae' | 'encoder' }> = [
        { rawPath: sm.vaePath, cat: 'vae' },
        { rawPath: sm.taePath, cat: 'vae' },
        { rawPath: sm.clipLPath, cat: 'encoder' },
        { rawPath: sm.clipGPath, cat: 'encoder' },
        { rawPath: sm.t5xxlPath, cat: 'encoder' },
        { rawPath: sm.llmPath, cat: 'encoder' },
        { rawPath: sm.llmVisionPath, cat: 'encoder' },
        { rawPath: sm.clipVisionPath, cat: 'encoder' },
        { rawPath: sm.tokenizerPath, cat: 'encoder' },
      ];
      for (const slot of accessorySlots) {
        const cleanPath = (slot.rawPath || '').trim();
        if (!cleanPath) continue;
        const norm = cleanPath.replace(/\\/g, '/').toLowerCase();
        if (seenAccessoryPaths.has(norm)) continue;
        seenAccessoryPaths.add(norm);
        const fileName = cleanPath.split(/[\\/]/).pop() || cleanPath;
        const lowerName = fileName.toLowerCase();
        const fallback = stripModelFileExtension(fileName);
        const displayName = getVaultAssetDisplayName(cleanPath, fallback, assetNameMap);
        const subtitle =
          slot.cat === 'vae'
            ? 'VAE · 모델 연결'
            : lowerName.endsWith('.json')
              ? 'Tokenizer · json'
              : isMmprojModelFile(fileName)
                ? '비전 프로젝터'
                : '텍스트·비전 인코더 · 모델 연결';
        out.push({
          key: `ext-${slot.cat}:${norm}`,
          category: slot.cat,
          displayName,
          fileName,
          filePath: cleanPath,
          sizeBytes: diskBytesByPath.get(norm) ?? 0,
          isolation: getVaultIsolationStatus(cleanPath),
          subtitle,
        });
      }
    }

    // 8. Android On-Device Voice Models (ZONOS3-Mini, Supertonic-3, Qwen3-ASR, Zipformer, Silero VAD)
    if (isNative) {
      out.push({
        key: 'android-voice:zonos3-mini',
        category: 'voice',
        displayName: 'ZONOS3-Mini',
        fileName: 'zonos3-mini',
        filePath: androidZonosStatus?.modelDir || '',
        sizeBytes: Number(androidZonosStatus?.totalBytes) || 0,
        isolation: 'rona_vault',
        subtitle: `음성 복제 · ${androidZonosStatus?.installed ? '설치됨' : '미설치'}`,
        isRunning: Boolean(androidZonosStatus?.ready),
        isActive: Boolean(androidZonosStatus?.installed),
        voiceModel: {
          id: 'zonos3-mini',
          target: 'android',
          kind: 'tts',
          installed: Boolean(androidZonosStatus?.installed),
          sizeHint: '약 540 MB',
          description: '기기에서 바로 사용하는 한국어 목소리 복제 및 감정 음성 합성 모델',
        },
      });
      for (const sm of androidSherpaStatus?.models || []) {
        const kindLabel =
          sm.kind === 'tts' ? '음성 합성' : sm.kind === 'vad' ? '음성 감지' : '음성 인식';
        out.push({
          key: `android-voice:${sm.id}`,
          category: 'voice',
          displayName: sm.name,
          fileName: sm.id,
          filePath: androidSherpaStatus?.modelsRoot ? `${androidSherpaStatus.modelsRoot}/${sm.id}` : '',
          sizeBytes: Number(sm.sizeBytes) || 0,
          isolation: 'rona_vault',
          subtitle: `${kindLabel} · ${sm.installed ? '설치됨' : '미설치'}`,
          isActive: Boolean(sm.installed),
          voiceModel: {
            id: sm.id,
            target: 'android',
            kind: sm.kind || 'stt',
            installed: Boolean(sm.installed),
            sizeHint: sm.sizeHint,
            description: sm.description,
          },
        });
      }
    }

    return out;
  }, [
    androidSherpaStatus,
    androidZonosStatus,
    assetNameMap,
    diskBytesByPath,
    engineStatus,
    isDesktop,
    isNative,
    loraMetaMap,
    manageSource,
    mobileNodeReachable,
    mobileNodeUnifiedItems,
    models,
    pcServerReady,
    pcUnifiedItems,
    sdStudio.hiresFix?.upscalerModel,
    sdStudio.models,
    sdStudio.sdPerModelSettings,
    sdStudio.selectedModelId,
    settings.activeLocalModelId,
    settings.activeLoras,
    settings.llamaDraftModelPath,
    settings.llamaSpecMtpModelPath,
    settings.llamaMmprojModelId,
    vaultFiles,
  ]);

  const categoryCounts = useMemo(() => {
    const counts: Record<ModelManageCategory, number> = {
      all: unifiedItems.length,
      llm: 0,
      mmproj: 0,
      image: 0,
      lora: 0,
      vae: 0,
      encoder: 0,
      upscaler: 0,
      voice: 0,
    };
    for (const item of unifiedItems) {
      counts[item.category] += 1;
    }
    return counts;
  }, [unifiedItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedItems.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return `${item.displayName} ${item.fileName} ${item.baseModel || ''} ${item.modelVariant || ''} ${item.subtitle}`
        .toLowerCase()
        .includes(q);
    });
  }, [categoryFilter, searchQuery, unifiedItems]);

  const totalUsedBytes = useMemo(() => {
    if (manageSource === 'pc' && pcServerReady) {
      return pcUnifiedItems.reduce((acc, item) => acc + (item.sizeBytes || 0), 0);
    }
    if (isDesktop && manageSource === 'mobile' && mobileNodeReachable) {
      return mobileNodeUnifiedItems.reduce((acc, item) => acc + (item.sizeBytes || 0), 0);
    }
    if (storageInfo && storageInfo.totalVaultBytes > 0) {
      return storageInfo.totalVaultBytes;
    }
    return unifiedItems.reduce((acc, item) => acc + (item.sizeBytes || 0), 0);
  }, [
    isDesktop,
    manageSource,
    mobileNodeReachable,
    mobileNodeUnifiedItems,
    pcServerReady,
    pcUnifiedItems,
    storageInfo,
    unifiedItems,
  ]);

  const registerLocalLlmOrMmproj = useCallback(
    (
      fileName: string,
      filePath: string,
      sizeBytes: number,
      forceRole?: 'llm' | 'mmproj'
    ): boolean => {
      if (isExcludedImageModelPath(filePath)) return false;
      const lower = fileName.toLowerCase();
      if (!/\.(gguf|litertlm|task|tflite|onnx)$/i.test(lower)) return false;
      const normPath = filePath.trim().toLowerCase();
      const existing = modelsRef.current.find((m) => {
        const mp = (m.filePath || '').trim().toLowerCase();
        return (normPath && mp === normPath) || m.fileName.trim().toLowerCase() === lower;
      });
      if (existing) return false;

      const isLiteRt = lower.endsWith('.litertlm') || lower.endsWith('.task');
      const isTflite = lower.endsWith('.tflite');
      const isOnnx = lower.endsWith('.onnx');
      const isMmproj =
        forceRole === 'mmproj' ||
        isMmprojModelFile(fileName) ||
        isTflite ||
        isOnnx ||
        lower.includes('embedding');
      const format: LocalModel['format'] = isLiteRt
        ? 'LITERT'
        : isTflite
          ? 'TFLITE'
          : isOnnx
            ? 'ONNX'
            : 'GGUF';
      const newId = `hub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      onAddModel({
        id: newId,
        name: fileName.replace(/\.(gguf|litertlm|task|tflite|onnx)$/i, ''),
        fileName,
        filePath,
        category: isMmproj ? 'encoder' : 'llm',
        format,
        engine: isLiteRt || isTflite ? 'litert' : isOnnx ? 'external' : 'llama.cpp',
        baseArch: 'LLM',
        quantization: inferLocalQuantFromName(fileName),
        sizeMB: Math.max(1, Math.round(sizeBytes / (1024 * 1024))),
        addedAt: new Date().toISOString().slice(0, 10),
        source: 'local',
      });
      if (isMmproj && !settingsRef.current.llamaMmprojModelId) {
        onUpdateSettings({ llamaMmprojModelId: newId });
      }
      return true;
    },
    [onAddModel, onUpdateSettings]
  );

  const autoPairSdModelsWithHubAssets = useCallback(
    (extraCandidates: SdCandidateFile[]): number => {
      const curStudio = resolveSdStudioSettings(settingsRef.current.sdStudio);
      if (curStudio.models.length === 0) return 0;
      const candidates = buildHubComponentCandidates({
        vaultFiles,
        localModels: modelsRef.current,
        llmVaultFiles: storageInfo?.llmFiles,
        assetNameMap,
        extraCandidates,
      });
      let linkedModelCount = 0;
      const nextModels = curStudio.models.map((m) => {
        if (m.kind === 'api') return m;
        const paired = autoPairFamilyEncodersAndVae(m, candidates, {
          replaceExisting: false,
          existingModels: curStudio.models,
        });
        if (getAutoPairedComponentFields(m, paired).length === 0) return m;
        linkedModelCount += 1;
        return createSdModelConfig({
          ...m,
          ...paired,
          id: m.id,
          name: m.name,
        });
      });
      if (linkedModelCount > 0) {
        onUpdateSettings({
          sdStudio: {
            ...curStudio,
            models: nextModels,
          },
        });
        syncSdModelsRegistry(nextModels, settingsRef.current.activeLoras || []);
        window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
      }
      return linkedModelCount;
    },
    [assetNameMap, onUpdateSettings, storageInfo?.llmFiles, vaultFiles]
  );

  const handleRegisterByCategory = async (
    target: 'llm' | 'mmproj' | 'image' | 'lora' | 'vae' | 'encoder' | 'tokenizer' | 'upscaler'
  ) => {
    setError(null);
    setNotice(null);
    setRegisterModalOpen(false);

    if (target === 'llm' || target === 'mmproj') {
      if (!isNative) {
        setPendingWebRole(target);
        webLlmInputRef.current?.click();
        return;
      }
      setBusyKey(`register:${target}`);
      try {
        const picked = await KoraOnDevice.pickModelFile(
          target === 'mmproj' ? { strictModelExt: true, ggufOnly: true } : { strictModelExt: true }
        );
        if (!picked?.name || !picked?.path) return;
        const lower = picked.name.toLowerCase();
        if (isExcludedImageModelPath(picked.path) || !/\.(gguf|litertlm|task|tflite|onnx)$/i.test(lower)) {
          setError('지원하지 않는 모델 형식입니다 (.gguf, .litertlm, .task, .tflite, .onnx).');
          return;
        }
        const added = registerLocalLlmOrMmproj(
          picked.name,
          picked.path,
          picked.sizeBytes || 0,
          target
        );
        const linkedCount = lower.endsWith('.gguf')
          ? autoPairSdModelsWithHubAssets([
              {
                path: picked.path,
                name: picked.name,
                category: target === 'mmproj' ? 'mmproj' : 'llm',
              },
            ])
          : 0;
        setNotice(
          added
            ? `${picked.name} 등록 완료 (비공개 보관함 rona_vault/llm_models/ 격리 저장${
                linkedCount > 0 ? ` · 동일 계통 이미지 모델 ${linkedCount}개에 자동 연결됨` : ''
              })`
            : `${picked.name} 파일은 이미 등록되어 있습니다.${
                linkedCount > 0 ? ` (동일 계통 이미지 모델 ${linkedCount}개에 자동 연결됨)` : ''
              }`
        );
        await refreshAll();
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg && !/취소|cancel/i.test(msg)) setError(msg);
      } finally {
        setBusyKey(null);
      }
      return;
    }

    if (target === 'lora') {
      setBusyKey('register:lora');
      try {
        const pickedList = await pickSdFilesWithVaultFallback('loras');
        if (pickedList.length === 0) return;
        let count = 0;
        for (const picked of pickedList) {
          const pathTrim = (picked.path || picked.name).trim();
          const displayName = stripModelFileExtension(picked.name || pathTrim);
          if (!pathTrim && !displayName) continue;
          const triggers =
            picked.extractedTriggers && picked.extractedTriggers.length > 0
              ? picked.extractedTriggers
              : extractLoraTriggersFromSafetensorsMetadata(picked.safetensorsMetadataJson);
          const baseModel =
            picked.extractedBaseModel ||
            extractLoraBaseModelFromSafetensorsMetadata(
              picked.safetensorsMetadataJson,
              picked.name
            );
          saveLoraMetadata(
            { name: displayName, filePath: pathTrim, fileName: picked.name },
            {
              triggerWords: triggers,
              ...(baseModel ? { baseModel } : {}),
              displayName,
            },
            { overwriteExisting: false }
          );
          count++;
        }
        window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
        await refreshAll();
        setCategoryFilter('lora');
        setNotice(
          `LoRA ${count}개를 비공개 보관함(rona_vault/sd_models/loras/)에 등록했습니다. 라나(SD Studio)의 [+ 추가]에서 바로 선택할 수 있습니다.`
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'LoRA 파일 가져오기에 실패했습니다.');
      } finally {
        setBusyKey(null);
      }
      return;
    }

    if (target === 'image') {
      setBusyKey('register:image');
      try {
        const picked = await pickSdFileWithVaultFallback('checkpoints');
        if (!picked) return;
        const cleanName = stripModelFileExtension(picked.name || picked.path);
        const isDit = isDitModelCandidate({
          name: picked.name,
          diffusionModelPath: picked.path,
        });
        let effectiveModelPath = picked.path;
        let convertedToQ4 = false;
        if (isNative && isDit && isMobileHubQ4ConvertibleFilePath(picked.path)) {
          const st = await KoraOnDevice.getEngineStatus({ light: true }).catch(() => null);
          if (st && st.hasSdCliBinary === false) {
            setError('기기 GGUF 변환 도구(libsd_cli.so)가 없어 Q4_0 변환을 실행할 수 없습니다.');
            return;
          }
          setNotice(`"${cleanName}" 모델을 Q4_0 GGUF로 변환 중입니다...`);
          const conv = await KoraOnDevice.convertSdModel({
            modelPath: picked.path,
            weightType: 'q4_0',
          });
          if (!conv?.ok || !conv.outputPath) {
            setError(
              `Q4_0 GGUF 변환 결과를 확인하지 못했습니다: ${conv?.logTail || '출력 경로 없음'}`
            );
            return;
          }
          effectiveModelPath = conv.outputPath;
          convertedToQ4 = true;
        }
        const curStudio = resolveSdStudioSettings(settingsRef.current.sdStudio);
        const candidates = buildHubComponentCandidates({
          vaultFiles,
          localModels: modelsRef.current,
          llmVaultFiles: storageInfo?.llmFiles,
          assetNameMap,
        });
        const baseInput: Partial<SdModelConfig> & { name: string } = {
          name: cleanName,
          kind: isDit ? 'dit' : 'checkpoint',
          ditArch: isDit ? inferSdDitArchFromText(picked.name) : undefined,
          checkpointArch: !isDit ? inferSdCheckpointArchFromText(picked.name) : undefined,
          diffusionModelPath: isDit ? effectiveModelPath : undefined,
          checkpointPath: !isDit ? effectiveModelPath : undefined,
          weightType: isDit ? 'q4_0' : 'default',
          downloaded: true,
        };
        const paired = autoPairFamilyEncodersAndVae(baseInput, candidates, {
          replaceExisting: false,
          existingModels: curStudio.models,
        });
        const linkedFieldsCount = getAutoPairedComponentFields(baseInput, paired).length;
        const existingIdx = curStudio.models.findIndex((m) => {
          const norm = effectiveModelPath.trim().toLowerCase();
          return (
            (m.checkpointPath || '').trim().toLowerCase() === norm ||
            (m.diffusionModelPath || '').trim().toLowerCase() === norm
          );
        });
        const created = createSdModelConfig({
          ...paired,
          id: existingIdx >= 0 ? curStudio.models[existingIdx].id : undefined,
          name: cleanName,
          kind: isDit ? 'dit' : 'checkpoint',
        });
        const nextModels =
          existingIdx >= 0
            ? curStudio.models.map((m, i) => (i === existingIdx ? created : m))
            : [created, ...curStudio.models];
        const shouldAutoSelect = !curStudio.selectedModelId;
        onUpdateSettings({
          ...(shouldAutoSelect ? { sdModelName: effectiveModelPath } : {}),
          sdStudio: {
            ...curStudio,
            models: nextModels,
            selectedModelId: shouldAutoSelect ? created.id : curStudio.selectedModelId,
          },
        });
        syncSdModelsRegistry(nextModels, settingsRef.current.activeLoras || []);
        window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
        await refreshAll();
        setCategoryFilter('image');
        setNotice(
          `이미지 모델 "${created.name}" 등록 완료 (${
            convertedToQ4 ? 'Q4_0 GGUF 변환됨' : '앱 내부 보관함 저장'
          }${
            linkedFieldsCount > 0 ? ` · 연관 파일 ${linkedFieldsCount}개 자동 연결됨` : ''
          })`
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : '이미지 모델 가져오기에 실패했습니다.');
      } finally {
        setBusyKey(null);
      }
      return;
    }

    if (target === 'upscaler') {
      setBusyKey('register:upscaler');
      try {
        const pickedList = await pickSdFilesWithVaultFallback('upscalers');
        if (pickedList.length === 0) return;
        const validPicked = pickedList.filter((p) =>
          /\.(pth|safetensors|gguf)$/i.test(p.name || p.path)
        );
        if (validPicked.length === 0) {
          setError('업스케일러는 .pth, .safetensors, .gguf 파일만 등록할 수 있습니다.');
          return;
        }
        window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
        await refreshAll();
        setCategoryFilter('upscaler');
        setNotice(
          `업스케일러 ${validPicked.length}개를 앱 내부 보관함(rona_vault/sd_models/upscalers/)에 등록했습니다.`
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : '업스케일러 파일 가져오기에 실패했습니다.');
      } finally {
        setBusyKey(null);
      }
      return;
    }

    // VAE, Encoder, or Tokenizer
    const vaultCat = target === 'vae' ? 'vae' : 'encoders';
    setBusyKey(`register:${target}`);
    try {
      const picked = await pickSdFileWithVaultFallback(vaultCat);
      if (!picked) return;
      const linkedCount = autoPairSdModelsWithHubAssets([
        { path: picked.path, name: picked.name, category: vaultCat },
      ]);
      if (linkedCount === 0) {
        window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
      }
      await refreshAll();
      setCategoryFilter(target === 'vae' ? 'vae' : 'encoder');
      const kindLabel =
        target === 'vae'
          ? 'VAE'
          : target === 'tokenizer'
            ? 'Tokenizer (.json)'
            : '인코더';
      setNotice(
        `${kindLabel} "${picked.name}" 등록 완료 (앱 내부 보관함 저장${
          linkedCount > 0 ? ` · 동일 계통 이미지 모델 ${linkedCount}개에 자동 연결됨` : ''
        })`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '보관함 파일 가져오기에 실패했습니다.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleWebLlmSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const role = pendingWebRole || 'llm';
    e.target.value = '';
    setPendingWebRole(null);
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!/\.(gguf|litertlm|task|tflite|onnx)$/i.test(lower)) {
      setError('지원하지 않는 모델 형식입니다 (.gguf, .litertlm, .task, .tflite, .onnx).');
      return;
    }
    const vaultPath = `rona_vault/llm_models/${file.name}`;
    const added = registerLocalLlmOrMmproj(file.name, vaultPath, file.size, role);
    const linkedCount = lower.endsWith('.gguf')
      ? autoPairSdModelsWithHubAssets([
          {
            path: vaultPath,
            name: file.name,
            category: role === 'mmproj' ? 'mmproj' : 'llm',
          },
        ])
      : 0;
    setNotice(
      added
        ? `${file.name} 등록 완료 (실제 파일 격리 복사는 Android APK에서 실행됩니다${
            linkedCount > 0 ? ` · 동일 계통 이미지 모델 ${linkedCount}개에 자동 연결됨` : ''
          })`
        : `${file.name}은 이미 등록되어 있습니다.`
    );
  };

  const handleIsolateToVault = async (item: UnifiedManageItem) => {
    if (!isNative || !item.filePath || item.isolation !== 'external') return;
    setBusyKey(`isolate:${item.key}`);
    setError(null);
    setNotice(null);
    try {
      const isLlmSide = item.category === 'llm' || item.category === 'mmproj';
      const sdCategory =
        item.category === 'lora'
          ? 'loras'
          : item.category === 'vae'
            ? 'vae'
            : item.category === 'encoder'
              ? 'encoders'
              : item.category === 'upscaler'
                ? 'upscalers'
                : 'checkpoints';
      const res = await KoraOnDevice.importFileToVault({
        sourcePath: item.filePath,
        targetVault: isLlmSide ? 'llm_vault' : 'sd_vault',
        sdCategory: isLlmSide ? undefined : sdCategory,
      });
      if (!res?.ok || !res.path) return;
      const oldLower = item.filePath.trim().toLowerCase();

      if (item.localModel && onUpdateModel) {
        onUpdateModel({
          ...item.localModel,
          filePath: res.path,
          fileName: res.name || item.localModel.fileName,
          sizeMB: Math.max(1, Math.round((res.sizeBytes || 0) / (1024 * 1024))),
        });
        if (
          settings.llamaDraftModelPath &&
          settings.llamaDraftModelPath.trim().toLowerCase() === oldLower
        ) {
          onUpdateSettings({ llamaDraftModelPath: res.path });
        }
        if (
          settings.llamaSpecMtpModelPath &&
          settings.llamaSpecMtpModelPath.trim().toLowerCase() === oldLower
        ) {
          onUpdateSettings({ llamaSpecMtpModelPath: res.path });
        }
      } else if (item.sdModel) {
        const curStudio = resolveSdStudioSettings(settingsRef.current.sdStudio);
        const nextModels = curStudio.models.map((m) => {
          if (m.id !== item.sdModel!.id) return m;
          return {
            ...m,
            checkpointPath:
              (m.checkpointPath || '').trim().toLowerCase() === oldLower ? res.path : m.checkpointPath,
            diffusionModelPath:
              (m.diffusionModelPath || '').trim().toLowerCase() === oldLower
                ? res.path
                : m.diffusionModelPath,
          };
        });
        onUpdateSettings({
          ...(curStudio.selectedModelId === item.sdModel.id ? { sdModelName: res.path } : {}),
          sdStudio: { ...curStudio, models: nextModels },
        });
        syncSdModelsRegistry(nextModels, settingsRef.current.activeLoras || []);
      } else if (item.category === 'lora') {
        const cur = settingsRef.current;
        const curStudio = resolveSdStudioSettings(cur.sdStudio);
        const existingMeta = getLoraMetadata(
          { name: item.displayName, filePath: item.filePath, fileName: item.fileName },
          loraMetaMap
        );
        saveLoraMetadata(
          { name: item.displayName, filePath: res.path, fileName: res.name },
          {
            triggerWords: existingMeta?.triggerWords || [],
            recommendedStrength: existingMeta?.recommendedStrength,
            baseModel: existingMeta?.baseModel,
            displayName: existingMeta?.displayName || item.displayName,
            notes: existingMeta?.notes,
            sourceUrl: existingMeta?.sourceUrl,
          },
          { overwriteExisting: true }
        );
        const updateLoraPath = (list: ActiveLoraItem[]) =>
          list.map((l) =>
            (l.filePath || '').trim().toLowerCase() === oldLower
              ? { ...l, filePath: res.path }
              : l
          );
        const nextActive = updateLoraPath(cur.activeLoras || []);
        const nextModels = curStudio.models.map((m) =>
          m.pinnedLoras ? { ...m, pinnedLoras: updateLoraPath(m.pinnedLoras) } : m
        );
        const nextPerModel = { ...(curStudio.sdPerModelSettings || {}) };
        for (const [k, ws] of Object.entries(nextPerModel)) {
          if (ws?.loras) {
            nextPerModel[k] = { ...ws, loras: updateLoraPath(ws.loras) };
          }
        }
        onUpdateSettings({
          activeLoras: nextActive,
          sdStudio: { ...curStudio, models: nextModels, sdPerModelSettings: nextPerModel },
        });
        syncSdModelsRegistry(nextModels, nextActive);
      } else if (item.category === 'vae' || item.category === 'encoder') {
        const curStudio = resolveSdStudioSettings(settingsRef.current.sdStudio);
        const replaceIfMatch = (val?: string) =>
          val && val.trim().toLowerCase() === oldLower ? res.path : val;
        const nextModels = curStudio.models.map((m) => ({
          ...m,
          vaePath: replaceIfMatch(m.vaePath),
          taePath: replaceIfMatch(m.taePath),
          clipLPath: replaceIfMatch(m.clipLPath),
          clipGPath: replaceIfMatch(m.clipGPath),
          t5xxlPath: replaceIfMatch(m.t5xxlPath),
          llmPath: replaceIfMatch(m.llmPath),
          llmVisionPath: replaceIfMatch(m.llmVisionPath),
          clipVisionPath: replaceIfMatch(m.clipVisionPath),
          tokenizerPath: replaceIfMatch(m.tokenizerPath),
        }));
        onUpdateSettings({
          sdStudio: { ...curStudio, models: nextModels },
        });
        syncSdModelsRegistry(nextModels, settingsRef.current.activeLoras || []);
      }
      window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
      await refreshAll();
      setNotice(`"${item.displayName}" 파일을 앱 내부 보관함으로 복사했습니다.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '보관함 격리 복사에 실패했습니다.');
    } finally {
      setBusyKey(null);
    }
  };

  const openRenameModal = (item: UnifiedManageItem) => {
    setRenameTarget(item);
    setRenameNameInput(item.displayName);
    setRenameBaseModelInput(item.baseModel || '');
    const explicitVariant =
      item.sdModel?.modelVariant ||
      (item.category === 'lora'
        ? getLoraMetadata(
            { name: item.displayName, filePath: item.filePath, fileName: item.fileName },
            loraMetaMap
          )?.modelVariant
        : undefined);
    setRenameVariantInput(explicitVariant || '');
  };

  const handleConfirmRename = () => {
    if (!renameTarget) return;
    const trimmedName = renameNameInput.trim();
    if (!trimmedName) {
      setError('표시 이름을 입력해 주세요.');
      return;
    }

    if (renameTarget.localModel) {
      if (onUpdateModel) {
        onUpdateModel({
          ...renameTarget.localModel,
          name: trimmedName,
        });
      }
      if (renameTarget.filePath?.trim()) {
        setVaultAssetDisplayName(renameTarget.filePath, trimmedName);
        setAssetNameMap(loadVaultAssetDisplayNames());
      }
    } else if (renameTarget.sdModel) {
      const curStudio = resolveSdStudioSettings(settingsRef.current.sdStudio);
      const renamedPath = (renameTarget.filePath || '').trim().toLowerCase();
      const nextModels = curStudio.models.map((m) => {
        const mPath = (m.diffusionModelPath || m.checkpointPath || '').trim().toLowerCase();
        return m.id === renameTarget.sdModel!.id || (renamedPath && m.kind !== 'api' && mPath === renamedPath)
          ? { ...m, name: trimmedName, modelVariant: renameVariantInput || undefined }
          : m;
      });
      onUpdateSettings({
        ...(curStudio.selectedModelId === renameTarget.sdModel.id ? { sdModelName: trimmedName } : {}),
        sdStudio: { ...curStudio, models: nextModels },
      });
      syncSdModelsRegistry(nextModels, settingsRef.current.activeLoras || []);
      if (renameTarget.sdModel.kind !== 'api' && renameTarget.filePath?.trim()) {
        setVaultAssetDisplayName(renameTarget.filePath, trimmedName);
        setAssetNameMap(loadVaultAssetDisplayNames());
      }
    } else if (renameTarget.category === 'lora') {
      const cleanBase = renameBaseModelInput.trim();
      const targetPath = (renameTarget.filePath || '').trim();
      const targetPathLower = targetPath.toLowerCase();
      const oldNameKey = normalizeModelMatchKey(renameTarget.displayName);
      const existingMeta = getLoraMetadata(
        {
          name: renameTarget.displayName,
          filePath: targetPath,
          fileName: renameTarget.fileName,
        },
        loraMetaMap
      );
      saveLoraMetadata(
        {
          name: trimmedName,
          filePath: targetPath,
          fileName: renameTarget.fileName,
        },
        {
          triggerWords: existingMeta?.triggerWords || [],
          recommendedStrength: existingMeta?.recommendedStrength,
          baseModel: cleanBase,
          modelVariant: renameVariantInput || undefined,
          displayName: trimmedName,
          notes: existingMeta?.notes,
          sourceUrl: existingMeta?.sourceUrl,
        },
        { overwriteExisting: true }
      );

      const matchesLora = (l: ActiveLoraItem): boolean => {
        if (targetPathLower && (l.filePath || '').trim().toLowerCase() === targetPathLower) {
          return true;
        }
        return Boolean(oldNameKey && normalizeModelMatchKey(l.name) === oldNameKey);
      };
      const cur = settingsRef.current;
      const curStudio = resolveSdStudioSettings(cur.sdStudio);
      const nextActive = (cur.activeLoras || []).map((l) =>
        matchesLora(l) ? { ...l, name: trimmedName } : l
      );
      const nextModels = curStudio.models.map((m) =>
        m.pinnedLoras
          ? {
              ...m,
              pinnedLoras: m.pinnedLoras.map((l) =>
                matchesLora(l) ? { ...l, name: trimmedName } : l
              ),
            }
          : m
      );
      const nextPerModel = { ...(curStudio.sdPerModelSettings || {}) };
      for (const [k, ws] of Object.entries(nextPerModel)) {
        if (ws?.loras) {
          nextPerModel[k] = {
            ...ws,
            loras: ws.loras.map((l) => (matchesLora(l) ? { ...l, name: trimmedName } : l)),
          };
        }
      }
      onUpdateSettings({
        activeLoras: nextActive,
        sdStudio: { ...curStudio, models: nextModels, sdPerModelSettings: nextPerModel },
      });
      syncSdModelsRegistry(nextModels, nextActive);
      setLoraMetaMap(loadLoraMetadataMap());
      if (targetPath) {
        setVaultAssetDisplayName(targetPath, trimmedName);
        setAssetNameMap(loadVaultAssetDisplayNames());
      }
    } else if (
      renameTarget.category === 'vae' ||
      renameTarget.category === 'encoder' ||
      renameTarget.category === 'upscaler'
    ) {
      setVaultAssetDisplayName(renameTarget.filePath, trimmedName);
      setAssetNameMap(loadVaultAssetDisplayNames());
    }

    setNotice(`"${trimmedName}"(으)로 표시 이름을 변경했습니다.`);
    setRenameTarget(null);
  };

  const handleConfirmHardDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setError(null);
    setNotice(null);
    const target = deleteTarget;

    try {
      const cur = settingsRef.current;
      const curStudio = resolveSdStudioSettings(cur.sdStudio);

      if (target.voiceModel) {
        const vm = target.voiceModel;
        if (vm.target === 'pc') {
          const delRes = await uninstallPcAudioArtifact(cur, vm.id);
          if (!delRes.ok) {
            throw new Error(delRes.error || 'PC 음성 모델 삭제에 실패했습니다.');
          }
          const freedBytes = typeof delRes.freedBytes === 'number' ? delRes.freedBytes : 0;
          const freedLabel =
            freedBytes > 0 ? ` · ${formatHubBytesLabel(freedBytes)} 확보` : '';
          setNotice(`"${target.displayName}" PC 음성 모델을 삭제했습니다${freedLabel}.`);
        } else {
          const delRes = await deleteNativeVoiceModel(vm.id);
          if (!delRes.ok) {
            throw new Error(delRes.error || '기기 음성 모델 삭제에 실패했습니다.');
          }
          const freedBytes = typeof delRes.freedBytes === 'number' ? delRes.freedBytes : 0;
          const freedLabel =
            freedBytes > 0 ? ` · ${formatHubBytesLabel(freedBytes)} 확보` : '';
          setNotice(`"${target.displayName}" 기기 음성 모델을 삭제했습니다${freedLabel}.`);
        }
        await refreshAll();
        return;
      } else if (target.localModel) {
        const lm = target.localModel;
        let freedMBLabel = '';
        let wasAlreadyMissing = false;
        if (isNative) {
          if (target.isRunning) {
            await unloadAllLocalLlm().catch(() => undefined);
          }
          if (lm.filePath) {
            const delRes = await KoraOnDevice.deleteLocalModelFile({
              filePath: lm.filePath,
              fileName: lm.fileName,
            });
            if (!delRes.deleted) {
              setError('실제 디스크 파일 삭제에 실패했습니다. Android 파일 접근 권한을 확인해 주세요.');
              return;
            }
            wasAlreadyMissing = Boolean(delRes.alreadyMissing);
            if (delRes.freedMB > 0) {
              freedMBLabel = ` (${delRes.freedMB} MB 확보)`;
            }
          }
        }
        const normPath = (lm.filePath || '').trim().toLowerCase();
        const patch: Partial<EngineSettings> = {};
        if (cur.activeLocalModelId === lm.id) {
          patch.activeLocalModelId = '';
          if (
            cur.activeLlmRuntime === 'llama_native' ||
            cur.activeLlmRuntime === 'litert_native'
          ) {
            patch.activeLlmRuntime = 'api';
          }
        }
        if (cur.llamaMmprojModelId === lm.id) patch.llamaMmprojModelId = '';
        if (normPath && (cur.llamaDraftModelPath || '').trim().toLowerCase() === normPath) {
          patch.llamaDraftModelPath = '';
        }
        if (normPath && (cur.llamaSpecMtpModelPath || '').trim().toLowerCase() === normPath) {
          patch.llamaSpecMtpModelPath = '';
        }
        if (cur.llmModelName === lm.fileName || cur.llmModelName === lm.name) {
          patch.llmModelName = '';
        }
        if (normPath && cur.mlKitGenAi?.customFeatureModels) {
          const nextCustom = { ...cur.mlKitGenAi.customFeatureModels };
          let touched = false;
          for (const [fid, slot] of Object.entries(nextCustom)) {
            if (slot?.path?.trim().toLowerCase() === normPath) {
              delete nextCustom[fid as keyof typeof nextCustom];
              touched = true;
            }
          }
          if (touched) {
            patch.mlKitGenAi = { ...cur.mlKitGenAi, customFeatureModels: nextCustom };
          }
        }
        if (Object.keys(patch).length > 0) onUpdateSettings(patch);
        onDeleteModel?.(lm.id);
        window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
        await refreshAll(lm.filePath ? [lm.filePath] : undefined);
        setNotice(
          wasAlreadyMissing
            ? `"${target.displayName}" 목록 항목을 정리했습니다 (디스크 파일은 이미 제거됨).`
            : `"${target.displayName}" 모델과 디스크 파일을 삭제했습니다${freedMBLabel}.`
        );
        return;
      } else if (target.sdModel) {
        const sm = target.sdModel;
        if (isNative) {
          await KoraOnDevice.stopSdServer().catch(() => undefined);
        }
        const remainingModels = curStudio.models.filter((m) => m.id !== sm.id);
        const stillUsed = new Set<string>();
        for (const rm of remainingModels) {
          for (const p of collectSdModelVaultPaths(rm)) {
            stillUsed.add(p.trim().toLowerCase());
          }
        }
        const primaryCandidatePaths = [
          sm.checkpointPath,
          sm.diffusionModelPath,
          sm.highNoiseDiffusionModelPath,
          sm.uncondDiffusionModelPath,
        ]
          .map((p) => (p || '').trim())
          .filter((p) => p && !stillUsed.has(p.toLowerCase()));

        if (isNative && sm.kind !== 'api') {
          for (const fp of primaryCandidatePaths) {
            await KoraOnDevice.deleteSdVaultFile({ filePath: fp }).catch(() => undefined);
          }
        }

        const clearedSelection = curStudio.selectedModelId === sm.id;
        const nextPerModel = { ...(curStudio.sdPerModelSettings || {}) };
        delete nextPerModel[sm.id];
        onUpdateSettings({
          ...(clearedSelection ? { sdModelName: '' } : {}),
          sdStudio: {
            ...curStudio,
            models: remainingModels,
            selectedModelId: clearedSelection ? '' : curStudio.selectedModelId,
            sdPerModelSettings: nextPerModel,
          },
        });
        syncSdModelsRegistry(remainingModels, cur.activeLoras || []);
        window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
        setNotice(`"${target.displayName}" 이미지 모델과 디스크 파일을 삭제했습니다.`);
      } else if (target.category === 'lora') {
        if (isNative) {
          await KoraOnDevice.stopSdServer().catch(() => undefined);
          if (target.filePath) {
            await KoraOnDevice.deleteSdVaultFile({ filePath: target.filePath }).catch(
              () => undefined
            );
          }
        }
        const targetPathLower = (target.filePath || '').trim().toLowerCase();
        const targetNameKey = normalizeModelMatchKey(target.displayName);
        const targetFileKey = normalizeModelMatchKey(target.fileName);
        const isSameLora = (l: ActiveLoraItem): boolean => {
          const lp = (l.filePath || '').trim().toLowerCase();
          if (targetPathLower && lp && lp === targetPathLower) return true;
          const lk = normalizeModelMatchKey(l.name);
          return Boolean(
            lk && ((targetNameKey && lk === targetNameKey) || (targetFileKey && lk === targetFileKey))
          );
        };
        const nextActive = (cur.activeLoras || []).filter((l) => !isSameLora(l));
        const nextModels = curStudio.models.map((m) =>
          m.pinnedLoras
            ? { ...m, pinnedLoras: m.pinnedLoras.filter((l) => !isSameLora(l)) }
            : m
        );
        const nextPerModel = { ...(curStudio.sdPerModelSettings || {}) };
        for (const [k, ws] of Object.entries(nextPerModel)) {
          if (ws?.loras) {
            nextPerModel[k] = { ...ws, loras: ws.loras.filter((l) => !isSameLora(l)) };
          }
        }
        onUpdateSettings({
          activeLoras: nextActive,
          sdStudio: { ...curStudio, models: nextModels, sdPerModelSettings: nextPerModel },
        });
        deleteLoraMetadata({
          name: target.displayName,
          filePath: target.filePath,
          fileName: target.fileName,
        });
        syncSdModelsRegistry(nextModels, nextActive);
        window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
        setNotice(`"${target.displayName}" LoRA 파일과 메타데이터를 삭제했습니다.`);
      } else if (target.category === 'upscaler') {
        if (isNative) {
          await KoraOnDevice.stopSdServer().catch(() => undefined);
          if (target.filePath) {
            await KoraOnDevice.deleteSdVaultFile({ filePath: target.filePath }).catch(
              () => undefined
            );
          }
        }
        const targetLower = target.filePath.trim().toLowerCase();
        const targetNameLower = target.fileName.trim().toLowerCase();
        const targetStemLower = stripModelFileExtension(target.fileName).toLowerCase();
        const curUpscaler = (curStudio.hiresFix?.upscalerModel || '').trim().toLowerCase();
        if (
          curUpscaler &&
          (curUpscaler === targetLower ||
            curUpscaler === targetNameLower ||
            curUpscaler === targetStemLower)
        ) {
          onUpdateSettings({
            sdStudio: {
              ...curStudio,
              hiresFix: {
                ...curStudio.hiresFix,
                upscalerModel: '',
              },
            },
          });
        }
        deleteVaultAssetDisplayName(target.filePath);
        window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
        setNotice(`"${target.displayName}" 업스케일러 파일을 삭제했습니다.`);
      } else if (target.category === 'vae' || target.category === 'encoder') {
        if (isNative) {
          await KoraOnDevice.stopSdServer().catch(() => undefined);
          if (target.filePath) {
            await KoraOnDevice.deleteSdVaultFile({ filePath: target.filePath }).catch(
              () => undefined
            );
          }
        }
        const targetLower = target.filePath.trim().toLowerCase();
        const clearIfMatch = (val?: string) =>
          val && val.trim().toLowerCase() === targetLower ? undefined : val;
        const nextModels = curStudio.models.map((m) => ({
          ...m,
          vaePath: clearIfMatch(m.vaePath),
          taePath: clearIfMatch(m.taePath),
          clipLPath: clearIfMatch(m.clipLPath),
          clipGPath: clearIfMatch(m.clipGPath),
          t5xxlPath: clearIfMatch(m.t5xxlPath),
          llmPath: clearIfMatch(m.llmPath),
          llmVisionPath: clearIfMatch(m.llmVisionPath),
          clipVisionPath: clearIfMatch(m.clipVisionPath),
          tokenizerPath: clearIfMatch(m.tokenizerPath),
        }));
        onUpdateSettings({ sdStudio: { ...curStudio, models: nextModels } });
        deleteVaultAssetDisplayName(target.filePath);
        syncSdModelsRegistry(nextModels, cur.activeLoras || []);
        window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
        setNotice(`"${target.displayName}" 파일과 연결 정보를 삭제했습니다.`);
      }

      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : '삭제 처리 중 오류가 발생했습니다.');
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

  const handleConfirmCleanupJunk = async () => {
    if (!isNative || !storageInfo || storageInfo.junkFiles.length === 0 || cleaningJunk) return;
    setCleaningJunk(true);
    setError(null);
    try {
      const res = await KoraOnDevice.cleanupVaultJunk({
        paths: storageInfo.junkFiles.map((j) => j.path),
      });
      setCleanupModalOpen(false);
      await refreshAll();
      setNotice(
        `불필요한 파일 ${res.deletedCount}개 정리 완료 (${
          res.freedMB > 0 ? `${res.freedMB} MB 확보` : formatHubBytesLabel(res.freedBytes)
        }).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '임시/원본 파일 정리에 실패했습니다.');
    } finally {
      setCleaningJunk(false);
    }
  };

  const junkReasonLabel = (reason: 'temp_part' | 'unconverted_original' | 'orphan'): string => {
    if (reason === 'unconverted_original') return '양자화 완료 후 잔여 원본';
    if (reason === 'temp_part') return '미완료 임시(.part/.tmp) 파일';
    return '목록 미참조 고아 파일';
  };

  const categoryBadgeLabel = (cat: UnifiedManageItem['category']): string => {
    switch (cat) {
      case 'llm':
        return 'LLM';
      case 'mmproj':
        return 'mmproj';
      case 'image':
        return '이미지';
      case 'lora':
        return 'LoRA';
      case 'vae':
        return 'VAE';
      case 'encoder':
        return '인코더';
      case 'upscaler':
        return '업스케일러';
      case 'voice':
        return '음성 모델';
    }
  };

  const handleInstallVoiceModelItem = async (item: UnifiedManageItem) => {
    if (!item.voiceModel || busyKey) return;
    const vm = item.voiceModel;
    setBusyKey(`voice-install:${item.key}`);
    setError(null);
    setNotice(null);
    try {
      if (vm.target === 'pc') {
        const ids = [vm.id];
        if (vm.id === 'tts-zonos3-mini') {
          const rtReady = pcVoiceArtifacts.some((a) => a.id === 'runtime-audiocpp' && a.installed);
          if (!rtReady) ids.unshift('runtime-audiocpp');
        } else if (
          vm.id === 'tts-supertonic3-ko' ||
          vm.id === 'stt-qwen3-asr-0.6b' ||
          vm.id === 'stt-zipformer-ko'
        ) {
          const rtReady = pcVoiceArtifacts.some((a) => a.id === 'runtime-sherpa-onnx' && a.installed);
          if (!rtReady) ids.unshift('runtime-sherpa-onnx');
        }
        const res = await startPcAudioInstall(settingsRef.current, ids);
        if (!res.accepted) {
          throw new Error(res.error || 'PC 음성 모델 설치를 시작하지 못했습니다.');
        }
        setNotice(`"${item.displayName}" PC 음성 모델 설치를 시작했습니다.`);
      } else {
        if (vm.id === 'zonos3-mini' || vm.id === 'tts-zonos3-mini') {
          const st = await downloadZonosVoiceModel();
          if (!st?.installed) {
            throw new Error('ZONOS3-Mini 음성 모델 설치를 완료하지 못했습니다.');
          }
        } else {
          await downloadSherpaVoiceModel(vm.id);
        }
        setNotice(`"${item.displayName}" 기기 음성 모델을 설치했습니다.`);
      }
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : '음성 모델 설치 중 오류가 발생했습니다.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-3.5">
      <input
        ref={webLlmInputRef}
        type="file"
        accept=".gguf,.litertlm,.task,.tflite,.onnx"
        className="hidden"
        onChange={handleWebLlmSelected}
      />

      {/* Top Storage Summary & Primary Registration Bar */}
      <div className="kora-surface rounded-[22px] p-4 space-y-3">
        {(pcServerReady && (isNative || mobileNodeReachable || isDesktop)) && (
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/60 dark:border-white/[0.06]">
            <div className="inline-flex rounded-xl p-1 bg-slate-900/[0.05] dark:bg-white/[0.06] gap-1">
              <button
                type="button"
                onClick={() => {
                  userToggledSourceRef.current = true;
                  setManageSource('pc');
                }}
                className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  manageSource === 'pc'
                    ? 'kora-btn-primary'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                PC 모델 ({pcUnifiedItems.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  userToggledSourceRef.current = true;
                  setManageSource('mobile');
                }}
                className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  manageSource === 'mobile'
                    ? 'kora-btn-primary'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                모바일 보관함{isDesktop && mobileNodeReachable ? ` (${mobileNodeUnifiedItems.length})` : ''}
              </button>
            </div>
            <span className="text-[12px] text-[var(--kora-text-muted)] truncate">
              {manageSource === 'pc'
                ? `PC 서버 (${resolvePcServerBase(settings)}) 스캔 목록`
                : isDesktop
                  ? mobileNodeReachable
                    ? `연결된 모바일 노드 · ${mobileNodeLabel}`
                    : '모바일 노드 미연결 (홈 > 서버 · 기기 연동에서 연결)'
                  : '이 기기의 로컬 보관함'}
            </span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <HardDrive className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" strokeWidth={1.75} />
              <span className="text-xs font-semibold text-[var(--kora-text)]">
                {manageSource === 'pc' && pcServerReady
                  ? 'PC 서버 스캔 모델 목록'
                  : isDesktop && manageSource === 'mobile'
                    ? '연결된 모바일 보관함'
                    : 'RONA 통합 모델 보관함'}
              </span>
              <span className="px-2 py-0.5 rounded-lg text-[12px] font-mono font-medium tabular-nums bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]">
                {manageSource === 'pc' && pcServerReady
                  ? `${pcUnifiedItems.length}개 · ${formatHubBytesLabel(totalUsedBytes)}`
                  : `사용 중 ${formatHubBytesLabel(totalUsedBytes)}`}
              </span>
              {manageSource === 'mobile' && engineStatus && typeof engineStatus.freeStorageGB === 'number' && engineStatus.freeStorageGB > 0 && (
                <span className="text-[12px] font-mono tabular-nums text-[var(--kora-text-muted)]">
                  기기 여유 {engineStatus.freeStorageGB} GB
                </span>
              )}
            </div>
            <p className="text-[12px] text-[var(--kora-text-muted)]">
              {manageSource === 'pc' && pcServerReady
                ? 'PC 서버에 등록된 모델 폴더(LLM · 체크포인트 · DiT · LoRA · VAE · 인코더 · 업스케일러)를 실시간으로 조회합니다.'
                : '직접 등록한 모델·LoRA·VAE·인코더는 모두 앱 내부 보관함에 저장되며, 여기에서 삭제하면 기기 파일도 함께 제거됩니다.'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 w-full sm:w-auto sm:flex sm:items-center shrink-0">
            <button
              type="button"
              onClick={() => void refreshAll()}
              disabled={manageSource === 'pc' && pcServerReady ? pcRescanning : localRefreshing}
              className="kora-btn-glass h-10 min-w-0 overflow-hidden px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${
                  (manageSource === 'pc' && pcServerReady ? pcRescanning : localRefreshing)
                    ? 'animate-spin'
                    : ''
                }`}
              />
              <span>새로고침</span>
            </button>
            {manageSource === 'pc' && pcServerReady ? (
              <button
                type="button"
                disabled={pcRescanning}
                onClick={() => void refreshPcModels(true)}
                className="kora-btn-primary h-10 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
              >
                {pcRescanning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>폴더 재스캔</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() => setRegisterModalOpen(true)}
                className="kora-btn-primary h-10 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
              >
                {busyKey?.startsWith('register:') ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>모델 파일 추가</span>
              </button>
            )}
          </div>
        </div>

        {/* Detected Incomplete Resumable .part Downloads */}
        {isNative && partialVaultFiles.length > 0 && (
          <div className="rounded-xl bg-sky-500/10 border border-sky-500/30 px-3 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-sky-800 dark:text-sky-200">
                  이어받기 대기 중인 미완료 다운로드 {partialVaultFiles.length}개
                </p>
                <p className="text-[12px] text-sky-700/85 dark:text-sky-300/80">
                  모델 허브에서 같은 파일을 다시 다운로드하면 끊긴 지점부터 이어받습니다. 필요 없다면 임시 파일을 정리할 수 있습니다.
                </p>
              </div>
            </div>
            <div className="space-y-1.5">
              {partialVaultFiles.map((pf) => (
                <div
                  key={pf.path}
                  className="flex items-center justify-between gap-2 rounded-lg bg-white/60 dark:bg-white/[0.04] px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <p className="text-[12px] font-mono font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {pf.targetName}
                    </p>
                    <p className="text-[12px] text-slate-500 dark:text-slate-400">
                      임시 저장됨: {formatHubBytesLabel(pf.partBytes)} · {pf.category}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyKey === `part:${pf.path}`}
                    onClick={async () => {
                      setBusyKey(`part:${pf.path}`);
                      try {
                        await KoraOnDevice.deleteSdVaultFile({ filePath: pf.path });
                        await refreshAll();
                        setNotice(`임시 파일(${pf.name})을 정리했습니다.`);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : '임시 파일 정리에 실패했습니다.');
                      } finally {
                        setBusyKey(null);
                      }
                    }}
                    className="h-7 px-2.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-300 text-[12px] font-semibold whitespace-nowrap shrink-0"
                  >
                    임시 삭제
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Detected Leftover Originals / Temp Files Banner */}
        {storageInfo && storageInfo.junkFiles.length > 0 && (
          <div className="rounded-xl bg-amber-500/12 border border-amber-500/35 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FileWarning className="w-4 h-4 text-amber-500 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">
                  정리 가능한 잔여 원본 / 임시 파일 {storageInfo.junkFiles.length}개 감지됨 (
                  {formatHubBytesLabel(storageInfo.junkTotalBytes)} 회수 가능)
                </p>
                <p className="text-[12px] text-amber-700/85 dark:text-amber-300/80">
                  양자화 후 남은 원본, 중단된 .part 임시 파일 또는 미참조 파일을 안전하게 정리할 수 있습니다.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setCleanupModalOpen(true)}
              className="h-8 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-white text-[12px] font-bold whitespace-nowrap shrink-0"
            >
              불필요한 원본/임시 파일 정리
            </button>
          </div>
        )}

        {/* Search & Category Filter Pills */}
        <div className="space-y-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="등록된 모델 이름, 파일명, LoRA 베이스 모델 검색..."
              aria-label="등록된 모델 검색"
              className="kora-input w-full h-9 pl-8 pr-3 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-start gap-1.5 overflow-x-auto no-scrollbar px-0.5 pb-0.5 w-full">
            {CATEGORY_TABS.map((cat) => {
              const active = categoryFilter === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id)}
                  className={`h-8 px-3 rounded-xl text-[12px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors ${
                    active
                      ? 'kora-btn-primary font-semibold'
                      : 'kora-btn-glass text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
                  }`}
                >
                  <span>{cat.label}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[12px] font-mono tabular-nums leading-none ${
                      active ? 'bg-black/15 text-current' : 'bg-black/8 dark:bg-white/10'
                    }`}
                  >
                    {categoryCounts[cat.id]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {notice && (
        <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Check className="w-4 h-4 shrink-0" />
            <span className="break-words">{notice}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)} className="text-[12px] shrink-0">
            닫기
          </button>
        </div>
      )}

      {error && (
        <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="break-words">{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)} className="text-[12px] shrink-0">
            닫기
          </button>
        </div>
      )}

      {hubDlSnap.pcConvert &&
        (hubDlSnap.pcConvert.status === 'queued' || hubDlSnap.pcConvert.status === 'running') && (
          <div
            data-testid="pc-vault-convert-progress"
            className="rounded-2xl border border-violet-500/40 bg-violet-500/10 p-3.5 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-500 shrink-0" />
                  <span className="truncate">
                    {hubDlSnap.pcConvert.weightType} GGUF 변환 중:{' '}
                    {hubDlSnap.pcConvert.sourceDisplayName || hubDlSnap.pcConvert.sourceFileName}
                  </span>
                </p>
                <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[12px]">
                  <span
                    className={`px-1.5 py-0.5 rounded-md font-semibold ${
                      hubDlSnap.pcConvert.stage === 'dequantizing'
                        ? 'bg-violet-500 text-white'
                        : hubDlSnap.pcConvert.usedInt8Preprocess
                          ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                          : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    역양자화 전처리 중
                  </span>
                  <span className="text-slate-400">→</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md font-semibold ${
                      hubDlSnap.pcConvert.stage === 'quantizing' ||
                      hubDlSnap.pcConvert.stage === 'verifying' ||
                      hubDlSnap.pcConvert.stage === 'rescanning'
                        ? 'bg-violet-500 text-white'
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
                  {hubDlSnap.pcConvert.percent}%
                </span>
                <button
                  type="button"
                  onClick={() => void cancelPcServerSdConversion()}
                  className="h-7 px-2.5 rounded-lg bg-rose-500 text-white text-[12px] font-semibold"
                >
                  취소
                </button>
              </div>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-[#1E2430] overflow-hidden">
              <div
                className="h-full bg-violet-500 transition-[width] duration-200"
                style={{ width: `${Math.max(4, hubDlSnap.pcConvert.percent)}%` }}
              />
            </div>
            {hubDlSnap.pcConvert.message && (
              <p className="text-[12px] font-mono text-slate-600 dark:text-slate-300 break-words">
                {hubDlSnap.pcConvert.message}
              </p>
            )}
          </div>
        )}

      {/* Model Cards List */}
      {filteredItems.length === 0 ? (
        <div className="kora-surface rounded-2xl border-dashed p-8 text-center space-y-2.5">
          <Layers className="w-8 h-8 text-[#3B9EFF] mx-auto opacity-75" />
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            표시할 모델이 없습니다
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            상단의 [모델 파일 추가] 버튼으로 기기 파일을 가져오거나, HuggingFace · Civitai 탭에서 다운로드해 주세요.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredItems.map((item) => {
            const isIsolating = busyKey === `isolate:${item.key}`;
            const isDefaultLocalLlm = Boolean(
              item.category === 'llm' &&
                item.localModel &&
                settings.activeLocalModelId === item.localModel.id
            );
            return (
              <div
                key={item.key}
                className={`kora-surface rounded-[22px] p-4 flex flex-col justify-between gap-3 ${
                  item.isRunning || item.isActive
                    ? 'border-[var(--kora-accent)] ring-1 ring-[color-mix(in_srgb,var(--kora-accent)_28%,transparent)]'
                    : ''
                }`}
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-1.5 py-0.5 rounded-md text-[12px] font-bold bg-[#3B9EFF]/15 text-[#1A7FE8] dark:text-[#7CC4FF] shrink-0">
                          {categoryBadgeLabel(item.category)}
                        </span>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {item.displayName}
                        </h3>
                        {isDefaultLocalLlm && (
                          <span className="px-1.5 py-0.5 rounded-md text-[12px] font-semibold bg-[#3B9EFF]/18 text-[#1A7FE8] dark:text-[#7CC4FF] shrink-0">
                            기본 모델
                          </span>
                        )}
                        {item.category === 'image' && item.modelVariant && (
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[12px] font-mono font-semibold shrink-0 border ${
                              item.modelVariant === 'sft'
                                ? 'bg-amber-500/14 text-amber-700 dark:text-amber-300 border-amber-500/25'
                                : 'bg-sky-500/14 text-sky-700 dark:text-sky-300 border-sky-500/25'
                            }`}
                          >
                            {item.modelVariant}
                          </span>
                        )}
                        {item.isRunning && (
                          <span className="px-1.5 py-0.5 rounded-md text-[12px] font-semibold bg-emerald-500/18 text-emerald-600 dark:text-emerald-300 shrink-0">
                            실행 중
                          </span>
                        )}
                      </div>

                      {/* LoRA Base Model Tag always visible right below LoRA name */}
                      {item.category === 'lora' && (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[12px] font-semibold ${
                              item.baseModel
                                ? 'bg-violet-500/18 text-violet-700 dark:text-violet-300 border border-violet-500/30'
                                : 'bg-slate-500/12 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {item.baseModel || '베이스 모델 미지정'}
                          </span>
                          {item.modelVariant && (
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[12px] font-mono font-semibold border ${
                                item.modelVariant === 'sft'
                                  ? 'bg-amber-500/14 text-amber-700 dark:text-amber-300 border-amber-500/25'
                                  : 'bg-sky-500/14 text-sky-700 dark:text-sky-300 border-sky-500/25'
                              }`}
                            >
                              {item.modelVariant}
                            </span>
                          )}
                          {item.isActive && (
                            <span className="px-1.5 py-0.5 rounded-md text-[12px] font-semibold bg-pink-500/15 text-pink-600 dark:text-pink-300">
                              라나 목록 연결됨
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <span className="text-xs font-mono tabular-nums text-[var(--kora-accent-text)] font-semibold shrink-0 transition-opacity duration-200">
                      {item.sizeBytes > 0 ? (
                        formatHubBytesLabel(item.sizeBytes)
                      ) : item.voiceModel?.sizeHint ? (
                        item.voiceModel.sizeHint
                      ) : item.isolation === 'api' ? (
                        'API'
                      ) : (item.isolation === 'pc_server' ? pcRescanning : localRefreshing) ? (
                        <span
                          role="status"
                          aria-label="용량 확인 중"
                          data-testid="model-size-skeleton"
                          className="kora-skeleton inline-block h-4 w-14 rounded-md align-middle"
                        />
                      ) : (
                        '용량 미상'
                      )}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                    <span className="font-mono text-slate-500 dark:text-slate-400">
                      {item.subtitle}
                    </span>
                    <span className="text-slate-400">·</span>
                    {item.isolation === 'pc_server' ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-sky-500/15 text-sky-700 dark:text-sky-300 font-semibold">
                        PC 모델 폴더
                      </span>
                    ) : item.isolation === 'mobile_node' ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-violet-500/15 text-violet-700 dark:text-violet-300 font-semibold">
                        모바일 노드 보관함
                      </span>
                    ) : item.isolation === 'rona_vault' ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 font-semibold">
                        <ShieldCheck className="w-3 h-3" />
                        앱 내부 보관함 저장됨
                      </span>
                    ) : item.isolation === 'kora_vault' ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-sky-500/12 text-sky-700 dark:text-sky-300 font-semibold">
                        <ShieldCheck className="w-3 h-3" />
                        기존 보관함
                      </span>
                    ) : item.isolation === 'api' ? (
                      <span className="px-1.5 py-0.5 rounded-md bg-slate-500/12 text-slate-500 dark:text-slate-400 font-semibold">
                        원격 엔드포인트
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold">
                        외부 경로 (미격리)
                      </span>
                    )}
                    {item.incomplete && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-rose-500/15 text-rose-600 dark:text-rose-300 font-semibold">
                        미완료 · 헤더 손상
                      </span>
                    )}
                  </div>

                  {item.fileName && item.fileName !== item.displayName && (
                    <p className="kora-selectable select-text text-[12px] font-mono text-slate-400 dark:text-slate-500 truncate">
                      원본 파일: {item.fileName}
                    </p>
                  )}
                  {item.filePath && (
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(item.filePath).catch(() => undefined);
                        setNotice(`경로를 복사했습니다: ${item.filePath}`);
                      }}
                      title={item.filePath}
                      className="kora-selectable select-text block max-w-full text-left text-[12px] font-mono text-slate-400 dark:text-slate-500 hover:text-[var(--kora-accent-text)] truncate transition-colors"
                    >
                      {formatCompactVaultPath(item.filePath, item.isolation)}
                    </button>
                  )}
                </div>

                {(() => {
                  if (item.voiceModel) {
                    const vm = item.voiceModel;
                    const installingVoice = busyKey === `voice-install:${item.key}`;
                    return (
                      <div className="pt-2 border-t border-[var(--kora-border)] space-y-2">
                        {vm.description && (
                          <p className="text-xs text-[var(--kora-text-muted)] leading-relaxed">
                            {vm.description}
                          </p>
                        )}
                        <div className="grid grid-cols-2 gap-2">
                          {vm.installed ? (
                            <span className="min-h-[42px] px-3 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap">
                              <Check className="w-3.5 h-3.5 shrink-0" />
                              <span>{item.isRunning ? '실행 중' : '설치 완료'}</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={Boolean(busyKey)}
                              onClick={() => void handleInstallVoiceModelItem(item)}
                              className="kora-btn-primary min-h-[42px] px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                            >
                              {installingVoice ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              ) : (
                                <Download className="w-3.5 h-3.5 shrink-0" />
                              )}
                              <span>{installingVoice ? '설치 중' : '모델 설치'}</span>
                            </button>
                          )}
                          {vm.installed ? (
                            <button
                              type="button"
                              disabled={Boolean(busyKey)}
                              onClick={() => setDeleteTarget(item)}
                              className="min-h-[42px] px-3 rounded-xl border border-[var(--kora-danger)]/40 bg-[var(--kora-danger)]/12 text-[var(--kora-danger)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5 shrink-0" />
                              <span>모델 삭제</span>
                            </button>
                          ) : (
                            <span className="min-h-[42px] px-3 rounded-xl bg-[var(--kora-surface-2)] text-[var(--kora-text-muted)] text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap">
                              <Mic className="w-3.5 h-3.5 shrink-0" />
                              <span>{vm.target === 'pc' ? 'PC 서버' : '이 기기'}</span>
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  }
                  if (item.isolation === 'pc_server' && item.serverModel) {
                    const sm = item.serverModel;
                    return (
                      <div className="pt-2 border-t border-slate-200/60 dark:border-white/[0.06] flex flex-wrap gap-1.5">
                        {item.category === 'llm' && (
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateSettings({
                                activeLlmRuntime: 'api',
                                pcServerLlmActive: true,
                                pcServerLlmModelId: sm.id,
                                pcServerLlmModelLabel: item.displayName,
                              });
                              setNotice(`PC 서버 LLM 모델로 "${item.displayName}"을(를) 선택했습니다.`);
                            }}
                            className={`h-8 px-2.5 rounded-xl text-[12px] font-semibold inline-flex items-center justify-center gap-1 ${
                              item.isActive
                                ? 'bg-[#3B9EFF]/18 border border-[#3B9EFF]/45 text-[#1A7FE8] dark:text-[#7CC4FF]'
                                : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {item.isActive && <Check className="w-3 h-3 shrink-0" />}
                            <span>{item.isActive ? '선택됨' : 'LLM 선택'}</span>
                          </button>
                        )}
                        {item.category === 'image' && (
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateSettings({
                                imageBackend: 'custom_api',
                                pcServerImageActive: true,
                                pcServerSdModelId: sm.id,
                                pcServerSdModelLabel: item.displayName,
                              });
                              setNotice(`Lana PC 모델로 "${item.displayName}"을(를) 선택했습니다.`);
                              onOpenSdStudio?.();
                            }}
                            className="kora-btn-glass h-8 px-2.5 rounded-xl text-[12px] font-semibold text-[#1A7FE8] dark:text-[#7CC4FF] inline-flex items-center justify-center gap-1"
                          >
                            <Sparkles className="w-3 h-3 shrink-0" />
                            <span>라나에서 사용</span>
                          </button>
                        )}
                        {item.category === 'image' && isMobileHubQ4ConvertibleFilePath(item.fileName) && (
                          <button
                            type="button"
                            disabled={Boolean(
                              hubDlSnap.pcConvert &&
                                (hubDlSnap.pcConvert.status === 'queued' ||
                                  hubDlSnap.pcConvert.status === 'running')
                            )}
                            onClick={() => {
                              setPcConvertGrade(hubDlSnap.pcConvertWeightType || 'q8_0');
                              setPcConvertDeleteSource(Boolean(hubDlSnap.pcDeleteSourceAfterConvert));
                              setPcConvertTarget(item);
                            }}
                            className="kora-btn-glass h-8 px-2.5 rounded-xl text-[12px] font-semibold text-violet-700 dark:text-violet-300 inline-flex items-center justify-center gap-1 disabled:opacity-50"
                          >
                            <RefreshCw className="w-3 h-3 shrink-0" />
                            <span>GGUF 변환</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(item.filePath).catch(() => undefined);
                            setNotice(`경로를 복사했습니다: ${item.filePath}`);
                          }}
                          className="kora-btn-glass h-8 px-2.5 rounded-xl text-[12px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1"
                        >
                          <span>경로 복사</span>
                        </button>
                      </div>
                    );
                  }
                  if (item.isolation === 'mobile_node') {
                    return (
                      <div className="pt-2 border-t border-slate-200/60 dark:border-white/[0.06] flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(item.filePath).catch(() => undefined);
                            setNotice(`경로를 복사했습니다: ${item.filePath}`);
                          }}
                          className="kora-btn-glass h-8 px-2.5 rounded-xl text-[12px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1"
                        >
                          <span>경로 복사</span>
                        </button>
                      </div>
                    );
                  }
                  const showIsolate = Boolean(isNative && item.isolation === 'external' && item.filePath);
                  const showQ4Convert = Boolean(
                    isNative &&
                      item.category === 'image' &&
                      item.sdModel &&
                      item.sdModel.kind !== 'api' &&
                      isMobileHubQ4ConvertibleFilePath(item.filePath)
                  );
                  const isConvertingQ4 = busyKey === `convert:${item.key}`;
                  const showLlmDefault = Boolean(item.category === 'llm' && item.localModel);
                  const showLlmChat = Boolean(item.category === 'llm' && onOpenChat);
                  const showImageLana = Boolean(item.category === 'image' && onOpenSdStudio);
                  const primaryCount =
                    (showLlmDefault ? 1 : 0) +
                    (showLlmChat ? 1 : 0) +
                    (showImageLana ? 1 : 0);
                  const totalCols = Math.min(4, primaryCount + 2);
                  const gridCls =
                    totalCols === 4
                      ? 'grid-cols-4'
                      : totalCols === 3
                        ? 'grid-cols-3'
                        : 'grid-cols-2';
                  return (
                    <div className="space-y-1.5 pt-2 border-t border-slate-200/60 dark:border-white/[0.06]">
                      {showQ4Convert && item.sdModel && (
                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={() => {
                            const sm = item.sdModel!;
                            void (async () => {
                              setBusyKey(`convert:${item.key}`);
                              setError(null);
                              setNotice(`"${item.displayName}" Q4_0 GGUF 변환 중입니다...`);
                              let subHandle: { remove: () => Promise<void> } | null = null;
                              try {
                                const st = await KoraOnDevice.getEngineStatus({ light: true }).catch(() => null);
                                if (st && st.hasSdCliBinary === false) {
                                  throw new Error('기기 GGUF 변환 도구(libsd_cli.so)가 없어 Q4_0 변환을 실행할 수 없습니다.');
                                }
                                if (typeof KoraOnDevice.addListener === 'function') {
                                  subHandle = await KoraOnDevice.addListener('sdModelConvertProgress', (evt) => {
                                    if (evt.line) {
                                      setNotice(`"${item.displayName}" Q4_0 변환 중: ${evt.line}`);
                                    }
                                  }).catch(() => null);
                                }
                                const conv = await KoraOnDevice.convertSdModel({
                                  modelPath: item.filePath,
                                  weightType: 'q4_0',
                                  tensorTypeRules: sm.tensorTypeRules || undefined,
                                  cpuThreads: sm.cpuThreads,
                                });
                                if (!conv?.ok || !conv.outputPath) {
                                  throw new Error(conv?.logTail || 'Q4_0 GGUF 출력 경로를 확인하지 못했습니다.');
                                }
                                const cur = settingsRef.current;
                                const curStudio = resolveSdStudioSettings(cur.sdStudio);
                                const useDiff = sm.kind === 'dit' || Boolean(sm.diffusionModelPath?.trim());
                                const nextModels = curStudio.models.map((m) =>
                                  m.id === sm.id
                                    ? {
                                        ...m,
                                        ...(useDiff
                                          ? { diffusionModelPath: conv.outputPath }
                                          : { checkpointPath: conv.outputPath }),
                                        weightType: 'q4_0',
                                        tags: Array.from(new Set([...(m.tags || []), 'q4_0'])),
                                      }
                                    : m
                                );
                                onUpdateSettings({
                                  ...(curStudio.selectedModelId === sm.id
                                    ? { sdModelName: conv.outputPath }
                                    : {}),
                                  sdStudio: { ...curStudio, models: nextModels },
                                });
                                syncSdModelsRegistry(nextModels, cur.activeLoras || []);
                                window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
                                await refreshAll();
                                const outName = conv.outputPath.split(/[\\/]/).pop() || conv.outputPath;
                                setNotice(`"${item.displayName}" Q4_0 GGUF 변환 완료: ${outName}`);
                              } catch (err) {
                                setError(
                                  err instanceof Error
                                    ? `Q4_0 GGUF 변환 실패: ${err.message}`
                                    : 'Q4_0 GGUF 변환 중 오류가 발생했습니다.'
                                );
                              } finally {
                                if (subHandle) {
                                  await subHandle.remove().catch(() => undefined);
                                }
                                setBusyKey(null);
                              }
                            })();
                          }}
                          className="kora-btn-glass w-full h-8 px-2.5 rounded-xl text-[12px] font-semibold text-violet-700 dark:text-violet-300 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          {isConvertingQ4 ? (
                            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          ) : (
                            <RefreshCw className="w-3 h-3 shrink-0" />
                          )}
                          <span className="truncate">
                            {isConvertingQ4 ? 'Q4_0 GGUF 변환 중...' : 'Q4_0 GGUF 변환'}
                          </span>
                        </button>
                      )}
                      {showIsolate && (
                        <button
                          type="button"
                          disabled={isIsolating}
                          onClick={() => void handleIsolateToVault(item)}
                          className="kora-btn-glass w-full h-8 px-2.5 rounded-xl text-[12px] font-semibold text-amber-700 dark:text-amber-300 inline-flex items-center justify-center gap-1 disabled:opacity-50"
                        >
                          {isIsolating ? (
                            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          ) : (
                            <FolderInput className="w-3 h-3 shrink-0" />
                          )}
                          <span className="truncate">보관함 격리 복사</span>
                        </button>
                      )}
                      <div className={`grid ${gridCls} gap-1.5`}>
                        {showLlmDefault && item.localModel && (
                          <button
                            type="button"
                            onClick={() => {
                              const lm = item.localModel!;
                              const isLiteRt =
                                lm.format === 'LITERT' || /\.(litertlm|task)$/i.test(lm.fileName);
                              const isAlreadyLocalRuntime =
                                settings.activeLlmRuntime === 'llama_native' ||
                                settings.activeLlmRuntime === 'litert_native';
                              onUpdateSettings({
                                activeLocalModelId: lm.id,
                                ...(isAlreadyLocalRuntime
                                  ? { activeLlmRuntime: isLiteRt ? 'litert_native' : 'llama_native' }
                                  : {}),
                              });
                              setNotice(
                                `"${item.displayName}" 모델을 기본 로컬 채팅 모델로 선택했습니다. [설정 > AI 엔진]에서 '로컬 모델' 전환 시 자동 로드됩니다.`
                              );
                            }}
                            className={`h-8 px-1.5 rounded-xl text-[12px] font-semibold inline-flex items-center justify-center gap-1 transition-colors min-w-0 ${
                              isDefaultLocalLlm
                                ? 'bg-[#3B9EFF]/18 border border-[#3B9EFF]/45 text-[#1A7FE8] dark:text-[#7CC4FF]'
                                : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {isDefaultLocalLlm && <Check className="w-3 h-3 shrink-0" />}
                            <span className="truncate">{isDefaultLocalLlm ? '선택됨' : '기본 선택'}</span>
                          </button>
                        )}
                        {showLlmChat && (
                          <button
                            type="button"
                            onClick={() => {
                              if (item.localModel) {
                                const isLiteRt =
                                  item.localModel.format === 'LITERT' ||
                                  /\.(litertlm|task)$/i.test(item.localModel.fileName);
                                onUpdateSettings({
                                  activeLlmRuntime: isLiteRt ? 'litert_native' : 'llama_native',
                                  activeLocalModelId: item.localModel.id,
                                });
                              }
                              onOpenChat?.();
                            }}
                            className="kora-btn-glass h-8 px-1.5 rounded-xl text-[12px] font-semibold text-[#1A7FE8] dark:text-[#7CC4FF] inline-flex items-center justify-center gap-1 min-w-0"
                          >
                            <span className="truncate">채팅 사용</span>
                          </button>
                        )}
                        {showImageLana && (
                          <button
                            type="button"
                            onClick={onOpenSdStudio}
                            className="kora-btn-glass h-8 px-1.5 rounded-xl text-[12px] font-semibold text-[#1A7FE8] dark:text-[#7CC4FF] inline-flex items-center justify-center gap-1 min-w-0"
                          >
                            <Sparkles className="w-3 h-3 shrink-0" />
                            <span className="truncate">라나 열기</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openRenameModal(item)}
                          className="kora-btn-glass h-8 px-1.5 rounded-xl text-[12px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1 min-w-0"
                        >
                          <Edit3 className="w-3 h-3 shrink-0" />
                          <span className="truncate">이름 변경</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(item)}
                          className="h-8 px-1.5 rounded-xl bg-rose-500/12 hover:bg-rose-500/20 border border-rose-500/30 text-[12px] font-semibold text-rose-600 dark:text-rose-300 inline-flex items-center justify-center gap-1 min-w-0"
                        >
                          <Trash2 className="w-3 h-3 shrink-0" />
                          <span className="truncate">삭제</span>
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </div>
      )}

      {/* PC Local Safetensors One-Click GGUF Quantization Modal */}
      {pcConvertTarget && pcConvertTarget.serverModel && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="PC GGUF 양자화 변환"
          onClick={() => {
            if (!pcConvertStarting) setPcConvertTarget(null);
          }}
        >
          <div
            className="kora-glass-modal w-full sm:max-w-md rounded-t-[24px] sm:rounded-[24px] p-4 sm:p-5 space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <RefreshCw className="w-4 h-4 text-violet-500 shrink-0" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  GGUF 양자화 변환
                </h2>
              </div>
              <button
                type="button"
                disabled={pcConvertStarting}
                onClick={() => setPcConvertTarget(null)}
                className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-500"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-slate-900/[0.04] dark:bg-white/[0.05] px-3 py-2 space-y-0.5">
              <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                {pcConvertTarget.displayName}
              </p>
              <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 truncate">
                {pcConvertTarget.fileName}
                {pcConvertTarget.sizeBytes > 0 ? ` · ${formatHubBytesLabel(pcConvertTarget.sizeBytes)}` : ''}
              </p>
            </div>

            <div className="space-y-1.5">
              <p className="text-[12px] font-semibold text-slate-700 dark:text-slate-200">
                양자화 등급 선택
              </p>
              <div className="grid grid-cols-1 gap-1.5">
                {PC_SD_CONVERT_GRADE_OPTIONS.map((opt) => {
                  const active = pcConvertGrade === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPcConvertGrade(opt.id)}
                      className={`px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors ${
                        active
                          ? 'bg-[var(--kora-accent)]/14 border-[var(--kora-accent)] text-[var(--kora-accent-text)]'
                          : 'kora-btn-glass border-transparent text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="text-xs font-mono font-bold">{opt.label}</span>
                        <span className="ml-2 text-[12px] text-slate-500 dark:text-slate-400">
                          {opt.shortDesc}
                        </span>
                      </div>
                      <span className="text-[12px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                        {opt.sizeHint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="flex items-start gap-2 rounded-xl bg-slate-900/[0.03] dark:bg-white/[0.04] px-3 py-2 text-[12px] text-slate-700 dark:text-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={pcConvertDeleteSource}
                onChange={(e) => setPcConvertDeleteSource(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 dark:border-slate-600 accent-[var(--kora-accent)]"
              />
              <span>변환 검증 완료 후 원본 파일 삭제 (체크 해제 시 원본 보관)</span>
            </label>

            <p className="text-[12px] text-slate-500 dark:text-slate-400 leading-relaxed">
              INT8 정밀도 모델은 자동으로 스트리밍 역양자화 전처리 후 GGUF로 변환되며, 완료 즉시 PC Lana 목록에 반영됩니다. Q4_0 포맷은 안드로이드 Lana에서도 그대로 사용할 수 있습니다.
            </p>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={pcConvertStarting}
                onClick={() => setPcConvertTarget(null)}
                className="kora-btn-glass h-10 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                취소
              </button>
              <button
                type="button"
                disabled={pcConvertStarting}
                onClick={() => {
                  const target = pcConvertTarget;
                  const sm = target.serverModel!;
                  void (async () => {
                    setPcConvertStarting(true);
                    setError(null);
                    try {
                      const res = await startPcServerManualSdConversion({
                        modelId: sm.id,
                        weightType: pcConvertGrade,
                        deleteSource: pcConvertDeleteSource,
                      });
                      if (!res.ok) {
                        setError(res.error || 'GGUF 양자화 변환을 시작하지 못했습니다.');
                      } else {
                        setNotice(
                          `"${target.displayName}" ${pcConvertGrade} GGUF 변환을 시작했습니다.`
                        );
                        setPcConvertTarget(null);
                      }
                    } finally {
                      setPcConvertStarting(false);
                    }
                  })();
                }}
                className="kora-btn-primary h-10 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {pcConvertStarting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>변환 시작</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Register Local Model / LoRA Category Picker Modal */}
      {registerModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="로컬 모델 및 LoRA 직접 등록"
          onClick={() => setRegisterModalOpen(false)}
        >
          <div
            className="kora-glass-modal w-full sm:max-w-md rounded-t-[24px] sm:rounded-[24px] p-4 sm:p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Upload className="w-4 h-4 text-[#3B9EFF]" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  로컬 모델 파일 추가
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setRegisterModalOpen(false)}
                className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-500"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12px] text-slate-500 dark:text-slate-400">
              선택한 파일은 앱 전용 보관함에 복사되어 등록됩니다.
            </p>
            <div className="grid grid-cols-1 gap-2">
              {(
                [
                  {
                    id: 'llm',
                    title: '언어 모델',
                    desc: '.gguf, .litertlm, .task → rona_vault/llm_models/',
                  },
                  {
                    id: 'mmproj',
                    title: '비전 프로젝터',
                    desc: '비전 GGUF mmproj → rona_vault/llm_models/',
                  },
                  {
                    id: 'image',
                    title: '이미지 모델 · Checkpoint / DiT',
                    desc: '.safetensors, .ckpt, .gguf → rona_vault/sd_models/checkpoints/',
                  },
                  {
                    id: 'lora',
                    title: 'LoRA',
                    desc: '.safetensors 다중 선택 · 트리거·베이스 모델 추출',
                  },
                  {
                    id: 'vae',
                    title: 'VAE',
                    desc: '외부 VAE → rona_vault/sd_models/vae/',
                  },
                  {
                    id: 'encoder',
                    title: '인코더 · CLIP / T5 / LLM',
                    desc: '텍스트·비전 인코더 → rona_vault/sd_models/encoders/',
                  },
                  {
                    id: 'tokenizer',
                    title: '토크나이저 · tokenizer.json',
                    desc: '토크나이저 .json → rona_vault/sd_models/encoders/',
                  },
                  {
                    id: 'upscaler',
                    title: '업스케일러',
                    desc: '.pth, .safetensors, .gguf → rona_vault/sd_models/upscalers/',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => void handleRegisterByCategory(opt.id)}
                  className="kora-glass-tile text-left rounded-2xl px-3.5 py-2.5 hover:border-[#3B9EFF]/60 transition-colors space-y-0.5"
                >
                  <p className="text-xs font-bold text-slate-900 dark:text-white">{opt.title}</p>
                  <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400">
                    {opt.desc}
                  </p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Rename Modal (+ Base Model tag editor for LoRA) */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="모델 표시 이름 변경"
          onClick={() => setRenameTarget(null)}
        >
          <div
            className="kora-glass-modal w-full sm:max-w-md rounded-t-[24px] sm:rounded-[24px] p-4 sm:p-5 space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {renameTarget.category === 'lora' ? 'LoRA 이름 · 베이스 모델 편집' : '모델 이름 변경'}
              </h2>
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5">
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  표시 이름 (디스크 파일 경로·모델 설정 연결은 그대로 유지됨)
                </label>
                <input
                  type="text"
                  value={renameNameInput}
                  onChange={(e) => setRenameNameInput(e.target.value)}
                  placeholder="예: 아로나, 프라나, Qwen3-8B"
                  className="kora-input w-full h-9 px-3 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none"
                />
              </div>

              {(renameTarget.category === 'lora' || (renameTarget.category === 'image' && renameTarget.sdModel?.kind !== 'api')) && (
                <div className="space-y-1">
                  <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    모델 구분 태그 (base / sft)
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: '', label: '자동/미지정' },
                        { id: 'base', label: 'base' },
                        { id: 'sft', label: 'sft' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id || 'auto'}
                        type="button"
                        onClick={() => setRenameVariantInput(opt.id)}
                        className={`h-8 rounded-xl text-[12px] font-mono font-semibold border transition-colors ${
                          renameVariantInput === opt.id
                            ? opt.id === 'sft'
                              ? 'bg-amber-500 border-amber-500 text-white'
                              : opt.id === 'base'
                                ? 'bg-sky-500 border-sky-500 text-white'
                                : 'bg-slate-700 border-slate-700 text-white dark:bg-white/20 dark:border-white/30'
                            : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {renameTarget.category === 'lora' && (
                <div className="space-y-1.5">
                  <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    베이스 모델 태그 (이름을 바꿔도 항상 유지됨)
                  </label>
                  <input
                    type="text"
                    value={renameBaseModelInput}
                    onChange={(e) => setRenameBaseModelInput(e.target.value)}
                    placeholder="예: Illustrious, NoobAI, Pony, SDXL 1.0, Flux.1 D"
                    className="kora-input w-full h-9 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-white focus:outline-none"
                  />
                  <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                    {LORA_BASE_MODEL_PRESETS.map((bm) => (
                      <button
                        key={bm}
                        type="button"
                        onClick={() => setRenameBaseModelInput(bm)}
                        className={`h-8 w-full px-1.5 rounded-lg text-[12px] font-semibold border flex items-center justify-center whitespace-nowrap min-w-0 transition-colors ${
                          renameBaseModelInput.trim().toLowerCase() === bm.toLowerCase()
                            ? 'bg-violet-500 border-violet-500 text-white'
                            : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <span className="truncate">{bm}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="kora-btn-glass h-9 px-3.5 rounded-xl text-xs font-semibold"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleConfirmRename}
                className="kora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold"
              >
                저장
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Permanent Hard Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="모델 영구 삭제 확인"
          onClick={() => {
            if (!deleting) setDeleteTarget(null);
          }}
        >
          <div
            className="kora-glass-modal w-full sm:max-w-md rounded-t-[24px] sm:rounded-[24px] border-rose-500/35 p-4 sm:p-5 space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-rose-500/15 text-rose-500 flex items-center justify-center shrink-0">
                <Trash2 className="w-4 h-4" />
              </div>
              <div className="space-y-1 min-w-0">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  모델을 기기에서 영구 삭제할까요?
                </h2>
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                  {deleteTarget.displayName}
                </p>
                <p className="text-[12px] text-[var(--kora-text-muted)] leading-relaxed">
                  {deleteTarget.voiceModel
                    ? `실행 중인 음성 엔진을 먼저 안전하게 중지한 뒤 ${
                        deleteTarget.sizeBytes > 0
                          ? formatHubBytesLabel(deleteTarget.sizeBytes)
                          : deleteTarget.voiceModel.sizeHint || '설치된 파일'
                      } 규모의 음성 모델 파일을 완전히 삭제합니다.`
                    : `실행 중인 엔진은 먼저 안전하게 언로드되며, 앱 내부 보관함의 실제 파일 ${
                        deleteTarget.sizeBytes > 0
                          ? formatHubBytesLabel(deleteTarget.sizeBytes)
                          : ''
                      } 및 연결 정보가 영구 삭제되어 저장 공간이 확보됩니다.`}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="kora-btn-glass min-h-[42px] min-w-0 overflow-hidden px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap disabled:opacity-50"
              >
                취소
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmHardDelete()}
                className="min-h-[42px] min-w-0 overflow-hidden px-4 rounded-xl bg-[var(--kora-danger)] text-[var(--kora-accent-ink)] text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{deleting ? '삭제 중' : '영구 삭제'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Junk / Leftover Original Cleanup Confirmation Modal */}
      {cleanupModalOpen && storageInfo && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="불필요한 원본/임시 파일 정리"
          onClick={() => {
            if (!cleaningJunk) setCleanupModalOpen(false);
          }}
        >
          <div
            className="kora-glass-modal w-full sm:max-w-lg max-h-[82vh] rounded-t-[24px] sm:rounded-[24px] border-amber-500/35 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileWarning className="w-4 h-4 text-amber-500" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  불필요한 원본 / 임시 파일 정리
                </h2>
              </div>
              <button
                type="button"
                disabled={cleaningJunk}
                onClick={() => setCleanupModalOpen(false)}
                className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              <p className="text-xs text-slate-600 dark:text-slate-300">
                총 {storageInfo.junkFiles.length}개 파일 ·{' '}
                <span className="font-mono font-bold text-amber-600 dark:text-amber-300">
                  {formatHubBytesLabel(storageInfo.junkTotalBytes)}
                </span>{' '}
                확보 가능 (정상 LoRA · VAE · 인코더는 절대 삭제되지 않습니다)
              </p>
              {storageInfo.junkFiles.map((jf) => (
                <div
                  key={jf.path}
                  className="kora-glass-tile rounded-xl px-3 py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {jf.name}
                    </p>
                    <p className="text-[12px] text-amber-600 dark:text-amber-300">
                      {junkReasonLabel(jf.reason)}
                    </p>
                  </div>
                  <span className="text-xs font-mono text-slate-500 shrink-0">
                    {formatHubBytesLabel(jf.sizeBytes)}
                  </span>
                </div>
              ))}
            </div>
            <div className="px-4 py-3 border-t border-slate-200 dark:border-white/[0.08] flex justify-end gap-2">
              <button
                type="button"
                disabled={cleaningJunk}
                onClick={() => setCleanupModalOpen(false)}
                className="kora-btn-glass h-9 px-3.5 rounded-xl text-xs font-semibold"
              >
                취소
              </button>
              <button
                type="button"
                disabled={cleaningJunk}
                onClick={() => void handleConfirmCleanupJunk()}
                className="h-9 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {cleaningJunk && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {cleaningJunk ? '정리 중...' : '모두 정리하기'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
