import React, { useMemo, useState } from 'react';
import {
  Cpu,
  Image as ImageIcon,
  Loader2,
  Play,
  RefreshCw,
  Trash2,
  Zap,
} from 'lucide-react';
import type { EngineSettings, LocalModel, SdModelConfig } from '../types/studio';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
  type StartLlamaResult,
} from '../utils/nativeBridge';
import {
  isMmprojModelFile,
  reloadLocalLlmWithLifecycle,
  syncActiveLlamaRuntimeFromStatus,
  syncActiveLiteRtRuntimeFromStatus,
} from '../utils/onDeviceLifecycle';
import { isSdVaultModelPath } from '../utils/sdStudioHelpers';

interface HexagonMoeSettingsModuleProps {
  settings: EngineSettings;
  engineStatus: OnDeviceEngineStatus | null;
  models?: LocalModel[];
  selectedSdModel?: SdModelConfig | null;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onUpdateModel?: (model: LocalModel) => void;
  onRefreshEngineStatus?: () => void;
  onSelectSdBackend?: (backend: string) => void;
  onUpdateSdDevices?: (devices: string) => void;
  onUninstallModule?: () => void;
}

export const HexagonMoeSettingsModule: React.FC<HexagonMoeSettingsModuleProps> = ({
  settings,
  engineStatus,
  models = [],
  selectedSdModel,
  onUpdateSettings,
  onRefreshEngineStatus,
  onSelectSdBackend,
  onUpdateSdDevices,
  onUninstallModule,
}) => {
  const isNative = isNativeAndroidApp();
  const llamaHasHexagon = Boolean(engineStatus?.llamaHasHexagon);
  const sdHasHexagon = Boolean(engineStatus?.sdHasHexagon);
  const detectedCdspCount = Math.max(
    1,
    engineStatus?.detectedCDSPCount ?? engineStatus?.physicalCdspCount ?? 1
  );
  const rawEffectiveHtp =
    engineStatus?.effectiveHtpDevices && engineStatus.effectiveHtpDevices.length > 0
      ? engineStatus.effectiveHtpDevices
      : engineStatus?.sdDetectedHtpDevices || [];
  const effectiveHtpDevices =
    detectedCdspCount <= 1
      ? sdHasHexagon || rawEffectiveHtp.length > 0
        ? ['HTP0']
        : []
      : rawEffectiveHtp.slice(0, detectedCdspCount);
  const supportsMultiHtp = detectedCdspCount >= 2 && effectiveHtpDevices.length >= 2;
  const hexagonArch = engineStatus?.sdHexagonArch || 0;
  const isLlamaHexagon = settings.llamaAccelerator === 'hexagon';

  const llamaRunning = Boolean(engineStatus?.llamaRunning);
  const liteRtLoaded = Boolean(engineStatus?.liteRtLoaded);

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

  const activeLocalModel = useMemo(
    () =>
      localLlmModels.find((m) => m.id === settings.activeLocalModelId) ||
      localLlmModels[0] ||
      null,
    [localLlmModels, settings.activeLocalModelId]
  );

  const [reloadingEngine, setReloadingEngine] = useState(false);
  const [engineNotice, setEngineNotice] = useState<string | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);

  const handleReloadLocalModel = async () => {
    if (!isNative || !activeLocalModel?.filePath || reloadingEngine) return;
    setReloadingEngine(true);
    setEngineNotice(null);
    setEngineError(null);
    try {
      const result = await reloadLocalLlmWithLifecycle(settings, models, activeLocalModel);
      const freshStatus = await KoraOnDevice.getEngineStatus().catch(() => null);
      if (freshStatus) {
        syncActiveLiteRtRuntimeFromStatus(freshStatus);
        syncActiveLlamaRuntimeFromStatus(freshStatus);
      }
      onRefreshEngineStatus?.();
      if (result.engine === 'llama') {
        const res = result.res as StartLlamaResult;
        setEngineNotice(
          `llama.cpp 로드 완료: ${res.modelName}${res.backend ? ` · ${res.backend}` : ''}`
        );
      } else {
        setEngineNotice(`온디바이스 엔진 적용 완료: ${result.res.modelName}`);
      }
    } catch (err) {
      setEngineError(
        err instanceof Error ? err.message : '온디바이스 모델 재시작에 실패했습니다.'
      );
    } finally {
      setReloadingEngine(false);
    }
  };

  const actualRunningBadge = useMemo(() => {
    if (llamaRunning) {
      return {
        label: `llama.cpp 실행 중${engineStatus?.llamaActiveBackend ? ` (${engineStatus.llamaActiveBackend})` : ''}`,
        tone: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
      };
    }
    if (liteRtLoaded) {
      return {
        label: `LiteRT-LM 실행 중${engineStatus?.liteRtBackend ? ` (${engineStatus.liteRtBackend})` : ''}`,
        tone: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
      };
    }
    return {
      label: '실행 대기 중',
      tone: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
    };
  }, [llamaRunning, liteRtLoaded, engineStatus?.llamaActiveBackend, engineStatus?.liteRtBackend]);

  const acceleratorOptions: Array<{
    id: EngineSettings['llamaAccelerator'];
    label: string;
  }> = [
    { id: 'auto', label: '자동' },
    { id: 'hexagon', label: 'Hexagon' },
    { id: 'vulkan', label: 'Vulkan' },
    { id: 'opencl', label: 'OpenCL' },
    { id: 'cpu', label: 'CPU' },
  ];

  return (
    <div className="rounded-2xl border border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)]/50 p-3.5 space-y-4">
      {/* Header & Active Runtime Badge */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <Zap className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
              Hexagon NPU 제어
            </span>
            <span className={`px-2 py-0.5 rounded-full text-[12px] font-semibold ${actualRunningBadge.tone}`}>
              {actualRunningBadge.label}
            </span>
          </div>
          <p className="text-[12px] text-slate-500 dark:text-slate-400">
            이미지 생성 Hexagon NPU 가속과 일반 온디바이스 모델 가속 설정을 관리합니다.
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {isNative && onRefreshEngineStatus && (
            <button
              type="button"
              onClick={onRefreshEngineStatus}
              className="kora-btn-glass min-h-[38px] px-3 rounded-lg text-[12px] font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1 whitespace-nowrap shrink-0"
              title="상태 새로고침"
            >
              <RefreshCw className="w-3 h-3" />
              <span>새로고침</span>
            </button>
          )}
          {onUninstallModule && (
            <button
              type="button"
              onClick={onUninstallModule}
              className="kora-btn-glass min-h-[38px] px-3 rounded-lg text-[12px] font-semibold text-slate-500 dark:text-slate-400 hover:text-rose-500 flex items-center gap-1 whitespace-nowrap shrink-0"
              title="타일 숨기기"
            >
              <Trash2 className="w-3 h-3" />
              <span>타일 제거</span>
            </button>
          )}
        </div>
      </div>

      {/* Hardware Detection Summary */}
      {engineStatus && (
        <div className="rounded-xl bg-white/70 dark:bg-black/25 border border-slate-200/70 dark:border-white/[0.06] p-2.5 text-[12px]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 dark:text-slate-300 font-mono">
            <span>
              가용 RAM {engineStatus.freeRamGB.toFixed(1)} / {engineStatus.totalRamGB.toFixed(1)} GB
            </span>
            <span>CPU {engineStatus.cpuCores}코어</span>
            <span>
              Hexagon NPU {sdHasHexagon || llamaHasHexagon ? '감지됨' : '미감지'}
              {hexagonArch > 0 ? ` · v${hexagonArch}` : ''}
            </span>
          </div>
        </div>
      )}

      {/* 1. Image Generation Hexagon NPU Acceleration */}
      <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <ImageIcon className="w-3.5 h-3.5 text-[var(--kora-accent)]" />
            <span>이미지 생성 Hexagon NPU 가속</span>
          </span>
          {effectiveHtpDevices.length > 0 &&
            (supportsMultiHtp ? (
              <span className="text-[12px] font-mono text-slate-500 dark:text-slate-400">
                {detectedCdspCount} CDSP: {effectiveHtpDevices.join(', ')}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[12px] font-mono font-semibold bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]">
                HTP0 · 단일 CDSP
              </span>
            ))}
        </div>

        {selectedSdModel && selectedSdModel.kind !== 'api' && onSelectSdBackend ? (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200/60 dark:border-white/[0.06]">
            <div className="min-w-0 space-y-0.5">
              <span className="text-[12px] font-medium text-slate-700 dark:text-slate-300 block truncate">
                선택된 이미지 모델 · {selectedSdModel.name}
              </span>
              <span className="text-[12px] text-slate-500 dark:text-slate-400 block">
                {selectedSdModel.backend === 'hexagon'
                  ? 'Hexagon NPU 가속으로 이미지 모델을 실행합니다.'
                  : '기본 연산 모드로 실행 중입니다.'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onSelectSdBackend(
                    selectedSdModel.backend === 'hexagon' ? 'default' : 'hexagon'
                  )
                }
                className={`min-h-[38px] px-3 rounded-lg text-[12px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  selectedSdModel.backend === 'hexagon'
                    ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                    : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                }`}
              >
                {selectedSdModel.backend === 'hexagon'
                  ? '이미지 Hexagon 켜짐'
                  : '이미지 Hexagon 켜기'}
              </button>
              {selectedSdModel.backend === 'hexagon' && supportsMultiHtp && onUpdateSdDevices && (
                <select
                  value={selectedSdModel.devices || 'HTP0'}
                  onChange={(e) => onUpdateSdDevices(e.target.value)}
                  className="px-2 py-1 rounded-lg text-[12px] bg-white/80 dark:bg-white/[0.08] border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200"
                >
                  <option value="HTP0">HTP0</option>
                  {effectiveHtpDevices.length >= 2 && (
                    <option value={effectiveHtpDevices.slice(0, 2).join(',')}>
                      {effectiveHtpDevices.slice(0, 2).join(',')}
                    </option>
                  )}
                  {effectiveHtpDevices.length >= 3 && (
                    <option value={effectiveHtpDevices.join(',')}>
                      {effectiveHtpDevices.join(',')}
                    </option>
                  )}
                </select>
              )}
            </div>
          </div>
        ) : (
          <p className="text-[12px] text-[var(--kora-text-muted)]">
            Lana 이미지 스튜디오에서 로컬 SD 모델을 선택하면 Hexagon NPU 가속을 바로 전환할 수 있습니다.
          </p>
        )}
      </div>

      {/* 2. General On-Device Dense Model Acceleration */}
      <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-[var(--kora-accent)]" />
            <span>온디바이스 언어 모델 가속</span>
          </span>
          <button
            type="button"
            onClick={() =>
              onUpdateSettings({
                llamaAccelerator: isLlamaHexagon ? 'auto' : 'hexagon',
                ...(!isLlamaHexagon && settings.nGpuLayers === 0 ? { nGpuLayers: -1 } : {}),
              })
            }
            className={`min-h-[36px] px-2.5 rounded-lg text-[12px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
              isLlamaHexagon
                ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                : 'kora-btn-glass text-slate-700 dark:text-slate-200'
            }`}
          >
            {isLlamaHexagon ? 'Hexagon 우선 켜짐' : 'Hexagon 우선 켜기'}
          </button>
        </div>

        <div className="grid grid-cols-6 sm:grid-cols-5 gap-1.5">
          {acceleratorOptions.map((opt, idx) => {
            const active = (settings.llamaAccelerator || 'auto') === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    llamaAccelerator: opt.id,
                    ...(opt.id === 'hexagon' && settings.nGpuLayers === 0
                      ? { nGpuLayers: -1 }
                      : {}),
                  })
                }
                className={`${
                  idx < 3 ? 'col-span-2' : 'col-span-3'
                } sm:col-span-1 min-h-[38px] px-2 rounded-lg text-[12px] font-medium whitespace-nowrap transition-colors ${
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

        <p className="text-[12px] text-[var(--kora-text-muted)]">
          모바일에서는 일반 Dense GGUF·LiteRT 모델 중심으로 가볍게 구동하며, 대형 MoE 모델은 PC 서버 연동에서 CUDA BigMoeOnEdge로 실행할 수 있습니다.
        </p>

        {isNative && activeLocalModel && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--kora-border)]">
            <span className="text-[12px] text-[var(--kora-text-secondary)] truncate">
              현재 로컬 모델: <strong className="text-[var(--kora-text)]">{activeLocalModel.name || activeLocalModel.fileName}</strong>
            </span>
            <button
              type="button"
              disabled={reloadingEngine}
              onClick={() => void handleReloadLocalModel()}
              className="kora-btn-primary h-8 px-3 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {reloadingEngine ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Play className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{reloadingEngine ? '적용 중...' : '가속 설정 적용 · 재시작'}</span>
            </button>
          </div>
        )}

        {engineNotice && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-[12px] text-emerald-700 dark:text-emerald-300">
            {engineNotice}
          </div>
        )}
        {engineError && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[12px] text-rose-600 dark:text-rose-300 whitespace-pre-wrap font-mono break-all max-h-40 overflow-y-auto">
            {engineError}
          </div>
        )}
      </div>
    </div>
  );
};
