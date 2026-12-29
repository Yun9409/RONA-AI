import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Cpu, Image as ImageIcon, Zap } from 'lucide-react';
import type {
  EngineSettings,
  KvCacheQuantType,
  LlamaMoeMode,
  LocalModel,
  SdTaeDecodeMode,
} from '../types/studio';
import {
  isDesktopApp,
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
} from '../utils/nativeBridge';
import {
  getHwAccelModuleState,
  installHwAccelModule,
  subscribeHwAccelModule,
  uninstallHwAccelModule,
  type HwAccelModuleState,
} from '../utils/hwAccelModuleStore';
import {
  getSelectedSdModelConfig,
  resolveSdStudioSettings,
  syncSdModelsRegistry,
} from '../utils/sdStudioHelpers';
import { HexagonMoeSettingsModule } from './HexagonMoeSettingsModule';
import { WorkspaceOutlineIcon } from './CartridgeIcon';
import {
  buildPcServerAttnModePatch,
  fetchPcServerEngineSettings,
  hasPcServerConfigured,
  normalizePcServerAttnMode,
  PC_SERVER_ENGINE_SETTINGS_UPDATED_EVENT,
  PC_SERVER_SD_ATTN_OPTIONS,
  updatePcServerEngineSettings,
  type PcServerEngineSettingsResponse,
  type PcServerLlmPreset,
  type PcServerSdAttnMode,
} from '../utils/pcServerClient';

interface HwAccelHubViewProps {
  settings: EngineSettings;
  models: LocalModel[];
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onUpdateModel?: (model: LocalModel) => void;
  onUninstalled?: () => void;
}

const KV_OPTIONS: ReadonlyArray<KvCacheQuantType> = ['f16', 'bf16', 'q8_0', 'q4_0', 'iq4_nl'];
const KV_OPTION_SET = new Set<string>(KV_OPTIONS);
const MOE_OPTIONS: ReadonlyArray<{ id: LlamaMoeMode; label: string }> = [
  { id: 'auto', label: '자동' },
  { id: 'all_cpu', label: '전체 CPU' },
  { id: 'partial_cpu', label: '부분 CPU' },
  { id: 'off', label: '끔' },
];

function normalizePcTaeMode(raw?: string): SdTaeDecodeMode {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'fast_decode' || clean === 'draft_decode' || clean === 'tae_only') {
    return 'fast_decode';
  }
  return 'preview_only';
}

function derivePcMoeMode(llm?: PcServerLlmPreset | null): LlamaMoeMode {
  if (!llm) return 'auto';
  if (llm.cpu_moe === true) return 'all_cpu';
  if (typeof llm.n_cpu_moe === 'number' && llm.n_cpu_moe > 0) return 'partial_cpu';
  if (llm.bmoe_auto_plan === false && llm.fit === 'off') return 'off';
  return 'auto';
}

function buildPcMoePresetPatch(
  mode: LlamaMoeMode,
  existingPartialLayers?: number
): Partial<PcServerLlmPreset> {
  if (mode === 'all_cpu') {
    return { cpu_moe: true, n_cpu_moe: 0, bmoe_auto_plan: true };
  }
  if (mode === 'partial_cpu') {
    const layers =
      typeof existingPartialLayers === 'number' && existingPartialLayers > 0
        ? Math.round(existingPartialLayers)
        : 12;
    return { cpu_moe: false, n_cpu_moe: layers, bmoe_auto_plan: true };
  }
  if (mode === 'off') {
    return { cpu_moe: false, n_cpu_moe: 0, fit: 'off', bmoe_auto_plan: false };
  }
  return { cpu_moe: false, n_cpu_moe: 0, fit: 'on', bmoe_auto_plan: true };
}

export const HwAccelHubView: React.FC<HwAccelHubViewProps> = ({
  settings,
  models,
  onUpdateSettings,
  onUpdateModel,
  onUninstalled,
}) => {
  const isDesktop = isDesktopApp();
  const isNative = isNativeAndroidApp();
  const [hwAccelMod, setHwAccelMod] = useState<HwAccelModuleState>(() =>
    getHwAccelModuleState()
  );
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);
  const [pcEngineData, setPcEngineData] = useState<PcServerEngineSettingsResponse | null>(null);
  const [attnMode, setAttnMode] = useState<PcServerSdAttnMode>('sage');
  const [pcTaeMode, setPcTaeMode] = useState<SdTaeDecodeMode>('preview_only');
  const [pcKvType, setPcKvType] = useState<KvCacheQuantType | null>(null);
  const [pcMoeMode, setPcMoeMode] = useState<LlamaMoeMode | null>(null);
  const [sageBusy, setSageBusy] = useState<boolean>(false);
  const [pcSyncBusy, setPcSyncBusy] = useState<boolean>(false);
  const [sageStatusMsg, setSageStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [llmSyncStatusMsg, setLlmSyncStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  );

  const pcBaseUrl = settings.pcServerBaseUrl || '';
  const pcToken = settings.pcServerAccessToken || '';
  const pcEnabled = settings.pcServerEnabled !== false;
  const pcSdModelId = settings.pcServerSdModelId || '';
  const pcConfigured = hasPcServerConfigured({
    pcServerBaseUrl: pcBaseUrl,
    pcServerEnabled: pcEnabled,
  });

  const resolveEffectiveSd = useCallback(
    (data: PcServerEngineSettingsResponse) =>
      pcSdModelId && data.sd_models?.[pcSdModelId]
        ? data.sd_models[pcSdModelId]
        : data.sd_default,
    [pcSdModelId]
  );

  const applyPcEngineSnapshot = useCallback(
    (data: PcServerEngineSettingsResponse) => {
      setPcEngineData(data);
      const effSd = resolveEffectiveSd(data);
      setAttnMode(normalizePcServerAttnMode(effSd));
      setPcTaeMode(normalizePcTaeMode(effSd?.tae_decode_mode));
      const llmDef = data.llm_default;
      if (llmDef) {
        const kvK = String(llmDef.cache_type_k || '').toLowerCase();
        const kvV = String(llmDef.cache_type_v || '').toLowerCase();
        if (KV_OPTION_SET.has(kvK) && kvK === kvV) {
          setPcKvType(kvK as KvCacheQuantType);
        } else if (KV_OPTION_SET.has(kvK)) {
          setPcKvType(kvK as KvCacheQuantType);
        } else {
          setPcKvType(null);
        }
        setPcMoeMode(derivePcMoeMode(llmDef));
      }
    },
    [resolveEffectiveSd]
  );

  useEffect(() => {
    if (!pcConfigured) {
      setPcEngineData(null);
      setAttnMode('sage');
      setPcTaeMode('preview_only');
      setPcKvType(null);
      setPcMoeMode(null);
      setSageStatusMsg(null);
      setLlmSyncStatusMsg(null);
      return;
    }
    let cancelled = false;
    void fetchPcServerEngineSettings(
      {
        pcServerBaseUrl: pcBaseUrl,
        pcServerAccessToken: pcToken,
        pcServerEnabled: pcEnabled,
      },
      { sdModelId: pcSdModelId || undefined }
    )
      .then((data) => {
        if (cancelled) return;
        applyPcEngineSnapshot(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [pcConfigured, pcBaseUrl, pcToken, pcEnabled, pcSdModelId, applyPcEngineSnapshot]);

  useEffect(() => {
    const onUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<PcServerEngineSettingsResponse>).detail;
      if (!detail || !detail.sd_default) return;
      applyPcEngineSnapshot(detail);
    };
    window.addEventListener(PC_SERVER_ENGINE_SETTINGS_UPDATED_EVENT, onUpdated);
    return () => {
      window.removeEventListener(PC_SERVER_ENGINE_SETTINGS_UPDATED_EVENT, onUpdated);
    };
  }, [applyPcEngineSnapshot]);

  const activeAttnLabel = attnMode === 'off' ? 'OFF' : `ON · ${attnMode}`;

  const handleSelectAttnMode = async (nextMode: PcServerSdAttnMode) => {
    if (!pcConfigured || sageBusy || nextMode === attnMode) return;
    const prevMode = attnMode;
    setAttnMode(nextMode);
    setSageBusy(true);
    setSageStatusMsg(null);
    try {
      const hasModelOverride = Boolean(pcSdModelId && pcEngineData?.sd_models?.[pcSdModelId]);
      const out = await updatePcServerEngineSettings(
        {
          pcServerBaseUrl: pcBaseUrl,
          pcServerAccessToken: pcToken,
          pcServerEnabled: pcEnabled,
        },
        {
          sdModelId: hasModelOverride ? pcSdModelId : undefined,
          sd: buildPcServerAttnModePatch(nextMode),
        }
      );
      applyPcEngineSnapshot(out);
    } catch (err) {
      setAttnMode(prevMode);
      setSageStatusMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSageBusy(false);
    }
  };

  const handleSelectTaeMode = async (nextMode: SdTaeDecodeMode) => {
    if (selectedSdModel) {
      patchSdModel({ taeDecodeMode: nextMode });
    }
    if (!pcConfigured) return;
    const prevMode = pcTaeMode;
    setPcTaeMode(nextMode);
    setPcSyncBusy(true);
    try {
      const hasModelOverride = Boolean(pcSdModelId && pcEngineData?.sd_models?.[pcSdModelId]);
      const out = await updatePcServerEngineSettings(
        {
          pcServerBaseUrl: pcBaseUrl,
          pcServerAccessToken: pcToken,
          pcServerEnabled: pcEnabled,
        },
        {
          sdModelId: hasModelOverride ? pcSdModelId : undefined,
          sd: { tae_decode_mode: nextMode },
        }
      );
      applyPcEngineSnapshot(out);
    } catch (err) {
      setPcTaeMode(prevMode);
      setSageStatusMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPcSyncBusy(false);
    }
  };

  const handleSelectKvCache = async (q: KvCacheQuantType) => {
    onUpdateSettings({ kvCacheTypeK: q, kvCacheTypeV: q });
    if (!pcConfigured) return;
    const prevKv = pcKvType;
    setPcKvType(q);
    setPcSyncBusy(true);
    setLlmSyncStatusMsg(null);
    try {
      const out = await updatePcServerEngineSettings(
        {
          pcServerBaseUrl: pcBaseUrl,
          pcServerAccessToken: pcToken,
          pcServerEnabled: pcEnabled,
        },
        {
          llm: { cache_type_k: q, cache_type_v: q },
        }
      );
      applyPcEngineSnapshot(out);
    } catch (err) {
      setPcKvType(prevKv);
      setLlmSyncStatusMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPcSyncBusy(false);
    }
  };

  const handleSelectMoeMode = async (mode: LlamaMoeMode) => {
    onUpdateSettings({ llamaMoeMode: mode });
    if (!pcConfigured) return;
    const prevMode = pcMoeMode;
    setPcMoeMode(mode);
    setPcSyncBusy(true);
    setLlmSyncStatusMsg(null);
    try {
      const out = await updatePcServerEngineSettings(
        {
          pcServerBaseUrl: pcBaseUrl,
          pcServerAccessToken: pcToken,
          pcServerEnabled: pcEnabled,
        },
        {
          llm: buildPcMoePresetPatch(mode, pcEngineData?.llm_default?.n_cpu_moe),
        }
      );
      applyPcEngineSnapshot(out);
    } catch (err) {
      setPcMoeMode(prevMode);
      setLlmSyncStatusMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPcSyncBusy(false);
    }
  };

  useEffect(() => subscribeHwAccelModule(setHwAccelMod), []);

  const refreshEngineStatus = useCallback(() => {
    if (!isNative) return;
    void KoraOnDevice.getEngineStatus()
      .then((s) => setEngineStatus(s))
      .catch(() => undefined);
  }, [isNative]);

  useEffect(() => {
    refreshEngineStatus();
  }, [refreshEngineStatus]);

  const sdStudio = useMemo(() => resolveSdStudioSettings(settings.sdStudio), [settings.sdStudio]);
  const selectedSdModel = useMemo(
    () => getSelectedSdModelConfig(settings),
    [settings]
  );
  const hiresFix = sdStudio.hiresFix || { enabled: 'off' as const };
  const hiresOn = hiresFix.enabled === 'on';

  const patchSdModel = (patch: Partial<NonNullable<typeof selectedSdModel>>) => {
    if (!selectedSdModel) return;
    const nextModels = sdStudio.models.map((m) =>
      m.id === selectedSdModel.id ? { ...m, ...patch } : m
    );
    onUpdateSettings({
      sdStudio: {
        ...sdStudio,
        models: nextModels,
      },
    });
    syncSdModelsRegistry(nextModels, settings.activeLoras || []);
  };

  return (
    <div className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain">
      <div className="max-w-5xl xl:max-w-[1160px] mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-12 space-y-4">
        <div className="flex items-center gap-3 px-0.5">
          <WorkspaceOutlineIcon accent="#38BDF8" size="vault">
            <Zap className="w-5 h-5" strokeWidth={1.85} />
          </WorkspaceOutlineIcon>
          <div className="min-w-0">
            <h1 className="text-base font-semibold tracking-tight text-[var(--kora-text)] truncate">
              기기 성능 · 하드웨어 가속
            </h1>
            <p className="text-xs text-[var(--kora-text-muted)] leading-snug">
              {isDesktop
                ? 'PC GPU · 어텐션 · TAE · 업스케일러 · Hires.fix · KV/MoE 캐시'
                : 'Hexagon v81 NPU · TAE · 업스케일러 · Hires.fix · KV/MoE 캐시'}
            </p>
          </div>
        </div>

        {/* Mobile Hexagon v81 NPU Module */}
        {!isDesktop &&
          (hwAccelMod.installed ? (
            <HexagonMoeSettingsModule
              settings={settings}
              engineStatus={engineStatus}
              models={models}
              selectedSdModel={selectedSdModel}
              onUpdateSettings={onUpdateSettings}
              onUpdateModel={onUpdateModel}
              onRefreshEngineStatus={refreshEngineStatus}
              onSelectSdBackend={
                selectedSdModel ? (backend) => patchSdModel({ backend }) : undefined
              }
              onUpdateSdDevices={
                selectedSdModel ? (devices) => patchSdModel({ devices }) : undefined
              }
              onUninstallModule={() => {
                uninstallHwAccelModule();
                if (settings.llamaAccelerator === 'hexagon') {
                  onUpdateSettings({ llamaAccelerator: 'auto' });
                }
                onUninstalled?.();
              }}
            />
          ) : (
            <div className="rona-glass-card rounded-2xl p-5 text-center space-y-2.5">
              <Zap className="w-5 h-5 mx-auto text-[var(--kora-accent-text)]" />
              <p className="text-sm font-semibold text-[var(--kora-text)]">
                Hexagon v81 NPU 가속 모듈 활성화
              </p>
              <p className="text-xs text-[var(--kora-text-muted)]">
                이미지 생성 Hexagon NPU 가속과 온디바이스 모델 가속 제어를 바로 사용할 수 있습니다.
              </p>
              <button
                type="button"
                onClick={() => setHwAccelMod(installHwAccelModule())}
                className="min-h-[38px] px-4 rounded-xl bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-[12px] font-semibold whitespace-nowrap"
              >
                Hexagon NPU 켜기
              </button>
            </div>
          ))}

        {/* PC GPU Image Generation Acceleration (Unified Attention Mode Selector) */}
        <section className="space-y-1.5">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)] flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-[var(--kora-accent-text)]" />
            <span>이미지 생성 전용 · PC GPU 가속</span>
          </h2>
          <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
            <div className="px-3.5 py-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <p className="text-[13px] font-medium text-[var(--kora-text)]">
                    이미지 생성 전용 어텐션 가속
                  </p>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[12px] font-semibold font-mono whitespace-nowrap ${
                      attnMode !== 'off'
                        ? 'bg-[var(--kora-accent)]/15 text-[var(--kora-accent-text)]'
                        : 'bg-black/[0.06] dark:bg-white/[0.08] text-[var(--kora-text-muted)]'
                    }`}
                  >
                    {activeAttnLabel}
                  </span>
                </div>
                <select
                  aria-label="이미지 생성 전용 어텐션 가속"
                  data-testid="hw-accel-sage-attn-select"
                  value={attnMode}
                  disabled={!pcConfigured || sageBusy}
                  onChange={(e) => void handleSelectAttnMode(normalizePcServerAttnMode(e.target.value))}
                  className="kora-input min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold text-[var(--kora-text)] sm:w-56 w-full disabled:opacity-50"
                >
                  {PC_SERVER_SD_ATTN_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {PC_SERVER_SD_ATTN_OPTIONS.map((opt) => {
                  const selected = attnMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      data-testid={`hw-accel-attn-opt-${opt.value}`}
                      aria-pressed={selected}
                      disabled={!pcConfigured || sageBusy}
                      onClick={() => void handleSelectAttnMode(opt.value)}
                      className={`min-h-[42px] min-w-0 overflow-hidden px-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-50 ${
                        selected
                          ? 'kora-btn-primary'
                          : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  );
                })}
              </div>
              <p className="text-[12px] text-[var(--kora-text-muted)] leading-snug">
                이미지 생성 전용 가속 설정이며 LLM 대화 추론에는 적용되지 않습니다. GPU 환경에서는 SageAttention 계열이 기본 적용되며 PC 서버 설정과 양방향으로 즉시 연동됩니다.
              </p>
              {!pcConfigured && (
                <p className="text-[12px] text-[var(--kora-text-muted)] leading-snug">
                  PC 서버를 연결하면 설정이 서버에 저장됩니다.
                </p>
              )}
              {sageStatusMsg?.kind === 'err' && (
                <p className="text-[12px] text-[var(--kora-danger)] leading-snug break-words">
                  {sageStatusMsg.text}
                </p>
              )}
            </div>
          </div>
        </section>

        {/* TAE · Upscaler · Hires.fix Hardware Controls */}
        <section className="space-y-1.5">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)] flex items-center gap-1.5">
            <ImageIcon className="w-3.5 h-3.5 text-[var(--kora-accent-text)]" />
            <span>이미지 가속 · TAE · 업스케일러 · Hires.fix</span>
          </h2>
          <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
            {(selectedSdModel || isDesktop || pcConfigured) && (() => {
              const effSd = pcEngineData ? resolveEffectiveSd(pcEngineData) : null;
              const usePcTae = isDesktop || (pcConfigured && !selectedSdModel);
              const activeTaeMode: SdTaeDecodeMode = usePcTae
                ? pcTaeMode
                : selectedSdModel?.taeDecodeMode || 'preview_only';
              const taeSubtitle = usePcTae
                ? effSd?.tae
                  ? 'PC 서버 TAE 파일 연결됨'
                  : pcConfigured
                    ? 'PC 서버 이미지 가속과 양방향 연동'
                    : 'PC 서버 연결 후 적용됩니다'
                : selectedSdModel?.taePath
                  ? 'TAE 파일 연결됨'
                  : 'TAE 미연결 · 고급 설정에서 연결';
              return (
                <div
                  className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                  data-testid="hw-accel-tae-row"
                >
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-[var(--kora-text)]">
                      {selectedSdModel && !isDesktop
                        ? `TAE 디코드 모드 · ${selectedSdModel.name}`
                        : 'TAE 디코드 모드'}
                    </p>
                    <p className="text-[12px] text-[var(--kora-text-muted)] leading-snug">
                      {taeSubtitle}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        { id: 'preview_only', label: '프리뷰 전용' },
                        { id: 'fast_decode', label: '고속 TAE 출력' },
                      ] as Array<{ id: SdTaeDecodeMode; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={pcSyncBusy || (usePcTae && !pcConfigured && !selectedSdModel)}
                        onClick={() => void handleSelectTaeMode(opt.id)}
                        className={`min-h-[42px] px-3 rounded-lg text-[12px] font-semibold whitespace-nowrap disabled:opacity-50 ${
                          activeTaeMode === opt.id
                            ? 'kora-btn-primary'
                            : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}

            <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-[var(--kora-text)]">자동 업스케일</p>
                <p className="text-[12px] text-[var(--kora-text-muted)] leading-snug">
                  생성 완료 이미지 자동 고해상도 업스케일 · Hires.fix와 상호 배타 적용
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {(
                  [
                    { on: false, scale: 2, label: '끔' },
                    { on: true, scale: 2, label: '2x' },
                    { on: true, scale: 4, label: '4x' },
                  ] as const
                ).map((opt) => {
                  const active =
                    Boolean(sdStudio.autoUpscale) === opt.on &&
                    (!opt.on || (sdStudio.autoUpscaleScale === 4 ? 4 : 2) === opt.scale);
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          sdStudio: {
                            ...sdStudio,
                            autoUpscale: opt.on,
                            autoUpscaleScale: opt.scale,
                            ...(opt.on
                              ? {
                                  hiresFix: {
                                    ...hiresFix,
                                    enabled: 'off',
                                  },
                                }
                              : {}),
                          },
                        })
                      }
                      className={`min-h-[42px] px-3 rounded-lg text-[12px] font-semibold whitespace-nowrap ${
                        active
                          ? 'kora-btn-primary'
                          : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-[var(--kora-text)]">Hires.fix 2차 보정</p>
                <p className="text-[12px] text-[var(--kora-text-muted)] leading-snug">
                  잠재 보간 또는 업스케일러 기반 2단계 디노이즈 · 자동 업스케일과 상호 배타 적용
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {(
                  [
                    { enabled: 'off', upscaler: 'latent', label: '끔' },
                    { enabled: 'on', upscaler: 'latent', label: '잠재 보간' },
                    { enabled: 'on', upscaler: 'esrgan', label: 'ESRGAN' },
                  ] as const
                ).map((opt) => {
                  const curUp = /^(esrgan|model)$/i.test((hiresFix.upscaler || '').trim())
                    ? 'esrgan'
                    : 'latent';
                  const active =
                    (opt.enabled === 'off' && !hiresOn) ||
                    (opt.enabled === 'on' && hiresOn && curUp === opt.upscaler);
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          sdStudio: {
                            ...sdStudio,
                            ...(opt.enabled === 'on' ? { autoUpscale: false } : {}),
                            hiresFix: {
                              ...hiresFix,
                              enabled: opt.enabled,
                              upscaler: opt.upscaler,
                            },
                          },
                        })
                      }
                      className={`min-h-[42px] px-3 rounded-lg text-[12px] font-semibold whitespace-nowrap ${
                        active
                          ? 'kora-btn-primary'
                          : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* KV & MoE Cache Acceleration Quick Controls */}
        <section className="space-y-1.5">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)] flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-[var(--kora-accent-text)]" />
            <span>KV 캐시 · MoE 메모리 가속</span>
          </h2>
          <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
            <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[13px] font-medium text-[var(--kora-text)] block">
                  KV 캐시 양자화
                </span>
                {pcConfigured && (
                  <span className="text-[12px] text-[var(--kora-text-muted)] block">
                    PC 서버 LLM 기본 설정과 양방향 동기화됩니다
                  </span>
                )}
              </div>
              <div className="grid grid-cols-6 sm:grid-cols-5 gap-1.5 w-full" data-testid="hw-accel-kv-grid">
                {KV_OPTIONS.map((q, idx) => {
                  const activeKv =
                    pcConfigured && pcKvType
                      ? pcKvType === q
                      : settings.kvCacheTypeK === q && settings.kvCacheTypeV === q;
                  return (
                    <button
                      key={q}
                      type="button"
                      disabled={pcSyncBusy}
                      onClick={() => void handleSelectKvCache(q)}
                      className={`${
                        idx < 3 ? 'col-span-2' : 'col-span-3'
                      } sm:col-span-1 min-h-[42px] min-w-0 overflow-hidden px-2 rounded-lg text-[12px] font-semibold font-mono whitespace-nowrap disabled:opacity-50 ${
                        activeKv
                          ? 'kora-btn-primary'
                          : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                      }`}
                    >
                      {q.toUpperCase()}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[13px] font-medium text-[var(--kora-text)] block">
                  MoE 오프로딩 모드
                </span>
                {pcConfigured && (
                  <span className="text-[12px] text-[var(--kora-text-muted)] block">
                    PC 서버 LLM · BigMoeOnEdge 설정에 즉시 반영됩니다
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 w-full" data-testid="hw-accel-moe-grid">
                {MOE_OPTIONS.map((opt) => {
                  const activeMoe =
                    pcConfigured && pcMoeMode
                      ? pcMoeMode === opt.id
                      : (settings.llamaMoeMode || 'auto') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={pcSyncBusy}
                      onClick={() => void handleSelectMoeMode(opt.id)}
                      className={`min-h-[42px] min-w-0 overflow-hidden px-2.5 rounded-lg text-[12px] font-semibold whitespace-nowrap disabled:opacity-50 ${
                        activeMoe
                          ? 'kora-btn-primary'
                          : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              {llmSyncStatusMsg?.kind === 'err' && (
                <p className="text-[12px] text-[var(--kora-danger)] leading-snug break-words w-full">
                  {llmSyncStatusMsg.text}
                </p>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
