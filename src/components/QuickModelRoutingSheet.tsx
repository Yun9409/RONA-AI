import React, { useEffect, useMemo, useState } from 'react';
import {
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Database,
  Globe,
  Image as ImageIcon,
  RefreshCw,
  Server,
  Sliders,
  Smartphone,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import {
  DEFAULT_AUXILIARY_MODEL_ROUTING,
  DEFAULT_EMBEDDING_ROUTING,
  DEFAULT_KOREAN_VOICE_ROUTING,
} from '../data/defaults';
import type {
  AuxiliaryEngineChoice,
  EmbeddingProviderChoice,
  EngineSettings,
  LocalModel,
  LtmSettings,
  SpeechQuoteFilterChoice,
  SttProviderChoice,
  TtsProviderChoice,
} from '../types/studio';
import type { RonaServerModelsCatalog } from '../sdk/ronaSdkTypes';
import { reconcileActiveAgentsForExternalApiSelection } from '../utils/agentHubStore';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { isDesktopApp } from '../utils/desktopEnv';
import { saveMobileNodeConfig } from '../utils/mobileNodeClient';
import {
  fetchPcServerModels,
  hasPcServerConfigured,
  isPcServerImage,
  isPcServerLlm,
} from '../utils/pcServerClient';
import { isExternalCloudApiLlm } from '../utils/pcServerRouting';
import {
  buildKoreanOptimalVoicePatch,
  buildMobileOnlySettingsPatch,
  buildPcAllInOneSettingsPatch,
  buildPcHybridSettingsPatch,
  buildUnifiedAuxRoutingPatch,
  isLiteRtLocalModel,
} from '../utils/quickModelRouting';
import { resolveSdStudioSettings } from '../utils/sdStudioHelpers';

export {
  buildKoreanOptimalVoicePatch,
  buildMobileOnlySettingsPatch,
  buildPcAllInOneSettingsPatch,
  buildPcHybridSettingsPatch,
  buildUnifiedAuxRoutingPatch,
};

export interface QuickModelRoutingSheetProps {
  open: boolean;
  onClose: () => void;
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  models: LocalModel[];
  ltmSettings: LtmSettings;
  onUpdateLtmSettings: (updater: (prev: LtmSettings) => LtmSettings) => void;
  onOpenServerHub?: () => void;
  onOpenSettings?: () => void;
}

type MainEngineSelectValue =
  | 'pc_server'
  | 'llama_native'
  | 'litert_native'
  | 'aicore'
  | 'external_api';

type ImageEngineSelectValue = 'pc_server_sd' | 'ondevice_sd' | 'external_image_api';

export const QuickModelRoutingSheet: React.FC<QuickModelRoutingSheetProps> = ({
  open,
  onClose,
  settings,
  onUpdateSettings,
  models,
  ltmSettings,
  onUpdateLtmSettings,
  onOpenServerHub,
  onOpenSettings,
}) => {
  useOverlayBackHandler(open, onClose);

  const [serverModels, setServerModels] = useState<RonaServerModelsCatalog['models']>([]);
  const [loadingServerModels, setLoadingServerModels] = useState(false);
  const [auxDetailOpen, setAuxDetailOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const pcConfigured = hasPcServerConfigured(settings);
  const externalApiActive = isExternalCloudApiLlm(settings);
  const serverLlmActive = isPcServerLlm(settings);
  const serverImageActive = isPcServerImage(settings);

  const loadServerCatalog = async () => {
    if (!settings.pcServerBaseUrl?.trim() || settings.pcServerEnabled === false) return;
    setLoadingServerModels(true);
    try {
      const cat = await fetchPcServerModels(settings, false);
      setServerModels(Array.isArray(cat?.models) ? cat.models : []);
    } catch {
      /* 서버 오프라인 시 기존 캐시 유지 */
    } finally {
      setLoadingServerModels(false);
    }
  };

  useEffect(() => {
    if (!open) {
      setNotice(null);
      return;
    }
    if (pcConfigured && !externalApiActive) {
      void loadServerCatalog();
    }
  }, [open, pcConfigured, externalApiActive, settings.pcServerBaseUrl]);

  const localLlms = useMemo(
    () =>
      (models || []).filter(
        (m) =>
          m &&
          m.category === 'llm' &&
          Boolean(m.filePath?.trim()) &&
          !/mmproj/i.test(m.fileName || '')
      ),
    [models]
  );
  const ggufLlms = useMemo(() => localLlms.filter((m) => !isLiteRtLocalModel(m)), [localLlms]);
  const liteRtLlms = useMemo(() => localLlms.filter((m) => isLiteRtLocalModel(m)), [localLlms]);

  const serverLlmList = useMemo(
    () => serverModels.filter((m) => m.category === 'llm'),
    [serverModels]
  );
  const serverSdList = useMemo(
    () =>
      serverModels.filter(
        (m) => m.category === 'checkpoints' || m.category === 'diffusion_models'
      ),
    [serverModels]
  );

  const sdStudio = useMemo(() => resolveSdStudioSettings(settings.sdStudio), [settings.sdStudio]);
  const onDeviceSdModels = useMemo(() => sdStudio.models || [], [sdStudio.models]);

  const currentMainEngine: MainEngineSelectValue = serverLlmActive
    ? 'pc_server'
    : settings.activeLlmRuntime === 'llama_native'
      ? 'llama_native'
      : settings.activeLlmRuntime === 'litert_native'
        ? 'litert_native'
        : settings.activeLlmRuntime === 'aicore'
          ? 'aicore'
          : 'external_api';

  const currentImageEngine: ImageEngineSelectValue = serverImageActive
    ? 'pc_server_sd'
    : settings.imageBackend === 'sd'
      ? 'ondevice_sd'
      : 'external_image_api';

  const routing = settings.auxiliaryModelRouting ?? DEFAULT_AUXILIARY_MODEL_ROUTING;
  const unifiedAuxEngine: AuxiliaryEngineChoice =
    routing.ltm.engine === routing.scenePrompt.engine &&
    routing.ltm.engine === routing.utility.engine
      ? routing.ltm.engine
      : routing.ltm.engine;

  const isPcAllInOneActive =
    serverLlmActive &&
    settings.mlKitGenAi?.enabled === false &&
    routing.ltm.engine === 'main' &&
    routing.scenePrompt.engine === 'main' &&
    routing.utility.engine === 'main';

  const isPcHybridActive =
    serverLlmActive &&
    settings.mlKitGenAi?.enabled !== false &&
    routing.ltm.engine === 'aicore';

  const isOnDeviceLlmRuntime =
    settings.activeLlmRuntime === 'llama_native' ||
    settings.activeLlmRuntime === 'litert_native' ||
    settings.activeLlmRuntime === 'aicore';
  const isMobileOnlyActive = isOnDeviceLlmRuntime && !serverLlmActive && !serverImageActive;

  const flashNotice = (msg: string) => {
    setNotice(msg);
  };

  const handleApplyPcAllInOne = () => {
    const res = buildPcAllInOneSettingsPatch(settings);
    if (res.needsServerSetup) {
      onClose();
      onOpenServerHub?.();
      return;
    }
    onUpdateSettings(res.patch);
    reconcileActiveAgentsForExternalApiSelection();
    const merged: EngineSettings = { ...settings, ...res.patch };
    if (isDesktopApp() || hasPcServerConfigured(merged)) {
      void saveMobileNodeConfig(merged, {
        auxiliary: { mode: 'same_as_main' },
      }).catch(() => undefined);
    }
    void loadServerCatalog();
    flashNotice('PC 메인 올인원 구성을 적용했습니다 · 보조모델 OFF · 자율 검색 ON');
  };

  const handleApplyPcHybrid = () => {
    const res = buildPcHybridSettingsPatch(settings);
    if (res.needsServerSetup) {
      onClose();
      onOpenServerHub?.();
      return;
    }
    onUpdateSettings(res.patch);
    const merged: EngineSettings = { ...settings, ...res.patch };
    if (isDesktopApp() || hasPcServerConfigured(merged)) {
      void saveMobileNodeConfig(merged, {
        auxiliary: { mode: 'mobile_node' },
      }).catch(() => undefined);
    }
    void loadServerCatalog();
    flashNotice('PC 메인 + 모바일 보조 분담 구성을 적용했습니다.');
  };

  const handleApplyMobileOnly = () => {
    const patch = buildMobileOnlySettingsPatch(settings, models);
    onUpdateSettings(patch);
    flashNotice('모바일 단독 온디바이스 구성으로 전환했습니다.');
  };

  const voiceRouting = settings.voiceRouting ?? DEFAULT_KOREAN_VOICE_ROUTING;
  const embeddingRouting = settings.embeddingRouting ?? DEFAULT_EMBEDDING_ROUTING;

  const handleApplyKoreanOptimalVoice = () => {
    const patch = buildKoreanOptimalVoicePatch(settings);
    onUpdateSettings(patch);
    const usePc = pcConfigured && !externalApiActive;
    flashNotice(
      usePc
        ? 'PC 한국어 음성 최적 구성을 적용했습니다 · Qwen3-TTS 1.7B · Qwen3-ASR'
        : '모바일 한국어 음성 최적 구성을 적용했습니다 · Zipformer 한국어 · Qwen3-TTS'
    );
  };

  const handleMainEngineChange = (next: MainEngineSelectValue) => {
    if (next === 'pc_server') {
      if (!settings.pcServerBaseUrl?.trim()) {
        onClose();
        onOpenServerHub?.();
        return;
      }
      onUpdateSettings({
        pcServerEnabled: true,
        pcServerLlmActive: true,
        activeLlmRuntime: 'api',
        desktopLlmTarget: 'pc_cuda',
      });
      void loadServerCatalog();
      return;
    }
    if (next === 'llama_native') {
      const picked =
        ggufLlms.find((m) => m.id === settings.activeLocalModelId) || ggufLlms[0];
      onUpdateSettings({
        pcServerLlmActive: false,
        activeLlmRuntime: 'llama_native',
        ...(picked ? { activeLocalModelId: picked.id } : {}),
      });
      return;
    }
    if (next === 'litert_native') {
      const picked =
        liteRtLlms.find((m) => m.id === settings.activeLocalModelId) || liteRtLlms[0];
      onUpdateSettings({
        pcServerLlmActive: false,
        activeLlmRuntime: 'litert_native',
        ...(picked ? { activeLocalModelId: picked.id } : {}),
      });
      return;
    }
    if (next === 'aicore') {
      onUpdateSettings({
        pcServerLlmActive: false,
        activeLlmRuntime: 'aicore',
      });
      return;
    }
    onUpdateSettings({
      pcServerLlmActive: false,
      activeLlmRuntime: 'api',
      desktopLlmTarget: 'cloud_api',
    });
  };

  const handleImageEngineChange = (next: ImageEngineSelectValue) => {
    if (next === 'pc_server_sd') {
      if (!settings.pcServerBaseUrl?.trim()) {
        onClose();
        onOpenServerHub?.();
        return;
      }
      onUpdateSettings({
        pcServerEnabled: true,
        pcServerImageActive: true,
        imageBackend: 'custom_api',
      });
      void loadServerCatalog();
      return;
    }
    if (next === 'ondevice_sd') {
      onUpdateSettings({
        pcServerImageActive: false,
        imageBackend: 'sd',
      });
      return;
    }
    const nextExternalBackend =
      settings.imageBackend !== 'sd' && !serverImageActive
        ? settings.imageBackend
        : settings.openRouterImageModel
          ? 'openrouter'
          : 'custom_api';
    onUpdateSettings({
      pcServerImageActive: false,
      imageBackend: nextExternalBackend,
    });
  };

  const handleUnifiedAuxChange = (engine: AuxiliaryEngineChoice) => {
    const localModelId =
      engine === 'local_model'
        ? routing.ltm.localModelId || localLlms[0]?.id || ''
        : undefined;
    const patch = buildUnifiedAuxRoutingPatch(settings, engine, localModelId);
    onUpdateSettings(patch);
    if (isDesktopApp() && hasPcServerConfigured(settings) && !externalApiActive) {
      void saveMobileNodeConfig(settings, {
        auxiliary: { mode: patch.desktopAuxTarget || 'same_as_main' },
      }).catch(() => undefined);
    }
  };

  const handleSlotAuxChange = (
    slotKey: 'ltm' | 'scenePrompt' | 'utility',
    engine: AuxiliaryEngineChoice
  ) => {
    const prevSlot = routing[slotKey];
    const nextSlot =
      engine === 'local_model'
        ? { engine, localModelId: prevSlot.localModelId || localLlms[0]?.id || '' }
        : { engine };
    onUpdateSettings({
      auxiliaryModelRouting: {
        ...routing,
        [slotKey]: nextSlot,
      },
    });
  };

  if (!open) return null;

  const externalModelChoices = Array.from(
    new Set([settings.llmModelName, ...(settings.llmFetchedModels || [])].filter(Boolean))
  );

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="kora-sheet w-full sm:max-w-xl max-h-[88dvh] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden pb-[max(1rem,var(--safe-bottom))]"
      >
        {/* Header */}
        <div className="px-5 py-4 flex items-center justify-between gap-2 shrink-0 border-b border-[var(--kora-border)]">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#E3E3E3] flex items-center gap-2 truncate">
              <Sliders className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
              <span className="truncate">모델 · 기능 빠른 전환</span>
            </h2>
            <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6] mt-0.5 truncate">
              대화 · 보조 작업 · 이미지 · 자율 검색을 한 화면에서 즉시 전환
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {pcConfigured && (
              <button
                type="button"
                disabled={loadingServerModels}
                onClick={() => void loadServerCatalog()}
                className="kora-press min-h-[40px] min-w-[40px] rounded-full flex items-center justify-center text-slate-500 dark:text-[#C4C7C5] hover:bg-black/5 dark:hover:bg-white/[0.06]"
                aria-label="PC 서버 모델 새로고침"
                title="PC 서버 모델 새로고침"
              >
                <RefreshCw className={`w-4 h-4 ${loadingServerModels ? 'animate-spin' : ''}`} />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="kora-press min-h-[40px] min-w-[40px] -mr-1.5 rounded-full flex items-center justify-center text-slate-500 dark:text-[#C4C7C5] hover:bg-black/5 dark:hover:bg-white/[0.06]"
              aria-label="닫기"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden px-4 sm:px-5 py-4 space-y-5">
          {notice && (
            <div className="rounded-2xl bg-emerald-500/12 border border-emerald-500/25 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span className="min-w-0 break-words">{notice}</span>
            </div>
          )}

          {/* Section 1: 원탭 일괄 전환 프리셋 */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-[#C4C7C5]">
                원탭 일괄 전환 프리셋
              </h3>
              {!settings.pcServerBaseUrl?.trim() && onOpenServerHub && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenServerHub();
                  }}
                  className="text-[12px] font-semibold text-[var(--kora-accent-text)] hover:underline whitespace-nowrap"
                >
                  PC 서버 연결하기
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                data-testid="quick-preset-pc-all-in-one"
                onClick={handleApplyPcAllInOne}
                className={`kora-press min-h-[54px] px-3 py-2.5 rounded-2xl border text-left transition-colors flex flex-col justify-center gap-0.5 min-w-0 ${
                  isPcAllInOneActive
                    ? 'border-sky-500/60 bg-sky-500/12 text-sky-700 dark:text-sky-300'
                    : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)] hover:bg-[var(--kora-surface-2)] text-slate-800 dark:text-[#E3E3E3]'
                }`}
              >
                <span className="text-xs font-semibold flex items-center gap-1.5 truncate">
                  <Server className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span className="truncate">PC 메인 올인원</span>
                </span>
                <span className="text-[12px] text-slate-500 dark:text-[#9AA0A6] truncate">
                  보조 OFF · 메인 일괄 · 자율 검색
                </span>
              </button>

              <button
                type="button"
                data-testid="quick-preset-pc-hybrid"
                onClick={handleApplyPcHybrid}
                className={`kora-press min-h-[54px] px-3 py-2.5 rounded-2xl border text-left transition-colors flex flex-col justify-center gap-0.5 min-w-0 ${
                  isPcHybridActive
                    ? 'border-violet-500/60 bg-violet-500/12 text-violet-700 dark:text-violet-300'
                    : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)] hover:bg-[var(--kora-surface-2)] text-slate-800 dark:text-[#E3E3E3]'
                }`}
              >
                <span className="text-xs font-semibold flex items-center gap-1.5 truncate">
                  <Sparkles className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                  <span className="truncate">PC 메인 + 모바일 보조</span>
                </span>
                <span className="text-[12px] text-slate-500 dark:text-[#9AA0A6] truncate">
                  PC 대화 · Gemini Nano 분담
                </span>
              </button>

              <button
                type="button"
                data-testid="quick-preset-mobile-only"
                onClick={handleApplyMobileOnly}
                className={`kora-press min-h-[54px] px-3 py-2.5 rounded-2xl border text-left transition-colors flex flex-col justify-center gap-0.5 min-w-0 ${
                  isMobileOnlyActive
                    ? 'border-emerald-500/60 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)] hover:bg-[var(--kora-surface-2)] text-slate-800 dark:text-[#E3E3E3]'
                }`}
              >
                <span className="text-xs font-semibold flex items-center gap-1.5 truncate">
                  <Smartphone className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span className="truncate">모바일 단독</span>
                </span>
                <span className="text-[12px] text-slate-500 dark:text-[#9AA0A6] truncate">
                  온디바이스 LLM · 온디바이스 SD
                </span>
              </button>
            </div>
          </section>

          {/* Section 2: 기능별 모델 즉시 선택 */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-[#C4C7C5] px-0.5">
              기능별 모델 즉시 선택
            </h3>

            {/* 2-1. 대화 메인 엔진 */}
            <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-[#E3E3E3]">
                <Cpu className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                <span>대화 메인 엔진</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  aria-label="대화 메인 엔진 선택"
                  value={currentMainEngine}
                  onChange={(e) => handleMainEngineChange(e.target.value as MainEngineSelectValue)}
                  className="kora-input min-h-[40px] w-full px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
                >
                  <option value="pc_server">PC 서버</option>
                  <option value="llama_native">온디바이스 GGUF</option>
                  <option value="litert_native">온디바이스 LiteRT</option>
                  <option value="aicore">Gemini Nano</option>
                  <option value="external_api">외부 API</option>
                </select>

                {currentMainEngine === 'pc_server' && (
                  <select
                    aria-label="PC 서버 LLM 모델 선택"
                    value={settings.pcServerLlmModelId || ''}
                    onChange={(e) => {
                      const picked = serverLlmList.find((m) => m.id === e.target.value);
                      onUpdateSettings({
                        pcServerEnabled: true,
                        pcServerLlmActive: true,
                        activeLlmRuntime: 'api',
                        pcServerLlmModelId: e.target.value,
                        pcServerLlmModelLabel: picked?.displayName || e.target.value,
                      });
                    }}
                    className="kora-input min-h-[40px] w-full px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
                  >
                    <option value="">
                      {serverLlmList.length > 0 ? '서버 기본 LLM' : '서버 LLM 목록 불러오기'}
                    </option>
                    {serverLlmList.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName || m.id}
                      </option>
                    ))}
                  </select>
                )}

                {currentMainEngine === 'llama_native' && (
                  <select
                    aria-label="온디바이스 GGUF 모델 선택"
                    value={settings.activeLocalModelId || ''}
                    onChange={(e) =>
                      onUpdateSettings({
                        pcServerLlmActive: false,
                        activeLlmRuntime: 'llama_native',
                        activeLocalModelId: e.target.value,
                      })
                    }
                    className="kora-input min-h-[40px] w-full px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
                  >
                    {ggufLlms.length === 0 ? (
                      <option value="">등록된 GGUF 모델 없음</option>
                    ) : (
                      ggufLlms.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name || m.fileName}
                        </option>
                      ))
                    )}
                  </select>
                )}

                {currentMainEngine === 'litert_native' && (
                  <select
                    aria-label="온디바이스 LiteRT 모델 선택"
                    value={settings.activeLocalModelId || ''}
                    onChange={(e) =>
                      onUpdateSettings({
                        pcServerLlmActive: false,
                        activeLlmRuntime: 'litert_native',
                        activeLocalModelId: e.target.value,
                      })
                    }
                    className="kora-input min-h-[40px] w-full px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
                  >
                    {liteRtLlms.length === 0 ? (
                      <option value="">등록된 LiteRT 모델 없음</option>
                    ) : (
                      liteRtLlms.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name || m.fileName}
                        </option>
                      ))
                    )}
                  </select>
                )}

                {currentMainEngine === 'aicore' && (
                  <div className="min-h-[40px] px-3 rounded-xl bg-[var(--kora-surface-2)] text-xs text-slate-600 dark:text-[#C4C7C5] flex items-center truncate">
                    Gemini Nano · 기기 기본 모델
                  </div>
                )}

                {currentMainEngine === 'external_api' && (
                  <select
                    aria-label="외부 API 모델 선택"
                    value={settings.llmModelName || ''}
                    onChange={(e) =>
                      onUpdateSettings({
                        pcServerLlmActive: false,
                        activeLlmRuntime: 'api',
                        desktopLlmTarget: 'cloud_api',
                        llmModelName: e.target.value,
                      })
                    }
                    className="kora-input min-h-[40px] w-full px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
                  >
                    {externalModelChoices.length === 0 ? (
                      <option value="">외부 API 모델 미설정</option>
                    ) : (
                      externalModelChoices.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))
                    )}
                  </select>
                )}
              </div>
            </div>

            {/* 2-2. 장기기억 · 번역 · 프롬프트 통합 보조 라우팅 */}
            <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 min-w-0">
                  <Brain className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span className="truncate">장기기억 · 번역 · 프롬프트</span>
                </span>
                <button
                  type="button"
                  onClick={() => setAuxDetailOpen((v) => !v)}
                  className="min-h-[32px] px-2 rounded-lg text-[12px] font-medium text-slate-500 dark:text-[#9AA0A6] hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <span>기능별 세부 설정</span>
                  {auxDetailOpen ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  aria-label="보조 작업 통합 엔진 선택"
                  value={unifiedAuxEngine}
                  onChange={(e) => handleUnifiedAuxChange(e.target.value as AuxiliaryEngineChoice)}
                  className="kora-input min-h-[40px] w-full px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
                >
                  <option value="main">메인 모델 일괄 처리</option>
                  <option value="aicore">Gemini Nano 보조</option>
                  <option value="local_model">지정 로컬 모델</option>
                  <option value="api">원격 API</option>
                </select>

                {unifiedAuxEngine === 'local_model' ? (
                  <select
                    aria-label="보조 작업 지정 로컬 모델"
                    value={routing.ltm.localModelId || ''}
                    onChange={(e) =>
                      onUpdateSettings(
                        buildUnifiedAuxRoutingPatch(settings, 'local_model', e.target.value)
                      )
                    }
                    className="kora-input min-h-[40px] w-full px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
                  >
                    {localLlms.length === 0 ? (
                      <option value="">등록된 로컬 모델 없음</option>
                    ) : (
                      localLlms.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name || m.fileName}
                        </option>
                      ))
                    )}
                  </select>
                ) : (
                  <div className="min-h-[40px] px-3 rounded-xl bg-[var(--kora-surface-2)] text-[12px] text-slate-600 dark:text-[#C4C7C5] flex items-center truncate">
                    {unifiedAuxEngine === 'main'
                      ? '장기기억 · 장면 · 번역을 메인 모델이 통합 처리'
                      : unifiedAuxEngine === 'aicore'
                        ? '모바일 AI Core 경량 모델로 분담 처리'
                        : '설정된 외부 원격 API로 보조 작업 처리'}
                  </div>
                )}
              </div>

              {auxDetailOpen && (
                <div className="pt-2 border-t border-[var(--kora-border)] grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      { key: 'ltm', label: '장기기억 요약' },
                      { key: 'scenePrompt', label: '장면 프롬프트' },
                      { key: 'utility', label: '번역 · 유틸리티' },
                    ] as const
                  ).map((slot) => (
                    <label key={slot.key} className="space-y-1 block min-w-0">
                      <span className="text-[12px] font-medium text-slate-500 dark:text-[#9AA0A6] block truncate">
                        {slot.label}
                      </span>
                      <select
                        value={routing[slot.key].engine}
                        onChange={(e) =>
                          handleSlotAuxChange(slot.key, e.target.value as AuxiliaryEngineChoice)
                        }
                        className="kora-input min-h-[38px] w-full px-2.5 rounded-xl text-xs text-slate-900 dark:text-[#E3E3E3]"
                      >
                        <option value="main">메인 모델</option>
                        <option value="aicore">Gemini Nano</option>
                        <option value="local_model">지정 로컬</option>
                        <option value="api">원격 API</option>
                      </select>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* 2-3. 이미지 생성 */}
            <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-[#E3E3E3]">
                <ImageIcon className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>이미지 생성</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  aria-label="이미지 생성 엔진 선택"
                  value={currentImageEngine}
                  onChange={(e) =>
                    handleImageEngineChange(e.target.value as ImageEngineSelectValue)
                  }
                  className="kora-input min-h-[40px] w-full px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
                >
                  <option value="pc_server_sd">PC 서버 SD</option>
                  <option value="ondevice_sd">온디바이스 SD</option>
                  <option value="external_image_api">외부 이미지 API</option>
                </select>

                {currentImageEngine === 'pc_server_sd' && (
                  <select
                    aria-label="PC 서버 SD 모델 선택"
                    value={settings.pcServerSdModelId || ''}
                    onChange={(e) => {
                      const picked = serverSdList.find((m) => m.id === e.target.value);
                      onUpdateSettings({
                        pcServerEnabled: true,
                        pcServerImageActive: true,
                        imageBackend: 'custom_api',
                        pcServerSdModelId: e.target.value,
                        pcServerSdModelLabel: picked?.displayName || e.target.value,
                      });
                    }}
                    className="kora-input min-h-[40px] w-full px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
                  >
                    <option value="">
                      {serverSdList.length > 0 ? '서버 기본 SD 모델' : '서버 SD 모델 목록 대기'}
                    </option>
                    {serverSdList.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName || m.id}
                      </option>
                    ))}
                  </select>
                )}

                {currentImageEngine === 'ondevice_sd' && (
                  <select
                    aria-label="온디바이스 SD 모델 선택"
                    value={sdStudio.selectedModelId || ''}
                    onChange={(e) => {
                      const picked = onDeviceSdModels.find((m) => m.id === e.target.value);
                      onUpdateSettings({
                        pcServerImageActive: false,
                        imageBackend: 'sd',
                        ...(picked ? { sdModelName: picked.name } : {}),
                        sdStudio: {
                          ...sdStudio,
                          selectedModelId: e.target.value,
                        },
                      });
                    }}
                    className="kora-input min-h-[40px] w-full px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
                  >
                    {onDeviceSdModels.length === 0 ? (
                      <option value="">등록된 SD 모델 없음</option>
                    ) : (
                      onDeviceSdModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))
                    )}
                  </select>
                )}

                {currentImageEngine === 'external_image_api' && (
                  <select
                    aria-label="외부 이미지 서비스 선택"
                    value={settings.imageBackend}
                    onChange={(e) =>
                      onUpdateSettings({
                        pcServerImageActive: false,
                        imageBackend: e.target.value as EngineSettings['imageBackend'],
                      })
                    }
                    className="kora-input min-h-[40px] w-full px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
                  >
                    <option value="openrouter">OpenRouter 이미지</option>
                    <option value="novelai">NovelAI</option>
                    <option value="comfyui">ComfyUI</option>
                    <option value="forge">Forge Neo</option>
                    <option value="custom_api">커스텀 이미지 API</option>
                  </select>
                )}
              </div>
            </div>

            {/* 2-3.5. 한국어 시맨틱 임베딩 */}
            <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-[#E3E3E3]">
                  <Database className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                  <span>한국어 시맨틱 임베딩</span>
                </div>
                <span className="text-[12px] text-slate-500 dark:text-[#9AA0A6]">
                  보조 모델 독립 동작
                </span>
              </div>
              <select
                aria-label="한국어 시맨틱 임베딩 엔진 선택"
                data-testid="quick-korean-embedding-select"
                value={embeddingRouting.enabled === false ? 'lexical_only' : embeddingRouting.provider}
                onChange={(e) => {
                  const nextProvider = e.target.value as EmbeddingProviderChoice;
                  onUpdateSettings({
                    embeddingRouting: {
                      ...embeddingRouting,
                      enabled: nextProvider !== 'lexical_only',
                      provider: nextProvider,
                    },
                  });
                }}
                className="kora-input min-h-[40px] w-full px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
              >
                <option value="auto_korean_best">자동 최적 · PC BGE-M3 / 모바일 EmbeddingGemma</option>
                <option value="pc_bge_m3">PC BGE-M3 제로 VRAM</option>
                <option value="ondevice_embedding_gemma">모바일 EmbeddingGemma</option>
                <option value="lexical_only">어휘 · 어간 검색만</option>
              </select>
            </div>

            {/* 2-4. 한국어 음성 · 인식 및 합성 */}
            <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-[#E3E3E3]">
                  <Volume2 className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span>한국어 음성</span>
                </div>
                <button
                  type="button"
                  data-testid="quick-korean-voice-optimal"
                  onClick={handleApplyKoreanOptimalVoice}
                  className="kora-press min-h-[30px] px-2.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-700 dark:text-sky-300 text-[12px] font-semibold whitespace-nowrap"
                >
                  한국어 음성 최적 세팅
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  aria-label="한국어 음성 인식 엔진 선택"
                  value={voiceRouting.sttProvider}
                  onChange={(e) =>
                    onUpdateSettings({
                      voiceRouting: {
                        ...voiceRouting,
                        enabled: true,
                        sttProvider: e.target.value as SttProviderChoice,
                      },
                    })
                  }
                  className="kora-input min-h-[40px] w-full px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
                >
                  <option value="auto_korean_best">음성 인식 · 한국어 자동 최적</option>
                  <option value="pc_qwen3_asr">PC Qwen3-ASR 한국어</option>
                  <option value="pc_zipformer_ko">PC Zipformer 한국어</option>
                  <option value="pc_whisper_ko">PC Whisper 한국어</option>
                  <option value="pc_sensevoice_ko">PC SenseVoice 한국어</option>
                  <option value="ondevice_sherpa_zipformer_ko">모바일 Zipformer 한국어</option>
                  <option value="ondevice_sherpa_streaming_ko">모바일 실시간 한국어</option>
                  <option value="ondevice_sherpa_qwen3_asr">모바일 Qwen3-ASR 한국어</option>
                  <option value="ondevice_sherpa_sensevoice_ko">모바일 SenseVoice 한국어</option>
                  <option value="mlkit_system">시스템 음성 인식</option>
                  <option value="browser_web_speech">브라우저 음성 인식</option>
                </select>

                <select
                  aria-label="한국어 음성 합성 엔진 선택"
                  value={voiceRouting.ttsProvider}
                  onChange={(e) =>
                    onUpdateSettings({
                      voiceRouting: {
                        ...voiceRouting,
                        enabled: true,
                        ttsProvider: e.target.value as TtsProviderChoice,
                      },
                    })
                  }
                  className="kora-input min-h-[40px] w-full px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
                >
                  <option value="auto_korean_best">음성 합성 · 한국어 자동 최적</option>
                  <option value="pc_voxcpm2_tts">PC VoxCPM2 한국어 자연 음성</option>
                  <option value="ondevice_voxcpm2_tts">모바일 VoxCPM2 한국어 자연 음성</option>
                  <option value="pc_qwen3_tts_clone">PC Qwen3-TTS 1.7B 보이스 클로닝</option>
                  <option value="ondevice_qwen3_tts_clone">모바일 Qwen3-TTS 보이스 클로닝</option>
                  <option value="pc_zonos3_clone">PC ZONOS3-Mini 보이스 클로닝</option>
                  <option value="pc_supertonic3_ko">PC Supertonic-3 한국어</option>
                  <option value="pc_external_clone">PC 외부 클로닝 서버</option>
                  <option value="ondevice_zonos3_clone">모바일 ZONOS3-Mini 보이스 클로닝</option>
                  <option value="ondevice_supertonic3_ko">모바일 Supertonic-3 한국어</option>
                  <option value="elevenlabs_direct">ElevenLabs 직접 합성</option>
                  <option value="mlkit_system">시스템 음성 합성</option>
                  <option value="browser_web_speech">브라우저 음성 합성</option>
                </select>
              </div>
              <select
                aria-label="대사 읽기 범위 선택"
                value={
                  voiceRouting.quoteFilter === 'double'
                    ? 'double'
                    : voiceRouting.quoteFilter === 'single'
                      ? 'single'
                      : voiceRouting.quoteFilter === 'both'
                        ? 'both'
                        : voiceRouting.readNarrationByDefault
                          ? 'all_narration'
                          : 'normal'
                }
                onChange={(e) => {
                  const v = e.target.value;
                  const nextFilter: SpeechQuoteFilterChoice =
                    v === 'double' || v === 'single' || v === 'both' ? v : 'none';
                  const nextNarration = v === 'all_narration';
                  onUpdateSettings({
                    voiceRouting: {
                      ...voiceRouting,
                      enabled: true,
                      readNarrationByDefault: nextNarration,
                      quoteFilter: nextFilter,
                    },
                  });
                }}
                className="kora-input min-h-[40px] w-full px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
              >
                <option value="normal">대사 읽기 범위 · 지문 제외 일반 읽기</option>
                <option value="double">대사 읽기 범위 · 큰따옴표 대사만 읽기</option>
                <option value="single">대사 읽기 범위 · 작은따옴표 대사만 읽기</option>
                <option value="both">대사 읽기 범위 · 큰따옴표·작은따옴표만 읽기</option>
                <option value="all_narration">대사 읽기 범위 · 행동 지문 포함 전체 읽기</option>
              </select>
            </div>
          </section>

          {/* Section 3: 자율 검색 · 기억 스위치 */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-[#C4C7C5] px-0.5 flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
              <span>자율 검색 · 기억 스위치</span>
            </h3>

            <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)]">
              {/* Toggle 1: 모델 자율 웹 검색 */}
              <div className="p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-[#E3E3E3]">
                    모델 자율 웹 검색
                  </p>
                  <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6] mt-0.5 leading-snug">
                    모델이 스스로 판단해 최신 정보가 필요할 때만 웹을 검색하고 문서를 읽습니다
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.autonomousWebSearchEnabled !== false}
                  onClick={() =>
                    onUpdateSettings({
                      autonomousWebSearchEnabled: settings.autonomousWebSearchEnabled === false,
                    })
                  }
                  className={`kora-press min-h-[38px] min-w-[60px] px-3 rounded-full text-xs font-semibold shrink-0 transition-colors ${
                    settings.autonomousWebSearchEnabled !== false
                      ? 'bg-[var(--kora-accent)] text-white'
                      : 'bg-[var(--kora-surface-2)] text-slate-500 dark:text-[#9AA0A6]'
                  }`}
                >
                  {settings.autonomousWebSearchEnabled !== false ? 'ON' : 'OFF'}
                </button>
              </div>

              {/* Toggle 2: 모델 자율 기억 · 로어북 재검색 */}
              <div className="p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-[#E3E3E3]">
                    모델 자율 기억 · 로어북 재검색
                  </p>
                  <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6] mt-0.5 leading-snug">
                    대화 중 부족한 세계관 설정과 과거 장기기억을 메인 모델이 스스로 조회합니다
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.autonomousToolsEnabled !== false}
                  onClick={() =>
                    onUpdateSettings({
                      autonomousToolsEnabled: settings.autonomousToolsEnabled === false,
                    })
                  }
                  className={`kora-press min-h-[38px] min-w-[60px] px-3 rounded-full text-xs font-semibold shrink-0 transition-colors ${
                    settings.autonomousToolsEnabled !== false
                      ? 'bg-[var(--kora-accent)] text-white'
                      : 'bg-[var(--kora-surface-2)] text-slate-500 dark:text-[#9AA0A6]'
                  }`}
                >
                  {settings.autonomousToolsEnabled !== false ? 'ON' : 'OFF'}
                </button>
              </div>

              {/* Toggle 3: 장기기억 자동 요약 · 주입 */}
              <div className="p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-[#E3E3E3]">
                    장기기억 자동 요약 · 주입
                  </p>
                  <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6] mt-0.5 leading-snug">
                    대화 흐름을 주기적으로 기억 노드로 요약하고 다음 턴 맥락에 자동 반영합니다
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(ltmSettings.enabled && ltmSettings.autoSummarize)}
                  onClick={() =>
                    onUpdateLtmSettings((prev) => {
                      const nextOn = !(prev.enabled && prev.autoSummarize);
                      return {
                        ...prev,
                        enabled: nextOn,
                        autoSummarize: nextOn,
                      };
                    })
                  }
                  className={`kora-press min-h-[38px] min-w-[60px] px-3 rounded-full text-xs font-semibold shrink-0 transition-colors ${
                    ltmSettings.enabled && ltmSettings.autoSummarize
                      ? 'bg-[var(--kora-accent)] text-white'
                      : 'bg-[var(--kora-surface-2)] text-slate-500 dark:text-[#9AA0A6]'
                  }`}
                >
                  {ltmSettings.enabled && ltmSettings.autoSummarize ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* Footer quick links */}
        {(onOpenServerHub || onOpenSettings) && (
          <div className="px-5 py-3 border-t border-[var(--kora-border)] flex items-center justify-between gap-2 shrink-0">
            {onOpenServerHub ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenServerHub();
                }}
                className="kora-btn-glass kora-press min-h-[38px] px-3 rounded-full text-xs font-medium text-slate-700 dark:text-[#E3E3E3] inline-flex items-center gap-1.5"
              >
                <Server className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                <span>서버 허브</span>
              </button>
            ) : (
              <span />
            )}
            {onOpenSettings && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
                className="kora-btn-glass kora-press min-h-[38px] px-3 rounded-full text-xs font-medium text-slate-700 dark:text-[#E3E3E3]"
              >
                상세 설정 열기
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
