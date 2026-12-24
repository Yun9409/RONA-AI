import React from 'react';
import { Cpu, Layers, Trash2, Zap } from 'lucide-react';
import type { EngineSettings, LlamaMoeMode, SdModelConfig } from '../types/studio';
import type { OnDeviceEngineStatus } from '../utils/nativeBridge';

interface HexagonMoeSettingsModuleProps {
  settings: EngineSettings;
  engineStatus: OnDeviceEngineStatus | null;
  selectedSdModel?: SdModelConfig | null;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onSelectSdBackend?: (backend: string) => void;
  onUpdateSdDevices?: (devices: string) => void;
  onUninstallModule?: () => void;
}

const MOE_MODE_OPTIONS: Array<{ id: LlamaMoeMode; label: string; desc: string }> = [
  {
    id: 'auto',
    label: '자동 감지',
    desc: '현재 기기의 가용 메모리·CPU·GPU·NPU를 런타임 감지해 자동 적용합니다.',
  },
  {
    id: 'all_cpu',
    label: '전체 CPU 배치',
    desc: 'MoE 전문가 가중치를 CPU 메모리에 배치해 가속기 메모리 부담을 줄입니다.',
  },
  {
    id: 'partial_cpu',
    label: '일부 계층 CPU',
    desc: '지정한 개수의 MoE 계층만 CPU에 분산 배치합니다.',
  },
  {
    id: 'off',
    label: '사용 안 함',
    desc: 'MoE CPU 오프로드를 끄고 기본 가속기 정책을 따릅니다.',
  },
];

function formatRecommendedModeLabel(mode?: string, nLayers?: number): string {
  if (mode === 'all_cpu') return '전체 CPU 배치';
  if (mode === 'partial_cpu') {
    const count = typeof nLayers === 'number' && nLayers > 0 ? nLayers : 8;
    return `일부 계층 CPU · ${count}계층`;
  }
  return '가속기 우선 배치';
}

export const HexagonMoeSettingsModule: React.FC<HexagonMoeSettingsModuleProps> = ({
  settings,
  engineStatus,
  selectedSdModel,
  onUpdateSettings,
  onSelectSdBackend,
  onUpdateSdDevices,
  onUninstallModule,
}) => {
  const currentMoeMode: LlamaMoeMode = settings.llamaMoeMode || 'auto';
  const currentNCpuMoe =
    typeof settings.llamaNCpuMoe === 'number' && Number.isFinite(settings.llamaNCpuMoe)
      ? Math.max(0, Math.min(64, Math.round(settings.llamaNCpuMoe)))
      : 0;
  const recommendedNCpuMoe = engineStatus?.recommendedNCpuMoe || 8;
  const effectiveNCpuMoe = currentNCpuMoe > 0 ? currentNCpuMoe : recommendedNCpuMoe;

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
      ? (sdHasHexagon || rawEffectiveHtp.length > 0 ? ['HTP0'] : [])
      : rawEffectiveHtp.slice(0, detectedCdspCount);
  const supportsMultiHtp = detectedCdspCount >= 2 && effectiveHtpDevices.length >= 2;
  const hexagonArch = engineStatus?.sdHexagonArch || 0;
  const isLlamaHexagon = settings.llamaAccelerator === 'hexagon';

  return (
    <div className="rounded-2xl border border-[#3B9EFF]/25 bg-[#3B9EFF]/[0.05] dark:bg-[#3B9EFF]/[0.07] p-3.5 space-y-3.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            <Zap className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
              Hexagon 가속 · MoE 설정 모듈
            </span>
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-[#3B9EFF]/15 text-[#2563EB] dark:text-[#78C2FF]">
              선택 모듈
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            내장 Hexagon NPU 가속과 MoE 전문가 오프로드 정책을 직접 제어합니다.
          </p>
        </div>
        {onUninstallModule && (
          <button
            type="button"
            onClick={onUninstallModule}
            className="kora-btn-glass px-2 py-1 rounded-lg text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 hover:text-rose-500 flex items-center gap-1 shrink-0"
            title="설정 모듈 제거"
          >
            <Trash2 className="w-3 h-3" />
            <span>모듈 제거</span>
          </button>
        )}
      </div>

      {/* Runtime Hardware Detection Summary */}
      {engineStatus && (
        <div className="rounded-xl bg-white/60 dark:bg-black/25 border border-slate-200/70 dark:border-white/[0.06] p-2.5 space-y-1 text-[11px]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 dark:text-slate-300 font-mono">
            <span>
              가용 메모리 {engineStatus.freeRamGB.toFixed(1)} / {engineStatus.totalRamGB.toFixed(1)} GB
            </span>
            <span>CPU {engineStatus.cpuCores}코어</span>
            <span>
              Hexagon NPU {llamaHasHexagon || sdHasHexagon ? '감지됨' : '미감지'}
              {hexagonArch > 0 ? ` · v${hexagonArch}` : ''}
            </span>
          </div>
          <p className="text-slate-600 dark:text-slate-300">
            런타임 권장 MoE 설정:{' '}
            <strong className="text-slate-900 dark:text-white">
              {formatRecommendedModeLabel(
                engineStatus.recommendedMoeMode,
                engineStatus.recommendedNCpuMoe
              )}
            </strong>
            {engineStatus.recommendedMoeReason ? ` — ${engineStatus.recommendedMoeReason}` : ''}
          </p>
        </div>
      )}

      {/* Hexagon NPU Controls */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-[#3B9EFF]" />
            <span>Hexagon NPU 가속</span>
          </span>
          <button
            type="button"
            onClick={() =>
              onUpdateSettings({
                llamaAccelerator: isLlamaHexagon ? 'auto' : 'hexagon',
                ...(!isLlamaHexagon && settings.nGpuLayers === 0 ? { nGpuLayers: -1 } : {}),
              })
            }
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
              isLlamaHexagon
                ? 'bg-[#3B9EFF] text-white'
                : 'kora-btn-glass text-slate-700 dark:text-slate-200'
            }`}
          >
            {isLlamaHexagon ? 'LLM Hexagon 우선 켜짐' : 'LLM Hexagon 우선 켜기'}
          </button>
        </div>

        {selectedSdModel && selectedSdModel.kind !== 'api' && onSelectSdBackend && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/60 dark:border-white/[0.06]">
            <div className="min-w-0 space-y-0.5">
              <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300 block truncate">
                이미지 모델 · {selectedSdModel.name}
              </span>
              {effectiveHtpDevices.length > 0 && (
                supportsMultiHtp ? (
                  <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                    감지된 HTP ({detectedCdspCount} CDSP): {effectiveHtpDevices.join(', ')}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF]">
                    HTP0 · 단일 CDSP
                  </span>
                )
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onSelectSdBackend(
                    selectedSdModel.backend === 'hexagon' ? 'default' : 'hexagon'
                  )
                }
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                  selectedSdModel.backend === 'hexagon'
                    ? 'bg-[#3B9EFF] text-white'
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
                  className="px-2 py-1 rounded-lg text-[11px] bg-white/80 dark:bg-white/[0.08] border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200"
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
        )}
      </div>

      {/* MoE Expert Offload Controls */}
      <div className="space-y-2 pt-2 border-t border-slate-200/60 dark:border-white/[0.06]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-[#3B9EFF]" />
            <span>MoE 전문가 오프로드</span>
          </span>
          {engineStatus && engineStatus.llamaSupportsCpuMoe === false && (
            <span className="text-[10.5px] text-amber-600 dark:text-amber-300">
              엔진 플래그 확인 대기
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {MOE_MODE_OPTIONS.map((opt) => {
            const active = currentMoeMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    llamaMoeMode: opt.id,
                    ...(opt.id === 'partial_cpu' && currentNCpuMoe <= 0
                      ? { llamaNCpuMoe: recommendedNCpuMoe }
                      : {}),
                  })
                }
                className={`min-h-[36px] px-2 rounded-xl text-[11px] font-semibold transition-colors ${
                  active
                    ? 'kora-btn-primary'
                    : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {MOE_MODE_OPTIONS.find((o) => o.id === currentMoeMode)?.desc}
        </p>

        {currentMoeMode === 'partial_cpu' && (
          <div className="flex items-center gap-3 pt-1">
            <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
              CPU 배치 MoE 계층 수
            </label>
            <input
              type="range"
              min={1}
              max={48}
              step={1}
              value={effectiveNCpuMoe}
              onChange={(e) =>
                onUpdateSettings({
                  llamaNCpuMoe: Math.max(1, Math.min(48, Number(e.target.value) || 1)),
                })
              }
              className="flex-1 accent-[#3B9EFF]"
            />
            <span className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 w-10 text-right tabular-nums">
              {effectiveNCpuMoe}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
