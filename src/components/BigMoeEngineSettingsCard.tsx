import React from 'react';
import {
  Check,
  Cpu,
  HardDrive,
  Layers,
  ShieldCheck,
} from 'lucide-react';
import type { EngineSettings } from '../types/studio';
import type { OnDeviceEngineStatus } from '../utils/nativeBridge';

interface BigMoeEngineSettingsCardProps {
  settings: EngineSettings;
  engineStatus: OnDeviceEngineStatus | null;
  isNative: boolean;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
}

export const BigMoeEngineSettingsCard: React.FC<BigMoeEngineSettingsCardProps> = ({
  settings,
  engineStatus,
  isNative,
  onUpdateSettings,
}) => {
  const activeEngine = settings.localLlmEngine === 'bmoe' ? 'bmoe' : 'llama.cpp';

  const hasEmbeddedBmoe = Boolean(engineStatus?.hasBmoeBinary);
  const bmoeVersion = (engineStatus?.bmoeVersion || '0.59.0').trim().replace(/^v/i, '');
  const bmoeRunning = Boolean(engineStatus?.bmoeRunning);
  const llamaSupportsNoRepack = Boolean(engineStatus?.llamaSupportsNoRepack);

  return (
    <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <Layers className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
            <p className="text-xs font-semibold text-[var(--kora-text)]">
              로컬 GGUF 실행 엔진
            </p>
            {bmoeRunning && (
              <span className="px-2 py-0.5 rounded-md text-[10.5px] font-medium bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                내장 bmoe-server 실행 중
              </span>
            )}
          </div>
          <p className="text-[11px] text-[var(--kora-text-muted)] mt-0.5">
            26B~40B+ 대형 MoE 모델의 LMKD 강제종료를 막으려면 BigMoeOnEdge 스트리밍 엔진을 선택하세요
          </p>
        </div>
        {llamaSupportsNoRepack && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)]">
            <ShieldCheck className="w-3 h-3 shrink-0" />
            llama --no-repack 보호 활성
          </span>
        )}
      </div>

      {/* 2-way Local GGUF Engine Selector */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => onUpdateSettings({ localLlmEngine: 'llama.cpp' })}
          className={`p-3 rounded-xl border text-left transition-colors ${
            activeEngine === 'llama.cpp'
              ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]'
              : 'border-[var(--kora-border)] bg-[var(--kora-surface-2)]/60 hover:bg-[var(--kora-surface-2)]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--kora-text)]">
              <Cpu className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
              llama.cpp (표준)
            </span>
            {activeEngine === 'llama.cpp' && (
              <Check className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
            )}
          </div>
          <p className="text-[11px] text-[var(--kora-text-secondary)] mt-1 leading-relaxed">
            일반 Dense 및 소형 MoE 모델용 기본 엔진 · 압박 시 CPU mmap + --no-repack 자동 보호
          </p>
        </button>

        <button
          type="button"
          onClick={() => onUpdateSettings({ localLlmEngine: 'bmoe' })}
          className={`p-3 rounded-xl border text-left transition-colors ${
            activeEngine === 'bmoe'
              ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]'
              : 'border-[var(--kora-border)] bg-[var(--kora-surface-2)]/60 hover:bg-[var(--kora-surface-2)]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--kora-text)]">
              <HardDrive className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
              BigMoeOnEdge (대용량 MoE 스트리밍)
            </span>
            {activeEngine === 'bmoe' && (
              <Check className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
            )}
          </div>
          <p className="text-[11px] text-[var(--kora-text-secondary)] mt-1 leading-relaxed">
            고정 전문가 LRU 캐시 + 플래시 직접 스트리밍 · 12~16GB 기기에서 26B~40B+ MoE 안정 실행
          </p>
        </button>
      </div>

      {/* BigMoeOnEdge Configuration Panel */}
      {activeEngine === 'bmoe' && (
        <div className="pt-2.5 border-t border-[var(--kora-border)] space-y-3">
          {/* Embedded runtime status */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span
              className={`px-2 py-0.5 rounded-md font-medium ${
                hasEmbeddedBmoe
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)]'
              }`}
            >
              내장 bmoe-server: {hasEmbeddedBmoe ? '탑재됨' : isNative ? '미탑재' : 'APK 전용'}
            </span>
            <span className="px-2 py-0.5 rounded-md font-mono text-[10.5px] bg-[var(--kora-surface-2)] text-[var(--kora-text-muted)]">
              v{bmoeVersion}
            </span>
            {hasEmbeddedBmoe && (
              <span className="px-2 py-0.5 rounded-md text-[10.5px] bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)]">
                Hexagon NPU · Vulkan · CPU 스트리밍
              </span>
            )}
          </div>

          {/* Expert Cache & Prefill Device */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[var(--kora-text-secondary)]">
                전문가 LRU 캐시 상한 (MiB · 0 = 자동)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  max={65536}
                  step={256}
                  value={settings.bmoeCacheMb ?? 0}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    onUpdateSettings({
                      bmoeCacheMb: Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0,
                    });
                  }}
                  className="kora-input h-9 w-24 px-2.5 rounded-xl text-xs font-mono tabular-nums text-[var(--kora-text)]"
                />
                <div className="flex items-center gap-1 flex-wrap">
                  {[
                    { label: '자동', val: 0 },
                    { label: '2G', val: 2048 },
                    { label: '4G', val: 4096 },
                    { label: '6G', val: 6144 },
                  ].map((chip) => (
                    <button
                      key={chip.val}
                      type="button"
                      onClick={() => onUpdateSettings({ bmoeCacheMb: chip.val })}
                      className={`h-7 px-2 rounded-lg text-[10.5px] font-medium transition-colors ${
                        (settings.bmoeCacheMb ?? 0) === chip.val
                          ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                          : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[var(--kora-text-secondary)]">
                프리필 가속 장치
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'auto', label: '자동 (NPU/GPU)' },
                    { id: 'cpu', label: 'CPU 전용' },
                  ] as const
                ).map((opt) => {
                  const selected = (settings.bmoePrefillDevice || 'auto') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateSettings({ bmoePrefillDevice: opt.id })}
                      className={`h-9 px-2.5 rounded-xl text-xs font-medium transition-colors ${
                        selected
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

          {/* Auto fallback switch */}
          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="min-w-0">
              <p className="text-xs font-medium text-[var(--kora-text)]">
                실행 실패 시 llama-server 자동 폴백
              </p>
              <p className="text-[11px] text-[var(--kora-text-muted)]">
                내장 bmoe-server 초기화에 실패할 때 기존 내장 llama-server로 자동 전환
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.bmoeAutoFallbackToLlama !== false}
              data-checked={settings.bmoeAutoFallbackToLlama !== false ? 'true' : 'false'}
              onClick={() =>
                onUpdateSettings({
                  bmoeAutoFallbackToLlama: settings.bmoeAutoFallbackToLlama === false,
                })
              }
              className="kora-toggle shrink-0"
            >
              <span
                className={`inline-block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                  settings.bmoeAutoFallbackToLlama !== false ? 'translate-x-5' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
