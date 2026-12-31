import React, { useEffect, useMemo, useState } from 'react';
import { MarqueeText, SkeletonRowList } from '../MotionPrimitives';
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  Cloud,
  Cpu,
  Eye,
  EyeOff,
  FileText,
  Image as ImageIcon,
  Layers,
  Plus,
  Server,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type {
  EngineSettings,
  ImageBackendMode,
  LocalModel,
  RisuPreset,
  SavedEngineCombo,
  UserPersona,
} from '../../types/studio';
import type { RonaServerModelItem } from '../../sdk/ronaSdkTypes';
import { isDesktopApp } from '../../utils/desktopEnv';
import { isMmprojModelFile } from '../../utils/onDeviceLifecycle';
import { fetchPcServerModels, hasPcServerConfigured } from '../../utils/pcServerClient';
import { isSdVaultModelPath, resolveSdStudioSettings } from '../../utils/sdStudioHelpers';
import type { ModelHubLaunchContext } from '../../utils/modelHubAndComfy';

export type RuntimeModeChoice = 'device' | 'pc' | 'cloud';

type EquipPickerSlot = 'llm' | 'preset' | 'vision' | 'image' | 'persona' | 'combo' | null;

const CLOUD_API_PRESETS: ReadonlyArray<{ id: string; label: string; url: string }> = [
  { id: 'openrouter', label: 'OpenRouter', url: 'https://openrouter.ai/api/v1' },
  { id: 'openai', label: 'OpenAI', url: 'https://api.openai.com/v1' },
  { id: 'gemini', label: 'Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { id: 'anthropic', label: 'Anthropic', url: 'https://api.anthropic.com/v1' },
  { id: 'deepseek', label: 'DeepSeek', url: 'https://api.deepseek.com/v1' },
  { id: 'groq', label: 'Groq', url: 'https://api.groq.com/openai/v1' },
  { id: 'xai', label: 'xAI', url: 'https://api.x.ai/v1' },
];

export function resolveLlmProviderKey(baseUrl: string): string {
  const clean = (baseUrl || '').trim().toLowerCase().replace(/\/+$/, '');
  if (!clean) return 'custom';
  if (clean.includes('openrouter.ai')) return 'openrouter';
  if (clean.includes('api.openai.com')) return 'openai';
  if (clean.includes('generativelanguage.googleapis.com')) return 'gemini';
  if (clean.includes('api.anthropic.com')) return 'anthropic';
  if (clean.includes('api.deepseek.com')) return 'deepseek';
  if (clean.includes('api.groq.com')) return 'groq';
  if (clean.includes('api.x.ai')) return 'xai';
  return `custom:${clean.replace(/^https?:\/\//, '').slice(0, 64)}`;
}

const IMAGE_BACKEND_OPTIONS: ReadonlyArray<{ id: ImageBackendMode; label: string }> = [
  { id: 'sd', label: '로컬 SD 엔진' },
  { id: 'openrouter', label: 'OpenRouter 이미지' },
  { id: 'novelai', label: 'NovelAI' },
  { id: 'forge', label: 'Forge 서버' },
  { id: 'comfyui', label: 'ComfyUI 서버' },
  { id: 'custom_api', label: '사용자 API' },
];

interface InferenceEquipViewProps {
  settings: EngineSettings;
  models: LocalModel[];
  presets: RisuPreset[];
  activePresetId: string;
  personas: UserPersona[];
  activePersonaId: string;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onSelectPreset?: (id: string) => void;
  onSelectPersona: (id: string) => void;
  onOpenModelHub?: (ctx: ModelHubLaunchContext) => void;
  onOpenServerHub?: () => void;
  onOpenPresets?: () => void;
  onOpenProfile?: () => void;
  onBack: () => void;
  embeddedInSplitLayout?: boolean;
}

const RAW_PC_MODEL_HASH_ID_RE =
  /^(?:checkpoints|diffusion_models|llm|loras|vae|unet|clip|text_encoders|embeddings):[0-9a-f]{8,}$/i;

export function isRawPcModelHashId(value?: string | null): boolean {
  return RAW_PC_MODEL_HASH_ID_RE.test((value || '').trim());
}

export function resolvePcServerModelDisplayName(
  explicitLabel: string | undefined,
  modelId: string | undefined,
  catalogItems: ReadonlyArray<Pick<RonaServerModelItem, 'id' | 'displayName' | 'filename'>>,
  fallbackLabel: string
): string {
  const cleanLabel = (explicitLabel || '').trim();
  if (cleanLabel && !isRawPcModelHashId(cleanLabel)) {
    return cleanLabel;
  }
  const cleanId = (modelId || '').trim();
  if (cleanId) {
    const matched = catalogItems.find((m) => m.id === cleanId);
    const resolved = (matched?.displayName || matched?.filename || '').trim();
    if (resolved) return resolved;
    if (!isRawPcModelHashId(cleanId)) return cleanId;
  }
  return fallbackLabel;
}

export function resolveCurrentRuntimeMode(settings: EngineSettings): RuntimeModeChoice {
  if (settings.pcServerLlmActive && settings.pcServerEnabled !== false) {
    return 'pc';
  }
  if (settings.activeLlmRuntime === 'api') {
    return 'cloud';
  }
  return 'device';
}

export const InferenceEquipView: React.FC<InferenceEquipViewProps> = ({
  settings,
  models,
  presets,
  activePresetId,
  personas,
  activePersonaId,
  onUpdateSettings,
  onSelectPreset,
  onSelectPersona,
  onOpenModelHub,
  onOpenServerHub,
  onOpenPresets,
  onOpenProfile,
  onBack,
  embeddedInSplitLayout = false,
}) => {
  const [pickerSlot, setPickerSlot] = useState<EquipPickerSlot>(null);
  const [comboNameDraft, setComboNameDraft] = useState('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [showCloudApiKey, setShowCloudApiKey] = useState(false);
  const [pcCatalogModels, setPcCatalogModels] = useState<RonaServerModelItem[]>([]);
  const [pcModelsLoading, setPcModelsLoading] = useState(false);
  const [pcModelsError, setPcModelsError] = useState<string | null>(null);

  const isDesktop = isDesktopApp();
  const runtimeMode = resolveCurrentRuntimeMode(settings);
  const isPcLlmMode = runtimeMode === 'pc' || (isDesktop && runtimeMode !== 'cloud');
  const pcServerReady = isDesktop || hasPcServerConfigured(settings);

  useEffect(() => {
    const needsPcCatalog =
      pcServerReady &&
      (pickerSlot === 'llm' ||
        pickerSlot === 'image' ||
        isPcLlmMode ||
        (settings.pcServerImageActive && Boolean(settings.pcServerSdModelId) && !settings.pcServerSdModelLabel));
    if (!needsPcCatalog) return;
    let cancelled = false;
    setPcModelsLoading(true);
    setPcModelsError(null);
    void fetchPcServerModels(settings)
      .then((catalog) => {
        if (cancelled) return;
        setPcCatalogModels(Array.isArray(catalog?.models) ? catalog.models : []);
      })
      .catch((err) => {
        if (cancelled) return;
        setPcModelsError(err instanceof Error ? err.message : 'PC 서버 모델 목록을 불러오지 못했습니다.');
      })
      .finally(() => {
        if (!cancelled) setPcModelsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    pcServerReady,
    pickerSlot,
    isPcLlmMode,
    settings.pcServerBaseUrl,
    settings.pcServerAccessToken,
    settings.pcServerEnabled,
    settings.pcServerImageActive,
    settings.pcServerSdModelId,
    settings.pcServerSdModelLabel,
  ]);

  const pcLlmModels = useMemo(
    () => pcCatalogModels.filter((m) => m.category === 'llm'),
    [pcCatalogModels]
  );

  const localLlmModels = useMemo(
    () =>
      models.filter(
        (m) =>
          m.category === 'llm' &&
          Boolean(m.filePath) &&
          !isSdVaultModelPath(m.filePath) &&
          !isMmprojModelFile(m.fileName) &&
          (m.format === 'GGUF' ||
            m.format === 'LITERT' ||
            /\.(gguf|litertlm|task)$/i.test(m.fileName))
      ),
    [models]
  );

  const mmprojModels = useMemo(
    () => models.filter((m) => isMmprojModelFile(m.fileName)),
    [models]
  );

  const sdStudio = useMemo(() => resolveSdStudioSettings(settings.sdStudio), [settings.sdStudio]);
  const sdModels = sdStudio.models || [];
  const activeSdModel =
    sdModels.find((m) => m.id === sdStudio.selectedModelId) || sdModels[0] || null;

  const activeLocalLlm =
    localLlmModels.find((m) => m.id === settings.activeLocalModelId) || null;
  const activePreset = presets.find((p) => p.id === activePresetId) || null;
  const activePersona = personas.find((p) => p.id === activePersonaId) || personas[0] || null;
  const activeVision =
    settings.llamaMmprojModelId === 'off'
      ? null
      : mmprojModels.find((m) => m.id === settings.llamaMmprojModelId) || null;
  const savedCombos = settings.savedEngineCombos || [];

  const notify = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 2600);
  };

  const handleSelectRuntimeMode = (mode: RuntimeModeChoice) => {
    if (mode === 'device') {
      const preferred = activeLocalLlm || localLlmModels[0] || null;
      const isLiteRt =
        preferred &&
        (preferred.format === 'LITERT' || /\.(litertlm|task)$/i.test(preferred.fileName));
      onUpdateSettings({
        pcServerLlmActive: false,
        desktopLlmTarget: undefined,
        activeLlmRuntime: isLiteRt ? 'litert_native' : 'llama_native',
        ...(preferred ? { activeLocalModelId: preferred.id } : {}),
      });
      return;
    }
    if (mode === 'pc') {
      onUpdateSettings({
        pcServerEnabled: true,
        pcServerLlmActive: true,
        activeLlmRuntime: 'api',
        desktopLlmTarget: 'pc_cuda',
      });
      return;
    }
    // Cloud API mode: explicitly isolate from local PC server
    onUpdateSettings({
      pcServerLlmActive: false,
      activeLlmRuntime: 'api',
      desktopLlmTarget: 'cloud_api',
    });
  };

  const llmBadge = useMemo(() => {
    if (isPcLlmMode) return isDesktop ? '이 PC' : 'PC';
    if (runtimeMode === 'cloud') return '클라우드';
    if (settings.activeLlmRuntime === 'litert_native') return 'LiteRT';
    if (settings.activeLlmRuntime === 'aicore') return '기기 기본 AI';
    return 'GGUF';
  }, [isPcLlmMode, runtimeMode, isDesktop, settings.activeLlmRuntime]);

  const llmDisplayName = useMemo(() => {
    if (isPcLlmMode) {
      return resolvePcServerModelDisplayName(
        settings.pcServerLlmModelLabel,
        settings.pcServerLlmModelId,
        pcLlmModels,
        isDesktop ? '이 PC 로컬 모델' : 'PC 서버 모델'
      );
    }
    if (runtimeMode === 'cloud') {
      return settings.llmModelName.trim() || '클라우드 모델 미지정';
    }
    if (settings.activeLlmRuntime === 'aicore') {
      return '기기 기본 AI';
    }
    if (activeLocalLlm) {
      return activeLocalLlm.name || activeLocalLlm.fileName;
    }
    return '장착된 모델 없음';
  }, [
    isPcLlmMode,
    runtimeMode,
    isDesktop,
    settings.pcServerLlmModelLabel,
    settings.pcServerLlmModelId,
    settings.llmModelName,
    settings.activeLlmRuntime,
    pcLlmModels,
    activeLocalLlm,
  ]);

  const visionDisplayName = useMemo(() => {
    if (settings.llamaMmprojModelId === 'off') return '사용 안 함';
    if (activeVision) return activeVision.name || activeVision.fileName;
    return mmprojModels.length > 0 ? '자동 감지' : '설치된 비전 모델 없음';
  }, [settings.llamaMmprojModelId, activeVision, mmprojModels.length]);

  const imageDisplayName = useMemo(() => {
    if (settings.pcServerImageActive && (isDesktop || hasPcServerConfigured(settings))) {
      return resolvePcServerModelDisplayName(
        settings.pcServerSdModelLabel,
        settings.pcServerSdModelId,
        pcCatalogModels,
        'PC 이미지 모델'
      );
    }
    if (settings.imageBackend === 'sd' && activeSdModel) {
      return activeSdModel.name;
    }
    const found = IMAGE_BACKEND_OPTIONS.find((b) => b.id === settings.imageBackend);
    return found ? found.label : '미선택';
  }, [settings, isDesktop, pcCatalogModels, activeSdModel]);

  const handleEquipLocalLlm = (model: LocalModel) => {
    const isLiteRt =
      model.format === 'LITERT' || /\.(litertlm|task)$/i.test(model.fileName);
    onUpdateSettings({
      pcServerLlmActive: false,
      desktopLlmTarget: undefined,
      activeLlmRuntime: isLiteRt ? 'litert_native' : 'llama_native',
      activeLocalModelId: model.id,
    });
    setPickerSlot(null);
    notify(`${model.name || model.fileName} 모델을 장착했습니다.`);
  };

  const handleEquipAiCore = () => {
    onUpdateSettings({
      pcServerLlmActive: false,
      desktopLlmTarget: undefined,
      activeLlmRuntime: 'aicore',
    });
    setPickerSlot(null);
    notify('기기 기본 AI를 장착했습니다.');
  };

  const handleEquipPcLlm = (model: RonaServerModelItem) => {
    const label = (model.displayName || model.filename || model.id).trim();
    onUpdateSettings({
      pcServerEnabled: true,
      pcServerLlmActive: true,
      activeLlmRuntime: 'api',
      desktopLlmTarget: 'pc_cuda',
      pcServerLlmModelId: model.id,
      pcServerLlmModelLabel: label,
    });
    setPickerSlot(null);
    notify(`${label} 모델을 장착했습니다.`);
  };

  const handleSaveCombo = () => {
    const clean = comboNameDraft.trim();
    if (!clean) return;
    const combo: SavedEngineCombo = {
      id: `combo-${Date.now()}`,
      name: clean,
      runtimeMode,
      localModelId: settings.activeLocalModelId || undefined,
      pcLlmModelId: settings.pcServerLlmModelId || undefined,
      cloudModelName: settings.llmModelName || undefined,
      mmprojModelId: settings.llamaMmprojModelId || undefined,
      presetId: activePresetId || undefined,
      imageModelId: sdStudio.selectedModelId || undefined,
      personaId: activePersonaId || undefined,
      updatedAt: new Date().toISOString(),
    };
    onUpdateSettings({
      savedEngineCombos: [combo, ...savedCombos],
    });
    setComboNameDraft('');
    notify(`엔진 조합 '${clean}'을 저장했습니다.`);
  };

  const handleApplyCombo = (combo: SavedEngineCombo) => {
    const patch: Partial<EngineSettings> = {
      llamaMmprojModelId: combo.mmprojModelId ?? '',
    };
    if (combo.runtimeMode === 'pc') {
      patch.pcServerEnabled = true;
      patch.pcServerLlmActive = true;
      patch.activeLlmRuntime = 'api';
      patch.desktopLlmTarget = 'pc_cuda';
      if (combo.pcLlmModelId) patch.pcServerLlmModelId = combo.pcLlmModelId;
    } else if (combo.runtimeMode === 'cloud') {
      patch.pcServerLlmActive = false;
      patch.activeLlmRuntime = 'api';
      patch.desktopLlmTarget = 'cloud_api';
      if (combo.cloudModelName) patch.llmModelName = combo.cloudModelName;
    } else {
      const m = localLlmModels.find((x) => x.id === combo.localModelId) || null;
      const isLiteRt = m && (m.format === 'LITERT' || /\.(litertlm|task)$/i.test(m.fileName));
      patch.pcServerLlmActive = false;
      patch.desktopLlmTarget = undefined;
      patch.activeLlmRuntime = isLiteRt ? 'litert_native' : 'llama_native';
      if (combo.localModelId) patch.activeLocalModelId = combo.localModelId;
    }
    if (combo.imageModelId && settings.sdStudio) {
      patch.sdStudio = { ...settings.sdStudio, selectedModelId: combo.imageModelId };
    }
    onUpdateSettings(patch);
    if (combo.presetId && onSelectPreset) onSelectPreset(combo.presetId);
    if (combo.personaId) onSelectPersona(combo.personaId);
    setPickerSlot(null);
    notify(`'${combo.name}' 조합으로 전환했습니다.`);
  };

  const handleDeleteCombo = (id: string) => {
    onUpdateSettings({
      savedEngineCombos: savedCombos.filter((c) => c.id !== id),
    });
  };

  const slots: Array<{
    id: Exclude<EquipPickerSlot, null>;
    title: string;
    value: string;
    badge?: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'llm',
      title: '내 언어 모델',
      value: llmDisplayName,
      badge: llmBadge,
      icon: Cpu,
    },
    {
      id: 'preset',
      title: '내 프롬프트',
      value: activePreset?.name || '기본 프롬프트',
      icon: FileText,
    },
    {
      id: 'vision',
      title: '비전 인식 모델',
      value: visionDisplayName,
      icon: Eye,
    },
    {
      id: 'image',
      title: '이미지 생성 모델',
      value: imageDisplayName,
      icon: ImageIcon,
    },
    {
      id: 'persona',
      title: '내 페르소나',
      value: activePersona?.name || settings.userPersonaName || '사용자',
      icon: User,
    },
    {
      id: 'combo',
      title: '저장된 엔진 조합',
      value:
        savedCombos.length > 0
          ? `${savedCombos[0].name} 외 ${Math.max(0, savedCombos.length - 1)}개`
          : '저장된 조합 없음',
      icon: Layers,
    },
  ];

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <header className="sticky top-0 z-20 shrink-0 pt-[var(--safe-top)] bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)]">
        <div className={`${embeddedInSplitLayout ? 'w-full px-6' : 'max-w-2xl md:max-w-none w-full mx-auto px-4 md:px-8'} h-13 flex items-center gap-2`}>
          {!embeddedInSplitLayout && (
          <button
            type="button"
            onClick={onBack}
            className="touch-target w-11 h-11 min-w-[44px] min-h-[44px] -ml-2 rounded-xl flex items-center justify-center text-[var(--kora-text)] hover:bg-black/[0.06] dark:hover:bg-white/10 shrink-0"
            aria-label="설정으로 돌아가기"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          )}
          <h1 className="text-[17px] font-bold text-[var(--kora-text)]">AI 모델</h1>
        </div>
      </header>
      <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div className="max-w-2xl md:max-w-[960px] mx-auto px-4 sm:px-6 md:px-8 pt-4 pb-28 space-y-5">

        {/* Top Runtime Mode Switch: Desktop 2-tab (이 PC에서 사용 | 외부 API), Mobile 3-tab */}
        <section className="space-y-2">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">사용 방식</h2>
          <div
            data-testid="inference-runtime-tabs"
            className={`grid ${isDesktop ? 'grid-cols-2' : 'grid-cols-3'} gap-1 p-1 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)]`}
          >
            {(isDesktop
              ? ([
                  { id: 'pc', label: '이 PC에서 사용', icon: Cpu },
                  { id: 'cloud', label: '외부 API', icon: Cloud },
                ] as const)
              : ([
                  { id: 'device', label: '기기에서 사용', icon: Cpu },
                  { id: 'pc', label: 'PC 연결', icon: Server },
                  { id: 'cloud', label: '외부 API', icon: Cloud },
                ] as const)
            ).map((opt) => {
              const Icon = opt.icon;
              const active = isDesktop
                ? opt.id === 'cloud'
                  ? runtimeMode === 'cloud'
                  : runtimeMode !== 'cloud'
                : runtimeMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`inference-tab-${opt.id}`}
                  aria-pressed={active}
                  onClick={() => handleSelectRuntimeMode(opt.id)}
                  className={`min-h-[42px] px-2 rounded-lg text-[12px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                      : 'text-[var(--kora-text-secondary)] hover:bg-[var(--kora-surface-2)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0 hidden min-[400px]:block" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Mode-Specific Compact Connection Bar (mobile only; desktop always binds to local loopback) */}
        {!isDesktop && runtimeMode === 'pc' && (
          <section className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--kora-text-secondary)]">
                PC 연결 정보
              </span>
              {onOpenServerHub && (
                <button
                  type="button"
                  onClick={onOpenServerHub}
                  className="min-h-[38px] px-3 rounded-lg bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-xs font-semibold whitespace-nowrap"
                >
                  PC 연결 설정
                </button>
              )}
            </div>
            <input
              type="url"
              value={settings.pcServerBaseUrl || ''}
              onChange={(e) => onUpdateSettings({ pcServerBaseUrl: e.target.value })}
              placeholder="PC 서버 주소 입력"
              className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-bg)] text-sm text-[var(--kora-text)]"
            />
            <input
              type="password"
              value={settings.pcServerAccessToken || ''}
              onChange={(e) => onUpdateSettings({ pcServerAccessToken: e.target.value })}
              placeholder="접속 토큰"
              className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-bg)] text-sm text-[var(--kora-text)]"
            />
          </section>
        )}

        {runtimeMode === 'cloud' && (
          <section className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-4 space-y-3">
            <div className="grid grid-cols-6 gap-2" data-testid="cloud-provider-grid">
              {CLOUD_API_PRESETS.map((preset, idx) => {
                const selected = settings.llmBaseUrl.trim() === preset.url;
                const hasSavedKey = Boolean(settings.providerApiKeys?.[preset.id]?.trim());
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      const curKeyId = resolveLlmProviderKey(settings.llmBaseUrl);
                      const nextMap = { ...(settings.providerApiKeys || {}) };
                      if (settings.llmAccessToken?.trim()) {
                        nextMap[curKeyId] = settings.llmAccessToken.trim();
                      }
                      const nextToken = nextMap[preset.id] || '';
                      onUpdateSettings({
                        llmBaseUrl: preset.url,
                        llmAccessToken: nextToken,
                        providerApiKeys: nextMap,
                      });
                    }}
                    className={`${
                      idx < 3 ? 'col-span-2' : 'col-span-3'
                    } min-h-[40px] px-2.5 rounded-xl text-[12.5px] font-semibold transition-colors whitespace-nowrap inline-flex items-center justify-center gap-1.5 ${
                      selected
                        ? 'bg-[var(--kora-accent)] text-white'
                        : 'bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)]'
                    }`}
                  >
                    <span>{preset.label}</span>
                    {hasSavedKey && (
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          selected ? 'bg-white' : 'bg-emerald-500'
                        }`}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
            <input
              type="url"
              value={settings.llmBaseUrl}
              onChange={(e) => {
                const nextUrl = e.target.value;
                const nextKeyId = resolveLlmProviderKey(nextUrl);
                const savedForNext = settings.providerApiKeys?.[nextKeyId];
                onUpdateSettings({
                  llmBaseUrl: nextUrl,
                  ...(savedForNext && !settings.llmAccessToken ? { llmAccessToken: savedForNext } : {}),
                });
              }}
              placeholder="API 기본 주소"
              className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-bg)] text-sm text-[var(--kora-text)]"
            />
            <div className="flex items-center gap-1.5">
              <input
                type={showCloudApiKey ? 'text' : 'password'}
                value={settings.llmAccessToken}
                onChange={(e) => {
                  const val = e.target.value;
                  const curKeyId = resolveLlmProviderKey(settings.llmBaseUrl);
                  onUpdateSettings({
                    llmAccessToken: val,
                    providerApiKeys: {
                      ...(settings.providerApiKeys || {}),
                      [curKeyId]: val,
                    },
                  });
                }}
                placeholder="API 키 (기기 간 안전 동기화)"
                autoComplete="off"
                spellCheck={false}
                className="kora-input min-w-0 flex-1 min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-bg)] text-sm text-[var(--kora-text)]"
              />
              <button
                type="button"
                data-testid="cloud-api-key-visibility-toggle"
                onClick={() => setShowCloudApiKey((v) => !v)}
                aria-label="API 키 표시 전환"
                className="min-h-[44px] min-w-[44px] shrink-0 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)] flex items-center justify-center transition-colors"
              >
                {showCloudApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <input
              type="text"
              value={settings.llmModelName}
              onChange={(e) => onUpdateSettings({ llmModelName: e.target.value })}
              placeholder="사용할 모델 이름"
              className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-bg)] text-sm text-[var(--kora-text)]"
            />
            {Object.values(settings.providerApiKeys || {}).some((v) => v?.trim()) && (
              <p className="text-[12px] text-[var(--kora-text-muted)]">
                저장된 API 키 {Object.values(settings.providerApiKeys || {}).filter((v) => v?.trim()).length}개 (마스킹 보관)
              </p>
            )}
          </section>
        )}

        {/* 6 Equip Slot Cards */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-semibold text-[var(--kora-text-muted)]">사용 중인 구성</h2>
            {onOpenModelHub && (
              <button
                type="button"
                onClick={() => onOpenModelHub({ tab: 'huggingface', mode: 'llm', hfFilter: 'gguf' })}
                className="min-h-[36px] px-3 rounded-xl bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-xs font-semibold inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>모델 추가</span>
              </button>
            )}
          </div>

          <div className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)] overflow-hidden">
            {slots.map((slot) => {
              const Icon = slot.icon;
              return (
                <div
                  key={slot.id}
                  className="px-3.5 py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-8 h-8 rounded-lg bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)] flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="text-[12px] font-medium text-[var(--kora-text-muted)]">
                          {slot.title}
                        </p>
                        {slot.badge && (
                          <span className="px-1.5 py-0.5 rounded-md bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-[12px] font-semibold">
                            {slot.badge}
                          </span>
                        )}
                      </div>
                      <p className="text-[13.5px] font-semibold text-[var(--kora-text)] truncate mt-0.5">
                        {slot.value}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPickerSlot(slot.id)}
                    aria-label={`${slot.title} 교체`}
                    className="min-h-[38px] px-3 rounded-lg border border-[var(--kora-border)] bg-[var(--kora-surface-2)] text-[var(--kora-text)] hover:border-[var(--kora-accent)] inline-flex items-center justify-center gap-1 text-xs font-medium whitespace-nowrap shrink-0"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    <span>변경</span>
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {toastMsg && (
          <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold shadow-lg">
            {toastMsg}
          </div>
        )}
        </div>
      </div>

      {/* Slot Swap Modal Sheet */}
      {pickerSlot && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setPickerSlot(null)}
        >
          <div
            className="w-full sm:max-w-lg max-h-[82dvh] rounded-t-3xl sm:rounded-3xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[var(--kora-border)] flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[var(--kora-text)]">
                {slots.find((s) => s.id === pickerSlot)?.title} 교체
              </h3>
              <button
                type="button"
                onClick={() => setPickerSlot(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[var(--kora-text-secondary)] hover:bg-[var(--kora-surface-2)]"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {/* LLM Picker */}
              {pickerSlot === 'llm' && (
                <>
                  {isPcLlmMode ? (
                    <>
                      {onOpenServerHub && (
                        <button
                          type="button"
                          onClick={() => {
                            setPickerSlot(null);
                            onOpenServerHub();
                          }}
                          className="w-full min-h-[48px] px-4 rounded-xl border border-dashed border-[var(--kora-accent)] text-[var(--kora-accent-text)] text-xs font-semibold flex items-center justify-center gap-1.5"
                        >
                          <Server className="w-4 h-4" />
                          <span>PC 서버 모델 관리 열기</span>
                        </button>
                      )}
                      {pcModelsLoading ? (
                        <SkeletonRowList rows={4} className="py-2" />
                      ) : pcModelsError ? (
                        <p className="py-6 text-center text-xs text-rose-500">
                          {pcModelsError}
                        </p>
                      ) : pcLlmModels.length === 0 ? (
                        <p className="py-6 text-center text-xs text-[var(--kora-text-muted)]">
                          PC 서버에 등록된 언어 모델이 없습니다.
                        </p>
                      ) : (
                        pcLlmModels.map((m) => {
                          const active = settings.pcServerLlmModelId === m.id;
                          const sizeGb =
                            typeof m.sizeBytes === 'number' && m.sizeBytes > 0
                              ? `${(m.sizeBytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
                              : '';
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => handleEquipPcLlm(m)}
                              className={`w-full min-h-[54px] px-4 py-3 rounded-xl border flex items-center justify-between gap-3 text-left ${
                                active
                                  ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]'
                                  : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)]'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-semibold text-[var(--kora-text)] min-w-0">
                                  <MarqueeText text={m.displayName || m.filename} />
                                </p>
                                <p className="text-[12px] text-[var(--kora-text-muted)] truncate tabular-nums">
                                  {isDesktop ? '이 PC' : 'PC 서버'}{sizeGb ? ` · ${sizeGb}` : ''}
                                </p>
                              </div>
                              {active && <Check className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />}
                            </button>
                          );
                        })
                      )}
                    </>
                  ) : (
                    <>
                      {!isDesktop && (
                        <button
                          type="button"
                          data-testid="equip-llm-aicore"
                          onClick={handleEquipAiCore}
                          className={`w-full min-h-[54px] px-4 py-3 rounded-xl border flex items-center justify-between gap-3 text-left ${
                            runtimeMode === 'device' && settings.activeLlmRuntime === 'aicore'
                              ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]'
                              : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-[var(--kora-text)] truncate">
                              기기 기본 AI
                            </p>
                            <p className="text-[12px] text-[var(--kora-text-muted)] truncate">
                              AI Core · 기기에서 바로 사용
                            </p>
                          </div>
                          {runtimeMode === 'device' && settings.activeLlmRuntime === 'aicore' && (
                            <Check className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                          )}
                        </button>
                      )}
                      {onOpenModelHub && (
                        <button
                          type="button"
                          onClick={() => {
                            setPickerSlot(null);
                            onOpenModelHub({ tab: 'huggingface', mode: 'llm', hfFilter: 'gguf' });
                          }}
                          className="w-full min-h-[48px] px-4 rounded-xl border border-dashed border-[var(--kora-accent)] text-[var(--kora-accent-text)] text-xs font-semibold flex items-center justify-center gap-1.5"
                        >
                          <Plus className="w-4 h-4" />
                          <span>새 언어 모델 추가</span>
                        </button>
                      )}
                      {localLlmModels.length === 0 ? (
                        <p className="py-6 text-center text-xs text-[var(--kora-text-muted)]">
                          기기에 등록된 로컬 언어 모델이 없습니다.
                        </p>
                      ) : (
                        localLlmModels.map((m) => {
                          const active =
                            runtimeMode === 'device' &&
                            settings.activeLlmRuntime !== 'aicore' &&
                            settings.activeLocalModelId === m.id;
                          const badge =
                            m.format === 'LITERT' || /\.(litertlm|task)$/i.test(m.fileName)
                              ? 'LiteRT'
                              : 'GGUF';
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => handleEquipLocalLlm(m)}
                              className={`w-full min-h-[54px] px-4 py-3 rounded-xl border flex items-center justify-between gap-3 text-left ${
                                active
                                  ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]'
                                  : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)]'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-semibold text-[var(--kora-text)] truncate">
                                  {m.name || m.fileName}
                                </p>
                                <p className="text-[12px] text-[var(--kora-text-muted)] truncate">
                                  {badge} · 직접 참조
                                </p>
                              </div>
                              {active && <Check className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />}
                            </button>
                          );
                        })
                      )}
                    </>
                  )}
                </>
              )}

              {/* Preset Picker */}
              {pickerSlot === 'preset' && (
                <>
                  {onOpenPresets && (
                    <button
                      type="button"
                      onClick={() => {
                        setPickerSlot(null);
                        onOpenPresets();
                      }}
                      className="w-full min-h-[48px] px-4 rounded-xl border border-dashed border-[var(--kora-accent)] text-[var(--kora-accent-text)] text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" />
                      <span>프롬프트 프리셋 관리 열기</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onSelectPreset?.('');
                      setPickerSlot(null);
                    }}
                    className={`w-full min-h-[50px] px-4 rounded-xl border flex items-center justify-between text-left ${
                      !activePresetId
                        ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]'
                        : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)]'
                    }`}
                  >
                    <span className="text-sm font-semibold text-[var(--kora-text)]">기본 프롬프트</span>
                    {!activePresetId && <Check className="w-4 h-4 text-[var(--kora-accent-text)]" />}
                  </button>
                  {presets.map((p) => {
                    const active = p.id === activePresetId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          onSelectPreset?.(p.id);
                          setPickerSlot(null);
                        }}
                        className={`w-full min-h-[52px] px-4 py-2.5 rounded-xl border flex items-center justify-between gap-2 text-left ${
                          active
                            ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]'
                            : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-[var(--kora-text)] truncate">
                            {p.name}
                          </p>
                          {p.description && (
                            <p className="text-xs text-[var(--kora-text-muted)] truncate">
                              {p.description}
                            </p>
                          )}
                        </div>
                        {active && <Check className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />}
                      </button>
                    );
                  })}
                </>
              )}

              {/* Vision Model Picker */}
              {pickerSlot === 'vision' && (
                <>
                  {onOpenModelHub && (
                    <button
                      type="button"
                      onClick={() => {
                        setPickerSlot(null);
                        onOpenModelHub({ tab: 'huggingface', mode: 'llm', hfFilter: 'gguf' });
                      }}
                      className="w-full min-h-[48px] px-4 rounded-xl border border-dashed border-[var(--kora-accent)] text-[var(--kora-accent-text)] text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" />
                      <span>비전 모델 추가</span>
                    </button>
                  )}
                  {[
                    { id: '', label: '자동 감지' },
                    { id: 'off', label: '사용 안 함' },
                  ].map((opt) => {
                    const active = (settings.llamaMmprojModelId || '') === opt.id;
                    return (
                      <button
                        key={opt.id || 'auto'}
                        type="button"
                        onClick={() => {
                          onUpdateSettings({ llamaMmprojModelId: opt.id });
                          setPickerSlot(null);
                        }}
                        className={`w-full min-h-[48px] px-4 rounded-xl border flex items-center justify-between text-left ${
                          active
                            ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]'
                            : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)]'
                        }`}
                      >
                        <span className="text-sm font-semibold text-[var(--kora-text)]">{opt.label}</span>
                        {active && <Check className="w-4 h-4 text-[var(--kora-accent-text)]" />}
                      </button>
                    );
                  })}
                  {mmprojModels.map((m) => {
                    const active = settings.llamaMmprojModelId === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          onUpdateSettings({ llamaMmprojModelId: m.id });
                          setPickerSlot(null);
                        }}
                        className={`w-full min-h-[50px] px-4 rounded-xl border flex items-center justify-between gap-2 text-left ${
                          active
                            ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]'
                            : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)]'
                        }`}
                      >
                        <span className="text-sm font-semibold text-[var(--kora-text)] truncate">
                          {m.name || m.fileName}
                        </span>
                        {active && <Check className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />}
                      </button>
                    );
                  })}
                </>
              )}

              {/* Image Model Picker */}
              {pickerSlot === 'image' && (
                <>
                  {onOpenModelHub && (
                    <button
                      type="button"
                      onClick={() => {
                        setPickerSlot(null);
                        onOpenModelHub({ tab: 'civitai', mode: 'image' });
                      }}
                      className="w-full min-h-[48px] px-4 rounded-xl border border-dashed border-[var(--kora-accent)] text-[var(--kora-accent-text)] text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" />
                      <span>이미지 모델 추가</span>
                    </button>
                  )}
                  {sdModels.length > 0 && (
                    <div className="space-y-2">
                      <p className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
                        보유 로컬 이미지 모델
                      </p>
                      {sdModels.map((m) => {
                        const active =
                          !settings.pcServerImageActive &&
                          settings.imageBackend === 'sd' &&
                          sdStudio.selectedModelId === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              onUpdateSettings({
                                pcServerImageActive: false,
                                imageBackend: 'sd',
                                sdStudio: { ...sdStudio, selectedModelId: m.id },
                              });
                              setPickerSlot(null);
                            }}
                            className={`w-full min-h-[50px] px-4 rounded-xl border flex items-center justify-between gap-2 text-left ${
                              active
                                ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]'
                                : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)]'
                            }`}
                          >
                            <span className="text-sm font-semibold text-[var(--kora-text)] truncate">
                              {m.name}
                            </span>
                            {active && <Check className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="space-y-2 pt-2">
                    <p className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
                      이미지 생성 방식
                    </p>
                    {IMAGE_BACKEND_OPTIONS.map((opt) => {
                      const active = !settings.pcServerImageActive && settings.imageBackend === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            onUpdateSettings({
                              pcServerImageActive: false,
                              imageBackend: opt.id,
                            });
                            setPickerSlot(null);
                          }}
                          className={`w-full min-h-[48px] px-4 rounded-xl border flex items-center justify-between text-left ${
                            active
                              ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]'
                              : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)]'
                          }`}
                        >
                          <span className="text-sm font-semibold text-[var(--kora-text)]">{opt.label}</span>
                          {active && <Check className="w-4 h-4 text-[var(--kora-accent-text)]" />}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {/* Persona Picker */}
              {pickerSlot === 'persona' && (
                <>
                  {onOpenProfile && (
                    <button
                      type="button"
                      onClick={() => {
                        setPickerSlot(null);
                        onOpenProfile();
                      }}
                      className="w-full min-h-[48px] px-4 rounded-xl border border-dashed border-[var(--kora-accent)] text-[var(--kora-accent-text)] text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" />
                      <span>페르소나 새로 만들기</span>
                    </button>
                  )}
                  {personas.map((p) => {
                    const active = p.id === activePersona?.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          onSelectPersona(p.id);
                          onUpdateSettings({ userPersonaName: p.name });
                          setPickerSlot(null);
                        }}
                        className={`w-full min-h-[52px] px-4 py-2.5 rounded-xl border flex items-center justify-between gap-2 text-left ${
                          active
                            ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]'
                            : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-[var(--kora-text)] truncate">
                            {p.name}
                          </p>
                          {p.memo && (
                            <p className="text-xs text-[var(--kora-text-muted)] truncate">{p.memo}</p>
                          )}
                        </div>
                        {active && <Check className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />}
                      </button>
                    );
                  })}
                </>
              )}

              {/* Saved Engine Combos */}
              {pickerSlot === 'combo' && (
                <>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={comboNameDraft}
                      onChange={(e) => setComboNameDraft(e.target.value)}
                      placeholder="현재 모델·비전·프롬프트 조합 이름"
                      className="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-bg)] text-sm text-[var(--kora-text)]"
                    />
                    <button
                      type="button"
                      onClick={handleSaveCombo}
                      className="min-h-[44px] px-4 rounded-xl bg-[var(--kora-accent)] text-white text-xs font-semibold shrink-0"
                    >
                      저장
                    </button>
                  </div>
                  {savedCombos.length === 0 ? (
                    <p className="py-6 text-center text-xs text-[var(--kora-text-muted)]">
                      자주 쓰는 모델·비전·프롬프트 조합을 저장해 원탭으로 전환할 수 있습니다.
                    </p>
                  ) : (
                    savedCombos.map((combo) => (
                      <div
                        key={combo.id}
                        className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] px-4 py-3 flex items-center justify-between gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => handleApplyCombo(combo)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="text-sm font-semibold text-[var(--kora-text)] truncate">
                            {combo.name}
                          </p>
                          <p className="text-xs text-[var(--kora-text-muted)] truncate">
                            {combo.runtimeMode === 'pc'
                              ? 'PC 서버 연동'
                              : combo.runtimeMode === 'cloud'
                                ? '클라우드 API'
                                : '이 기기 단독'}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCombo(combo.id)}
                          aria-label={`${combo.name} 삭제`}
                          className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-rose-500 hover:bg-rose-500/10"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
