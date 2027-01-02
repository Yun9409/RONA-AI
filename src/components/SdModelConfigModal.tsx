import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Cpu,
  Edit3,
  FileCode2,
  FolderOpen,
  GripVertical,
  HardDrive,
  Layers,
  Loader2,
  Plus,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ActiveLoraItem,
  LocalModel,
  LoraMetadataEntry,
  SdCheckpointArch,
  SdDitArch,
  SdEmbeddingItem,
  SdLoraApplyMode,
  SdModelConfig,
  SdSharedStoragePaths,
  SdTriState,
} from '../types/studio';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { useLongPressReorder } from '../utils/useLongPressReorder';
import { getDesktopBridge } from '../utils/desktopBridgeAdapter';
import { isNativeAndroidApp, KoraOnDevice, type SdVaultCategory, type SdVaultFileEntry } from '../utils/nativeBridge';
import type { RonaServerModelItem } from '../sdk/ronaSdkTypes';
import { formatHubBytesLabel, type ModelHubLaunchContext } from '../utils/modelHubAndComfy';
import {
  isMobileHubQ4ConvertibleFilePath,
  isPreQuantized8BitModelFile,
} from '../utils/modelHubQ4Convert';
import {
  autoPairFamilyEncodersAndVae,
  buildHubComponentCandidates,
  createSdModelConfig,
  dedupeSdTags,
  detectSdModelFamily,
  getAutoPairedComponentFields,
  getLoraMetadata,
  getMissingRequiredSdComponents,
  getSdFamilyComponentSlots,
  getSortedHubAssetsForSlot,
  isDitModelCandidate,
  isQuantizedSdWeightType,
  isSdModelConvertibleToGguf,
  loadLoraMetadataMap,
  loadVaultAssetDisplayNames,
  setVaultAssetDisplayName,
  resolveLoraDisplayName,
  resolveLoraVariantTag,
  resolveSdModelDisplayName,
  resolveSdModelVariantTag,
  normalizeLoraTriggerWords,
  normalizeModelMatchKey,
  normalizeSdWeightType,
  pickSdFileWithVaultFallback,
  saveLoraMetadata,
  SD_CHECKPOINT_ARCH_OPTIONS,
  SD_DIT_ARCH_OPTIONS,
  SD_LORA_APPLY_MODES,
  SD_PREDICTION_PILLS,
  SD_RUNTIME_BACKEND_PILLS,
  SD_VAE_FORMAT_PILLS,
  SD_WEIGHT_TYPE_PILLS,
  stripModelFileExtension,
  type SdComponentSlotField,
  type SdEncoderVaeField,
} from '../utils/sdStudioHelpers';
import {
  normalizeNumericDraftInput,
  NumericInput,
  OptionalNumericInput,
} from './NumericInput';
import { ViewportSelect } from './ViewportDropdown';

interface SdModelConfigModalProps {
  open: boolean;
  model: SdModelConfig | null;
  isNew?: boolean;
  sharedPaths: SdSharedStoragePaths;
  existingModels?: SdModelConfig[];
  localModels?: LocalModel[];
  vaultFiles?: SdVaultFileEntry[];
  serverModels?: RonaServerModelItem[];
  onVaultFilesUpdated?: () => void;
  onOpenModelHub?: (ctx: ModelHubLaunchContext) => void;
  onClose: () => void;
  onSave: (updated: SdModelConfig) => void;
  onDelete?: (id: string) => void;
}

const TRI_LABELS: Array<{ id: SdTriState; label: string }> = [
  { id: 'default', label: '기본값' },
  { id: 'on', label: '켬' },
  { id: 'off', label: '끔' },
];

const TriPillSelector: React.FC<{
  label: string;
  hint?: string;
  value?: SdTriState;
  onChange: (next: SdTriState) => void;
}> = ({ label, hint, value = 'default', onChange }) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between gap-2">
      <span className="text-[12px] font-semibold text-slate-700 dark:text-slate-200">
        {label}
      </span>
      {hint && <span className="text-[12px] text-slate-400 truncate">{hint}</span>}
    </div>
    <div className="inline-flex rounded-xl p-0.5 bg-[var(--kora-surface-2)]">
      {TRI_LABELS.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`px-3 py-1 rounded-lg text-[12px] font-semibold transition-colors ${
              active
                ? 'kora-btn-primary shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  </div>
);

export const SdModelConfigModal: React.FC<SdModelConfigModalProps> = ({
  open,
  model,
  isNew = false,
  sharedPaths,
  existingModels,
  localModels,
  vaultFiles,
  serverModels,
  onVaultFilesUpdated,
  onOpenModelHub,
  onClose,
  onSave,
  onDelete,
}) => {
  void sharedPaths;
  useOverlayBackHandler(open, onClose);

  const [draft, setDraft] = useState<SdModelConfig | null>(null);
  const [modalVaultFiles, setModalVaultFiles] = useState<SdVaultFileEntry[] | null>(null);
  const [modalLlmVaultFiles, setModalLlmVaultFiles] = useState<
    Array<{ path: string; name: string; sizeBytes?: number }>
  >([]);
  const [assetNameMap, setAssetNameMap] = useState<Record<string, string>>(() =>
    loadVaultAssetDisplayNames()
  );
  const [autoBoundFields, setAutoBoundFields] = useState<SdEncoderVaeField[]>([]);
  const userTouchedSlotsRef = useRef<Set<string>>(new Set());
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    files: true,
    encoders: false,
    loras: true,
    adapters: false,
    runtime: false,
    precision: true,
    performance: false,
  });
  const [newLoraName, setNewLoraName] = useState('');
  const [newLoraFilePath, setNewLoraFilePath] = useState('');
  const [newLoraWeight, setNewLoraWeight] = useState('1.0');
  const [loraMetaMap, setLoraMetaMap] = useState<Record<string, LoraMetadataEntry>>(() =>
    loadLoraMetadataMap()
  );
  const [editingPinnedLoraId, setEditingPinnedLoraId] = useState<string | null>(null);
  const [editPinnedTriggers, setEditPinnedTriggers] = useState('');
  const [editPinnedStrength, setEditPinnedStrength] = useState('');
  const [editPinnedBaseModel, setEditPinnedBaseModel] = useState('');
  const [pinnedPickerOpen, setPinnedPickerOpen] = useState(false);
  const [pinnedLoraSearch, setPinnedLoraSearch] = useState('');
  const [newEmbName, setNewEmbName] = useState('');
  const [newEmbPath, setNewEmbPath] = useState('');
  const [pickingFieldKey, setPickingFieldKey] = useState<string | null>(null);
  const [pickErrorMsg, setPickErrorMsg] = useState<string | null>(null);
  const [convertingModel, setConvertingModel] = useState(false);
  const [convertNotice, setConvertNotice] = useState<string | null>(null);
  const [modalCdspCount, setModalCdspCount] = useState<number>(1);
  const [modalEffectiveHtp, setModalEffectiveHtp] = useState<string[]>(['HTP0']);

  useEffect(() => {
    const syncMeta = () => setLoraMetaMap(loadLoraMetadataMap());
    const syncNames = () => setAssetNameMap(loadVaultAssetDisplayNames());
    window.addEventListener('kora:lora-metadata-updated', syncMeta);
    window.addEventListener('kora:vault-asset-names-updated', syncNames);
    return () => {
      window.removeEventListener('kora:lora-metadata-updated', syncMeta);
      window.removeEventListener('kora:vault-asset-names-updated', syncNames);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setModalVaultFiles(null);
      setModalLlmVaultFiles([]);
      return;
    }
    setAssetNameMap(loadVaultAssetDisplayNames());
    if (!isNativeAndroidApp()) return;
    let cancelled = false;
    void Promise.all([
      KoraOnDevice.listSdVaultFiles().catch(() => null),
      KoraOnDevice.inspectVaultStorage().catch(() => null),
      KoraOnDevice.getEngineStatus({ light: true }).catch(() => null),
    ]).then(([sdRes, storageRes, engSt]) => {
      if (cancelled) return;
      if (sdRes?.files) setModalVaultFiles(sdRes.files);
      if (storageRes?.llmFiles) setModalLlmVaultFiles(storageRes.llmFiles);
      if (engSt) {
        const cdsp = Math.max(1, engSt.detectedCDSPCount ?? engSt.physicalCdspCount ?? 1);
        setModalCdspCount(cdsp);
        const eff =
          engSt.effectiveHtpDevices && engSt.effectiveHtpDevices.length > 0
            ? engSt.effectiveHtpDevices
            : engSt.sdDetectedHtpDevices || [];
        setModalEffectiveHtp(cdsp <= 1 ? ['HTP0'] : eff.slice(0, cdsp));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const effectiveVaultFiles = useMemo<SdVaultFileEntry[]>(() => {
    const base = modalVaultFiles ?? vaultFiles ?? [];
    if (!serverModels || serverModels.length === 0) return base;
    const seen = new Set(base.map((f) => (f.path || '').trim().toLowerCase()));
    const merged = [...base];
    for (const sm of serverModels) {
      let category: SdVaultCategory | null = null;
      if (sm.category === 'vae') category = 'vae';
      else if (sm.category === 'text_encoders') category = 'encoders';
      else if (sm.category === 'loras') category = 'loras';
      else if (sm.category === 'checkpoints' || sm.category === 'diffusion_models') category = 'checkpoints';
      else if (sm.category === 'upscalers') category = 'upscalers';
      if (!category) continue;
      const key = sm.id.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({
        path: sm.id,
        name: sm.filename || sm.displayName || sm.id,
        sizeBytes: sm.sizeBytes || 0,
        category,
      });
    }
    return merged;
  }, [modalVaultFiles, serverModels, vaultFiles]);

  const effectiveServerLlmVaultFiles = useMemo(() => {
    if (!serverModels || serverModels.length === 0) return modalLlmVaultFiles;
    const extra = serverModels
      .filter((m) => m.category === 'llm')
      .map((m) => ({
        path: m.id,
        name: m.filename || m.displayName || m.id,
        sizeBytes: m.sizeBytes || 0,
      }));
    return [...modalLlmVaultFiles, ...extra];
  }, [modalLlmVaultFiles, serverModels]);

  const hubComponentAssets = useMemo(
    () =>
      buildHubComponentCandidates({
        vaultFiles: effectiveVaultFiles,
        localModels,
        llmVaultFiles: effectiveServerLlmVaultFiles,
        assetNameMap,
      }),
    [assetNameMap, effectiveServerLlmVaultFiles, effectiveVaultFiles, localModels]
  );

  useEffect(() => {
    if (open && model) {
      userTouchedSlotsRef.current.clear();
      const initialAssets = buildHubComponentCandidates({
        vaultFiles: modalVaultFiles ?? vaultFiles ?? [],
        localModels,
        llmVaultFiles: modalLlmVaultFiles,
        assetNameMap,
      });
      const paired =
        model.kind === 'api'
          ? model
          : autoPairFamilyEncodersAndVae(model, initialAssets, {
              replaceExisting: false,
              existingModels,
            });
      const newlyBound =
        model.kind === 'api' ? [] : getAutoPairedComponentFields(model, paired);
      setAutoBoundFields(newlyBound);
      const nextDraft: SdModelConfig = {
        ...model,
        ...paired,
        name: resolveSdModelDisplayName(model, loadVaultAssetDisplayNames()),
        tags: [...(model.tags || [])],
        runtimeTags: [...(model.runtimeTags || [])],
      };
      setDraft(nextDraft);
      setEditingPinnedLoraId(null);
      const missing = getMissingRequiredSdComponents(nextDraft);
      if (isDitModelCandidate(nextDraft) && (missing.missingTextEncoder || missing.missingTokenizer)) {
        setOpenSections((prev) => ({ ...prev, encoders: true }));
      }
    } else if (!open) {
      setDraft(null);
      setAutoBoundFields([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, model]);

  useEffect(() => {
    if (!open || !draft || draft.kind === 'api' || hubComponentAssets.length === 0) return;
    const paired = autoPairFamilyEncodersAndVae(draft, hubComponentAssets, {
      replaceExisting: false,
      existingModels,
    });
    const newlyBound = getAutoPairedComponentFields(draft, paired).filter(
      (f) => !userTouchedSlotsRef.current.has(f)
    );
    if (newlyBound.length === 0) return;
    const patch: Partial<SdModelConfig> = {};
    for (const f of newlyBound) {
      patch[f] = paired[f];
    }
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
    setAutoBoundFields((prev) => Array.from(new Set([...prev, ...newlyBound])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, draft?.kind, draft?.ditArch, draft?.checkpointArch, hubComponentAssets, existingModels]);

  const pinnedLoraDrag = useLongPressReorder(
    draft?.pinnedLoras || [],
    (next) => {
      setDraft((prev) => (prev ? { ...prev, pinnedLoras: next } : prev));
    }
  );

  if (!open || !draft) return null;

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const patchDraft = (patch: Partial<SdModelConfig>) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = { ...prev, ...patch };
      // Apply automatic q4_0 quantization if user switches to DiT or enters a DiT path while weightType is default
      const becameDit =
        patch.kind === 'dit' ||
        (typeof patch.diffusionModelPath === 'string' && patch.diffusionModelPath.trim().length > 0);
      if (becameDit && (!next.weightType || next.weightType === 'default')) {
        next.weightType = 'q4_0';
        const tagSet = new Set(next.tags || []);
        tagSet.add('dit');
        tagSet.add('q4_0');
        next.tags = Array.from(tagSet);
      }
      return next;
    });
  };

  const isDit = isDitModelCandidate(draft);
  const primaryModelField: 'diffusionModelPath' | 'checkpointPath' =
    isDit || Boolean(draft.diffusionModelPath?.trim())
      ? 'diffusionModelPath'
      : 'checkpointPath';
  const primaryModelPath = (
    draft[primaryModelField] ||
    draft.diffusionModelPath ||
    draft.checkpointPath ||
    ''
  ).trim();
  const normalizedDraftWeightType = normalizeSdWeightType(draft.weightType);

  const handleConvertNow = async () => {
    if (convertingModel || !primaryModelPath) return;
    const isPreQuant8Bit = isPreQuantized8BitModelFile({
      displayName: draft.name,
      filePath: primaryModelPath,
    });
    const rawWt =
      normalizedDraftWeightType !== 'default'
        ? normalizedDraftWeightType
        : isPreQuant8Bit
          ? 'q8_0'
          : 'q4_0';
    const wt =
      isPreQuant8Bit && /^(?:q4|iq4|q3|q2)/i.test(rawWt) ? 'q8_0' : rawWt;
    setPickErrorMsg(null);
    setConvertNotice(`GGUF(${wt}) 변환 준비 중...`);
    setConvertingModel(true);
    let subHandle: { remove: () => Promise<void> } | null = null;
    try {
      const status = await KoraOnDevice.getEngineStatus({ light: true }).catch(() => null);
      if (status && status.hasSdCliBinary === false) {
        throw new Error('기기 GGUF 변환 도구가 현재 앱에 없거나 실행할 수 없습니다.');
      }
      if (typeof KoraOnDevice.addListener === 'function') {
        subHandle = await KoraOnDevice.addListener('sdModelConvertProgress', (evt) => {
          if (evt.line) setConvertNotice(`GGUF(${wt}) 변환 중: ${evt.line}`);
        }).catch(() => null);
      }
      const res = await KoraOnDevice.convertSdModel({
        modelPath: primaryModelPath,
        weightType: wt,
        tensorTypeRules: draft.tensorTypeRules || undefined,
        cpuThreads: draft.cpuThreads,
        overwrite: true,
      });
      if (!res?.ok || !res.outputPath) {
        throw new Error(res?.logTail || 'GGUF 변환 출력 경로를 확인하지 못했습니다.');
      }
      const appliedWt =
        typeof res.weightType === 'string' && res.weightType.trim()
          ? normalizeSdWeightType(res.weightType)
          : wt;
      patchDraft({
        [primaryModelField]: res.outputPath,
        weightType: appliedWt,
      });
      setConvertNotice(`GGUF(${appliedWt}) 변환 완료: ${res.outputPath}`);
      onVaultFilesUpdated?.();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
      }
    } catch (err) {
      setConvertNotice(null);
      setPickErrorMsg(
        err instanceof Error ? `GGUF 변환 실패: ${err.message}` : 'GGUF 변환 실패'
      );
    } finally {
      if (subHandle) {
        await subHandle.remove().catch(() => undefined);
      }
      setConvertingModel(false);
    }
  };

  const handleSave = async () => {
    if (convertingModel) return;
    let nextDraft: SdModelConfig = { ...draft };
    const srcPath = (
      nextDraft[primaryModelField] ||
      nextDraft.diffusionModelPath ||
      nextDraft.checkpointPath ||
      ''
    ).trim();
    const isPreQuant8Bit =
      nextDraft.kind !== 'api' &&
      isPreQuantized8BitModelFile({
        displayName: nextDraft.name,
        filePath: srcPath,
      });
    const rawWt = normalizeSdWeightType(nextDraft.weightType);
    const isSub8Bit = /^(?:q4|iq4|q3|q2)/i.test(rawWt);
    const isConvertibleSrc =
      Boolean(srcPath) &&
      (isSdModelConvertibleToGguf(srcPath) || isMobileHubQ4ConvertibleFilePath(srcPath));
    let wt = rawWt;
    if (isPreQuant8Bit) {
      if (isSub8Bit || (isNativeAndroidApp() && isConvertibleSrc && rawWt === 'default')) {
        wt = 'q8_0';
        nextDraft = { ...nextDraft, weightType: wt };
      }
    }

    if (
      nextDraft.kind !== 'api' &&
      isNativeAndroidApp() &&
      srcPath &&
      isQuantizedSdWeightType(wt) &&
      isConvertibleSrc
    ) {
      let subHandle: { remove: () => Promise<void> } | null = null;
      try {
        const status = await KoraOnDevice.getEngineStatus({ light: true }).catch(() => null);
        if (status && status.hasSdCliBinary === false) {
          throw new Error(
            `기기 GGUF 변환 도구가 현재 앱에 없거나 실행할 수 없어 ${wt} 변환을 시작하지 못했습니다.`
          );
        }
        setPickErrorMsg(null);
        setConvertingModel(true);
        setConvertNotice(`모델을 ${wt} GGUF 포맷으로 변환 중입니다...`);
        if (typeof KoraOnDevice.addListener === 'function') {
          subHandle = await KoraOnDevice.addListener('sdModelConvertProgress', (evt) => {
            if (evt.line) setConvertNotice(`${wt} GGUF 변환 중: ${evt.line}`);
          }).catch(() => null);
        }
        const conv = await KoraOnDevice.convertSdModel({
          modelPath: srcPath,
          weightType: wt,
          tensorTypeRules: nextDraft.tensorTypeRules || undefined,
          cpuThreads: nextDraft.cpuThreads,
        });
        if (!conv?.ok || !conv.outputPath) {
          throw new Error(conv?.logTail || 'GGUF 양자화 변환 출력 경로를 확인하지 못했습니다.');
        }
        const appliedWt =
          typeof conv.weightType === 'string' && conv.weightType.trim()
            ? normalizeSdWeightType(conv.weightType)
            : wt;
        nextDraft = {
          ...nextDraft,
          [primaryModelField]: conv.outputPath,
          weightType: appliedWt,
          tags: (nextDraft.tags || []).filter((t) =>
            appliedWt.toLowerCase() === 'q8_0' ? !/^q4/i.test(t.trim()) : true
          ),
        };
        onVaultFilesUpdated?.();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
        }
      } catch (err) {
        setPickErrorMsg(
          err instanceof Error ? `GGUF 양자화 변환 실패: ${err.message}` : 'GGUF 양자화 변환 실패'
        );
        setConvertingModel(false);
        setConvertNotice(null);
        return;
      } finally {
        if (subHandle) {
          await subHandle.remove().catch(() => undefined);
        }
        setConvertingModel(false);
      }
    }

    const finalized = createSdModelConfig({
      ...nextDraft,
      tags: dedupeSdTags(nextDraft.tags || []),
    });
    onSave(finalized);
    if (finalized.kind !== 'api') {
      const primaryPath = (finalized.diffusionModelPath || finalized.checkpointPath || '').trim();
      if (primaryPath && finalized.name.trim()) {
        setVaultAssetDisplayName(primaryPath, finalized.name.trim());
      }
    }
    onClose();
  };

  const vaultLoras = effectiveVaultFiles.filter((f) => f.category === 'loras' && f.path);

  const addPinnedLoraFromVault = (vf: SdVaultFileEntry) => {
    const fallbackName = stripModelFileExtension(vf.name);
    const meta = getLoraMetadata(
      { name: fallbackName, filePath: vf.path, fileName: vf.name },
      loraMetaMap
    );
    const displayName = resolveLoraDisplayName(
      { name: fallbackName, filePath: vf.path, fileName: vf.name },
      loraMetaMap,
      assetNameMap
    );
    const exists = (draft.pinnedLoras || []).some(
      (item) =>
        (item.filePath && item.filePath.trim().toLowerCase() === vf.path.trim().toLowerCase()) ||
        normalizeModelMatchKey(item.name) === normalizeModelMatchKey(displayName)
    );
    if (exists) return;
    const weight =
      typeof meta?.recommendedStrength === 'number' && Number.isFinite(meta.recommendedStrength)
        ? meta.recommendedStrength
        : 1;
    const item: ActiveLoraItem = {
      id: `pin-lora-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: displayName,
      filePath: vf.path,
      weight,
      enabled: true,
    };
    patchDraft({ pinnedLoras: [...(draft.pinnedLoras || []), item] });
  };

  const addPinnedLora = () => {
    const clean = newLoraName.trim() || newLoraFilePath.trim();
    if (!clean) return;
    const displayName = newLoraName.trim()
      ? stripModelFileExtension(newLoraName.trim())
      : stripModelFileExtension(clean);
    const resolvedPath = newLoraFilePath.trim() || clean;
    const trimmedW = newLoraWeight.trim();
    const parsedWeight = Number(trimmedW);
    const userLeftDefault = trimmedW === '' || trimmedW === '1' || trimmedW === '1.0';
    const meta = getLoraMetadata({ name: displayName, filePath: resolvedPath }, loraMetaMap);
    const weight =
      userLeftDefault &&
      typeof meta?.recommendedStrength === 'number' &&
      Number.isFinite(meta.recommendedStrength)
        ? meta.recommendedStrength
        : Number.isFinite(parsedWeight)
          ? parsedWeight
          : 1;
    const item: ActiveLoraItem = {
      id: `pin-lora-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: meta?.displayName || displayName,
      filePath: resolvedPath,
      weight,
      enabled: true,
    };
    patchDraft({ pinnedLoras: [...(draft.pinnedLoras || []), item] });
    setNewLoraName('');
    setNewLoraFilePath('');
    setNewLoraWeight('1.0');
  };

  const addEmbedding = () => {
    const clean = newEmbName.trim() || (newEmbPath.trim() ? stripModelFileExtension(newEmbPath.trim()) : '');
    if (!clean) return;
    const item: SdEmbeddingItem = {
      id: `emb-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: clean,
      path: newEmbPath.trim() || undefined,
    };
    patchDraft({ embeddings: [...(draft.embeddings || []), item] });
    setNewEmbName('');
    setNewEmbPath('');
  };

  const handlePickFieldFile = async (
    fieldKey: string,
    category: SdVaultCategory,
    onPicked: (path: string, fileName: string) => void
  ) => {
    if (pickingFieldKey) return;
    setPickErrorMsg(null);
    setPickingFieldKey(fieldKey);
    try {
      const desktopBridge = getDesktopBridge();
      if (desktopBridge?.pickFile) {
        const pickedRes = await desktopBridge.pickFile({
          title: '모델 파일 선택',
          category:
            category === 'vae'
              ? 'vae'
              : category === 'encoders'
                ? 'encoders'
                : category === 'loras'
                  ? 'loras'
                  : category === 'upscalers'
                    ? 'upscalers'
                    : 'checkpoints',
        });
        if (!pickedRes.cancelled && pickedRes.files.length > 0) {
          onPicked(pickedRes.files[0].path, pickedRes.files[0].name);
        }
        return;
      }
      const picked = await pickSdFileWithVaultFallback(category);
      if (!picked) return;
      onPicked(picked.path, picked.name);
      onVaultFilesUpdated?.();
    } catch (err) {
      setPickErrorMsg(
        err instanceof Error ? err.message : '파일을 선택하지 못했습니다.'
      );
    } finally {
      setPickingFieldKey(null);
    }
  };

  const renderPickButton = (
    fieldKey: string,
    category: SdVaultCategory,
    onPicked: (path: string, fileName: string) => void,
    fullWidth = false
  ) => {
    const busy = pickingFieldKey === fieldKey;
    return (
      <button
        type="button"
        disabled={Boolean(pickingFieldKey)}
        onClick={() => void handlePickFieldFile(fieldKey, category, onPicked)}
        className={`kora-btn-glass h-9 px-2.5 rounded-xl text-[12px] font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1 whitespace-nowrap disabled:opacity-50 ${
          fullWidth ? 'w-full justify-center' : 'shrink-0'
        }`}
        title="기기 파일 탐색기에서 선택해 앱 내부 보관함으로 복사"
      >
        {busy ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--kora-accent)]" />
        ) : (
          <FolderOpen className="w-3.5 h-3.5 text-[var(--kora-accent)]" />
        )}
        {busy ? '복사 중…' : '파일 선택'}
      </button>
    );
  };

  const renderAccordionHeader = (
    key: string,
    icon: React.ReactNode,
    title: string,
    badge?: string,
    badgeTone: 'info' | 'warn' | 'ok' = 'info'
  ) => {
    const expanded = Boolean(openSections[key]);
    const badgeCls =
      badgeTone === 'warn'
        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
        : badgeTone === 'ok'
          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
          : 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]';
    return (
      <button
        type="button"
        onClick={() => toggleSection(key)}
        className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          {icon}
          <span className="text-xs font-bold tracking-wide text-slate-900 dark:text-white truncate">
            {title}
          </span>
          {badge && (
            <span className={`px-2 py-0.5 rounded-full text-[12px] font-semibold shrink-0 ${badgeCls}`}>
              {badge}
            </span>
          )}
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
        )}
      </button>
    );
  };

  const draftFamily = detectSdModelFamily(draft);
  const draftFamilySlots = getSdFamilyComponentSlots(draftFamily);
  const draftMissing = getMissingRequiredSdComponents(draft);
  const hasAnyEncoderConfigured = Boolean(
    draft.clipLPath?.trim() ||
      draft.clipGPath?.trim() ||
      draft.t5xxlPath?.trim() ||
      draft.llmPath?.trim() ||
      draft.tokenizerPath?.trim()
  );
  const encoderHeaderBadge =
    draft.kind === 'api'
      ? undefined
      : draftMissing.missingTextEncoder || draftMissing.missingTokenizer
        ? '미등록 — 선택 필요'
        : hasAnyEncoderConfigured
          ? '연결됨'
          : undefined;
  const encoderHeaderTone: 'info' | 'warn' | 'ok' =
    draftMissing.missingTextEncoder || draftMissing.missingTokenizer ? 'warn' : 'ok';

  const inputCls =
    'kora-input w-full h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none';
  const tileCls = 'kora-glass-tile';

  const renderHubComponentSlot = (
    field: SdComponentSlotField,
    label: string,
    opts?: { required?: boolean; placeholderEmpty?: string }
  ) => {
    const currentVal = (draft[field] || '').trim();
    const sortedAssets = getSortedHubAssetsForSlot(field, hubComponentAssets, draftFamily);
    const isRequiredEmpty = !currentVal && Boolean(opts?.required);
    const isAutoBound = autoBoundFields.includes(field as SdEncoderVaeField) && Boolean(currentVal);
    const manageCategory: 'vae' | 'mmproj' | 'encoder' =
      field === 'vaePath' || field === 'taePath'
        ? 'vae'
        : field === 'llmVisionPath'
          ? 'mmproj'
          : 'encoder';

    const selectOptions = [
      {
        value: '',
        label: isRequiredEmpty
          ? '미등록 — 허브 보관함에서 선택'
          : opts?.placeholderEmpty || '사용 안 함',
      },
      ...(!currentVal || sortedAssets.some((a) => a.path === currentVal)
        ? []
        : [
            {
              value: currentVal,
              label: stripModelFileExtension(currentVal),
              subLabel: `현재 연결됨 · ${currentVal}`,
            },
          ]),
      ...sortedAssets.map((asset) => {
        const sizeText = asset.sizeBytes > 0 ? formatHubBytesLabel(asset.sizeBytes) : '';
        const sourceBadge =
          asset.sourceCategory === 'vae'
            ? 'VAE'
            : asset.sourceCategory === 'tokenizer'
              ? 'Tokenizer'
              : asset.sourceCategory === 'mmproj'
                ? 'mmproj'
                : asset.sourceCategory === 'llm'
                  ? 'LLM'
                  : '인코더';
        const vaultBadge =
          asset.isolation === 'rona_vault'
            ? 'RONA 보관함'
            : asset.isolation === 'kora_vault'
              ? '기존 보관함'
              : '외부';
        return {
          value: asset.path,
          label: sizeText ? `${asset.displayName} (${sizeText})` : asset.displayName,
          subLabel: [asset.recommended ? '추천' : '', sourceBadge, asset.name, vaultBadge]
            .filter(Boolean)
            .join(' · '),
        };
      }),
    ];

    const pickCategory: SdVaultCategory =
      field === 'vaePath' || field === 'taePath' ? 'vae' : 'encoders';

    return (
      <div key={field}>
        <div className="flex items-center justify-between gap-1.5 mb-1">
          <div className="flex items-center gap-1 min-w-0">
            <span className="text-[12px] text-slate-500 dark:text-slate-400 truncate">
              {label}
            </span>
            {isRequiredEmpty && (
              <span className="text-[12px] font-semibold text-amber-600 dark:text-amber-300 shrink-0">
                필수
              </span>
            )}
            {isAutoBound && (
              <span className="px-1.5 py-0.2 rounded-full text-[12px] font-semibold bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 shrink-0">
                자동 연결
              </span>
            )}
          </div>
          {onOpenModelHub && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenModelHub({
                  tab: 'manage',
                  manageCategory,
                  nonce: Date.now(),
                });
              }}
              className="text-[12px] font-semibold text-[var(--kora-accent-text)] hover:underline shrink-0 whitespace-nowrap"
            >
              [허브에서 등록]
            </button>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <div className="flex-1 min-w-0">
            <ViewportSelect
              ariaLabel={label}
              value={currentVal}
              options={selectOptions}
              minMenuWidth={240}
              maxMenuWidth={440}
              onChange={(val) => {
                userTouchedSlotsRef.current.add(field);
                setAutoBoundFields((prev) => prev.filter((f) => f !== field));
                patchDraft({ [field]: val });
              }}
              className={inputCls}
            />
          </div>
          {renderPickButton(`slot:${field}`, pickCategory, (pickedPath) => {
            userTouchedSlotsRef.current.add(field);
            setAutoBoundFields((prev) => prev.filter((f) => f !== field));
            patchDraft({ [field]: pickedPath });
          })}
        </div>
        {currentVal && (
          <p
            className="mt-1 text-[12px] font-mono text-slate-400 dark:text-slate-500 truncate"
            title={currentVal}
          >
            {currentVal}
          </p>
        )}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-md overscroll-contain p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Lana 모델 설정"
      onClick={onClose}
    >
      <div
        className="kora-glass-modal w-full sm:max-w-2xl h-[92vh] sm:h-[88vh] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="kora-header shrink-0 px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[var(--kora-accent)] shrink-0" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {isNew ? '새 Lana 모델 설정' : `모델 설정 · ${draft.name}`}
              </h2>
              {isDit && (
                <span className="kora-badge-accent font-mono">
                  DiT · {draft.weightType && draft.weightType !== 'default' ? draft.weightType : 'q4_0'}
                </span>
              )}
              {(() => {
                const headerVariant = resolveSdModelVariantTag(draft);
                return headerVariant ? (
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[12px] font-mono font-bold uppercase shrink-0 border ${
                      headerVariant === 'sft'
                        ? 'bg-amber-500/18 text-amber-700 dark:text-amber-300 border-amber-500/35'
                        : 'bg-sky-500/18 text-sky-700 dark:text-sky-300 border-sky-500/35'
                    }`}
                  >
                    {headerVariant}
                  </span>
                ) : null;
              })()}
            </div>
            <p className="text-[12px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
              기본값이 아닌 항목만 이미지 생성에 적용됩니다.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-300 shrink-0"
            aria-label="닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-3">
          {pickErrorMsg && (
            <div className="rounded-xl bg-rose-500/12 border border-rose-500/35 px-3 py-2 flex items-center justify-between gap-2 text-xs text-rose-500">
              <span>{pickErrorMsg}</span>
              <button type="button" onClick={() => setPickErrorMsg(null)}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {autoBoundFields.length > 0 && (
            <div className="rounded-xl bg-emerald-500/12 border border-emerald-500/30 px-3 py-2 flex items-center justify-between gap-2 text-[12px] text-emerald-700 dark:text-emerald-300">
              <span>
                동일 계통 보관함 부속품 {autoBoundFields.length}개를 자동 연결했습니다. [설정 저장]을 누르면 반영됩니다.
              </span>
              <button
                type="button"
                onClick={() => setAutoBoundFields([])}
                className="text-[12px] font-semibold shrink-0 opacity-80 hover:opacity-100"
              >
                확인
              </button>
            </div>
          )}

          {/* Basic Name & Kind */}
          <div className={`${tileCls} rounded-2xl p-3.5 space-y-2.5`}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  모델 표시 이름
                </label>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => patchDraft({ name: e.target.value })}
                  placeholder="예: [MOSS] Miaomiao Harem"
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  모델 대분류
                </label>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'dit', label: 'DiT' },
                      { id: 'checkpoint', label: 'Checkpoint' },
                      { id: 'api', label: 'API' },
                    ] as const
                  ).map((k) => {
                    const active = draft.kind === k.id;
                    return (
                      <button
                        key={k.id}
                        type="button"
                        onClick={() => patchDraft({ kind: k.id })}
                        className={`h-9 rounded-xl text-[12px] font-semibold border transition-colors ${
                          active
                            ? 'bg-[var(--kora-accent)] border-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                            : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {k.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {draft.kind !== 'api' && (
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  모델 구분 태그
                </label>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: '', label: '자동/미지정' },
                      { id: 'base', label: 'base' },
                      { id: 'sft', label: 'sft' },
                    ] as const
                  ).map((opt) => {
                    const active = (draft.modelVariant || '') === opt.id;
                    return (
                      <button
                        key={opt.id || 'auto'}
                        type="button"
                        onClick={() => patchDraft({ modelVariant: opt.id || undefined })}
                        className={`h-8 rounded-xl text-[12px] font-mono font-semibold border transition-colors ${
                          active
                            ? opt.id === 'sft'
                              ? 'bg-amber-500 border-amber-500 text-white'
                              : opt.id === 'base'
                                ? 'bg-[var(--kora-accent)] border-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                                : 'bg-slate-700 border-slate-700 text-white dark:bg-white/20 dark:border-white/30'
                            : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {draft.kind === 'dit' && (
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  DiT 아키텍처 계열
                </label>
                <ViewportSelect
                  ariaLabel="DiT 아키텍처 계열"
                  value={draft.ditArch || 'moss'}
                  options={SD_DIT_ARCH_OPTIONS.map((opt) => ({
                    value: opt.id,
                    label: opt.label,
                    subLabel: opt.desc,
                  }))}
                  onChange={(val) => patchDraft({ ditArch: val as SdDitArch })}
                  className={inputCls}
                />
              </div>
            )}

            {draft.kind === 'checkpoint' && (
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  체크포인트 아키텍처
                </label>
                <ViewportSelect
                  ariaLabel="체크포인트 아키텍처"
                  value={draft.checkpointArch || 'sdxl'}
                  options={SD_CHECKPOINT_ARCH_OPTIONS.map((opt) => ({
                    value: opt.id,
                    label: opt.label,
                    subLabel: opt.desc,
                  }))}
                  onChange={(val) => patchDraft({ checkpointArch: val as SdCheckpointArch })}
                  className={inputCls}
                />
              </div>
            )}

            {draft.kind === 'api' && (
              <div className="space-y-2 rounded-xl bg-slate-900/[0.04] dark:bg-white/[0.04] p-2.5 border border-slate-200/70 dark:border-white/[0.08]">
                <div>
                  <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    API 엔드포인트 URL
                  </label>
                  <input
                    type="url"
                    value={draft.apiEndpoint || ''}
                    onChange={(e) => patchDraft({ apiEndpoint: e.target.value })}
                    placeholder="https://example.com/sdapi/v1/txt2img"
                    className={inputCls}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      API 키
                    </label>
                    <input
                      type="password"
                      value={draft.apiKey || ''}
                      onChange={(e) => patchDraft({ apiKey: e.target.value })}
                      placeholder="Bearer 토큰"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      API 모델명
                    </label>
                    <input
                      type="text"
                      value={draft.apiModelName || ''}
                      onChange={(e) => patchDraft({ apiModelName: e.target.value })}
                      placeholder="예: flux-1-dev"
                      className={inputCls}
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    본문 템플릿 (JSON override)
                  </label>
                  <textarea
                    rows={4}
                    value={draft.apiBodyTemplate || ''}
                    onChange={(e) => patchDraft({ apiBodyTemplate: e.target.value })}
                    spellCheck={false}
                    placeholder='{"prompt":"{{prompt}}","width":"{{width}}","height":"{{height}}"}'
                    className="kora-input w-full p-2.5 rounded-xl text-[12px] font-mono text-slate-900 dark:text-slate-100 leading-relaxed"
                  />
                </div>
              </div>
            )}

          </div>

          {/* 1. 모델 파일 */}
          <div className={`${tileCls} rounded-2xl overflow-hidden`}>
            {renderAccordionHeader(
              'files',
              <HardDrive className="w-4 h-4 text-[var(--kora-accent)] shrink-0" />,
              '모델 파일',
              draft.checkpointPath || draft.diffusionModelPath ? '지정됨' : undefined
            )}
            {openSections.files && (
              <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 border-t border-slate-200/60 dark:border-white/[0.06]">
                <div>
                  <label className="block text-[12px] text-slate-500 dark:text-slate-400 mb-1">
                    Checkpoint (SD 1.5 / SDXL / Illustrious)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={draft.checkpointPath || ''}
                      onChange={(e) => patchDraft({ checkpointPath: e.target.value })}
                      placeholder="모델 파일명 또는 보관함 경로"
                      className={`${inputCls} flex-1 min-w-0`}
                    />
                    {renderPickButton('checkpointPath', 'checkpoints', (path, name) =>
                      patchDraft({
                        checkpointPath: path,
                        name: draft.name.trim() ? draft.name : stripModelFileExtension(name),
                      })
                    )}
                  </div>
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[12px] text-slate-500 dark:text-slate-400">
                      Diffusion model (DiT · FLUX / MOSS / Z-Image / Qwen)
                    </label>
                    <span className="text-[12px] font-mono text-violet-500 dark:text-violet-300">
                      미지정 시 로드 옵션 q4_0 기본 지정
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={draft.diffusionModelPath || ''}
                      onChange={(e) => patchDraft({ diffusionModelPath: e.target.value })}
                      placeholder="DiT standalone diffusion 파일 경로"
                      className={`${inputCls} flex-1 min-w-0`}
                    />
                    {renderPickButton('diffusionModelPath', 'checkpoints', (path, name) =>
                      patchDraft({
                        diffusionModelPath: path,
                        kind: 'dit',
                        name: draft.name.trim() ? draft.name : stripModelFileExtension(name),
                      })
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[12px] text-slate-500 dark:text-slate-400 mb-1">
                      High-noise diffusion model
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={draft.highNoiseDiffusionModelPath || ''}
                        onChange={(e) => patchDraft({ highNoiseDiffusionModelPath: e.target.value })}
                        placeholder="선택 사항"
                        className={`${inputCls} flex-1 min-w-0`}
                      />
                      {renderPickButton('highNoiseDiffusionModelPath', 'checkpoints', (path) =>
                        patchDraft({ highNoiseDiffusionModelPath: path })
                      )}
                    </div>
                  </div>
                  <div>
                    <label className="block text-[12px] text-slate-500 dark:text-slate-400 mb-1">
                      Unconditional diffusion model
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={draft.uncondDiffusionModelPath || ''}
                        onChange={(e) => patchDraft({ uncondDiffusionModelPath: e.target.value })}
                        placeholder="선택 사항"
                        className={`${inputCls} flex-1 min-w-0`}
                      />
                      {renderPickButton('uncondDiffusionModelPath', 'checkpoints', (path) =>
                        patchDraft({ uncondDiffusionModelPath: path })
                      )}
                    </div>
                  </div>
                  {renderHubComponentSlot('vaePath', 'VAE', {
                    required: draftMissing.missingVae,
                    placeholderEmpty: '기본 VAE 사용',
                  })}
                  {renderHubComponentSlot('taePath', 'TAE · Tiny AutoEncoder', {
                    placeholderEmpty: '사용 안 함',
                  })}
                  {Boolean(draft.vaePath?.trim()) && Boolean(draft.taePath?.trim()) && (
                    <div className="sm:col-span-2 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-900/[0.03] dark:bg-white/[0.03] p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] font-semibold text-slate-700 dark:text-slate-200">
                          TAE 디코드 모드
                        </span>
                        <span className="text-[12px] text-slate-500 dark:text-slate-400">
                          VAE + TAE 동시 지정 시 적용
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {(
                          [
                            {
                              value: 'preview_only' as const,
                              label: '프리뷰만 가속 · 원본 VAE 화질',
                              desc: '실시간 스텝 프리뷰만 TAE로 표시하고 출력은 원본 VAE로 디코딩',
                            },
                            {
                              value: 'fast_decode' as const,
                              label: '고속 디코드 · TAE 출력',
                              desc: '출력 이미지 디코딩까지 TAE로 빠르게 처리',
                            },
                          ] as const
                        ).map((opt) => {
                          const active = (draft.taeDecodeMode || 'preview_only') === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => patchDraft({ taeDecodeMode: opt.value })}
                              className={`text-left px-2.5 py-2 rounded-xl border transition-colors ${
                                active
                                  ? 'border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] text-slate-900 dark:text-white'
                                  : 'border-slate-200/80 dark:border-white/[0.08] bg-white/50 dark:bg-white/[0.02] text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-white/20'
                              }`}
                            >
                              <div className="text-[12px] font-semibold leading-tight">
                                {opt.label}
                              </div>
                              <div className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                                {opt.desc}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 2. TEXT & VISION ENCODERS */}
          <div className={`${tileCls} rounded-2xl overflow-hidden`}>
            {renderAccordionHeader(
              'encoders',
              <FileCode2 className="w-4 h-4 text-sky-400 shrink-0" />,
              '텍스트 · 비전 인코더',
              encoderHeaderBadge,
              encoderHeaderTone
            )}
            {openSections.encoders && (
              <div className="px-3.5 pb-3.5 pt-1 grid grid-cols-1 sm:grid-cols-2 gap-2.5 border-t border-slate-200/60 dark:border-white/[0.06]">
                {(
                  [
                    ['clipLPath', 'CLIP-L'],
                    ['clipGPath', 'CLIP-G'],
                    ['t5xxlPath', 'T5-XXL'],
                    ['llmPath', 'LLM 텍스트 인코더 · GGUF'],
                    ['llmVisionPath', '비전 프로젝터 · mmproj'],
                    ['clipVisionPath', 'CLIP 비전 인코더'],
                    ['tokenizerPath', '토크나이저 · tokenizer.json'],
                  ] as const
                ).map(([field, label]) => {
                  const slotMeta = draftFamilySlots.find((s) => s.field === field);
                  const isFluxTextNeeded =
                    draftFamily === 'flux' &&
                    draftMissing.missingTextEncoder &&
                    (field === 'llmPath' || field === 'clipLPath' || field === 't5xxlPath');
                  const required =
                    Boolean(slotMeta?.required) ||
                    isFluxTextNeeded ||
                    (field === 'tokenizerPath' && draftMissing.missingTokenizer);
                  return renderHubComponentSlot(field, label, {
                    required,
                    placeholderEmpty: '사용 안 함',
                  });
                })}
              </div>
            )}
          </div>

          {/* 3. LORAS & EMBEDDINGS */}
          <div className={`${tileCls} rounded-2xl overflow-hidden`}>
            {renderAccordionHeader(
              'loras',
              <Layers className="w-4 h-4 text-[var(--kora-accent)] shrink-0" />,
              'LoRA · 임베딩',
              (draft.pinnedLoras?.length || 0) > 0
                ? `${draft.pinnedLoras!.length}개 고정`
                : undefined
            )}
            {openSections.loras && (
              <div className="px-3.5 pb-3.5 pt-2 space-y-3 border-t border-slate-200/60 dark:border-white/[0.06]">
                <div>
                  <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                    LoRA Apply Mode
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {SD_LORA_APPLY_MODES.map((mode) => {
                      const active = (draft.loraApplyMode || 'default') === mode;
                      const modeLabel =
                        mode === 'default'
                          ? '자동 · 권장'
                          : mode === 'immediately'
                            ? '사전 병합 · immediately'
                            : mode === 'at_runtime'
                              ? '런타임 적용 · at_runtime'
                              : mode === 'auto'
                                ? '자동 · 사전 병합 우선'
                                : mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => patchDraft({ loraApplyMode: mode as SdLoraApplyMode })}
                          className={`px-3 py-1.5 rounded-xl text-[12px] font-semibold border transition-colors ${
                            active
                              ? 'bg-[var(--kora-accent)] border-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {modeLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Model Pinned LoRAs */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                      모델 고정 LoRA (가중치 범위 제한 없음 · Slider LoRA 지원)
                    </span>
                    {(draft.pinnedLoras?.length || 0) > 1 && (
                      <span className="text-[12px] text-slate-400 shrink-0">
                        길게 눌러 순서 변경
                      </span>
                    )}
                  </div>
                  {(draft.pinnedLoras || []).map((l, idx) => {
                    const enabled = l.enabled !== false;
                    const isDragging = pinnedLoraDrag.draggingIndex === idx;
                    const dropPos = pinnedLoraDrag.getDropIndicatorPosition(idx);
                    const pinnedMeta = getLoraMetadata(l, loraMetaMap);
                    const pinnedDisplayName = resolveLoraDisplayName(l, loraMetaMap, assetNameMap);
                    const pinnedVariant = resolveLoraVariantTag(l, pinnedMeta);
                    const pinnedTriggers = pinnedMeta?.triggerWords || [];
                    const isEditingPinnedMeta = editingPinnedLoraId === l.id;
                    return (
                      <div key={l.id} className="space-y-1">
                        {dropPos === 'top' && (
                          <div className="h-1 rounded-full bg-[var(--kora-accent)] shadow-sm" />
                        )}
                        <div
                          ref={(el) => pinnedLoraDrag.registerItemRef(idx, el)}
                          {...pinnedLoraDrag.getItemDragProps(idx)}
                          style={
                            isDragging
                              ? {
                                  transform: `translate3d(0, ${pinnedLoraDrag.dragOffsetY}px, 0)`,
                                  transition: 'none',
                                }
                              : undefined
                          }
                          className={`space-y-2 rounded-xl px-2.5 py-2 border transition-colors ${
                            isDragging
                              ? 'relative z-30 scale-[1.02] shadow-xl ring-2 ring-[var(--kora-accent)]/75 border-[var(--kora-accent)] bg-white dark:bg-[#1B2230] select-none'
                              : enabled
                                ? 'bg-slate-900/[0.04] dark:bg-white/[0.04] border-[var(--kora-border-hover)]'
                                : 'bg-slate-900/[0.02] dark:bg-white/[0.02] border-slate-200/50 dark:border-white/[0.05] opacity-75'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <GripVertical
                              className="w-3.5 h-3.5 text-slate-400 shrink-0 touch-none"
                              aria-hidden="true"
                            />
                            <button
                              type="button"
                              role="switch"
                              aria-checked={enabled}
                              aria-label={`${l.name} ON/OFF`}
                              onClick={() => {
                                const next = [...(draft.pinnedLoras || [])];
                                next[idx] = { ...l, enabled: !enabled };
                                patchDraft({ pinnedLoras: next });
                              }}
                              className={`w-9 h-5 rounded-full transition-colors p-0.5 shrink-0 ${
                                enabled ? 'bg-[var(--kora-accent)]' : 'bg-slate-400/40'
                              }`}
                            >
                              <div
                                className={`w-4 h-4 rounded-full bg-white shadow-sm transition-transform ${
                                  enabled ? 'translate-x-4' : 'translate-x-0'
                                }`}
                              />
                            </button>
                            <div className="flex-1 min-w-0 space-y-0.5">
                              <span className="block text-xs font-mono text-slate-800 dark:text-slate-100 truncate">
                                {pinnedDisplayName}
                              </span>
                              <div className="flex items-center gap-1 flex-wrap">
                                <span
                                  className={`inline-block px-1.5 py-0.2 rounded text-[12px] font-semibold ${
                                    pinnedMeta?.baseModel
                                      ? 'bg-violet-500/18 text-violet-700 dark:text-violet-300'
                                      : 'bg-slate-500/12 text-slate-500 dark:text-slate-400'
                                  }`}
                                >
                                  {pinnedMeta?.baseModel || '베이스 모델 미지정'}
                                </span>
                                {pinnedVariant && (
                                  <span
                                    className={`inline-block px-1.5 py-0.2 rounded text-[12px] font-mono font-bold uppercase ${
                                      pinnedVariant === 'sft'
                                        ? 'bg-amber-500/18 text-amber-700 dark:text-amber-300'
                                        : 'bg-sky-500/18 text-sky-700 dark:text-sky-300'
                                    }`}
                                  >
                                    {pinnedVariant}
                                  </span>
                                )}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                patchDraft({
                                  pinnedLoras: (draft.pinnedLoras || []).filter((_, i) => i !== idx),
                                })
                              }
                              className="text-slate-400 hover:text-rose-500 p-1"
                              aria-label="목록에서 빼기"
                              title="목록에서 빼기"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="range"
                              min={-15}
                              max={15}
                              step={0.1}
                              value={Math.min(15, Math.max(-15, l.weight))}
                              style={
                                {
                                  '--lana-slider-progress': `${(((Math.min(15, Math.max(-15, l.weight)) + 15) / 30) * 100).toFixed(2)}%`,
                                } as React.CSSProperties
                              }
                              onChange={(e) => {
                                const next = [...(draft.pinnedLoras || [])];
                                next[idx] = { ...l, weight: Number(e.target.value) };
                                patchDraft({ pinnedLoras: next });
                              }}
                              className="lana-range-slider flex-1"
                            />
                            <NumericInput
                              value={l.weight}
                              allowFloat
                              allowNegative
                              fallbackOnEmpty={1}
                              ariaLabel={`${l.name} 가중치`}
                              onChange={(v) => {
                                const next = [...(draft.pinnedLoras || [])];
                                next[idx] = { ...l, weight: v };
                                patchDraft({ pinnedLoras: next });
                              }}
                              className="kora-input w-20 h-8 px-2 rounded-lg text-xs font-mono text-right text-slate-900 dark:text-white"
                            />
                          </div>

                          <div
                            className="pt-1.5 border-t border-slate-200/50 dark:border-white/[0.06] space-y-1.5"
                            onPointerDown={(e) => e.stopPropagation()}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="text-[12px] font-bold text-slate-500 dark:text-slate-400">
                                  트리거워드
                                </span>
                                {typeof pinnedMeta?.recommendedStrength === 'number' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const next = [...(draft.pinnedLoras || [])];
                                      next[idx] = { ...l, weight: pinnedMeta.recommendedStrength! };
                                      patchDraft({ pinnedLoras: next });
                                    }}
                                    className="kora-btn-glass px-1.5 py-0.5 rounded-md text-[12px] font-mono text-amber-600 dark:text-amber-300"
                                    title="탭하여 추천 강도 적용"
                                  >
                                    추천 {pinnedMeta.recommendedStrength}
                                  </button>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  if (isEditingPinnedMeta) {
                                    setEditingPinnedLoraId(null);
                                    return;
                                  }
                                  setEditingPinnedLoraId(l.id);
                                  setEditPinnedTriggers(pinnedTriggers.join(', '));
                                  setEditPinnedStrength(
                                    typeof pinnedMeta?.recommendedStrength === 'number'
                                      ? String(pinnedMeta.recommendedStrength)
                                      : ''
                                  );
                                  setEditPinnedBaseModel(pinnedMeta?.baseModel || '');
                                }}
                                className="kora-btn-glass h-6 px-2 rounded-lg text-[12px] font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1"
                              >
                                <Edit3 className="w-2.5 h-2.5" />
                                트리거/정보 편집
                              </button>
                            </div>

                            {pinnedTriggers.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {pinnedTriggers.map((tw) => (
                                  <span
                                    key={tw}
                                    className="px-1.5 py-0.5 rounded-md bg-white/70 dark:bg-white/[0.06] border border-slate-300/60 dark:border-white/[0.1] text-[12px] font-mono text-slate-700 dark:text-slate-200"
                                  >
                                    {tw}
                                  </span>
                                ))}
                              </div>
                            )}

                            {isEditingPinnedMeta && (
                              <div className="rounded-xl bg-white/80 dark:bg-black/30 border border-[var(--kora-accent-border)] p-2 space-y-1.5">
                                <input
                                  type="text"
                                  value={editPinnedTriggers}
                                  onChange={(e) => setEditPinnedTriggers(e.target.value)}
                                  placeholder="트리거워드 · 쉼표 구분"
                                  className="kora-input w-full h-8 px-2 rounded-lg text-[12px] font-mono text-slate-900 dark:text-white"
                                />
                                <input
                                  type="text"
                                  value={editPinnedBaseModel}
                                  onChange={(e) => setEditPinnedBaseModel(e.target.value)}
                                  placeholder="베이스 모델 태그 · 예: Illustrious, Pony, Flux.1 D"
                                  className="kora-input w-full h-8 px-2 rounded-lg text-[12px] font-mono text-slate-900 dark:text-white"
                                />
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={editPinnedStrength}
                                    onChange={(e) => {
                                      const clean = normalizeNumericDraftInput(e.target.value, true);
                                      if (
                                        clean === '' ||
                                        clean === '-' ||
                                        clean === '.' ||
                                        clean === '-.' ||
                                        /^-?\d*\.?\d*$/.test(clean)
                                      ) {
                                        setEditPinnedStrength(clean);
                                      }
                                    }}
                                    placeholder="기본 추천 강도 (예: 0.8)"
                                    className="kora-input flex-1 h-8 px-2 rounded-lg text-[12px] font-mono text-slate-900 dark:text-white"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setEditingPinnedLoraId(null)}
                                    className="kora-btn-glass h-8 px-2.5 rounded-lg text-[12px] font-semibold"
                                  >
                                    취소
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const parsedStr = editPinnedStrength.trim()
                                        ? Number(editPinnedStrength.trim())
                                        : NaN;
                                      const validStr = Number.isFinite(parsedStr)
                                        ? parsedStr
                                        : undefined;
                                      saveLoraMetadata(
                                        l,
                                        {
                                          triggerWords:
                                            normalizeLoraTriggerWords(editPinnedTriggers),
                                          recommendedStrength: validStr,
                                          baseModel: editPinnedBaseModel.trim(),
                                          modelVariant: pinnedMeta?.modelVariant,
                                          displayName: pinnedMeta?.displayName,
                                          notes: pinnedMeta?.notes,
                                          sourceUrl: pinnedMeta?.sourceUrl,
                                        },
                                        { overwriteExisting: true }
                                      );
                                      if (validStr !== undefined) {
                                        const next = [...(draft.pinnedLoras || [])];
                                        next[idx] = { ...l, weight: validStr };
                                        patchDraft({ pinnedLoras: next });
                                      }
                                      setEditingPinnedLoraId(null);
                                    }}
                                    className="kora-btn-primary h-8 px-3 rounded-lg text-[12px] font-semibold"
                                  >
                                    저장
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                        {dropPos === 'bottom' && (
                          <div className="h-1 rounded-full bg-[var(--kora-accent)]" />
                        )}
                      </div>
                    );
                  })}
                  <div className="space-y-2">
                    <div className={`grid ${onOpenModelHub ? 'grid-cols-2' : 'grid-cols-1'} gap-1.5`}>
                      {onOpenModelHub && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenModelHub({
                              tab: 'manage',
                              manageCategory: 'lora',
                            });
                          }}
                          className="kora-btn-glass h-8 w-full px-2.5 rounded-xl text-[12px] font-semibold text-[var(--kora-accent-text)] flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                        >
                          <Layers className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">모델 허브</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPinnedPickerOpen((v) => !v)}
                        className="kora-btn-primary h-8 w-full px-3 rounded-xl text-[12px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                      >
                        <Plus className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">추가</span>
                      </button>
                    </div>

                    {pinnedPickerOpen && (
                      <div className="rounded-xl bg-slate-900/[0.04] dark:bg-white/[0.04] p-2.5 space-y-2 border border-[var(--kora-accent-border)]">
                        {vaultLoras.length > 0 ? (
                          <>
                          <input
                            type="text"
                            value={pinnedLoraSearch}
                            onChange={(e) => setPinnedLoraSearch(e.target.value)}
                            placeholder="표시명 · 원본 파일명 · 베이스 모델 검색..."
                            className="kora-input w-full h-8 px-2.5 rounded-lg text-[12px] text-slate-900 dark:text-white"
                          />
                          <div className="space-y-1 max-h-40 overflow-y-auto">
                            {vaultLoras.filter((vf) => {
                              const q = pinnedLoraSearch.trim().toLowerCase();
                              if (!q) return true;
                              const ref = { name: stripModelFileExtension(vf.name), filePath: vf.path, fileName: vf.name };
                              const dn = resolveLoraDisplayName(ref, loraMetaMap, assetNameMap);
                              const refMeta = getLoraMetadata(ref, loraMetaMap);
                              const bm = refMeta?.baseModel || '';
                              const vt = resolveLoraVariantTag(ref, refMeta) || '';
                              return `${dn} ${vf.name} ${vf.path} ${bm} ${vt}`.toLowerCase().includes(q);
                            }).map((vf) => {
                              const fallbackName = stripModelFileExtension(vf.name);
                              const vfMeta = getLoraMetadata(
                                { name: fallbackName, filePath: vf.path, fileName: vf.name },
                                loraMetaMap
                              );
                              const vfDisplay = resolveLoraDisplayName(
                                { name: fallbackName, filePath: vf.path, fileName: vf.name },
                                loraMetaMap,
                                assetNameMap
                              );
                              const vfVariant = resolveLoraVariantTag(
                                { name: fallbackName, filePath: vf.path, fileName: vf.name },
                                vfMeta
                              );
                              const already = (draft.pinnedLoras || []).some(
                                (item) =>
                                  (item.filePath || '').trim().toLowerCase() ===
                                    vf.path.trim().toLowerCase() ||
                                  normalizeModelMatchKey(item.name) ===
                                    normalizeModelMatchKey(vfDisplay)
                              );
                              return (
                                <button
                                  key={vf.path}
                                  type="button"
                                  disabled={already}
                                  onClick={() => addPinnedLoraFromVault(vf)}
                                  className={`w-full text-left rounded-lg px-2.5 py-1.5 border flex items-center justify-between gap-2 ${
                                    already
                                      ? 'bg-emerald-500/10 border-emerald-500/30 opacity-70 cursor-default'
                                      : 'kora-glass-tile hover:border-[var(--kora-accent-border)]'
                                  }`}
                                >
                                  <div className="min-w-0 space-y-0.5">
                                    <p className="text-xs font-mono text-slate-800 dark:text-slate-100 truncate">
                                      {vfDisplay}
                                    </p>
                                    {normalizeModelMatchKey(vfDisplay) !== normalizeModelMatchKey(vf.name) && (
                                      <p className="text-[12px] font-mono text-slate-400 truncate">{vf.name}</p>
                                    )}
                                    <div className="flex items-center gap-1 flex-wrap">
                                      <span
                                        className={`inline-block px-1.5 py-0.2 rounded text-[12px] font-semibold ${
                                          vfMeta?.baseModel
                                            ? 'bg-violet-500/18 text-violet-700 dark:text-violet-300'
                                            : 'bg-slate-500/12 text-slate-500 dark:text-slate-400'
                                        }`}
                                      >
                                        {vfMeta?.baseModel || '베이스 모델 미지정'}
                                      </span>
                                      {vfVariant && (
                                        <span
                                          className={`inline-block px-1.5 py-0.2 rounded text-[12px] font-mono font-bold uppercase ${
                                            vfVariant === 'sft'
                                              ? 'bg-amber-500/18 text-amber-700 dark:text-amber-300'
                                              : 'bg-sky-500/18 text-sky-700 dark:text-sky-300'
                                          }`}
                                        >
                                          {vfVariant}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <span className="text-[12px] font-semibold text-[var(--kora-accent-text)] shrink-0">
                                    {already ? '추가됨' : '+ 추가'}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                          </>
                        ) : (
                          <p className="text-[12px] text-slate-500 dark:text-slate-400">
                            보관함에 등록된 LoRA가 없습니다. [모델 허브]에서 먼저 LoRA를 등록해 주세요.
                          </p>
                        )}
                        <div className="flex items-center gap-1.5 pt-1 border-t border-slate-200/60 dark:border-white/[0.06]">
                          <input
                            type="text"
                            value={newLoraName}
                            onChange={(e) => {
                              setNewLoraName(e.target.value);
                              setNewLoraFilePath(e.target.value);
                            }}
                            placeholder="원격 LoRA 파일명 또는 경로 직접 입력"
                            className={`${inputCls} flex-1 min-w-0`}
                          />
                          <input
                            type="text"
                            inputMode="text"
                            value={newLoraWeight}
                            onChange={(e) => {
                              const clean = normalizeNumericDraftInput(e.target.value, true);
                              if (clean === '' || clean === '-' || clean === '.' || clean === '-.' || /^-?\d*\.?\d*$/.test(clean)) {
                                setNewLoraWeight(clean);
                              }
                            }}
                            placeholder="1.0"
                            aria-label="고정 LoRA 강도"
                            className="kora-input w-16 h-9 px-2 rounded-xl text-xs font-mono text-right text-slate-900 dark:text-white shrink-0"
                          />
                          <button
                            type="button"
                            onClick={addPinnedLora}
                            className="kora-btn-primary h-9 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            추가
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Textual Inversion Embeddings */}
                <div className="space-y-2 pt-1 border-t border-slate-200/50 dark:border-white/[0.06]">
                  <span className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    Textual Inversion 임베딩
                  </span>
                  {(draft.embeddings || []).map((emb, idx) => (
                    <div
                      key={emb.id}
                      className="flex items-center justify-between gap-2 rounded-xl bg-slate-900/[0.04] dark:bg-white/[0.04] px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-mono text-slate-800 dark:text-slate-100 truncate">
                          {emb.name}
                        </p>
                        {emb.path && (
                          <p className="text-[12px] font-mono text-slate-400 truncate">
                            {emb.path}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          patchDraft({
                            embeddings: (draft.embeddings || []).filter((_, i) => i !== idx),
                          })
                        }
                        className="text-slate-400 hover:text-rose-500 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                  <div className="space-y-1.5">
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        value={newEmbName}
                        onChange={(e) => setNewEmbName(e.target.value)}
                        placeholder="임베딩 트리거명"
                        className={`${inputCls} min-w-0`}
                      />
                      <input
                        type="text"
                        value={newEmbPath}
                        onChange={(e) => setNewEmbPath(e.target.value)}
                        placeholder="파일 경로"
                        className={`${inputCls} min-w-0`}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {renderPickButton(
                        'embedding',
                        'encoders',
                        (path, name) => {
                          setNewEmbPath(path);
                          if (!newEmbName.trim()) {
                            setNewEmbName(stripModelFileExtension(name));
                          }
                        },
                        true
                      )}
                      <button
                        type="button"
                        onClick={addEmbedding}
                        className="kora-btn-glass w-full h-9 min-w-0 overflow-hidden px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        임베딩 추가
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 4. ADAPTERS */}
          <div className={`${tileCls} rounded-2xl overflow-hidden`}>
            {renderAccordionHeader(
              'adapters',
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />,
              'ControlNet · 어댑터'
            )}
            {openSections.adapters && (
              <div className="px-3.5 pb-3.5 pt-1 grid grid-cols-1 sm:grid-cols-2 gap-2.5 border-t border-slate-200/60 dark:border-white/[0.06]">
                {(
                  [
                    ['controlNetPath', 'ControlNet'],
                    ['ipAdapterPath', 'IP-Adapter'],
                    ['photoMakerPath', 'PhotoMaker'],
                    ['pulidPath', 'PuLID'],
                    ['motionModulePath', 'Motion module'],
                  ] as const
                ).map(([field, label]) =>
                  renderHubComponentSlot(field, label, {
                    placeholderEmpty: '사용 안 함',
                  })
                )}
              </div>
            )}
          </div>

          {/* 5. RUNTIME & DEVICES */}
          <div className={`${tileCls} rounded-2xl overflow-hidden`}>
            {renderAccordionHeader(
              'runtime',
              <Cpu className="w-4 h-4 text-emerald-400 shrink-0" />,
              '실행 환경 · 장치'
            )}
            {openSections.runtime && (
              <div className="px-3.5 pb-3.5 pt-2 space-y-3 border-t border-slate-200/60 dark:border-white/[0.06]">
                <div>
                  <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                    Backend
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                    {SD_RUNTIME_BACKEND_PILLS.map((b) => {
                      const active = (draft.backend || 'default') === b;
                      const backendLabel =
                        b === 'default'
                          ? '자동 · NPU/OpenCL'
                          : b === 'hexagon'
                            ? 'hexagon · NPU'
                            : b === 'opencl'
                              ? 'opencl · Adreno'
                              : b;
                      return (
                        <button
                          key={b}
                          type="button"
                          onClick={() => patchDraft({ backend: b })}
                          className={`h-8 w-full px-2 rounded-xl text-[12px] font-semibold border flex items-center justify-center whitespace-nowrap min-w-0 transition-colors ${
                            active
                              ? 'bg-[var(--kora-accent)] border-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <span className="truncate">{backendLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[12px] text-slate-500 dark:text-slate-400 mb-1">
                      Devices
                    </label>
                    {draft.backend === 'hexagon' ? (
                      modalCdspCount >= 2 && modalEffectiveHtp.length >= 2 ? (
                        <select
                          value={draft.devices || 'HTP0'}
                          onChange={(e) => patchDraft({ devices: e.target.value })}
                          className={inputCls}
                        >
                          <option value="HTP0">HTP0</option>
                          <option value={modalEffectiveHtp.slice(0, 2).join(',')}>
                            {modalEffectiveHtp.slice(0, 2).join(',')}
                          </option>
                          {modalEffectiveHtp.length >= 3 && (
                            <option value={modalEffectiveHtp.join(',')}>
                              {modalEffectiveHtp.join(',')}
                            </option>
                          )}
                        </select>
                      ) : (
                        <div className="h-9 px-3 rounded-xl border border-slate-200/80 dark:border-white/[0.1] bg-slate-900/[0.04] dark:bg-white/[0.05] flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-semibold text-[var(--kora-accent-text)]">
                            HTP0
                          </span>
                          <span className="text-[12px] text-slate-500 dark:text-slate-400">
                            단일 CDSP
                          </span>
                        </div>
                      )
                    ) : (
                      <input
                        type="text"
                        value={draft.devices || ''}
                        onChange={(e) => patchDraft({ devices: e.target.value })}
                        placeholder="auto / cuda:0"
                        className={inputCls}
                      />
                    )}
                  </div>
                  <div>
                    <label className="block text-[12px] text-slate-500 dark:text-slate-400 mb-1">
                      VRAM budget (MB)
                    </label>
                    <OptionalNumericInput
                      value={draft.vramBudgetMb}
                      min={1}
                      onChange={(vramBudgetMb) => patchDraft({ vramBudgetMb })}
                      placeholder="자동"
                      ariaLabel="VRAM budget (MB)"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] text-slate-500 dark:text-slate-400 mb-1">
                      CPU threads
                    </label>
                    <OptionalNumericInput
                      value={draft.cpuThreads}
                      min={1}
                      onChange={(cpuThreads) => patchDraft({ cpuThreads })}
                      placeholder="자동"
                      ariaLabel="CPU threads"
                      className={inputCls}
                    />
                  </div>
                </div>

                <TriPillSelector
                  label="Auto-fit to memory"
                  value={draft.autoFit}
                  onChange={(autoFit) => patchDraft({ autoFit })}
                />
              </div>
            )}
          </div>

          {/* 6. PRECISION & FORMAT */}
          <div className={`${tileCls} rounded-2xl overflow-hidden`}>
            {renderAccordionHeader(
              'precision',
              <Sliders className="w-4 h-4 text-violet-400 shrink-0" />,
              '정밀도 · 양자화 형식',
              draft.weightType && draft.weightType !== 'default' ? draft.weightType : undefined
            )}
            {openSections.precision && (
              <div className="px-3.5 pb-3.5 pt-2 space-y-3 border-t border-slate-200/60 dark:border-white/[0.06]">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                      Weight type (GGUF 양자화 · 로드 정밀도)
                    </label>
                    {isDit && (
                      <span className="text-[12px] text-violet-500 dark:text-violet-300">
                        DiT 기본값 q4_0 (자동 GGUF 변환 지원)
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-4 sm:grid-cols-5 gap-1.5">
                    {SD_WEIGHT_TYPE_PILLS.map((wt) => {
                      const active = normalizeSdWeightType(draft.weightType) === wt;
                      return (
                        <button
                          key={wt}
                          type="button"
                          onClick={() => patchDraft({ weightType: wt })}
                          className={`h-8 w-full px-1.5 rounded-xl text-[12px] font-mono font-semibold border flex items-center justify-center whitespace-nowrap min-w-0 transition-colors ${
                            active
                              ? 'bg-[var(--kora-accent)] border-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <span className="truncate">{wt === 'default' ? '기본값' : wt}</span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-1.5 text-[12px] text-slate-500 dark:text-slate-400">
                    ※ .safetensors/.ckpt 모델에 q4_0·q8_0 등 양자화 포맷을 선택하면 저장·실행 시 기기 sd-cli가 실제 .gguf 파일로 변환해 로드합니다.
                  </p>
                  {isNativeAndroidApp() &&
                    draft.kind !== 'api' &&
                    primaryModelPath &&
                    (isSdModelConvertibleToGguf(primaryModelPath) ||
                      isMobileHubQ4ConvertibleFilePath(primaryModelPath)) && (
                      <div className="mt-2 flex flex-col sm:flex-row sm:items-center gap-2">
                        <button
                          type="button"
                          disabled={convertingModel}
                          onClick={() => { void handleConvertNow(); }}
                          className="kora-btn-glass h-8 w-full sm:w-auto px-3 rounded-xl text-[12px] font-semibold text-[var(--kora-accent-text)] flex items-center justify-center gap-1.5 disabled:opacity-45"
                        >
                          {convertingModel ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          ) : (
                            <Cpu className="w-3.5 h-3.5 shrink-0" />
                          )}
                          {convertingModel
                            ? 'GGUF 변환 중…'
                            : `지금 ${
                                normalizedDraftWeightType !== 'default'
                                  ? normalizedDraftWeightType
                                  : 'q4_0'
                              } GGUF 변환`}
                        </button>
                        {convertNotice && (
                          <span className="text-[12px] text-emerald-600 dark:text-emerald-300 break-all">
                            {convertNotice}
                          </span>
                        )}
                      </div>
                    )}
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                    Prediction
                  </label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {SD_PREDICTION_PILLS.map((pred) => {
                      const active = (draft.prediction || 'default') === pred;
                      return (
                        <button
                          key={pred}
                          type="button"
                          onClick={() => patchDraft({ prediction: pred })}
                          className={`h-8 w-full px-1.5 rounded-xl text-[12px] font-mono font-semibold border flex items-center justify-center whitespace-nowrap min-w-0 transition-colors ${
                            active
                              ? 'bg-[var(--kora-accent)] border-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <span className="truncate">{pred === 'default' ? '기본값' : pred}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                    VAE format
                  </label>
                  <div className="grid grid-cols-5 gap-1.5">
                    {SD_VAE_FORMAT_PILLS.map((vf) => {
                      const active = (draft.vaeFormat || 'default') === vf;
                      return (
                        <button
                          key={vf}
                          type="button"
                          onClick={() => patchDraft({ vaeFormat: vf })}
                          className={`h-8 w-full px-1.5 rounded-xl text-[12px] font-mono font-semibold border flex items-center justify-center whitespace-nowrap min-w-0 transition-colors ${
                            active
                              ? 'bg-[var(--kora-accent)] border-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <span className="truncate">{vf === 'default' ? '기본값' : vf}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-[12px] text-slate-500 dark:text-slate-400 mb-1">
                    Tensor type rules (예: #.*attn.*=f16)
                  </label>
                  <input
                    type="text"
                    value={draft.tensorTypeRules || ''}
                    onChange={(e) => patchDraft({ tensorTypeRules: e.target.value })}
                    placeholder="선택 사항"
                    className={inputCls}
                  />
                </div>
              </div>
            )}
          </div>

          {/* 7. PERFORMANCE & MEMORY */}
          <div className={`${tileCls} rounded-2xl overflow-hidden`}>
            {renderAccordionHeader(
              'performance',
              <Cpu className="w-4 h-4 text-cyan-400 shrink-0" />,
              '성능 · 메모리 최적화'
            )}
            {openSections.performance && (
              <div className="px-3.5 pb-3.5 pt-2 space-y-3 border-t border-slate-200/60 dark:border-white/[0.06]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <TriPillSelector
                    label="Flash Attention"
                    value={draft.flashAttn}
                    onChange={(flashAttn) => patchDraft({ flashAttn })}
                  />
                  <TriPillSelector
                    label="Memory-map weights (mmap)"
                    value={draft.mmap}
                    onChange={(mmap) => patchDraft({ mmap })}
                  />
                  <TriPillSelector
                    label="Offload params to CPU"
                    value={draft.offloadParamsToCpu}
                    onChange={(offloadParamsToCpu) => patchDraft({ offloadParamsToCpu })}
                  />
                  <TriPillSelector
                    label="Keep CLIP on CPU"
                    value={draft.keepClipOnCpu}
                    onChange={(keepClipOnCpu) => patchDraft({ keepClipOnCpu })}
                  />
                  <TriPillSelector
                    label="Keep ControlNet on CPU"
                    value={draft.keepControlNetOnCpu}
                    onChange={(keepControlNetOnCpu) => patchDraft({ keepControlNetOnCpu })}
                  />
                  <TriPillSelector
                    label="Keep VAE on CPU"
                    value={draft.keepVaeOnCpu}
                    onChange={(keepVaeOnCpu) => patchDraft({ keepVaeOnCpu })}
                  />
                  <TriPillSelector
                    label="Diffusion Flash Attention"
                    value={draft.diffusionFlashAttn}
                    onChange={(diffusionFlashAttn) => patchDraft({ diffusionFlashAttn })}
                  />
                  <TriPillSelector
                    label="VAE Tiling (모델 기본값)"
                    value={draft.vaeTilingDefault}
                    onChange={(vaeTilingDefault) => patchDraft({ vaeTilingDefault })}
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-slate-500 dark:text-slate-400 mb-1">
                    Extra load args
                  </label>
                  <input
                    type="text"
                    value={draft.extraLoadArgs || ''}
                    onChange={(e) => patchDraft({ extraLoadArgs: e.target.value })}
                    placeholder="추가 모델 로드 플래그"
                    className={inputCls}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="kora-header shrink-0 px-4 py-3 flex items-center justify-between gap-2">
          {!isNew && onDelete ? (
            <button
              type="button"
              onClick={() => {
                onDelete(draft.id);
                onClose();
              }}
              className="h-9 px-3 rounded-xl border border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-xs font-semibold flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              삭제
            </button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={convertingModel}
              onClick={onClose}
              className="kora-btn-glass h-9 px-4 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-45"
            >
              취소
            </button>
            <button
              type="button"
              disabled={convertingModel}
              onClick={() => { void handleSave(); }}
              className="kora-btn-primary h-9 px-5 rounded-xl text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
            >
              {convertingModel && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {convertingModel ? 'GGUF 변환 중…' : '설정 저장'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
