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

interface HwAccelHubViewProps {
  settings: EngineSettings;
  models: LocalModel[];
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onUpdateModel?: (model: LocalModel) => void;
  onUninstalled?: () => void;
}

const KV_OPTIONS: ReadonlyArray<KvCacheQuantType> = ['f16', 'bf16', 'q8_0', 'q4_0', 'iq4_nl'];
const MOE_OPTIONS: ReadonlyArray<{ id: LlamaMoeMode; label: string }> = [
  { id: 'auto', label: '자동' },
  { id: 'all_cpu', label: '전체 CPU' },
  { id: 'partial_cpu', label: '부분 CPU' },
  { id: 'off', label: '끔' },
];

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
      <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-4 pb-12 space-y-4">
        <div className="flex items-center gap-3 px-0.5">
          <WorkspaceOutlineIcon accent="#38BDF8" size="vault">
            <Zap className="w-5 h-5" strokeWidth={1.85} />
          </WorkspaceOutlineIcon>
          <div className="min-w-0">
            <h1 className="text-base font-semibold tracking-tight text-[var(--kora-text)] truncate">
              기기 성능 · 하드웨어 가속
            </h1>
            <p className="text-xs text-[var(--kora-text-muted)] leading-snug">
              Hexagon v81 NPU · TAE · 업스케일러 · Hires.fix · KV/MoE 캐시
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

        {/* TAE · Upscaler · Hires.fix Hardware Controls */}
        <section className="space-y-1.5">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)] flex items-center gap-1.5">
            <ImageIcon className="w-3.5 h-3.5 text-[var(--kora-accent-text)]" />
            <span>이미지 가속 · TAE · 업스케일러 · Hires.fix</span>
          </h2>
          <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
            {selectedSdModel && (
              <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-[var(--kora-text)]">
                    TAE 디코드 모드 ({selectedSdModel.name})
                  </p>
                  <p className="text-[12px] text-[var(--kora-text-muted)] leading-snug">
                    {selectedSdModel.taePath ? 'TAE 파일 연결됨' : 'TAE 미연결 · 고급 설정에서 연결'}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: 'preview_only', label: '프리뷰 전용' },
                      { id: 'fast_decode', label: '고속 TAE 출력' },
                    ] as Array<{ id: SdTaeDecodeMode; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => patchSdModel({ taeDecodeMode: opt.id })}
                      className={`min-h-[38px] px-3 rounded-lg text-[12px] font-semibold whitespace-nowrap ${
                        (selectedSdModel.taeDecodeMode || 'preview_only') === opt.id
                          ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                          : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-secondary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-[var(--kora-text)]">자동 업스케일</p>
                <p className="text-[12px] text-[var(--kora-text-muted)] leading-snug">
                  생성 완료 이미지 자동 고해상도 업스케일
                </p>
              </div>
              <div className="flex items-center gap-1">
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
                          },
                        })
                      }
                      className={`min-h-[38px] px-3 rounded-lg text-[12px] font-semibold whitespace-nowrap ${
                        active
                          ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                          : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-secondary)]'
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
                  잠재 보간 또는 업스케일러 기반 2단계 디노이즈
                </p>
              </div>
              <div className="flex items-center gap-1">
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
                            hiresFix: {
                              ...hiresFix,
                              enabled: opt.enabled,
                              upscaler: opt.upscaler,
                            },
                          },
                        })
                      }
                      className={`min-h-[38px] px-3 rounded-lg text-[12px] font-semibold whitespace-nowrap ${
                        active
                          ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                          : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-secondary)]'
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
              <span className="text-[13px] font-medium text-[var(--kora-text)]">
                KV 캐시 양자화 (K/V)
              </span>
              <div className="grid grid-cols-6 sm:grid-cols-5 gap-1.5 w-full" data-testid="hw-accel-kv-grid">
                {KV_OPTIONS.map((q, idx) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => onUpdateSettings({ kvCacheTypeK: q, kvCacheTypeV: q })}
                    className={`${
                      idx < 3 ? 'col-span-2' : 'col-span-3'
                    } sm:col-span-1 min-h-[38px] px-2 rounded-lg text-[12px] font-semibold font-mono whitespace-nowrap ${
                      settings.kvCacheTypeK === q && settings.kvCacheTypeV === q
                        ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                        : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-secondary)]'
                    }`}
                  >
                    {q.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>

            <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-[var(--kora-text)]">
                MoE 오프로딩 모드
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 w-full">
                {MOE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateSettings({ llamaMoeMode: opt.id })}
                    className={`min-h-[38px] px-2.5 rounded-lg text-[12px] font-semibold whitespace-nowrap ${
                      (settings.llamaMoeMode || 'auto') === opt.id
                        ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                        : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-secondary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
