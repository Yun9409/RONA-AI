import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Cpu,
  HardDrive,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type { EngineSettings, LlamaMoeMode, LocalModel, SdModelConfig } from '../types/studio';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type BmoeDiagnosticsSnapshot,
  type FastModelMigrationStatus,
  type FastModelStorageInfo,
  type OnDeviceEngineStatus,
  type StartLlamaResult,
} from '../utils/nativeBridge';
import {
  isMmprojModelFile,
  reloadLocalLlmWithLifecycle,
  runWithLocalLlmLifecycle,
  syncActiveLlamaRuntimeFromStatus,
  syncActiveLiteRtRuntimeFromStatus,
} from '../utils/onDeviceLifecycle';
import { sendLocalLlmChat } from '../utils/pcServerRouting';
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

const DENSE_WEIGHTS_OPTIONS: Array<{
  id: 'auto' | 'anon' | 'mmap' | 'warm';
  label: string;
  hint: string;
}> = [
  { id: 'anon', label: 'anon (권장)', hint: '밀집 가중치를 익명 RAM에 복사해 LMKD 페이지 회수를 방어' },
  { id: 'auto', label: 'auto', hint: '플래너 측정값에 맡김 (--dense-weights 미지정)' },
  { id: 'mmap', label: 'mmap', hint: '파일 매핑 유지 (초기 로드 빠름, 압박 시 스래싱 가능)' },
  { id: 'warm', label: 'warm', hint: '파일 매핑 후 선읽기 (RAM 여유가 충분할 때 적합)' },
];

const DROP_COLD_OPTIONS: Array<{ val: number; label: string }> = [
  { val: 0, label: '끄기 (0)' },
  { val: 0.1, label: '0.10' },
  { val: 0.25, label: '0.25' },
  { val: 0.5, label: '0.50' },
];

const BMOE_MANUAL_THREAD_OPTIONS = [2, 3, 4, 5, 6] as const;

function formatRecommendedModeLabel(mode?: string, nLayers?: number): string {
  if (mode === 'all_cpu') return '전체 CPU 배치';
  if (mode === 'partial_cpu') {
    const count = typeof nLayers === 'number' && nLayers > 0 ? nLayers : 8;
    return `일부 계층 CPU · ${count}계층`;
  }
  return '가속기 우선 배치';
}

function formatBytesGB(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.00 GB';
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatSpeedMBps(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 MB/s';
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

function isFusePathString(p?: string): boolean {
  if (!p) return false;
  const norm = p.replace(/\\/g, '/').toLowerCase();
  return (
    norm.startsWith('/storage/emulated/') ||
    norm.startsWith('/sdcard/') ||
    norm.startsWith('/mnt/sdcard/')
  );
}

export const HexagonMoeSettingsModule: React.FC<HexagonMoeSettingsModuleProps> = ({
  settings,
  engineStatus,
  models = [],
  selectedSdModel,
  onUpdateSettings,
  onUpdateModel,
  onRefreshEngineStatus,
  onSelectSdBackend,
  onUpdateSdDevices,
  onUninstallModule,
}) => {
  const isNative = isNativeAndroidApp();
  const activeEngine = settings.localLlmEngine === 'bmoe' ? 'bmoe' : 'llama.cpp';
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
      ? sdHasHexagon || rawEffectiveHtp.length > 0
        ? ['HTP0']
        : []
      : rawEffectiveHtp.slice(0, detectedCdspCount);
  const supportsMultiHtp = detectedCdspCount >= 2 && effectiveHtpDevices.length >= 2;
  const hexagonArch = engineStatus?.sdHexagonArch || 0;
  const isLlamaHexagon = settings.llamaAccelerator === 'hexagon';

  const hasEmbeddedBmoe = Boolean(engineStatus?.hasBmoeBinary);
  const bmoeVersion = (engineStatus?.bmoeVersion || '0.59.0').trim().replace(/^v/i, '');
  const bmoeRunning = Boolean(engineStatus?.bmoeRunning);
  const llamaRunning = Boolean(engineStatus?.llamaRunning);
  const liteRtLoaded = Boolean(engineStatus?.liteRtLoaded);

  const ggufModels = useMemo(
    () =>
      models.filter(
        (m) =>
          m.category === 'llm' &&
          Boolean(m.filePath) &&
          !isSdVaultModelPath(m.filePath) &&
          !isMmprojModelFile(m.fileName) &&
          (m.format === 'GGUF' || /\.gguf$/i.test(m.fileName))
      ),
    [models]
  );

  const activeGgufModel = useMemo(
    () =>
      ggufModels.find((m) => m.id === settings.activeLocalModelId) ||
      ggufModels[0] ||
      null,
    [ggufModels, settings.activeLocalModelId]
  );

  const [bmoeDiag, setBmoeDiag] = useState<BmoeDiagnosticsSnapshot | null>(null);
  const [storageInfo, setStorageInfo] = useState<FastModelStorageInfo | null>(null);
  const [migrationStatus, setMigrationStatus] = useState<FastModelMigrationStatus | null>(null);
  const [deleteSourceAfterMove, setDeleteSourceAfterMove] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [migrationNotice, setMigrationNotice] = useState<string | null>(null);
  const [migrationError, setMigrationError] = useState<string | null>(null);

  const [reloadingEngine, setReloadingEngine] = useState(false);
  const [clearingPlan, setClearingPlan] = useState(false);
  const [engineNotice, setEngineNotice] = useState<string | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [testingToken, setTestingToken] = useState(false);
  const [tokenTestStatus, setTokenTestStatus] = useState<string | null>(null);
  const [tokenTestResult, setTokenTestResult] = useState<{
    ok: boolean;
    httpStatus: string;
    latencyMs: number;
    tokPerSec: number | null;
    replyPreview: string;
    endpoint: string;
    error?: string;
  } | null>(null);
  const fastStorageSectionRef = useRef<HTMLDivElement | null>(null);

  const targetModelPath = activeGgufModel?.filePath || engineStatus?.llamaLoadedPath || '';

  const refreshDiagnostics = useCallback(async () => {
    if (!isNative) return;
    if (typeof KoraOnDevice.getBmoeDiagnostics === 'function') {
      try {
        const snap = await KoraOnDevice.getBmoeDiagnostics({
          modelPath: targetModelPath || undefined,
        });
        setBmoeDiag(snap);
      } catch {
        // ignore transient polling failure
      }
    }
  }, [isNative, targetModelPath]);

  const refreshFastStorageInfo = useCallback(async () => {
    if (!isNative || typeof KoraOnDevice.getFastModelStorageInfo !== 'function') return;
    try {
      const info = await KoraOnDevice.getFastModelStorageInfo({
        modelPath: targetModelPath || undefined,
      });
      setStorageInfo(info);
      if (info.migration) {
        setMigrationStatus(info.migration);
      }
    } catch {
      // ignore
    }
  }, [isNative, targetModelPath]);

  useEffect(() => {
    void refreshDiagnostics();
    void refreshFastStorageInfo();
  }, [refreshDiagnostics, refreshFastStorageInfo]);

  // Stream live bmoe-server logs (last 5~8 lines) while loading or running
  useEffect(() => {
    if (!isNative) return;
    const isBusy = reloadingEngine || Boolean(bmoeDiag?.loading) || Boolean(engineStatus?.bmoeLoading);
    const shouldPoll = isBusy || bmoeRunning || activeEngine === 'bmoe';
    if (!shouldPoll) return;
    const intervalMs = isBusy ? 700 : 2500;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void refreshDiagnostics();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isNative, reloadingEngine, bmoeDiag?.loading, engineStatus?.bmoeLoading, bmoeRunning, activeEngine, refreshDiagnostics]);

  // Poll copy progress while fast storage migration is running
  useEffect(() => {
    if (!isNative || !migrating || typeof KoraOnDevice.getFastModelMigrationStatus !== 'function') {
      return;
    }
    const timer = window.setInterval(() => {
      void KoraOnDevice.getFastModelMigrationStatus?.()
        .then((st) => {
          setMigrationStatus(st);
        })
        .catch(() => undefined);
    }, 350);
    return () => window.clearInterval(timer);
  }, [isNative, migrating]);

  const handleMigrateToFastStorage = async () => {
    if (!isNative || !targetModelPath || migrating) return;
    if (typeof KoraOnDevice.migrateModelToFastStorage !== 'function') return;
    setMigrating(true);
    setMigrationNotice(null);
    setMigrationError(null);
    try {
      const res = await KoraOnDevice.migrateModelToFastStorage({
        modelPath: targetModelPath,
        deleteSource: deleteSourceAfterMove,
      });
      setMigrationStatus(res);
      if (res.targetPath && activeGgufModel && onUpdateModel) {
        onUpdateModel({
          ...activeGgufModel,
          filePath: res.targetPath,
        });
      }
      const deletedNote = res.sourceDeleted ? ' · 원본 파일 삭제됨' : ' · 원본 파일 유지됨';
      setMigrationNotice(
        res.alreadyFast
          ? '이미 고속 내부 저장소(models_fast)에 배치된 모델입니다.'
          : `고속 내부 저장소로 이동했습니다 (${res.targetPath}${deletedNote}). 모델을 다시 로드하면 O_DIRECT가 적용됩니다.`
      );
      await refreshFastStorageInfo();
      await refreshDiagnostics();
    } catch (err) {
      setMigrationError(
        err instanceof Error ? err.message : '고속 내부 저장소 이동에 실패했습니다.'
      );
    } finally {
      setMigrating(false);
    }
  };

  const handleCancelMigration = async () => {
    if (!isNative || typeof KoraOnDevice.cancelFastModelMigration !== 'function') return;
    await KoraOnDevice.cancelFastModelMigration().catch(() => undefined);
  };

  const handleReloadWithCurrentSettings = async (forceRemeasure = false) => {
    if (!isNative || !activeGgufModel?.filePath || reloadingEngine) return;
    setReloadingEngine(true);
    setEngineNotice(null);
    setEngineError(null);
    try {
      if (forceRemeasure && typeof KoraOnDevice.clearBmoeCachedPlan === 'function') {
        await KoraOnDevice.clearBmoeCachedPlan();
      }
      const result = await reloadLocalLlmWithLifecycle(settings, models, activeGgufModel);
      const freshStatus = await KoraOnDevice.getEngineStatus().catch(() => null);
      if (freshStatus) {
        syncActiveLiteRtRuntimeFromStatus(freshStatus);
        syncActiveLlamaRuntimeFromStatus(freshStatus);
      }
      onRefreshEngineStatus?.();
      await refreshDiagnostics();
      if (result.engine === 'llama') {
        const res = result.res as StartLlamaResult;
        const label =
          res.engineKind === 'bmoe' || res.engineKind === 'bmoe_external'
            ? 'BigMoeOnEdge'
            : 'llama.cpp';
        setEngineNotice(
          `${label} 로드 완료: ${res.modelName}${res.backend ? ` · ${res.backend}` : ''}`
        );
      } else {
        setEngineNotice(`엔진 적용 완료: ${result.res.modelName}`);
      }
    } catch (err) {
      await refreshDiagnostics();
      setEngineError(
        err instanceof Error ? err.message : '엔진 시작에 실패했습니다.'
      );
    } finally {
      setReloadingEngine(false);
    }
  };

  const handleClearCachedPlanOnly = async () => {
    if (!isNative || clearingPlan || typeof KoraOnDevice.clearBmoeCachedPlan !== 'function') return;
    setClearingPlan(true);
    setEngineNotice(null);
    setEngineError(null);
    try {
      await KoraOnDevice.clearBmoeCachedPlan();
      await refreshDiagnostics();
      setEngineNotice('저장된 하드웨어 플랜을 초기화했습니다. 다음 로드 시 --auto로 다시 측정합니다.');
    } catch (err) {
      setEngineError(err instanceof Error ? err.message : '플랜 초기화에 실패했습니다.');
    } finally {
      setClearingPlan(false);
    }
  };

  const handleQuickTokenTest = async () => {
    if (!isNative || testingToken || reloadingEngine) return;
    setTestingToken(true);
    setTokenTestStatus('채팅 경로로 1토큰 응답 확인 중...');
    setTokenTestResult(null);
    const t0 = performance.now();
    let streamedTps: number | null = null;
    let streamedChunks = 0;
    try {
      const testSettings: EngineSettings = {
        ...settings,
        activeLlmRuntime: 'llama_native',
        pcServerLlmActive: false,
        maxTokens: 16,
        enableThinking: false,
        streamEnabled: true,
        requestTimeoutSec: 90,
      };
      const res = await runWithLocalLlmLifecycle(
        testSettings,
        models,
        () =>
          sendLocalLlmChat(
            testSettings,
            'Reply concisely.',
            [{ role: 'user', content: 'Say OK.' }],
            undefined,
            undefined,
            (upd) => {
              streamedChunks += 1;
              if (typeof upd.tokensPerSec === 'number' && Number.isFinite(upd.tokensPerSec) && upd.tokensPerSec > 0) {
                streamedTps = upd.tokensPerSec;
              }
            },
            {
              activeLocalModelName: activeGgufModel?.fileName || engineStatus?.llamaLoadedModel || undefined,
            }
          ),
        {
          onStatus: (msg) => setTokenTestStatus(msg),
        }
      );
      const elapsedMs = Math.max(1, Math.round(performance.now() - t0));
      const snap = typeof KoraOnDevice.getBmoeDiagnostics === 'function'
        ? await KoraOnDevice.getBmoeDiagnostics({ modelPath: targetModelPath || undefined }).catch(() => null)
        : null;
      if (snap) setBmoeDiag(snap);
      onRefreshEngineStatus?.();
      const estTokens = Math.max(1, streamedChunks, Math.round((res.text || '').trim().length / 3));
      const computedTps =
        streamedTps ?? (elapsedMs > 0 ? Math.round(((estTokens * 1000) / elapsedMs) * 10) / 10 : null);
      const boundPort = snap?.port || bmoeDiag?.port || 8080;
      setTokenTestResult({
        ok: true,
        httpStatus: 'HTTP 200',
        latencyMs: elapsedMs,
        tokPerSec: computedTps,
        replyPreview: (res.text || '').trim().replace(/\s+/g, ' ').slice(0, 64) || '(빈 응답)',
        endpoint: `127.0.0.1:${boundPort}`,
      });
    } catch (err) {
      const elapsedMs = Math.max(1, Math.round(performance.now() - t0));
      await refreshDiagnostics();
      const rawMsg = err instanceof Error ? err.message : String(err || '연결 테스트 실패');
      const httpMatch = rawMsg.match(/HTTP\s+(\d{3})/i);
      setTokenTestResult({
        ok: false,
        httpStatus: httpMatch ? `HTTP ${httpMatch[1]}` : '연결 오류',
        latencyMs: elapsedMs,
        tokPerSec: null,
        replyPreview: '',
        endpoint: `127.0.0.1:${bmoeDiag?.port || 8080}`,
        error: rawMsg,
      });
    } finally {
      setTokenTestStatus(null);
      setTestingToken(false);
    }
  };

  const actualRunningBadge = useMemo(() => {
    if (bmoeRunning || bmoeDiag?.running) {
      return {
        label: bmoeDiag?.activeBackend || engineStatus?.llamaActiveBackend || 'BigMoeOnEdge 실행 중',
        tone: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
      };
    }
    if (llamaRunning) {
      return {
        label: `llama.cpp 실행 중${engineStatus?.llamaActiveBackend ? ` (${engineStatus.llamaActiveBackend})` : ''}`,
        tone: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
      };
    }
    if (liteRtLoaded) {
      return {
        label: `LiteRT-LM 실행 중`,
        tone: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
      };
    }
    return {
      label: '실행 대기 중',
      tone: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
    };
  }, [bmoeRunning, bmoeDiag?.running, bmoeDiag?.activeBackend, llamaRunning, liteRtLoaded, engineStatus?.llamaActiveBackend]);

  const effectiveODirect =
    bmoeDiag && bmoeDiag.oDirect >= 0
      ? bmoeDiag.oDirect
      : typeof engineStatus?.bmoeODirect === 'number'
        ? engineStatus.bmoeODirect
        : -1;
  const effectiveODirectLine = bmoeDiag?.oDirectLine || engineStatus?.bmoeODirectLine || '';
  const effectiveStreamLine = bmoeDiag?.moeStreamLine || engineStatus?.bmoeStreamLine || '';
  const effectiveCacheLine = bmoeDiag?.moeCacheLine || engineStatus?.bmoeCacheLine || '';
  const effectiveIoThreads = bmoeDiag?.ioThreads || engineStatus?.bmoeIoThreads || 0;
  const effectiveCacheAllocMb =
    bmoeDiag?.cacheAllocatedMb || engineStatus?.bmoeCacheAllocatedMb || 0;
  const effectiveExpertCount = bmoeDiag?.expertCount || engineStatus?.bmoeExpertCount || 0;
  const liveLogLines = useMemo(() => {
    const raw = (bmoeDiag?.recentLogs || engineStatus?.bmoeRecentLogs || '').trim();
    if (!raw) return [];
    return raw.split('\n').filter((l) => l.trim().length > 0).slice(-8);
  }, [bmoeDiag?.recentLogs, engineStatus?.bmoeRecentLogs]);

  const modelOnFuse = storageInfo ? storageInfo.isFusePath : isFusePathString(targetModelPath);
  const modelAlreadyFast = Boolean(storageInfo?.isAlreadyFast);
  const currentBmoeThreads =
    typeof settings.bmoeThreads === 'number' && Number.isFinite(settings.bmoeThreads) && settings.bmoeThreads > 0
      ? Math.max(2, Math.min(6, Math.round(settings.bmoeThreads)))
      : 0;
  const currentDenseWeights = settings.bmoeDenseWeights || 'anon';
  const currentDropCold =
    typeof settings.bmoeDropColdExperts === 'number' && Number.isFinite(settings.bmoeDropColdExperts)
      ? Math.max(0, Math.min(1, settings.bmoeDropColdExperts))
      : 0;

  return (
    <div className="rounded-2xl border border-[#3B9EFF]/25 bg-[#3B9EFF]/[0.04] dark:bg-[#3B9EFF]/[0.06] p-3.5 space-y-4">
      {/* Header & Actual Running Engine Badge */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <Zap className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
              Hexagon · MoE 통합 제어
            </span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${actualRunningBadge.tone}`}>
              {actualRunningBadge.label}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            BigMoeOnEdge 스트리밍, 고속 내부 저장소 이동, 실시간 진단, Hexagon NPU 및 MoE 오프로드를 한 곳에서 관리합니다.
          </p>
        </div>
        {onUninstallModule && (
          <button
            type="button"
            onClick={onUninstallModule}
            className="kora-btn-glass px-2 py-1 rounded-lg text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 hover:text-rose-500 flex items-center gap-1 shrink-0"
            title="타일 숨기기"
          >
            <Trash2 className="w-3 h-3" />
            <span>타일 제거</span>
          </button>
        )}
      </div>

      {/* Runtime Hardware Detection Summary */}
      {engineStatus && (
        <div className="rounded-xl bg-white/70 dark:bg-black/25 border border-slate-200/70 dark:border-white/[0.06] p-2.5 space-y-1 text-[11px]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 dark:text-slate-300 font-mono">
            <span>
              가용 RAM {engineStatus.freeRamGB.toFixed(1)} / {engineStatus.totalRamGB.toFixed(1)} GB
            </span>
            <span>CPU {engineStatus.cpuCores}코어</span>
            <span>
              Hexagon NPU {llamaHasHexagon || sdHasHexagon ? '감지됨' : '미감지'}
              {hexagonArch > 0 ? ` · v${hexagonArch}` : ''}
            </span>
          </div>
          <p className="text-slate-600 dark:text-slate-300">
            런타임 권장 MoE 정책:{' '}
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

      {/* 1. Local GGUF Engine Selector (llama.cpp vs BigMoeOnEdge) */}
      <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
            <span className="text-xs font-semibold text-[var(--kora-text)]">
              로컬 GGUF 실행 엔진
            </span>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap text-[10.5px]">
            <span
              className={`px-2 py-0.5 rounded-md font-medium ${
                hasEmbeddedBmoe
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)]'
              }`}
            >
              bmoe-server: {hasEmbeddedBmoe ? `v${bmoeVersion}` : isNative ? '미탑재' : 'APK 전용'}
            </span>
            {bmoeDiag?.planCached && (
              <span className="px-2 py-0.5 rounded-md font-medium bg-sky-500/15 text-sky-600 dark:text-sky-300">
                하드웨어 플랜 저장됨
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onUpdateSettings({ localLlmEngine: 'llama.cpp' })}
            className={`p-2.5 rounded-xl border text-left transition-colors ${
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
              일반 Dense 및 소형 MoE 모델용 기본 엔진
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdateSettings({
                localLlmEngine: 'bmoe',
                bmoeAutoFallbackToLlama: false,
              })
            }
            className={`p-2.5 rounded-xl border text-left transition-colors ${
              activeEngine === 'bmoe'
                ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]'
                : 'border-[var(--kora-border)] bg-[var(--kora-surface-2)]/60 hover:bg-[var(--kora-surface-2)]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--kora-text)]">
                <HardDrive className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                BigMoeOnEdge (MoE 스트리밍)
              </span>
              {activeEngine === 'bmoe' && (
                <Check className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
              )}
            </div>
            <p className="text-[11px] text-[var(--kora-text-secondary)] mt-1 leading-relaxed">
              O_DIRECT 전문가 스트리밍 + LRU 캐시 · 실패 시 무음 폴백 차단
            </p>
          </button>
        </div>

        {/* BigMoeOnEdge Verified CLI Options */}
        {activeEngine === 'bmoe' && (
          <div className="pt-2.5 border-t border-[var(--kora-border)] space-y-3">
            {/* --cache-mb */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-[var(--kora-text-secondary)]">
                  전문가 LRU 캐시 (--cache-mb · 0 = 자동)
                </label>
                <span className="text-[10.5px] font-mono text-[var(--kora-text-muted)]">
                  {(settings.bmoeCacheMb ?? 0) === 0 ? 'auto' : `${settings.bmoeCacheMb} MiB`}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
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
                  className="kora-input h-8 w-24 px-2 rounded-lg text-xs font-mono tabular-nums text-[var(--kora-text)]"
                />
                {[
                  { label: '자동', val: 0 },
                  { label: '2G', val: 2048 },
                  { label: '4G', val: 4096 },
                  { label: '6G', val: 6144 },
                  { label: '8G', val: 8192 },
                ].map((chip) => (
                  <button
                    key={chip.val}
                    type="button"
                    onClick={() => onUpdateSettings({ bmoeCacheMb: chip.val })}
                    className={`h-8 px-2.5 rounded-lg text-[11px] font-medium transition-colors ${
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

            {/* --dense-weights */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-[var(--kora-text-secondary)]">
                  밀집 가중치 상주 모드 (--dense-weights)
                </label>
                <span className="text-[10.5px] font-mono text-[var(--kora-text-muted)]">
                  {currentDenseWeights}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {DENSE_WEIGHTS_OPTIONS.map((opt) => {
                  const selected = currentDenseWeights === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateSettings({ bmoeDenseWeights: opt.id })}
                      className={`h-8 px-2 rounded-lg text-[11px] font-medium transition-colors ${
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
              <p className="text-[10.5px] text-[var(--kora-text-muted)]">
                {DENSE_WEIGHTS_OPTIONS.find((o) => o.id === currentDenseWeights)?.hint}
              </p>
            </div>

            {/* Threads (-t): --auto measured priority, manual default 4 (2~6 range) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-[var(--kora-text-secondary)]">
                  연산 스레드 (-t · 수동 기본 4, 2~6 범위)
                </label>
                <span className="text-[10.5px] font-mono text-[var(--kora-text-muted)]">
                  {currentBmoeThreads === 0 ? '--auto 측정 우선' : `${currentBmoeThreads}스레드`}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ bmoeThreads: 0 })}
                  className={`h-8 px-2.5 rounded-lg text-[11px] font-medium transition-colors ${
                    currentBmoeThreads === 0
                      ? 'kora-btn-primary'
                      : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                  }`}
                >
                  자동 (--auto)
                </button>
                {BMOE_MANUAL_THREAD_OPTIONS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => onUpdateSettings({ bmoeThreads: n })}
                    className={`h-8 min-w-[38px] px-2 rounded-lg text-[11px] font-mono font-semibold transition-colors ${
                      currentBmoeThreads === n
                        ? 'kora-btn-primary'
                        : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                    }`}
                  >
                    {n === 4 ? '4 (권장)' : String(n)}
                  </button>
                ))}
              </div>
              <p className="text-[10.5px] text-[var(--kora-text-muted)]">
                모바일 메모리 버스 경합·스로틀링을 막기 위해 --auto 측정값을 우선 따르며 수동 범위는 2~6으로 제한합니다.
              </p>
            </div>

            {/* --drop-cold-experts & --prefill-device */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-[var(--kora-text-secondary)]">
                  콜드 전문가 생략 (--drop-cold-experts)
                </label>
                <div className="grid grid-cols-4 gap-1">
                  {DROP_COLD_OPTIONS.map((opt) => {
                    const selected = Math.abs(currentDropCold - opt.val) < 0.001;
                    return (
                      <button
                        key={opt.val}
                        type="button"
                        onClick={() => onUpdateSettings({ bmoeDropColdExperts: opt.val })}
                        className={`h-8 px-1.5 rounded-lg text-[10.5px] font-medium transition-colors ${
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

              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-[var(--kora-text-secondary)]">
                  프리필 가속 장치 (--prefill-device)
                </label>
                <div className="grid grid-cols-4 gap-1">
                  {(
                    [
                      { id: 'auto', label: '자동' },
                      { id: 'npu', label: 'HTP0' },
                      { id: 'gpu', label: 'Vulkan' },
                      { id: 'cpu', label: 'CPU' },
                    ] as const
                  ).map((opt) => {
                    const selected = (settings.bmoePrefillDevice || 'auto') === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateSettings({ bmoePrefillDevice: opt.id })}
                        className={`h-8 px-1.5 rounded-lg text-[10.5px] font-medium transition-colors ${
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

            {/* Engine Apply / Plan Re-measure Controls */}
            {isNative && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={reloadingEngine || !activeGgufModel}
                  onClick={() => void handleReloadWithCurrentSettings(false)}
                  className="kora-btn-primary h-9 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {reloadingEngine ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <Play className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{reloadingEngine ? '엔진 시작 중...' : '설정 적용 · 재시작'}</span>
                </button>
                <button
                  type="button"
                  disabled={reloadingEngine || clearingPlan || !activeGgufModel}
                  onClick={() => void handleReloadWithCurrentSettings(true)}
                  className="kora-btn-glass h-9 px-3 rounded-xl text-xs font-medium text-[var(--kora-text)] inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                  <span>플랜 재측정</span>
                </button>
                {bmoeDiag?.planCached && (
                  <button
                    type="button"
                    disabled={clearingPlan || reloadingEngine}
                    onClick={() => void handleClearCachedPlanOnly()}
                    className="kora-btn-glass h-9 px-2.5 rounded-xl text-[11px] font-medium text-[var(--kora-text-secondary)] inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <RotateCcw className="w-3 h-3 shrink-0" />
                    <span>캐시 초기화</span>
                  </button>
                )}
              </div>
            )}

            {engineNotice && (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-[11px] text-emerald-700 dark:text-emerald-300">
                {engineNotice}
              </div>
            )}
            {engineError && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[11px] text-rose-600 dark:text-rose-300 whitespace-pre-wrap font-mono break-all max-h-48 overflow-y-auto">
                {engineError}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. Real-time Diagnostics Card (o_direct, moe-stream, moe-cache + live 5~8 line boot log) */}
      <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
            <span className="text-xs font-semibold text-[var(--kora-text)]">
              실시간 MoE 스트리밍 진단
            </span>
          </div>
          {isNative && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={testingToken || reloadingEngine || !activeGgufModel}
                onClick={() => void handleQuickTokenTest()}
                className="kora-btn-primary h-7 px-2.5 rounded-lg text-[10.5px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
              >
                {testingToken ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Zap className="w-3 h-3" />
                )}
                <span>{testingToken ? '테스트 중...' : '연결·속도 1토큰 테스트'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void refreshDiagnostics();
                  void refreshFastStorageInfo();
                }}
                className="kora-btn-glass h-7 px-2 rounded-lg text-[10.5px] font-medium text-[var(--kora-text-secondary)] inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                <span>새로고침</span>
              </button>
            </div>
          )}
        </div>

        {tokenTestStatus && (
          <div className="rounded-xl border border-sky-500/25 bg-sky-500/10 px-2.5 py-1.5 text-[11px] font-mono text-sky-700 dark:text-sky-300 flex items-center gap-1.5">
            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
            <span className="truncate">{tokenTestStatus}</span>
          </div>
        )}

        {tokenTestResult && (
          <div
            className={`rounded-xl border px-2.5 py-2 text-[11px] space-y-1 ${
              tokenTestResult.ok
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-200'
            }`}
          >
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono font-semibold">
              <span>{tokenTestResult.httpStatus}</span>
              <span>{tokenTestResult.endpoint}</span>
              {tokenTestResult.tokPerSec !== null && <span>{tokenTestResult.tokPerSec} tok/s</span>}
              <span>{tokenTestResult.latencyMs}ms</span>
            </div>
            {tokenTestResult.ok ? (
              <div className="text-[10.5px] font-mono opacity-90 truncate">
                응답: {tokenTestResult.replyPreview}
              </div>
            ) : (
              <div className="text-[10.5px] font-mono break-all whitespace-pre-wrap">
                {tokenTestResult.error}
              </div>
            )}
          </div>
        )}

        {/* 3 Key Telemetry Pills */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
          <div className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-2)]/60 p-2 space-y-0.5">
            <span className="text-[10px] text-[var(--kora-text-muted)] block">o_direct 상태</span>
            <span
              className={`font-mono font-semibold ${
                effectiveODirect === 1
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : effectiveODirect === 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-[var(--kora-text-secondary)]'
              }`}
            >
              {effectiveODirect === 1
                ? 'o_direct=1 (직접 I/O)'
                : effectiveODirect === 0
                  ? 'o_direct=0 (버퍼드 강등)'
                  : '측정 대기'}
            </span>
            {effectiveIoThreads > 0 && (
              <span className="text-[10px] font-mono text-[var(--kora-text-muted)] block">
                lanes={effectiveIoThreads}
                {effectiveExpertCount > 0 ? ` · experts=${effectiveExpertCount}` : ''}
              </span>
            )}
            {effectiveODirectLine && (
              <span className="text-[9.5px] font-mono text-[var(--kora-text-muted)] block truncate" title={effectiveODirectLine}>
                {effectiveODirectLine}
              </span>
            )}
          </div>

          <div className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-2)]/60 p-2 space-y-0.5">
            <span className="text-[10px] text-[var(--kora-text-muted)] block">moe-stream</span>
            <span className="font-mono text-[10.5px] text-[var(--kora-text)] break-words block">
              {effectiveStreamLine
                ? effectiveStreamLine.replace(/^.*moe-stream:\s*/i, '')
                : bmoeRunning
                  ? '첫 토큰 생성 후 표시'
                  : '실행 대기'}
            </span>
          </div>

          <div className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-2)]/60 p-2 space-y-0.5">
            <span className="text-[10px] text-[var(--kora-text-muted)] block">moe-cache</span>
            <span className="font-mono text-[10.5px] text-[var(--kora-text)] break-words block">
              {effectiveCacheLine
                ? effectiveCacheLine.replace(/^.*moe-cache:\s*/i, '')
                : effectiveCacheAllocMb > 0
                  ? `할당 ${effectiveCacheAllocMb} MiB`
                  : '실행 대기'}
            </span>
          </div>
        </div>

        {/* o_direct=0 FUSE Warning + Direct Shortcut */}
        {effectiveODirect === 0 && (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-[11px] text-amber-800 dark:text-amber-200 leading-relaxed">
                <strong>FUSE 경로 경고 (o_direct=0):</strong> /storage/emulated/0 경로에서는 O_DIRECT가 버퍼드 I/O로 강등되어 속도와 메모리 효율이 급락합니다. 모델을 앱 내부 f2fs 저장소로 이동하세요.
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                fastStorageSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                if (isNative && targetModelPath && !modelAlreadyFast && !migrating) {
                  void handleMigrateToFastStorage();
                }
              }}
              className="h-8 px-3 rounded-lg bg-amber-500 text-white text-[11px] font-semibold hover:bg-amber-600 shrink-0 transition-colors"
            >
              고속 내부 저장소로 이동
            </button>
          </div>
        )}

        {bmoeDiag?.planSummary && (
          <p className="text-[10.5px] font-mono text-[var(--kora-text-muted)] truncate">
            {bmoeDiag.planReused ? '[플랜 재사용] ' : ''}
            {bmoeDiag.planSummary}
          </p>
        )}

        {/* Live Boot / Plan / Cache Log Stream (last 5~8 lines) */}
        {(reloadingEngine || bmoeDiag?.loading || liveLogLines.length > 0) && (
          <div className="rounded-xl border border-[var(--kora-border)] bg-slate-950/90 text-slate-200 p-2.5 space-y-1">
            <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
              <span className="inline-flex items-center gap-1 font-semibold">
                <Terminal className="w-3 h-3 text-[#3B9EFF]" />
                bmoe-server 실시간 로그 ({liveLogLines.length}줄)
              </span>
              {(reloadingEngine || bmoeDiag?.loading) && (
                <span className="inline-flex items-center gap-1 text-[#7CC4FF]">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  로딩 · 플랜 측정 중
                </span>
              )}
            </div>
            <pre className="text-[10px] leading-relaxed font-mono whitespace-pre-wrap break-all text-slate-200/95 max-h-36 overflow-y-auto">
              {liveLogLines.length > 0
                ? liveLogLines.join('\n')
                : 'bmoe-server 시작 대기 중...'}
            </pre>
          </div>
        )}
      </div>

      {/* 3. Fast Internal Storage Migration Card (filesDir/models_fast) */}
      <div
        ref={fastStorageSectionRef}
        className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3 space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            <HardDrive className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
            <span className="text-xs font-semibold text-[var(--kora-text)]">
              고속 내부 저장소 (f2fs · O_DIRECT)
            </span>
          </div>
          {targetModelPath && (
            <span
              className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                modelAlreadyFast
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : modelOnFuse
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)]'
              }`}
            >
              {modelAlreadyFast ? '고속 내부 저장소 적용됨' : modelOnFuse ? 'FUSE 경로 (/storage/emulated/0)' : '일반 경로'}
            </span>
          )}
        </div>

        <p className="text-[11px] text-[var(--kora-text-muted)] leading-relaxed">
          대형 MoE GGUF 모델을 앱 내부 f2fs 폴더(models_fast)로 옮겨 Android FUSE 계층의 O_DIRECT 강등을 피합니다.
        </p>

        {activeGgufModel ? (
          <div className="rounded-xl bg-[var(--kora-surface-2)]/60 border border-[var(--kora-border)] p-2.5 space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--kora-text)] truncate">
                {activeGgufModel.name || activeGgufModel.fileName}
              </span>
              {storageInfo && storageInfo.modelSizeBytes > 0 && (
                <span className="font-mono text-[10.5px] text-[var(--kora-text-secondary)] shrink-0">
                  {formatBytesGB(storageInfo.modelSizeBytes)}
                </span>
              )}
            </div>
            <p className="text-[10px] font-mono text-[var(--kora-text-muted)] break-all">
              {targetModelPath}
            </p>
            {storageInfo && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono text-[var(--kora-text-secondary)] pt-0.5">
                <span>내부 여유 용량: {formatBytesGB(storageInfo.freeBytes)}</span>
                {!modelAlreadyFast && !storageInfo.hasEnoughSpace && (
                  <span className="text-rose-500 font-semibold">여유 용량 부족 (모델+512MB 필요)</span>
                )}
              </div>
            )}
          </div>
        ) : (
          <p className="text-[11px] text-[var(--kora-text-muted)]">
            먼저 모델 허브에서 로컬 GGUF 모델을 선택해 주세요.
          </p>
        )}

        {activeGgufModel && !modelAlreadyFast && (
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-[11px] text-[var(--kora-text-secondary)] select-none cursor-pointer">
              <input
                type="checkbox"
                checked={deleteSourceAfterMove}
                disabled={migrating}
                onChange={(e) => setDeleteSourceAfterMove(e.target.checked)}
                className="rounded border-[var(--kora-border)] accent-[#3B9EFF]"
              />
              <span>이동 완료 및 크기 검증 후 원본 파일 삭제 (저장 공간 절약)</span>
            </label>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={
                  !isNative ||
                  migrating ||
                  (storageInfo !== null && !storageInfo.hasEnoughSpace)
                }
                onClick={() => void handleMigrateToFastStorage()}
                className="kora-btn-primary h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {migrating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <HardDrive className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{migrating ? '고속 내부 저장소로 이동 중...' : '고속 내부 저장소로 이동'}</span>
              </button>
              {migrating && (
                <button
                  type="button"
                  onClick={() => void handleCancelMigration()}
                  className="kora-btn-glass h-9 px-3 rounded-xl text-xs font-medium text-rose-500 inline-flex items-center gap-1"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>취소</span>
                </button>
              )}
            </div>
          </div>
        )}

        {migrating && migrationStatus && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[10.5px] font-mono text-[var(--kora-text-secondary)]">
              <span>
                {formatBytesGB(migrationStatus.copiedBytes)} / {formatBytesGB(migrationStatus.totalBytes)}
              </span>
              <span>
                {migrationStatus.percent}% · {formatSpeedMBps(migrationStatus.speedBytesPerSec)}
              </span>
            </div>
            <div className="h-2 rounded-full bg-[var(--kora-surface-2)] overflow-hidden">
              <div
                className="h-full bg-[#3B9EFF] transition-all duration-200"
                style={{ width: `${Math.min(100, Math.max(0, migrationStatus.percent))}%` }}
              />
            </div>
          </div>
        )}

        {migrationNotice && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-[11px] text-emerald-700 dark:text-emerald-300">
            {migrationNotice}
          </div>
        )}
        {migrationError && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[11px] text-rose-600 dark:text-rose-300">
            {migrationError}
          </div>
        )}
      </div>

      {/* 4. Hexagon NPU Controls (LLM + SD) */}
      <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3 space-y-2.5">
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
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/60 dark:border-white/[0.06]">
            <div className="min-w-0 space-y-0.5">
              <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300 block truncate">
                이미지 모델 · {selectedSdModel.name}
              </span>
              {effectiveHtpDevices.length > 0 &&
                (supportsMultiHtp ? (
                  <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                    감지된 HTP ({detectedCdspCount} CDSP): {effectiveHtpDevices.join(', ')}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF]">
                    HTP0 · 단일 CDSP
                  </span>
                ))}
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

      {/* 5. llama.cpp MoE Expert Offload Controls */}
      <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-[#3B9EFF]" />
            <span>llama.cpp MoE 전문가 오프로드</span>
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
