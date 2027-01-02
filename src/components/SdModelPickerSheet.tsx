import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Cloud,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  GeneratedImageItem,
  SdApiBodyTemplatePreset,
  SdCheckpointArch,
  SdDitArch,
  SdModelConfig,
  SdModelKind,
} from '../types/studio';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { isNativeAndroidApp, KoraOnDevice, type SdVaultFileEntry } from '../utils/nativeBridge';
import { validateSdApiBodyTemplate } from '../utils/imageBackends';
import type { ModelHubLaunchContext } from '../utils/modelHubAndComfy';
import {
  isMobileHubQ4ConvertibleFilePath,
  isPreQuantized8BitModelFile,
} from '../utils/modelHubQ4Convert';
import {
  autoPairFamilyEncodersAndVae,
  createSdModelConfig,
  dedupeSdTags,
  DEFAULT_SD_API_BODY_TEMPLATES,
  findLatestGalleryImageForModel,
  getMissingRequiredSdComponents,
  getSdFamilyComponentSlots,
  getSdModelDisplayBadges,
  isDitModelCandidate,
  isQuantizedSdWeightType,
  isSdModelConvertibleToGguf,
  normalizeModelMatchKey,
  loadVaultAssetDisplayNames,
  resolveSdModelDisplayName,
  resolveSdModelOriginalFileName,
  resolveSdModelVariantTag,
  normalizeSdWeightType,
  pickSdFileWithVaultFallback,
  SD_CHECKPOINT_ARCH_OPTIONS,
  SD_DIT_ARCH_OPTIONS,
  SD_WEIGHT_TYPE_PILLS,
  stripModelFileExtension,
  type SdCandidateFile,
  type SdEncoderVaeField,
  type SdFamilyComponentSlot,
} from '../utils/sdStudioHelpers';
import { ViewportComboInput, ViewportSelect } from './ViewportDropdown';

interface SdModelPickerSheetProps {
  open: boolean;
  initialShowAddModal?: boolean;
  models: SdModelConfig[];
  serverModels: string[];
  vaultFiles?: SdVaultFileEntry[];
  apiBodyTemplatePresets?: SdApiBodyTemplatePreset[];
  onUpdateApiBodyTemplatePresets?: (next: SdApiBodyTemplatePreset[]) => void;
  selectedModelId: string;
  selectedModelName: string;
  activeSdBackend?: string;
  galleryLatestByModel: Map<string, string>;
  galleryItems: GeneratedImageItem[];
  loadingServer: boolean;
  onRefreshServer: () => void;
  onVaultFilesUpdated?: () => void;
  onSelectModel: (model: SdModelConfig) => void;
  onOpenModelConfig: (model: SdModelConfig) => void;
  onAddModel: (model: SdModelConfig) => void;
  onOpenModelHub?: (ctx: ModelHubLaunchContext) => void;
  onClose: () => void;
}

type SourceFilterId = 'all' | 'local' | 'cloud';

export const SdModelPickerSheet: React.FC<SdModelPickerSheetProps> = ({
  open,
  initialShowAddModal = false,
  models,
  serverModels,
  vaultFiles = [],
  apiBodyTemplatePresets,
  onUpdateApiBodyTemplatePresets,
  selectedModelId,
  selectedModelName,
  activeSdBackend,
  galleryLatestByModel,
  galleryItems,
  loadingServer,
  onRefreshServer,
  onVaultFilesUpdated,
  onSelectModel,
  onOpenModelConfig,
  onAddModel,
  onOpenModelHub,
  onClose,
}) => {
  useOverlayBackHandler(open, onClose);

  const [search, setSearch] = useState('');
  const [assetNameMap, setAssetNameMap] = useState<Record<string, string>>(() =>
    loadVaultAssetDisplayNames()
  );
  const [sourceFilter, setSourceFilter] = useState<SourceFilterId>('all');
  const [showTagDrawer, setShowTagDrawer] = useState(false);
  const [selectedTag, setSelectedTag] = useState('');

  // [+ 모델 추가] modal state
  const [showAddForm, setShowAddForm] = useState(initialShowAddModal);
  const [addKind, setAddKind] = useState<SdModelKind>('dit');
  const [addDitArch, setAddDitArch] = useState<SdDitArch>('moss');
  const [addCheckpointArch, setAddCheckpointArch] = useState<SdCheckpointArch>('sdxl');
  const [addName, setAddName] = useState('');
  const [addPath, setAddPath] = useState('');
  const [addSlotPaths, setAddSlotPaths] = useState<Partial<Record<SdEncoderVaeField, string>>>({});
  const [pickingSlotKey, setPickingSlotKey] = useState<SdEncoderVaeField | null>(null);
  const [addWeightType, setAddWeightType] = useState('q4_0');
  const [pickingAddFile, setPickingAddFile] = useState(false);
  const [pickAddError, setPickAddError] = useState<string | null>(null);
  const [convertingAddModel, setConvertingAddModel] = useState(false);
  const [convertAddProgress, setConvertAddProgress] = useState<string | null>(null);
  // API tab fields
  const [addApiKey, setAddApiKey] = useState('');
  const [showAddApiKey, setShowAddApiKey] = useState(false);
  const [addApiModelName, setAddApiModelName] = useState('');
  const [addApiPresetId, setAddApiPresetId] = useState('sdapi-default');
  const [addApiBodyTemplate, setAddApiBodyTemplate] = useState(
    DEFAULT_SD_API_BODY_TEMPLATES[0].templateJson
  );
  const [newApiPresetName, setNewApiPresetName] = useState('');
  const [apiTemplateError, setApiTemplateError] = useState<string | null>(null);

  const effectiveApiPresets = useMemo(
    () =>
      apiBodyTemplatePresets && apiBodyTemplatePresets.length > 0
        ? apiBodyTemplatePresets
        : DEFAULT_SD_API_BODY_TEMPLATES,
    [apiBodyTemplatePresets]
  );

  const combinedCandidateFiles = useMemo<SdCandidateFile[]>(() => {
    const out: SdCandidateFile[] = [];
    const seen = new Set<string>();
    for (const vf of vaultFiles) {
      if (!vf.path || seen.has(vf.path)) continue;
      seen.add(vf.path);
      out.push({ path: vf.path, name: vf.name, category: vf.category });
    }
    return out;
  }, [vaultFiles]);

  const currentAddFamily = useMemo(() => {
    if (addKind === 'api') return 'api' as const;
    return addKind === 'dit' ? addDitArch : addCheckpointArch;
  }, [addKind, addDitArch, addCheckpointArch]);

  const familySlots = useMemo(
    () => getSdFamilyComponentSlots(currentAddFamily),
    [currentAddFamily]
  );

  const autoPairedPreview = useMemo(() => {
    if (addKind === 'api') return {};
    return autoPairFamilyEncodersAndVae(
      {
        name: addName || addPath,
        kind: addKind,
        ditArch: addKind === 'dit' ? addDitArch : undefined,
        checkpointArch: addKind === 'checkpoint' ? addCheckpointArch : undefined,
        diffusionModelPath: addKind === 'dit' ? addPath : undefined,
        checkpointPath: addKind === 'checkpoint' ? addPath : undefined,
        ...addSlotPaths,
      },
      combinedCandidateFiles,
      { replaceExisting: false, existingModels: models }
    );
  }, [addKind, addDitArch, addCheckpointArch, addName, addPath, addSlotPaths, combinedCandidateFiles, models]);

  const missingPreview = useMemo(
    () =>
      getMissingRequiredSdComponents({
        name: addName || addPath,
        kind: addKind,
        ditArch: addKind === 'dit' ? addDitArch : undefined,
        checkpointArch: addKind === 'checkpoint' ? addCheckpointArch : undefined,
        diffusionModelPath: addKind === 'dit' ? addPath : undefined,
        checkpointPath: addKind === 'checkpoint' ? addPath : undefined,
        ...autoPairedPreview,
      }),
    [addKind, addDitArch, addCheckpointArch, addName, addPath, autoPairedPreview]
  );

  const autoTagPreviewBadges = useMemo(() => {
    const previewModel = createSdModelConfig({
      name: addName.trim() || addApiModelName.trim() || addPath.trim() || 'Model',
      kind: addKind,
      ditArch: addKind === 'dit' ? addDitArch : undefined,
      checkpointArch: addKind === 'checkpoint' ? addCheckpointArch : undefined,
      checkpointPath: addKind === 'checkpoint' ? addPath.trim() : undefined,
      diffusionModelPath: addKind === 'dit' ? addPath.trim() : undefined,
      weightType: addKind === 'dit' ? addWeightType || 'q4_0' : addWeightType,
    });
    return getSdModelDisplayBadges(previewModel, { activeSdBackend });
  }, [addName, addApiModelName, addPath, addKind, addDitArch, addCheckpointArch, addWeightType, activeSdBackend]);

  useEffect(() => {
    const syncNames = () => setAssetNameMap(loadVaultAssetDisplayNames());
    window.addEventListener('kora:vault-asset-names-updated', syncNames);
    return () => window.removeEventListener('kora:vault-asset-names-updated', syncNames);
  }, []);

  useEffect(() => {
    if (open) setAssetNameMap(loadVaultAssetDisplayNames());
  }, [open]);

  useEffect(() => {
    if (open) {
      setShowAddForm(initialShowAddModal);
    }
  }, [open, initialShowAddModal]);

  // Merge user-registered models + server checkpoints
  const mergedModels = useMemo(() => {
    const out: SdModelConfig[] = [...models];
    const knownKeys = new Set<string>();
    for (const m of out) {
      [m.name, m.checkpointPath, m.diffusionModelPath]
        .map((v) => normalizeModelMatchKey(v) || (v ? v.trim().toLowerCase() : ''))
        .filter(Boolean)
        .forEach((k) => knownKeys.add(k));
    }

    for (const srv of serverModels) {
      const k = normalizeModelMatchKey(srv);
      if (!k || knownKeys.has(k)) continue;
      knownKeys.add(k);
      const isDitSrv = isDitModelCandidate({ name: srv });
      out.push(
        createSdModelConfig({
          id: `srv-${k}`,
          name: srv,
          kind: isDitSrv ? 'dit' : 'checkpoint',
          checkpointPath: isDitSrv ? undefined : srv,
          diffusionModelPath: isDitSrv ? srv : undefined,
          tags: ['sdapi', 'webui'],
          downloaded: true,
        })
      );
    }

    return out;
  }, [models, serverModels]);

  const allAvailableTags = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const m of mergedModels) {
      for (const t of dedupeSdTags(m.tags || [])) {
        const key = t.toLowerCase();
        const prev = counts.get(key);
        if (prev) {
          prev.count += 1;
        } else {
          counts.set(key, { label: t, count: 1 });
        }
      }
    }
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .map((item) => item.label);
  }, [mergedModels]);

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mergedModels.filter((m) => {
      const isCloud = m.kind === 'api' || m.runtimeTags.includes('cloud');
      if (sourceFilter === 'local' && isCloud) return false;
      if (sourceFilter === 'cloud' && !isCloud) return false;
      if (selectedTag) {
        const hasTag = (m.tags || []).some(
          (t) => t.toLowerCase() === selectedTag.toLowerCase()
        );
        if (!hasTag) return false;
      }
      if (q) {
        const hay = `${resolveSdModelDisplayName(m, assetNameMap)} ${m.name} ${resolveSdModelVariantTag(m) || ''} ${(m.tags || []).join(' ')} ${m.checkpointPath || ''} ${m.diffusionModelPath || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [mergedModels, sourceFilter, selectedTag, search, assetNameMap]);

  if (!open) return null;

  const isModelSelected = (m: SdModelConfig) => {
    if (selectedModelId && m.id === selectedModelId) return true;
    const safeSel = (selectedModelName || '').trim();
    const selKey = normalizeModelMatchKey(safeSel) || safeSel.toLowerCase();
    if (!selKey) return false;
    const mNameKey = normalizeModelMatchKey(m.name) || m.name.trim().toLowerCase();
    return mNameKey === selKey;
  };

  const handleOpenAddForm = () => {
    setAddKind('dit');
    setAddDitArch('moss');
    setAddCheckpointArch('sdxl');
    setAddName('');
    setAddPath('');
    setAddSlotPaths({});
    setPickingSlotKey(null);
    setAddWeightType('q4_0');
    setAddApiKey('');
    setShowAddApiKey(false);
    setAddApiModelName('');
    setAddApiPresetId(effectiveApiPresets[0]?.id || 'sdapi-default');
    setAddApiBodyTemplate(effectiveApiPresets[0]?.templateJson || '');
    setNewApiPresetName('');
    setApiTemplateError(null);
    setPickAddError(null);
    setShowAddForm(true);
  };

  const handlePickAddModelFile = async () => {
    if (pickingAddFile || pickingSlotKey) return;
    setPickAddError(null);
    setPickingAddFile(true);
    try {
      const picked = await pickSdFileWithVaultFallback('checkpoints');
      if (!picked) return;
      setAddPath(picked.path);
      onVaultFilesUpdated?.();
      if (!addName.trim()) {
        setAddName(stripModelFileExtension(picked.name));
      }
      const detectedDit = isDitModelCandidate({
        name: picked.name,
        diffusionModelPath: picked.path,
      });
      if (detectedDit) {
        setAddKind('dit');
        const hay = `${picked.name} ${picked.path}`.toLowerCase();
        if (/moss/i.test(hay)) setAddDitArch('moss');
        else if (/anima|qwen/i.test(hay)) setAddDitArch('anima_qwen');
        else if (/flux|chroma/i.test(hay)) setAddDitArch('flux');
        else if (/sd3/i.test(hay)) setAddDitArch('sd3');
        else if (/wan/i.test(hay)) setAddDitArch('wan');
        else if (/z-?image/i.test(hay)) setAddDitArch('z_image');
        if (!addWeightType || addWeightType === 'default') {
          setAddWeightType('q4_0');
        }
      } else if (addKind === 'api') {
        setAddKind('checkpoint');
      }
    } catch (err) {
      setPickAddError(
        err instanceof Error ? err.message : '파일을 앱 내부 보관함에 복사하지 못했습니다.'
      );
    } finally {
      setPickingAddFile(false);
    }
  };

  const handlePickAddSlotFile = async (slot: SdFamilyComponentSlot) => {
    if (pickingAddFile || pickingSlotKey) return;
    setPickAddError(null);
    setPickingSlotKey(slot.field);
    try {
      const picked = await pickSdFileWithVaultFallback(slot.category);
      if (!picked) return;
      setAddSlotPaths((prev) => ({ ...prev, [slot.field]: picked.path }));
      onVaultFilesUpdated?.();
    } catch (err) {
      setPickAddError(
        err instanceof Error ? err.message : '파일을 앱 내부 보관함에 복사하지 못했습니다.'
      );
    } finally {
      setPickingSlotKey(null);
    }
  };

  const handleKindChange = (nextKind: SdModelKind) => {
    setAddKind(nextKind);
    setAddSlotPaths({});
    setApiTemplateError(null);
    if (nextKind === 'dit') {
      if (!addWeightType || addWeightType === 'default') {
        setAddWeightType('q4_0');
      }
    } else if (nextKind === 'checkpoint') {
      if (addWeightType === 'q4_0') {
        setAddWeightType('default');
      }
    }
  };

  const handleSaveNewApiPreset = () => {
    const cleanPresetName = newApiPresetName.trim();
    if (!cleanPresetName || !addApiBodyTemplate.trim()) return;
    const check = validateSdApiBodyTemplate(addApiBodyTemplate);
    if (!check.ok) {
      setApiTemplateError(check.error || '유효한 JSON 형식의 본문 템플릿을 입력해 주세요.');
      return;
    }
    setApiTemplateError(null);
    const createdPreset: SdApiBodyTemplatePreset = {
      id: `sd-tpl-${Date.now()}`,
      name: cleanPresetName,
      templateJson: addApiBodyTemplate.trim(),
    };
    const next = [...effectiveApiPresets, createdPreset];
    onUpdateApiBodyTemplatePresets?.(next);
    setAddApiPresetId(createdPreset.id);
    setNewApiPresetName('');
  };

  const handleDeleteApiPreset = (presetId: string) => {
    if (effectiveApiPresets.length <= 1) return;
    const next = effectiveApiPresets.filter((p) => p.id !== presetId);
    onUpdateApiBodyTemplatePresets?.(next);
    if (addApiPresetId === presetId && next[0]) {
      setAddApiPresetId(next[0].id);
      setAddApiBodyTemplate(next[0].templateJson);
    }
  };

  const handleSubmitAdd = async () => {
    if (convertingAddModel) return;
    const cleanName = addName.trim() || addApiModelName.trim() || addPath.trim();
    if (!cleanName) return;
    if (addKind === 'api' && addApiBodyTemplate.trim()) {
      const check = validateSdApiBodyTemplate(addApiBodyTemplate);
      if (!check.ok) {
        setApiTemplateError(check.error || '본문 템플릿 JSON 문법을 확인해 주세요.');
        return;
      }
      setApiTemplateError(null);
    }

    let finalModelPath = addPath.trim() || cleanName;
    const isPreQuant8Bit =
      addKind !== 'api' &&
      isPreQuantized8BitModelFile({
        displayName: cleanName,
        filePath: addPath.trim(),
      });
    const rawEffectiveWeightType = normalizeSdWeightType(
      addKind === 'dit' ? addWeightType || (isPreQuant8Bit ? 'q8_0' : 'q4_0') : addWeightType
    );
    const isSub8BitWeightType = /^(?:q4|iq4|q3|q2)/i.test(rawEffectiveWeightType);
    let effectiveWeightType =
      isPreQuant8Bit && (isSub8BitWeightType || rawEffectiveWeightType === 'default')
        ? 'q8_0'
        : rawEffectiveWeightType;

    if (
      addKind !== 'api' &&
      isNativeAndroidApp() &&
      addPath.trim() &&
      isQuantizedSdWeightType(effectiveWeightType) &&
      (isSdModelConvertibleToGguf(addPath.trim()) || isMobileHubQ4ConvertibleFilePath(addPath.trim()))
    ) {
      let subHandle: { remove: () => Promise<void> } | null = null;
      try {
        const status = await KoraOnDevice.getEngineStatus({ light: true }).catch(() => null);
        if (status && status.hasSdCliBinary === false) {
          throw new Error(
            `기기 GGUF 변환 도구가 현재 앱에 없거나 실행할 수 없어 ${effectiveWeightType} 변환을 시작하지 못했습니다.`
          );
        }
        setPickAddError(null);
        setConvertingAddModel(true);
        setConvertAddProgress(
          `선택한 모델을 ${effectiveWeightType} GGUF 포맷으로 변환 중입니다... (크기에 따라 수십 초~수 분 소요)`
        );
        if (typeof KoraOnDevice.addListener === 'function') {
          subHandle = await KoraOnDevice.addListener('sdModelConvertProgress', (evt) => {
            if (evt.line) {
              setConvertAddProgress(`${effectiveWeightType} GGUF 변환 중: ${evt.line}`);
            }
          }).catch(() => null);
        }
        const conv = await KoraOnDevice.convertSdModel({
          modelPath: addPath.trim(),
          weightType: effectiveWeightType,
        });
        if (!conv?.ok || !conv.outputPath) {
          throw new Error(conv?.logTail || 'GGUF 양자화 변환 출력 경로를 확인하지 못했습니다.');
        }
        finalModelPath = conv.outputPath;
        if (typeof conv.weightType === 'string' && conv.weightType.trim()) {
          effectiveWeightType = normalizeSdWeightType(conv.weightType);
        }
        setAddPath(conv.outputPath);
        onVaultFilesUpdated?.();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
        }
      } catch (err) {
        setPickAddError(
          err instanceof Error
            ? `GGUF 양자화 변환 실패: ${err.message}`
            : 'GGUF 양자화 변환 중 오류가 발생했습니다.'
        );
        return;
      } finally {
        if (subHandle) {
          await subHandle.remove().catch(() => undefined);
        }
        setConvertingAddModel(false);
        setConvertAddProgress(null);
      }
    }

    const cleanedSlotPaths: Partial<Record<SdEncoderVaeField, string>> = {};
    for (const [k, v] of Object.entries(addSlotPaths)) {
      const trimmed = (v || '').trim();
      if (trimmed) cleanedSlotPaths[k as SdEncoderVaeField] = trimmed;
    }

    const baseInput = {
      name: cleanName,
      kind: addKind,
      ditArch: addKind === 'dit' ? addDitArch : undefined,
      checkpointArch: addKind === 'checkpoint' ? addCheckpointArch : undefined,
      checkpointPath: addKind === 'checkpoint' ? finalModelPath : undefined,
      diffusionModelPath: addKind === 'dit' ? finalModelPath : undefined,
      ...(addKind !== 'api' ? cleanedSlotPaths : {}),
      apiEndpoint: addKind === 'api' ? addPath.trim() : undefined,
      apiKey: addKind === 'api' ? addApiKey.trim() || undefined : undefined,
      apiModelName: addKind === 'api' ? addApiModelName.trim() || cleanName : undefined,
      apiBodyTemplate: addKind === 'api' ? addApiBodyTemplate.trim() || undefined : undefined,
      apiBodyTemplatePresetId: addKind === 'api' ? addApiPresetId : undefined,
      weightType: effectiveWeightType,
      downloaded: addKind !== 'api',
    };
    const pairedInput =
      addKind === 'api'
        ? baseInput
        : autoPairFamilyEncodersAndVae(baseInput, combinedCandidateFiles, {
            replaceExisting: false,
            existingModels: models,
          });
    const created = createSdModelConfig({
      ...pairedInput,
      name: cleanName,
      kind: addKind,
    });
    onAddModel(created);
    onSelectModel(created);
    setShowAddForm(false);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-md overscroll-contain p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Lana 모델 선택"
      onClick={onClose}
    >
      <div
        className="kora-glass-modal w-full sm:max-w-2xl max-h-[89vh] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sheet grabber on mobile */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-400/45" />
        </div>

        {/* Header */}
        <div className="kora-header px-4 py-2.5 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-xl bg-[var(--kora-accent-soft)] flex items-center justify-center shrink-0">
              <ImageIcon className="w-3.5 h-3.5 text-[var(--kora-accent-text)]" />
            </div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
              모델 선택
            </h2>
            <span className="text-[12px] font-mono text-slate-500 dark:text-slate-400">
              ({filteredModels.length})
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenModelHub && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenModelHub({
                    tab: 'civitai',
                    mode: 'image',
                    civitaiType: 'Checkpoint',
                    hfFilter: 'sd_dit',
                  });
                }}
                className="kora-btn-tonal h-8 px-2.5 rounded-xl text-[12px] font-semibold flex items-center gap-1 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                모델 허브
              </button>
            )}
            <button
              type="button"
              onClick={handleOpenAddForm}
              className="kora-btn-primary h-8 px-2.5 rounded-xl text-[12px] font-semibold flex items-center gap-1 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              모델 추가
            </button>
            <button
              type="button"
              onClick={onRefreshServer}
              disabled={loadingServer}
              className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-200 disabled:opacity-50"
              aria-label="서버 모델 새로고침"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingServer ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-300"
              aria-label="닫기"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search & 3-Column Equal Filter Bar (Local · Cloud · Tag) */}
        <div className="px-4 py-3 space-y-2.5 border-b border-[var(--kora-border)] shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Lana 모델 검색"
              className="kora-input w-full h-10 pl-9 pr-3 rounded-xl text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'local', label: 'Local', icon: HardDrive },
                { id: 'cloud', label: 'Cloud', icon: Cloud },
              ] as const
            ).map((chip) => {
              const Icon = chip.icon;
              const active = sourceFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() =>
                    setSourceFilter((prev) => (prev === chip.id ? 'all' : chip.id))
                  }
                  className={`kora-press h-9 min-w-0 overflow-hidden px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                    active
                      ? 'kora-btn-primary shadow-sm'
                      : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{chip.label}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setShowTagDrawer((v) => !v)}
              className={`kora-press h-9 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap min-w-0 transition-colors ${
                showTagDrawer || selectedTag
                  ? 'kora-btn-tonal ring-1 ring-[var(--kora-accent)]/40'
                  : 'kora-btn-glass text-slate-700 dark:text-slate-200'
              }`}
            >
              <Tag className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{selectedTag || 'Tag'}</span>
            </button>
          </div>

          {showTagDrawer && allAvailableTags.length > 0 && (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 pt-1">
              {selectedTag && (
                <button
                  type="button"
                  onClick={() => setSelectedTag('')}
                  className="h-8 w-full px-2 rounded-full text-[12px] font-semibold bg-slate-900/10 dark:bg-white/10 text-slate-600 dark:text-slate-300 flex items-center justify-center whitespace-nowrap min-w-0"
                >
                  <span className="truncate">태그 초기화</span>
                </button>
              )}
              {allAvailableTags.map((tag) => {
                const active = selectedTag.toLowerCase() === tag.toLowerCase();
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() =>
                      setSelectedTag((prev) =>
                        prev.toLowerCase() === tag.toLowerCase() ? '' : tag
                      )
                    }
                    className={`h-8 w-full px-2 rounded-full text-[12px] font-mono flex items-center justify-center whitespace-nowrap min-w-0 transition-colors ${
                      active
                        ? 'kora-btn-primary'
                        : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <span className="truncate">{tag}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 2-Column Vertical Tile Grid */}
        <div className="flex-1 overflow-y-auto p-4">
          {filteredModels.length === 0 ? (
            <div className="py-12 text-center space-y-3">
              <Sparkles className="w-8 h-8 text-[var(--kora-accent)] mx-auto opacity-75" />
              <div className="space-y-1">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  표시할 SD 모델이 없습니다
                </p>
                <p className="text-[12px] text-slate-500 dark:text-slate-400">
                  [+ 모델 추가]로 DiT(기본 weightType: q4_0) 또는 Checkpoint 모델을 등록하거나 서버 목록을 새로고침하세요.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={handleOpenAddForm}
                  className="kora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  모델 추가하기
                </button>
                {onOpenModelHub && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenModelHub({
                        tab: 'civitai',
                        mode: 'image',
                        civitaiType: 'Checkpoint',
                        hfFilter: 'sd_dit',
                      });
                    }}
                    className="kora-btn-glass h-9 px-4 rounded-xl text-xs font-semibold text-[var(--kora-accent-text)] inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    모델 허브에서 찾기 / 다운로드
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {filteredModels.map((m) => {
                const selected = isModelSelected(m);
                const bgPoster = findLatestGalleryImageForModel(
                  m,
                  galleryLatestByModel,
                  galleryItems
                );
                const cleanTags = getSdModelDisplayBadges(m, { activeSdBackend });
                const visibleTags = cleanTags.slice(0, 4);
                const extraCount = Math.max(0, cleanTags.length - 4);
                const isDit = isDitModelCandidate(m);
                const cardName = resolveSdModelDisplayName(m, assetNameMap);
                const origFile = resolveSdModelOriginalFileName(m);

                return (
                  <div
                    key={m.id}
                    className={`group relative aspect-[3/4] rounded-2xl overflow-hidden border transition-all cursor-pointer select-none ${
                      selected
                        ? 'border-[var(--kora-accent)] ring-2 ring-[var(--kora-accent-border)] shadow-lg'
                        : 'border-slate-200/70 dark:border-white/[0.1] hover:border-[var(--kora-accent-border)]'
                    }`}
                    onClick={() => {
                      onSelectModel(m);
                      onClose();
                    }}
                  >
                    {/* Background: Latest Gallery Image OR Default Gradient + Badge */}
                    {bgPoster ? (
                      <>
                        <img
                          src={bgPoster}
                          alt={cardName}
                          className="absolute inset-0 w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-black/20" />
                      </>
                    ) : (
                      <div
                        className={`absolute inset-0 flex flex-col items-center justify-center ${
                          isDit
                            ? 'bg-gradient-to-br from-[#2d1259] via-[#171235] to-[#0b0d14]'
                            : 'bg-gradient-to-br from-[#10294a] via-[#111827] to-[#090b10]'
                        }`}
                      >
                        <div className="w-14 h-14 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center mb-6 shadow-inner">
                          <Sparkles className="w-7 h-7 text-white/90" />
                        </div>
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                      </div>
                    )}

                    {/* Top-left Status Badge */}
                    <div className="absolute top-2.5 left-2.5 z-10 flex items-center gap-1">
                      {m.downloaded || m.runtimeTags.includes('downloaded') ? (
                        <span
                          className={`w-6 h-6 rounded-full flex items-center justify-center shadow ${
                            selected
                              ? 'bg-emerald-500 text-white'
                              : 'bg-emerald-500/85 text-white'
                          }`}
                          title="다운로드/사용 가능"
                        >
                          <Check className="w-3.5 h-3.5 stroke-[2.6]" />
                        </span>
                      ) : (
                        <span
                          className="w-6 h-6 rounded-full bg-black/55 border border-white/20 text-white flex items-center justify-center"
                          title="원격/미설치"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </div>

                    {/* Top-right Config Gear Button */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenModelConfig(m);
                      }}
                      className="absolute top-2.5 right-2.5 z-10 w-7 h-7 rounded-full bg-black/55 hover:bg-black/80 border border-white/20 text-white flex items-center justify-center transition-colors"
                      aria-label={`${cardName} 모델 설정`}
                      title="모델 설정"
                    >
                      <Settings className="w-3.5 h-3.5" />
                    </button>

                    {/* Bottom Info Overlay */}
                    <div className="absolute inset-x-0 bottom-0 p-2.5 z-10 space-y-1.5">
                      <p className="text-xs font-bold text-white leading-snug line-clamp-2 drop-shadow">
                        {cardName}
                      </p>
                      {origFile && normalizeModelMatchKey(origFile) !== normalizeModelMatchKey(cardName) && (
                        <p className="text-[12px] font-mono text-white/60 truncate">{origFile}</p>
                      )}
                      <div className="flex flex-wrap items-center gap-1">
                        {visibleTags.map((t) => (
                          <span
                            key={t}
                            className={`px-1.5 py-0.5 rounded-md backdrop-blur-sm border text-[12px] font-mono ${
                              t === 'sft'
                                ? 'bg-amber-500/35 border-amber-300/60 text-amber-100 font-bold uppercase'
                                : t === 'base'
                                  ? 'bg-sky-500/35 border-sky-300/60 text-sky-100 font-bold uppercase'
                                  : 'bg-white/15 border-white/15 text-white/95'
                            }`}
                          >
                            {t}
                          </span>
                        ))}
                        {extraCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded-md bg-white/15 text-[12px] font-mono text-white/85">
                            +{extraCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Inline [+ 모델 추가] Sub-modal */}
      {showAddForm && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-md overscroll-contain p-3 sm:p-4"
          onClick={() => setShowAddForm(false)}
        >
          <div
            className="kora-glass-modal w-full max-w-lg max-h-[90vh] flex flex-col rounded-3xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Fixed Header + Top 3-Tab Switcher */}
            <div className="kora-header px-4 pt-4 pb-3 space-y-3 shrink-0">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Plus className="w-4 h-4 text-[var(--kora-accent)]" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Lana 모델 추가
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-400"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Top fixed category tabs: DiT · Checkpoint · API */}
              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-[var(--kora-surface-2)]">
                {(
                  [
                    { id: 'dit', label: 'DiT' },
                    { id: 'checkpoint', label: 'Checkpoint' },
                    { id: 'api', label: 'API' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleKindChange(item.id)}
                    className={`h-8 rounded-xl text-xs font-bold transition-colors ${
                      addKind === item.id
                        ? 'kora-btn-primary shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Scrollable Body per Selected Tab */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5">
              {onOpenModelHub && addKind !== 'api' && (
                <button
                  type="button"
                  onClick={() => {
                    setShowAddForm(false);
                    onClose();
                    if (addKind === 'dit') {
                      onOpenModelHub({
                        tab: 'huggingface',
                        mode: 'image',
                        hfFilter: 'sd_dit',
                        civitaiType: 'Checkpoint',
                      });
                    } else {
                      onOpenModelHub({
                        tab: 'civitai',
                        mode: 'image',
                        civitaiType: 'Checkpoint',
                        hfFilter: 'sd_dit',
                      });
                    }
                  }}
                  className="w-full min-h-[40px] px-3.5 rounded-2xl border border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] hover:bg-[var(--kora-tonal-hover-bg)] text-xs font-bold text-[var(--kora-accent-text)] flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>모델 허브에서 찾기 / 다운로드 (HuggingFace · Civitai 자동 등록)</span>
                </button>
              )}
              {/* Architecture selector per tab */}
              {addKind === 'dit' && (
                <div className="rounded-2xl bg-violet-500/[0.07] border border-violet-500/20 p-3 space-y-2">
                  <label className="block text-[12px] font-semibold text-slate-700 dark:text-slate-200">
                    DiT 아키텍처 대분류
                  </label>
                  <ViewportSelect
                    ariaLabel="DiT 아키텍처 대분류"
                    value={addDitArch}
                    options={SD_DIT_ARCH_OPTIONS.map((opt) => ({
                      value: opt.id,
                      label: opt.label,
                      subLabel: opt.desc,
                    }))}
                    onChange={(val) => {
                      setAddDitArch(val as SdDitArch);
                      setAddSlotPaths({});
                    }}
                    className="kora-input w-full h-9 px-2.5 rounded-xl text-xs text-slate-900 dark:text-white"
                  />
                  <p className="text-[12px] text-violet-600 dark:text-violet-300">
                    DiT 등록 시 양자화 정밀도(weightType)가 기본 <span className="font-mono font-semibold">q4_0</span>으로 지정되며, 이미 등록된 같은 계열의 인코더·VAE가 있으면 자동으로 재사용합니다. (.safetensors/.ckpt 등록 시 기기 sd-cli가 GGUF로 자동 변환합니다.)
                  </p>
                </div>
              )}

              {addKind === 'checkpoint' && (
                <div className="space-y-1.5">
                  <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    체크포인트 아키텍처
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {SD_CHECKPOINT_ARCH_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setAddCheckpointArch(opt.id);
                          setAddSlotPaths({});
                        }}
                        className={`px-3 py-2 rounded-xl text-left border transition-colors ${
                          addCheckpointArch === opt.id
                            ? 'bg-[var(--kora-accent-soft)] border-[var(--kora-accent)] text-[var(--kora-accent-text)]'
                            : 'kora-btn-glass text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <p className="text-xs font-bold">{opt.label}</p>
                        <p className="text-[12px] opacity-80">{opt.desc}</p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  모델 표시 이름
                </label>
                <input
                  type="text"
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  placeholder={
                    addKind === 'dit'
                      ? '예: FLUX.2 Klein / MOSS Image'
                      : addKind === 'api'
                        ? '예: 원격 이미지 API / 사설 SDAPI'
                        : '예: Illustrious XL / Pony V6'
                  }
                  className="kora-input w-full h-9 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
                />
              </div>

              {addKind !== 'api' ? (
                <>
                  <div>
                    <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      {addKind === 'dit' ? 'Diffusion 모델 파일' : 'Checkpoint 파일'}
                    </label>
                    <div className="flex items-center gap-1.5">
                      <ViewportComboInput
                        value={addPath}
                        onChange={setAddPath}
                        suggestions={[
                          ...combinedCandidateFiles.map((f) => f.path),
                          ...serverModels,
                        ]}
                        placeholder="파일 선택 또는 경로 직접 입력"
                        ariaLabel="모델 파일 경로"
                        className="kora-input flex-1 min-w-0 h-9 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={pickingAddFile}
                        onClick={() => void handlePickAddModelFile()}
                        className="kora-btn-glass h-9 px-2.5 rounded-xl text-[12px] font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        {pickingAddFile ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--kora-accent)]" />
                        ) : (
                          <FolderOpen className="w-3.5 h-3.5 text-[var(--kora-accent)]" />
                        )}
                        {pickingAddFile ? '복사 중…' : '파일 선택'}
                      </button>
                    </div>
                    {pickAddError && (
                      <p className="mt-1 text-[12px] text-rose-500">{pickAddError}</p>
                    )}
                  </div>

                  {/* Truthful per-slot encoder, tokenizer & VAE status + picker */}
                  <div className="rounded-2xl bg-slate-100/80 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.08] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-slate-700 dark:text-slate-200">
                        계열 인코더 · 토크나이저 · VAE
                      </span>
                      {missingPreview.missingLabels.length > 0 ? (
                        <span className="px-2 py-0.5 rounded-full text-[12px] font-semibold bg-amber-500/15 text-amber-600 dark:text-amber-300">
                          미등록 — 파일 선택 필요
                        </span>
                      ) : addKind === 'checkpoint' && !autoPairedPreview.vaePath ? (
                        <span className="text-[12px] text-slate-500 dark:text-slate-400">
                          기본 VAE 사용 (외부 VAE 미등록)
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[12px] font-semibold bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                          계열 파일 연결됨
                        </span>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      {familySlots.map((slot) => {
                        const resolvedVal = (autoPairedPreview[slot.field] || '').trim();
                        const busy = pickingSlotKey === slot.field;
                        const isManual = Boolean((addSlotPaths[slot.field] || '').trim());
                        const isFluxTextOptional =
                          currentAddFamily === 'flux' &&
                          (slot.field === 'llmPath' || slot.field === 'clipLPath' || slot.field === 't5xxlPath') &&
                          missingPreview.missingTextEncoder;
                        const showRequiredMissing = !resolvedVal && (slot.required || isFluxTextOptional);
                        return (
                          <div
                            key={slot.field}
                            className="flex items-center justify-between gap-2 rounded-xl bg-white/70 dark:bg-black/25 border border-slate-200/60 dark:border-white/[0.06] px-2.5 py-1.5"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[12px] font-semibold text-slate-700 dark:text-slate-200 truncate">
                                  {slot.label}
                                </span>
                                {resolvedVal && !isManual && (
                                  <span className="px-1.5 py-0.2 rounded text-[12px] font-medium bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] shrink-0">
                                    보관함/계열 재사용
                                  </span>
                                )}
                              </div>
                              {resolvedVal ? (
                                <p className="text-[12px] font-mono text-emerald-600 dark:text-emerald-300 truncate">
                                  {stripModelFileExtension(resolvedVal)}
                                </p>
                              ) : (
                                <p
                                  className={`text-[12px] truncate ${
                                    showRequiredMissing
                                      ? 'font-semibold text-amber-600 dark:text-amber-300'
                                      : 'text-slate-400'
                                  }`}
                                >
                                  {showRequiredMissing
                                    ? '미등록 — 파일 선택 필요'
                                    : '사용 안 함'}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={Boolean(pickingAddFile || pickingSlotKey)}
                              onClick={() => void handlePickAddSlotFile(slot)}
                              className="kora-btn-glass h-7 px-2 rounded-lg text-[12px] font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                            >
                              {busy ? (
                                <Loader2 className="w-3 h-3 animate-spin text-[var(--kora-accent)]" />
                              ) : (
                                <FolderOpen className="w-3 h-3 text-[var(--kora-accent)]" />
                              )}
                              {busy ? '복사 중…' : resolvedVal ? '변경' : '파일 선택'}
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    <input
                      type="text"
                      value={addSlotPaths.vaePath || ''}
                      onChange={(e) =>
                        setAddSlotPaths((prev) => ({ ...prev, vaePath: e.target.value }))
                      }
                      placeholder="수동 VAE 경로 직접 입력"
                      className="kora-input w-full h-8 px-2.5 rounded-lg text-[12px] font-mono text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div>
                      <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        로드 정밀도
                      </label>
                      <ViewportSelect
                        ariaLabel="로드 정밀도"
                        value={addWeightType}
                        options={SD_WEIGHT_TYPE_PILLS.map((wt) => ({
                          value: wt,
                          label: wt === 'default' ? '기본값' : wt,
                        }))}
                        onChange={setAddWeightType}
                        className="kora-input w-full h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                      />
                    </div>
                    <p className="text-[12px] text-slate-500 dark:text-slate-400">
                      ※ q4_0·q8_0 등 GGUF 양자화 포맷 선택 시 기기 sd-cli가 등록/실행 단계에서 .gguf 파일로 자동 변환합니다. (f16·bf16·default는 런타임 로드 옵션으로 적용됩니다.)
                    </p>
                    {convertAddProgress && (
                      <div className="flex items-center gap-2 rounded-xl border border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] px-3 py-2 text-[12px] text-[var(--kora-accent-text)]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span>{convertAddProgress}</span>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                /* API Tab Fields + Body Template Preset Override */
                <div className="space-y-3">
                  <div>
                    <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      엔드포인트 URL
                    </label>
                    <input
                      type="url"
                      value={addPath}
                      onChange={(e) => setAddPath(e.target.value)}
                      placeholder="https://example.com/sdapi/v1/txt2img"
                      className="kora-input w-full h-9 px-3 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        API 키
                      </label>
                      <div className="flex items-center gap-1">
                        <input
                          type={showAddApiKey ? 'text' : 'password'}
                          value={addApiKey}
                          onChange={(e) => setAddApiKey(e.target.value)}
                          placeholder="Bearer 키"
                          className="kora-input flex-1 min-w-0 h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                        />
                        <button
                          type="button"
                          onClick={() => setShowAddApiKey((v) => !v)}
                          className="kora-btn-glass h-9 w-9 rounded-xl flex items-center justify-center text-slate-500"
                          aria-label={showAddApiKey ? 'API 키 숨기기' : 'API 키 보기'}
                        >
                          {showAddApiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        API 모델명
                      </label>
                      <input
                        type="text"
                        value={addApiModelName}
                        onChange={(e) => setAddApiModelName(e.target.value)}
                        placeholder="예: flux-1-dev / gpt-image-1"
                        className="kora-input w-full h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="rounded-2xl bg-slate-100/80 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.08] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-slate-700 dark:text-slate-200">
                        본문 템플릿 (JSON override)
                      </span>
                      <span className="text-[12px] font-mono text-slate-400">
                        {'{{prompt}} {{negative_prompt}} {{width}} {{height}}'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                      {effectiveApiPresets.map((preset) => {
                        const active = addApiPresetId === preset.id;
                        const isCustom = !DEFAULT_SD_API_BODY_TEMPLATES.some((d) => d.id === preset.id);
                        return (
                          <div key={preset.id} className="flex items-center gap-1 min-w-0">
                            <button
                              type="button"
                              onClick={() => {
                                setAddApiPresetId(preset.id);
                                setAddApiBodyTemplate(preset.templateJson);
                                setApiTemplateError(null);
                              }}
                              className={`h-8 flex-1 min-w-0 px-2.5 rounded-full text-[12px] font-semibold border flex items-center justify-center whitespace-nowrap transition-colors ${
                                active
                                  ? 'bg-[var(--kora-accent)] border-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                                  : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              <span className="truncate">{preset.name}</span>
                            </button>
                            {isCustom && (
                              <button
                                type="button"
                                onClick={() => handleDeleteApiPreset(preset.id)}
                                className="h-8 w-7 shrink-0 flex items-center justify-center text-slate-400 hover:text-rose-500"
                                aria-label={`${preset.name} 프리셋 삭제`}
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <textarea
                      rows={5}
                      value={addApiBodyTemplate}
                      onChange={(e) => setAddApiBodyTemplate(e.target.value)}
                      spellCheck={false}
                      className="kora-input w-full p-2.5 rounded-xl text-[12px] font-mono text-slate-900 dark:text-slate-100 leading-relaxed"
                    />
                    {apiTemplateError && (
                      <p className="text-[12px] text-rose-500">{apiTemplateError}</p>
                    )}

                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={newApiPresetName}
                        onChange={(e) => setNewApiPresetName(e.target.value)}
                        placeholder="새 템플릿 프리셋 이름"
                        className="kora-input flex-1 min-w-0 h-8 px-2.5 rounded-lg text-[12px] text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={!newApiPresetName.trim() || !addApiBodyTemplate.trim()}
                        onClick={handleSaveNewApiPreset}
                        className="kora-btn-glass h-8 px-3 rounded-lg text-[12px] font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-45"
                      >
                        프리셋 저장
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="rounded-2xl bg-slate-100/80 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.08] p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    자동 분류 태그
                  </span>
                  <span className="text-[12px] text-slate-400">
                    저장·아키텍처·장치 자동 반영
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {autoTagPreviewBadges.map((tag) => (
                    <span
                      key={tag}
                      className="px-2 py-1 rounded-md bg-white/80 dark:bg-white/[0.08] border border-slate-200/70 dark:border-white/[0.1] text-[12px] font-mono text-slate-700 dark:text-slate-200 text-center truncate"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="kora-header px-4 py-3 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={convertingAddModel}
                onClick={() => setShowAddForm(false)}
                className="kora-btn-glass h-9 px-4 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-45"
              >
                취소
              </button>
              <button
                type="button"
                disabled={convertingAddModel || (!addName.trim() && !addPath.trim() && !addApiModelName.trim())}
                onClick={() => { void handleSubmitAdd(); }}
                className="kora-btn-primary h-9 px-5 rounded-xl text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
              >
                {convertingAddModel && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {convertingAddModel ? 'GGUF 변환 중…' : '등록 및 선택'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
