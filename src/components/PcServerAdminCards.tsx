import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  KeyRound,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { EngineSettings } from '../types/studio';
import {
  getDesktopBridge,
  getDesktopLoopbackServerBinding,
  isDesktopApp,
  setDesktopLoopbackServerBinding,
} from '../utils/desktopBridgeAdapter';
import {
  ensurePcServerRuntime,
  fetchPcServerConfig,
  fetchPcServerEngineLogs,
  fetchPcServerModels,
  fetchPcServerRuntime,
  fetchPcServerStatus,
  hasPcServerConfigured,
  resetPcServerBmoePlan,
  unloadPcServerEngine,
  updatePcServerConfig,
  updatePcServerEngineSettings,
  type PcServerConfigPayload,
  type PcServerEngineLogsResponse,
  type PcServerLlmEngineMode,
  type PcServerRuntimeResponse,
  type PcServerStatus,
} from '../utils/pcServerClient';
import { CollapsibleBlock } from './CollapsibleBlock';
import {
  createBackoffVisibilityPoller,
  createVisibilityAwareInterval,
} from '../utils/visibilityPolling';

type DirFieldKey =
  | 'llm_dirs'
  | 'checkpoint_dirs'
  | 'diffusion_dirs'
  | 'lora_dirs'
  | 'vae_dirs'
  | 'text_encoder_dirs'
  | 'upscaler_dirs';

const DIR_CATEGORIES: Array<{ key: DirFieldKey; label: string; countKey: string; placeholder: string }> = [
  { key: 'llm_dirs', label: 'LLM (.gguf)', countKey: 'llm', placeholder: '예: D:\\AI\\models\\llm' },
  { key: 'checkpoint_dirs', label: 'SD 체크포인트', countKey: 'checkpoints', placeholder: '예: D:\\AI\\models\\checkpoints' },
  { key: 'diffusion_dirs', label: '이미지 확산 모델', countKey: 'diffusion_models', placeholder: '예: D:\\AI\\models\\diffusion_models' },
  { key: 'lora_dirs', label: 'LoRA', countKey: 'loras', placeholder: '예: D:\\AI\\models\\loras' },
  { key: 'vae_dirs', label: 'VAE', countKey: 'vae', placeholder: '예: D:\\AI\\models\\vae' },
  { key: 'text_encoder_dirs', label: '텍스트 인코더', countKey: 'text_encoders', placeholder: '예: D:\\AI\\models\\text_encoders' },
  { key: 'upscaler_dirs', label: '업스케일러', countKey: 'upscalers', placeholder: '예: D:\\AI\\models\\upscale_models' },
];

const inputCls =
  'kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-mono text-slate-800 dark:text-slate-100';
const btnCls =
  'kora-btn-glass min-h-[40px] px-3.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50';
const btnPrimaryCls =
  'kora-btn-primary min-h-[40px] px-4 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50';

interface AdminCardProps {
  settings: EngineSettings;
  active?: boolean;
  onUpdateSettings?: (patch: Partial<EngineSettings>) => void;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
}

// ───────────── 1. 모델 폴더 경로 & 스캔 ─────────────

export const PcServerModelDirsCard: React.FC<AdminCardProps> = ({
  settings,
  open,
  onOpenChange,
}) => {
  const isDesktop = isDesktopApp();
  const configured = hasPcServerConfigured(settings);
  const [config, setConfig] = useState<PcServerConfigPayload | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [rootDraft, setRootDraft] = useState('');
  const [dirsDraft, setDirsDraft] = useState<Record<DirFieldKey, string[]>>({
    llm_dirs: [],
    checkpoint_dirs: [],
    diffusion_dirs: [],
    lora_dirs: [],
    vae_dirs: [],
    text_encoder_dirs: [],
    upscaler_dirs: [],
  });
  const [newPathByCat, setNewPathByCat] = useState<Partial<Record<DirFieldKey, string>>>({});
  const [busy, setBusy] = useState<'load' | 'save' | 'rescan' | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadConfig = useCallback(async () => {
    if (!configured) return;
    setBusy('load');
    setNotice(null);
    try {
      const [cfg, cat] = await Promise.all([
        fetchPcServerConfig(settings),
        fetchPcServerModels(settings, false).catch(() => null),
      ]);
      setConfig(cfg);
      setRootDraft(cfg.comfyui_models_root || '');
      setDirsDraft({
        llm_dirs: [...(cfg.llm_dirs || [])],
        checkpoint_dirs: [...(cfg.checkpoint_dirs || [])],
        diffusion_dirs: [...(cfg.diffusion_dirs || [])],
        lora_dirs: [...(cfg.lora_dirs || [])],
        vae_dirs: [...(cfg.vae_dirs || [])],
        text_encoder_dirs: [...(cfg.text_encoder_dirs || [])],
        upscaler_dirs: [...(cfg.upscaler_dirs || [])],
      });
      if (cat?.counts) setCounts(cat.counts);
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  }, [configured, settings.pcServerBaseUrl, settings.pcServerAccessToken]);

  useEffect(() => {
    if (open && configured && !config) {
      void loadConfig();
    }
  }, [open, configured, config, loadConfig]);

  const handlePickRootDir = async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const picked = await bridge.pickDirectory({ title: '통합 모델 루트 폴더 선택', defaultPath: rootDraft || undefined });
    if (!picked.cancelled && picked.path) {
      setRootDraft(picked.path);
    }
  };

  const handlePickCategoryDir = async (cat: DirFieldKey) => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const picked = await bridge.pickDirectory({ title: '모델 폴더 추가' });
    if (!picked.cancelled && picked.path) {
      setDirsDraft((prev) => ({
        ...prev,
        [cat]: prev[cat].includes(picked.path) ? prev[cat] : [...prev[cat], picked.path],
      }));
    }
  };

  const handleAddCategoryDir = (cat: DirFieldKey) => {
    const val = (newPathByCat[cat] || '').trim();
    if (!val) return;
    setDirsDraft((prev) => ({
      ...prev,
      [cat]: prev[cat].includes(val) ? prev[cat] : [...prev[cat], val],
    }));
    setNewPathByCat((prev) => ({ ...prev, [cat]: '' }));
  };

  const handleRemoveCategoryDir = (cat: DirFieldKey, idx: number) => {
    setDirsDraft((prev) => ({
      ...prev,
      [cat]: prev[cat].filter((_, i) => i !== idx),
    }));
  };

  const handleSave = async () => {
    if (!configured) return;
    setBusy('save');
    setNotice(null);
    try {
      const res = await updatePcServerConfig(settings, {
        comfyui_models_root: rootDraft.trim(),
        ...dirsDraft,
      });
      setConfig(res.config);
      if (res.models) setCounts(res.models);
      setNotice({ kind: 'ok', text: '모델 폴더 경로를 저장하고 목록을 다시 스캔했습니다.' });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleRescan = async () => {
    if (!configured) return;
    setBusy('rescan');
    setNotice(null);
    try {
      const cat = await fetchPcServerModels(settings, true);
      if (cat?.counts) setCounts(cat.counts);
      const total = cat?.models?.length ?? 0;
      setNotice({ kind: 'ok', text: `폴더 재스캔 완료 · 총 ${total}개 모델을 인식했습니다.` });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const totalModels = Object.values(counts).reduce((sum, n) => sum + (Number(n) || 0), 0);
  const subtitle = !configured
    ? 'PC 서버 주소를 먼저 연결해 주세요'
    : totalModels > 0
      ? `인식된 모델 ${totalModels}개 · 통합 루트 및 카테고리별 경로`
      : '통합 모델 루트 · 카테고리별 폴더 등록 및 재스캔';

  return (
    <CollapsibleBlock
      title="모델 폴더 경로 & 스캔"
      subtitle={subtitle}
      defaultOpen={false}
      open={open}
      onOpenChange={onOpenChange}
      headerRight={
        <span className="px-2.5 py-0.5 rounded-full text-[12px] font-semibold bg-slate-500/12 text-slate-600 dark:text-slate-300 whitespace-nowrap tabular-nums">
          {totalModels > 0 ? `${totalModels}개` : '경로 설정'}
        </span>
      }
    >
      <div className="space-y-3.5 pt-2 min-w-0" data-testid="pc-server-model-dirs-card">
        {!configured ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            PC 서버 연결을 먼저 설정하면 모델 폴더와 스캔을 관리할 수 있습니다.
          </p>
        ) : (
          <>
            {/* 인식된 모델 카운트 요약 */}
            {Object.keys(counts).length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {DIR_CATEGORIES.map((c) => {
                  const n = counts[c.countKey] || 0;
                  return (
                    <span
                      key={c.key}
                      className={`px-2 py-0.5 rounded-lg text-[12px] font-semibold tabular-nums ${
                        n > 0
                          ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                          : 'bg-slate-500/10 text-[var(--kora-text-muted)]'
                      }`}
                    >
                      {c.label} {n}
                    </span>
                  );
                })}
              </div>
            )}

            {/* 통합 모델 루트 폴더 */}
            <div className="kora-glass-tile rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  통합 모델 폴더 (ComfyUI models 루트)
                </label>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void loadConfig()}
                  className="min-h-[38px] px-2 rounded-lg text-[12px] font-semibold text-[var(--kora-accent-text)] hover:text-[var(--kora-accent-hover)] inline-flex items-center gap-1"
                >
                  <RefreshCw className={`w-3 h-3 ${busy === 'load' ? 'animate-spin' : ''}`} />
                  불러오기
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={rootDraft}
                  onChange={(e) => setRootDraft(e.target.value)}
                  placeholder="예: D:\ComfyUI\models (하위 폴더 자동 분류)"
                  spellCheck={false}
                  className={`${inputCls} min-w-0 flex-1`}
                />
                {isDesktop && (
                  <button
                    type="button"
                    onClick={() => void handlePickRootDir()}
                    className={btnCls}
                    title="폴더 선택"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    찾아보기
                  </button>
                )}
              </div>
              <p className="text-[12px] text-slate-500 dark:text-slate-400">
                `llm`, `checkpoints`, `diffusion_models`, `loras`, `vae`, `text_encoders`, `upscale_models` 하위 폴더를 자동으로 탐색합니다.
              </p>
            </div>

            {/* 카테고리별 개별 폴더 */}
            <div className="space-y-2">
              {DIR_CATEGORIES.map((cat) => {
                const list = dirsDraft[cat.key];
                return (
                  <div key={cat.key} className="kora-glass-tile rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {cat.label}
                      </span>
                      <span className="text-[12px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {list.length}개 경로
                      </span>
                    </div>
                    {list.length > 0 && (
                      <div className="space-y-1.5">
                        {list.map((dirPath, idx) => (
                          <div
                            key={`${cat.key}-${idx}`}
                            className="flex items-center gap-1.5 min-w-0"
                          >
                            <input
                              type="text"
                              value={dirPath}
                              onChange={(e) => {
                                const v = e.target.value;
                                setDirsDraft((prev) => ({
                                  ...prev,
                                  [cat.key]: prev[cat.key].map((x, i) => (i === idx ? v : x)),
                                }));
                              }}
                              spellCheck={false}
                              className={`${inputCls} min-w-0 flex-1`}
                            />
                            <button
                              type="button"
                              onClick={() => handleRemoveCategoryDir(cat.key, idx)}
                              aria-label="경로 삭제"
                              className="kora-btn-glass h-10 w-10 min-h-[40px] min-w-[40px] rounded-xl text-rose-500 flex items-center justify-center shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={newPathByCat[cat.key] || ''}
                        onChange={(e) =>
                          setNewPathByCat((prev) => ({ ...prev, [cat.key]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCategoryDir(cat.key);
                          }
                        }}
                        placeholder={cat.placeholder}
                        spellCheck={false}
                        className={`${inputCls} min-w-0 flex-1`}
                      />
                      <button
                        type="button"
                        onClick={() => handleAddCategoryDir(cat.key)}
                        className={btnCls}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        추가
                      </button>
                      {isDesktop && (
                        <button
                          type="button"
                          onClick={() => void handlePickCategoryDir(cat.key)}
                          className={btnCls}
                          aria-label={`${cat.label} 폴더 선택`}
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {notice && (
              <div
                className={`px-3 py-2 rounded-xl border text-xs flex items-center gap-2 ${
                  notice.kind === 'err'
                    ? 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-300'
                    : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {notice.kind === 'err' ? (
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Check className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="break-words">{notice.text}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void handleRescan()}
                className={btnCls}
              >
                {busy === 'rescan' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                폴더 재스캔
              </button>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void handleSave()}
                className={btnPrimaryCls}
              >
                {busy === 'save' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                경로 저장 · 재스캔
              </button>
            </div>
          </>
        )}
      </div>
    </CollapsibleBlock>
  );
};

// ───────────── 2. CUDA 런타임 · 엔진 바이너리 관리 ─────────────

export const PcServerRuntimeCard: React.FC<AdminCardProps> = ({
  settings,
  active = true,
  open,
  onOpenChange,
}) => {
  const configured = hasPcServerConfigured(settings);
  const [rtData, setRtData] = useState<PcServerRuntimeResponse | null>(null);
  const [statusData, setStatusData] = useState<PcServerStatus | null>(null);
  const [engineMode, setEngineMode] = useState<PcServerLlmEngineMode>('auto');
  const [logsOpen, setLogsOpen] = useState(false);
  const [logsData, setLogsData] = useState<PcServerEngineLogsResponse | null>(null);
  const [busy, setBusy] = useState<
    'load' | 'ensure' | 'ensure-bmoe' | 'unload' | 'mode' | 'reset-plan' | 'logs' | null
  >(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const pollStopRef = useRef<(() => void) | null>(null);
  const logPollStopRef = useRef<(() => void) | null>(null);

  const stopPoll = useCallback(() => {
    if (pollStopRef.current !== null) {
      pollStopRef.current();
      pollStopRef.current = null;
    }
  }, []);

  const stopLogPoll = useCallback(() => {
    if (logPollStopRef.current !== null) {
      logPollStopRef.current();
      logPollStopRef.current = null;
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!configured) return;
    try {
      const [rt, st] = await Promise.all([
        fetchPcServerRuntime(settings),
        fetchPcServerStatus(settings).catch(() => null),
      ]);
      setRtData(rt);
      if (st) {
        setStatusData(st);
        const srvMode = st.settings?.llmEngine ?? st.engine?.llm?.engineMode;
        if (srvMode === 'auto' || srvMode === 'llama' || srvMode === 'bmoe') {
          setEngineMode(srvMode);
        }
      }
      if (!rt.install.running) {
        stopPoll();
      }
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
      stopPoll();
    }
  }, [configured, settings.pcServerBaseUrl, settings.pcServerAccessToken, stopPoll]);

  const refreshLogs = useCallback(async () => {
    if (!configured) return;
    try {
      const data = await fetchPcServerEngineLogs(settings, 120);
      setLogsData(data);
    } catch {
      /* 로그 폴링 오류는 조용히 무시 */
    }
  }, [configured, settings.pcServerBaseUrl, settings.pcServerAccessToken]);

  useEffect(() => {
    if (open && configured && !rtData) {
      setBusy('load');
      void refresh().finally(() => setBusy(null));
    }
  }, [open, configured, rtData, refresh]);

  useEffect(() => {
    if (active && open && configured && logsOpen) {
      void refreshLogs();
      stopLogPoll();
      logPollStopRef.current = createBackoffVisibilityPoller(
        async () => {
          try {
            const res = await fetchPcServerEngineLogs(settings, 120);
            setLogsData(res);
            return true;
          } catch {
            return false;
          }
        },
        2000,
        { runOnResume: true }
      );
      return () => stopLogPoll();
    }
    stopLogPoll();
    return undefined;
  }, [active, open, configured, logsOpen, refreshLogs, settings, stopLogPoll]);

  useEffect(
    () => () => {
      stopPoll();
      stopLogPoll();
    },
    [stopPoll, stopLogPoll]
  );

  const handleEngineModeChange = async (nextMode: PcServerLlmEngineMode) => {
    if (!configured || busy) return;
    setBusy('mode');
    setNotice(null);
    try {
      await updatePcServerEngineSettings(settings, {
        server: { llm_engine: nextMode },
        llm: { llm_engine: nextMode },
      });
      setEngineMode(nextMode);
      await refresh();
      const label =
        nextMode === 'auto'
          ? '자동 · MoE는 BigMoeOnEdge, 일반은 llama.cpp'
          : nextMode === 'bmoe'
            ? 'BigMoeOnEdge CUDA'
            : 'llama.cpp';
      setNotice({ kind: 'ok', text: `PC LLM 엔진 모드를 '${label}'(으)로 저장했습니다.` });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleResetBmoePlan = async () => {
    if (!configured || busy) return;
    setBusy('reset-plan');
    setNotice(null);
    try {
      const res = await resetPcServerBmoePlan(settings);
      await refresh();
      if (logsOpen) void refreshLogs();
      const count = res.clearedPaths?.length ?? 0;
      setNotice({
        kind: 'ok',
        text:
          count > 0
            ? `BigMoeOnEdge 플랜 캐시 ${count}개 항목을 초기화했습니다. 다음 MoE 실행 시 하드웨어 플랜을 다시 측정합니다.`
            : '초기화할 플랜 캐시가 없습니다. 다음 MoE 실행 시 새로 측정합니다.',
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleEnsureRuntime = async (force = false, target: 'all' | 'bmoe' = 'all') => {
    if (!configured) return;
    setBusy(target === 'bmoe' ? 'ensure-bmoe' : 'ensure');
    setNotice(null);
    try {
      const res = await ensurePcServerRuntime(settings, force, target);
      setRtData((prev) => (prev ? { ...prev, install: res.install } : prev));
      setNotice({
        kind: 'ok',
        text:
          target === 'bmoe'
            ? 'BigMoeOnEdge 엔진과 Windows CUDA 팩 내려받기 및 SHA256 검증을 시작했습니다.'
            : 'CUDA 런타임 및 엔진 바이너리 자동 준비를 시작했습니다.',
      });
      stopPoll();
      pollStopRef.current = createVisibilityAwareInterval(
        () => {
          void refresh();
        },
        1500,
        { runOnResume: true }
      );
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleUnloadVram = async () => {
    if (!configured) return;
    setBusy('unload');
    setNotice(null);
    try {
      await unloadPcServerEngine(settings);
      await refresh();
      setNotice({ kind: 'ok', text: '실행 중인 LLM·이미지 엔진을 내려 VRAM을 즉시 해제했습니다.' });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const rt = rtData?.runtime;
  const install = rtData?.install;
  const llamaReady = Boolean(rt?.llamaServerPath || statusData?.runtime?.llamaReady);
  const bmoeReady = Boolean(rt?.bmoeServerPath || statusData?.runtime?.bmoeReady);
  const bmoeCudaPackReady = Boolean(rt?.bmoeCudaPackReady ?? statusData?.runtime?.bmoeCudaPackReady);
  const bmoeVersion = rt?.bmoeVersion || statusData?.runtime?.bmoeVersion || '';
  const sdReady = Boolean(rt?.sdServerPath || statusData?.runtime?.sdReady);
  const llmRunning = Boolean(statusData?.engine?.llm?.running);
  const activeBackendLabel = llmRunning
    ? statusData?.engine?.llm?.activeBackend ||
      (statusData?.engine?.llm?.engineKind === 'bmoe' ? 'BigMoeOnEdge CUDA' : 'llama.cpp')
    : '';
  const routingReason = statusData?.engine?.llm?.routingReason || '';
  const isBmoeActive = llmRunning && statusData?.engine?.llm?.engineKind === 'bmoe';
  const engineModeLabel =
    engineMode === 'auto' ? '자동' : engineMode === 'bmoe' ? 'BigMoeOnEdge CUDA' : 'llama.cpp';

  const subtitle = !configured
    ? 'PC 서버 주소를 먼저 연결해 주세요'
    : rt
      ? `${(rt.backend || 'cuda').toUpperCase()}${rt.cuda?.version ? ` ${rt.cuda.version}` : ''} · 엔진 ${engineModeLabel} · BigMoeOnEdge ${bmoeReady ? (bmoeCudaPackReady ? 'CUDA 준비됨' : '바이너리만 설치') : '미설치'}`
      : 'PC LLM 엔진 · 설치 · 플랜 재측정 · 실시간 로그';

  return (
    <CollapsibleBlock
      title="CUDA 런타임 · PC LLM 엔진"
      subtitle={subtitle}
      defaultOpen={false}
      open={open}
      onOpenChange={onOpenChange}
      headerRight={
        <span
          className={`px-2.5 py-0.5 rounded-full text-[12px] font-semibold whitespace-nowrap ${
            install?.running
              ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
              : llmRunning
                ? isBmoeActive
                  ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                  : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : llamaReady && sdReady
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-500/12 text-slate-600 dark:text-slate-300'
          }`}
          data-testid="pc-server-active-backend-badge"
        >
          {install?.running
            ? `준비 중 ${install.percent}%`
            : llmRunning
              ? `활성: ${activeBackendLabel}`
              : llamaReady && sdReady
                ? '준비됨'
                : '확인 필요'}
        </span>
      }
    >
      <div className="space-y-3 pt-2 min-w-0" data-testid="pc-server-runtime-card">
        {!configured ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            PC 서버 연결을 먼저 설정하면 런타임 상태를 확인하고 자동 준비할 수 있습니다.
          </p>
        ) : (
          <>
            {/* PC LLM 엔진 모드 선택 (자동 / llama.cpp / BigMoeOnEdge CUDA) + 활성 백엔드 배지 */}
            <div className="kora-glass-tile rounded-xl p-3 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-800 dark:text-slate-100">PC LLM 엔진</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[12px] font-semibold whitespace-nowrap ${
                    llmRunning
                      ? isBmoeActive
                        ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-500/12 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {llmRunning
                    ? `연산 방식: ${activeBackendLabel}`
                    : `대기 중 · 모드: ${engineModeLabel}`}
                </span>
              </div>
              <div
                className="grid grid-cols-3 gap-1.5"
                role="radiogroup"
                aria-label="PC LLM 엔진 선택"
              >
                {(
                  [
                    ['auto', '자동'],
                    ['llama', 'llama.cpp'],
                    ['bmoe', 'BigMoeOnEdge CUDA'],
                  ] as const
                ).map(([val, label]) => {
                  const selected = engineMode === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={Boolean(busy)}
                      onClick={() => void handleEngineModeChange(val)}
                      className={`min-h-[38px] px-2.5 rounded-xl text-[12px] font-semibold flex items-center justify-center text-center leading-tight transition-colors disabled:opacity-50 ${
                        selected
                          ? 'kora-btn-primary'
                          : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[12px] text-slate-500 dark:text-slate-400">
                {engineMode === 'auto'
                  ? 'MoE 모델은 BigMoeOnEdge CUDA로, 일반 모델은 llama.cpp로 자동 전환합니다.'
                  : engineMode === 'bmoe'
                    ? '모든 PC LLM 요청을 BigMoeOnEdge CUDA로 실행합니다.'
                    : '모든 PC LLM 요청을 llama.cpp로 실행합니다.'}
              </p>
              {llmRunning && (statusData?.engine?.llm?.modelName || routingReason) && (
                <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 break-words">
                  {statusData?.engine?.llm?.modelName ? `모델: ${statusData.engine.llm.modelName}` : ''}
                  {statusData?.engine?.llm?.modelName && routingReason ? ' · ' : ''}
                  {routingReason}
                </p>
              )}
            </div>

            {/* GPU / 런타임 및 BigMoeOnEdge 설치·상태 */}
            <div className="kora-glass-tile rounded-xl p-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Cpu className="w-4 h-4 text-[var(--kora-accent)] shrink-0" />
                  <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                    {statusData?.gpu?.deviceName || `${(rt?.backend || 'CUDA').toUpperCase()} 런타임`}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={busy === 'load'}
                  onClick={() => {
                    setBusy('load');
                    void refresh().finally(() => setBusy(null));
                  }}
                  className="min-h-[38px] px-2 rounded-lg text-[12px] font-semibold text-[var(--kora-accent-text)] hover:text-[var(--kora-accent-hover)] inline-flex items-center gap-1"
                >
                  <RefreshCw className={`w-3 h-3 ${busy === 'load' ? 'animate-spin' : ''}`} />
                  새로고침
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[12px] text-slate-600 dark:text-slate-300 font-mono">
                <div className="truncate">
                  CUDA: {rt?.cuda?.source === 'system' ? '시스템' : rt?.cuda?.source === 'bundled' ? '기본 포함' : '미감지'}
                  {rt?.cuda?.version ? ` (v${rt.cuda.version})` : ''}
                </div>
                <div className="truncate">
                  VRAM:{' '}
                  {statusData?.gpu?.vramTotalMb
                    ? `${(statusData.gpu.vramUsedMb / 1024).toFixed(1)} / ${(statusData.gpu.vramTotalMb / 1024).toFixed(1)} GB`
                    : '조회 전'}
                </div>
              </div>
              <div className="space-y-1 pt-1.5 border-t border-slate-200/70 dark:border-white/[0.06] text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">llama-server</span>
                  <span className={llamaReady ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-600 dark:text-amber-300 font-semibold'}>
                    {llamaReady ? '준비됨' : '미설치'}
                  </span>
                </div>
                {rt?.llamaServerPath && (
                  <p className="font-mono text-[12px] text-slate-500 dark:text-slate-400 truncate">
                    {rt.llamaServerPath}
                  </p>
                )}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    BigMoeOnEdge 설치·상태 {bmoeVersion ? `· ${bmoeVersion}` : ''}
                  </span>
                  <span
                    className={
                      bmoeReady && bmoeCudaPackReady
                        ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                        : bmoeReady
                          ? 'text-amber-600 dark:text-amber-300 font-semibold'
                          : 'text-slate-500 dark:text-slate-400 font-semibold'
                    }
                  >
                    {bmoeReady
                      ? bmoeCudaPackReady
                        ? '설치됨 · CUDA 팩 준비됨'
                        : '바이너리 설치됨 · CUDA 팩 필요'
                      : '미설치'}
                  </span>
                </div>
                {rt?.bmoeServerPath && (
                  <p className="font-mono text-[12px] text-slate-500 dark:text-slate-400 truncate">
                    {rt.bmoeServerPath}
                  </p>
                )}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">이미지 생성 엔진</span>
                  <span className={sdReady ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-600 dark:text-amber-300 font-semibold'}>
                    {sdReady ? '준비됨' : '미설치'}
                  </span>
                </div>
                {rt?.sdServerPath && (
                  <p className="font-mono text-[12px] text-slate-500 dark:text-slate-400 truncate">
                    {rt.sdServerPath}
                  </p>
                )}
              </div>
            </div>

            {install?.running && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[12px] text-slate-600 dark:text-slate-300 tabular-nums">
                  <span className="truncate">{install.message || install.step || '런타임 준비 중...'}</span>
                  <span className="font-mono font-semibold text-[var(--kora-accent-text)]">{install.percent}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-[var(--kora-accent)] transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.max(0, install.percent))}%` }}
                  />
                </div>
              </div>
            )}

            {install?.error && (
              <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span className="break-words">{install.error}</span>
              </div>
            )}

            {notice && (
              <div
                className={`px-3 py-2 rounded-xl border text-xs flex items-center gap-2 ${
                  notice.kind === 'err'
                    ? 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-300'
                    : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {notice.kind === 'err' ? (
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Check className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="break-words">{notice.text}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={Boolean(busy) || Boolean(install?.running)}
                onClick={() => void handleEnsureRuntime(false, 'all')}
                className={`${btnPrimaryCls} flex-1 min-w-[150px]`}
              >
                {busy === 'ensure' || install?.running ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {install?.running ? '런타임 준비 중...' : '원클릭 런타임 자동 준비'}
              </button>
              <button
                type="button"
                disabled={Boolean(busy) || Boolean(install?.running)}
                onClick={() => void handleEnsureRuntime(bmoeReady, 'bmoe')}
                className={btnCls}
              >
                {busy === 'ensure-bmoe' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {bmoeReady && bmoeCudaPackReady ? 'BigMoeOnEdge CUDA 재설치' : 'BigMoeOnEdge CUDA 설치'}
              </button>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void handleResetBmoePlan()}
                className={btnCls}
              >
                {busy === 'reset-plan' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" />
                )}
                플랜 재측정
              </button>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void handleUnloadVram()}
                className="min-h-[38px] px-3.5 rounded-xl text-xs font-semibold bg-rose-500/12 hover:bg-rose-500/20 border border-rose-500/25 text-rose-600 dark:text-rose-300 inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                {busy === 'unload' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Power className="w-3.5 h-3.5" />
                )}
                VRAM 즉시 해제
              </button>
            </div>

            {/* 실시간 엔진 로그 패널 */}
            <div className="kora-glass-tile rounded-xl p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setLogsOpen((v) => !v)}
                  className="flex-1 min-h-[38px] flex items-center gap-1.5 text-left text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  <Terminal className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                  <span>실시간 엔진 로그</span>
                  {logsData && (
                    <span className="text-[12px] font-mono text-slate-500 dark:text-slate-400">
                      ({logsData.lines.length}줄)
                    </span>
                  )}
                  {logsOpen ? (
                    <ChevronUp className="w-3.5 h-3.5 ml-auto shrink-0 text-slate-400" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 ml-auto shrink-0 text-slate-400" />
                  )}
                </button>
                {logsOpen && (
                  <button
                    type="button"
                    disabled={busy === 'logs'}
                    onClick={() => {
                      setBusy('logs');
                      void refreshLogs().finally(() => setBusy(null));
                    }}
                    className="min-h-[38px] px-2 rounded-lg text-[12px] font-semibold text-[var(--kora-accent-text)] hover:text-[var(--kora-accent-hover)] inline-flex items-center gap-1 shrink-0"
                  >
                    <RefreshCw className={`w-3 h-3 ${busy === 'logs' ? 'animate-spin' : ''}`} />
                    갱신
                  </button>
                )}
              </div>
              {logsOpen && (
                <div
                  data-testid="pc-server-engine-logs"
                  className="rounded-lg bg-slate-950/90 text-slate-100 font-mono text-[12px] leading-relaxed p-2.5 max-h-52 overflow-y-auto whitespace-pre-wrap break-all"
                >
                  {logsData && logsData.lines.length > 0 ? (
                    logsData.lines.join('\n')
                  ) : (
                    <span className="text-slate-400">
                      아직 기록된 엔진 로그가 없습니다. PC LLM 채팅 요청을 보내면 실시간 로그가 표시됩니다.
                    </span>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </CollapsibleBlock>
  );
};

// ───────────── 3. 서버 네트워크 · 포트 · 보안 토큰 ─────────────

export const PcServerNetworkCard: React.FC<AdminCardProps> = ({
  settings,
  onUpdateSettings,
  open,
  onOpenChange,
}) => {
  const configured = hasPcServerConfigured(settings);
  const [host, setHost] = useState('0.0.0.0');
  const [port, setPort] = useState('8787');
  const [authToken, setAuthToken] = useState('');
  const [authTokenCustom, setAuthTokenCustom] = useState(false);
  const [authEnabled, setAuthEnabled] = useState(true);
  const [allowLocalhost, setAllowLocalhost] = useState(true);
  const [showToken, setShowToken] = useState(false);
  const [copied, setCopied] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<'load' | 'save' | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadConfig = useCallback(async () => {
    if (!configured) return;
    setBusy('load');
    setNotice(null);
    try {
      const cfg = await fetchPcServerConfig(settings);
      setHost(cfg.host || '0.0.0.0');
      setPort(String(cfg.port || 8787));
      setAuthToken(cfg.auth_token || '');
      setAuthTokenCustom(Boolean(cfg.auth_token_custom));
      setAuthEnabled(cfg.auth_enabled !== false);
      setAllowLocalhost(cfg.allow_localhost_without_auth !== false);
      setLoaded(true);
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  }, [configured, settings.pcServerBaseUrl, settings.pcServerAccessToken]);

  useEffect(() => {
    if (open && configured && !loaded) {
      void loadConfig();
    }
  }, [open, configured, loaded, loadConfig]);

  const handleCopyToken = async () => {
    if (!authToken) return;
    try {
      await navigator.clipboard.writeText(authToken);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* 무시 */
    }
  };

  const handleGenerateToken = () => {
    const bytes = new Uint8Array(18);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    const hex = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    setAuthToken(`rona_${hex}`);
    setAuthTokenCustom(false);
  };

  const handleSave = async () => {
    if (!configured) return;
    const trimmedToken = authToken.trim();
    if (trimmedToken.length < 4) {
      setNotice({ kind: 'err', text: '서버 비밀번호는 4자 이상 입력해 주세요.' });
      return;
    }
    if (/[^\x21-\x7E]/.test(trimmedToken)) {
      setNotice({
        kind: 'err',
        text: '서버 비밀번호는 공백·줄바꿈 없는 영문, 숫자, 기호만 사용할 수 있습니다.',
      });
      return;
    }
    const portNum = Math.max(1024, Math.min(65535, Math.round(Number(port) || 8787)));
    setBusy('save');
    setNotice(null);
    try {
      const res = await updatePcServerConfig(settings, {
        host: host.trim() || '0.0.0.0',
        port: portNum,
        auth_enabled: authEnabled,
        auth_token: trimmedToken,
        auth_token_custom: authTokenCustom,
        allow_localhost_without_auth: allowLocalhost,
      });
      setHost(res.config.host);
      setPort(String(res.config.port));
      setAuthToken(res.config.auth_token);
      setAuthTokenCustom(Boolean(res.config.auth_token_custom));
      setAuthEnabled(res.config.auth_enabled);
      setAllowLocalhost(res.config.allow_localhost_without_auth);
      if (isDesktopApp() && res.config.auth_token) {
        const curBinding = getDesktopLoopbackServerBinding();
        const baseUrl = curBinding?.baseUrl || settings.pcServerBaseUrl || `http://127.0.0.1:${res.config.port}`;
        setDesktopLoopbackServerBinding(baseUrl, res.config.auth_token);
      }
      if (onUpdateSettings && res.config.auth_token && res.config.auth_token !== settings.pcServerAccessToken) {
        onUpdateSettings({ pcServerAccessToken: res.config.auth_token });
      }
      setNotice({
        kind: 'ok',
        text: res.restartRequired
          ? '저장 완료 · 포트 또는 바인드 주소 변경은 서버 재시작 후 적용됩니다.'
          : res.config.auth_token_custom
            ? '네트워크 설정과 사용자 지정 서버 비밀번호를 영구 저장했습니다.'
            : '네트워크 · 서버 비밀번호 설정을 저장했습니다.',
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const subtitle = !configured
    ? 'PC 서버 주소를 먼저 연결해 주세요'
    : loaded
      ? `${host}:${port} · 인증 ${authEnabled ? '켜짐' : '꺼짐'}`
      : '포트 · 바인드 주소 · API 인증 토큰 관리';

  return (
    <CollapsibleBlock
      title="서버 네트워크 · 포트 · 보안 토큰"
      subtitle={subtitle}
      defaultOpen={false}
      open={open}
      onOpenChange={onOpenChange}
      headerRight={
        <span
          className={`px-2.5 py-0.5 rounded-full text-[12px] font-semibold whitespace-nowrap ${
            authEnabled
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
          }`}
        >
          {authEnabled ? '토큰 보호' : '인증 끔'}
        </span>
      }
    >
      <div className="space-y-3 pt-2 min-w-0" data-testid="pc-server-network-card">
        {!configured ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            PC 서버 연결을 먼저 설정하면 네트워크 및 토큰 설정을 관리할 수 있습니다.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1 min-w-0">
                <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                  바인드 주소 (host)
                </label>
                <input
                  type="text"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="0.0.0.0"
                  spellCheck={false}
                  className={inputCls}
                />
              </div>
              <div className="space-y-1 min-w-0">
                <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                  포트 (port)
                </label>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className={inputCls}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 min-w-0">
                  <label className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    고정 서버 비밀번호 (접속 토큰)
                  </label>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[12px] font-semibold whitespace-nowrap ${
                      authTokenCustom
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-500/12 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {authTokenCustom ? '사용자 고정' : '자동 토큰'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleGenerateToken}
                  className="min-h-[38px] px-2 rounded-lg text-[12px] font-semibold text-[var(--kora-accent-text)] hover:text-[var(--kora-accent-hover)] inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  랜덤 생성
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={authToken}
                  onChange={(e) => {
                    setAuthToken(e.target.value);
                    setAuthTokenCustom(true);
                  }}
                  placeholder="원하는 서버 비밀번호 입력 (영문·숫자·기호 4~128자)"
                  autoComplete="off"
                  spellCheck={false}
                  className={`${inputCls} min-w-0 flex-1`}
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  className="kora-btn-glass min-h-[40px] w-10 rounded-xl flex items-center justify-center shrink-0 text-slate-600 dark:text-slate-300"
                  aria-label="서버 비밀번호 표시 전환"
                >
                  {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyToken()}
                  className={`${btnCls} min-h-[40px] whitespace-nowrap`}
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? '복사됨' : '복사'}
                </button>
              </div>
              <p className="text-[12px] text-slate-500 dark:text-slate-400">
                원하는 고정 비밀번호를 저장하면 PC 서버 재시작·업데이트 후에도 변경되지 않으며, 이 기기의 암호화 키볼트에도 함께 보관됩니다.
              </p>
            </div>

            <div className="space-y-2">
              <label className="kora-glass-tile flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl cursor-pointer">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    외부 접속 API 토큰 인증 사용
                  </div>
                  <div className="text-[12px] text-slate-500 dark:text-slate-400">
                    LAN/Tailscale 원격 기기 접속 시 Bearer 토큰을 검증합니다.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={authEnabled}
                  onChange={(e) => setAuthEnabled(e.target.checked)}
                  className="accent-[var(--kora-accent)] w-4 h-4 shrink-0"
                />
              </label>

              <label className="kora-glass-tile flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl cursor-pointer">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    로컬호스트(127.0.0.1) 무인증 허용
                  </div>
                  <div className="text-[12px] text-slate-500 dark:text-slate-400">
                    같은 PC에서 접속하는 요청은 토큰 없이 허용합니다.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={allowLocalhost}
                  onChange={(e) => setAllowLocalhost(e.target.checked)}
                  className="accent-[var(--kora-accent)] w-4 h-4 shrink-0"
                />
              </label>
            </div>

            {notice && (
              <div
                className={`px-3 py-2 rounded-xl border text-xs flex items-center gap-2 ${
                  notice.kind === 'err'
                    ? 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-300'
                    : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {notice.kind === 'err' ? (
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Check className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="break-words">{notice.text}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void loadConfig()}
                className={btnCls}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy === 'load' ? 'animate-spin' : ''}`} />
                다시 불러오기
              </button>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void handleSave()}
                className={btnPrimaryCls}
              >
                {busy === 'save' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                네트워크 설정 저장
              </button>
            </div>
          </>
        )}
      </div>
    </CollapsibleBlock>
  );
};
