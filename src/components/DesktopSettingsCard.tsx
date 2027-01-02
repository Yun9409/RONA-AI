import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  HardDrive,
  Power,
  RefreshCw,
  Server,
} from 'lucide-react';
import {
  getDesktopBridge,
  isDesktopApp,
  restartDesktopLocalServer,
  type DesktopServerInfo,
  type DesktopSettings,
} from '../utils/desktopBridgeAdapter';
import { createVisibilityAwareInterval } from '../utils/visibilityPolling';
import type { EngineSettings } from '../types/studio';
import { CollapsibleBlock } from './CollapsibleBlock';
import { CountUpNumber, MarqueeText, SkeletonPill } from './MotionPrimitives';

interface DesktopSettingsCardProps {
  settings?: Pick<EngineSettings, 'pcServerBaseUrl' | 'pcServerAccessToken'>;
  active?: boolean;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
}

export const DesktopSettingsCard: React.FC<DesktopSettingsCardProps> = ({
  active = true,
  open,
  onOpenChange,
}) => {
  const bridge = getDesktopBridge();
  const [settings, setSettings] = useState<DesktopSettings>({
    closeToTray: true,
    releaseWindowOnTrayMinimize: true,
    startMinimizedToTray: false,
    launchAtLogin: false,
  });
  const [serverInfo, setServerInfo] = useState<DesktopServerInfo | null>(null);
  const [pingOk, setPingOk] = useState<boolean | null>(null);
  const [pingLatencyMs, setPingLatencyMs] = useState<number | null>(null);
  const [pingError, setPingError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [quitting, setQuitting] = useState(false);
  const [restartingEngine, setRestartingEngine] = useState(false);
  const [engineRestartNotice, setEngineRestartNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const refreshServerInfo = useCallback(async (signal?: AbortSignal) => {
    if (!bridge) return;
    try {
      const info = await bridge.getServerInfo();
      if (signal?.aborted) return;
      setServerInfo(info);
      if (typeof info.httpReachable === 'boolean') {
        setPingOk(info.httpReachable);
        setPingLatencyMs(typeof info.httpPingLatencyMs === 'number' ? info.httpPingLatencyMs : null);
        setPingError(info.httpPingError || null);
      }
      if (info.baseUrl) {
        const ctrl = new AbortController();
        const timer = window.setTimeout(() => ctrl.abort(), 2500);
        const onOuter = () => ctrl.abort();
        signal?.addEventListener('abort', onOuter, { once: true });
        const t0 = performance.now();
        try {
          const pingRes = await fetch(`${info.baseUrl.replace(/\/+$/, '')}/api/ping`, {
            method: 'GET',
            cache: 'no-store',
            signal: ctrl.signal,
          });
          if (!signal?.aborted) {
            setPingOk(pingRes.ok);
            setPingLatencyMs(Math.round(performance.now() - t0));
            setPingError(pingRes.ok ? null : `응답 오류 (${pingRes.status})`);
          }
        } catch (err) {
          if (!signal?.aborted) {
            setPingOk(false);
            setPingLatencyMs(null);
            setPingError(
              ctrl.signal.aborted
                ? '응답 시간 초과'
                : err instanceof Error
                  ? err.message
                  : '연결 실패'
            );
          }
        } finally {
          window.clearTimeout(timer);
          signal?.removeEventListener('abort', onOuter);
        }
      }
    } catch {
      if (!signal?.aborted) {
        setPingOk(false);
        setPingError('상태 조회 실패');
      }
    }
  }, [bridge]);

  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    const ctrl = new AbortController();
    Promise.all([
      bridge.getDesktopSettings().catch(() => null),
      bridge.getServerInfo().catch(() => null),
    ]).then(([ds, info]) => {
      if (!alive) return;
      if (ds) setSettings(ds);
      if (info) {
        setServerInfo(info);
        if (typeof info.httpReachable === 'boolean') {
          setPingOk(info.httpReachable);
          setPingLatencyMs(typeof info.httpPingLatencyMs === 'number' ? info.httpPingLatencyMs : null);
          setPingError(info.httpPingError || null);
        }
      }
      setLoading(false);
    });

    const unsub = bridge.onDesktopSettingsChanged((next) => {
      if (alive) setSettings(next);
    });

    return () => {
      alive = false;
      ctrl.abort();
      unsub();
    };
  }, [bridge]);

  // Only poll live PC GPU/VRAM status while this screen is active AND the card is expanded
  useEffect(() => {
    if (!bridge || !active || !open) return;
    const ctrl = new AbortController();
    void refreshServerInfo(ctrl.signal);
    const stopPoll = createVisibilityAwareInterval(
      () => {
        void refreshServerInfo(ctrl.signal);
      },
      4000,
      { runOnResume: true }
    );
    return () => {
      ctrl.abort();
      stopPoll();
    };
  }, [bridge, active, open, refreshServerInfo]);

  if (!isDesktopApp() || !bridge) return null;

  const updateToggle = async (
    key: 'closeToTray' | 'releaseWindowOnTrayMinimize' | 'launchAtLogin' | 'startMinimizedToTray',
    value: boolean
  ) => {
    setSavingKey(key);
    setSettings((prev) => ({ ...prev, [key]: value }));
    try {
      const updated = await bridge.updateDesktopSettings({ [key]: value });
      setSettings(updated);
    } finally {
      setSavingKey(null);
    }
  };

  const handleCopyAddress = async () => {
    const res = await bridge.copyServerAddress();
    if (res?.ok) {
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    }
  };

  const handleQuitApp = async () => {
    setQuitting(true);
    try {
      await bridge.quitApp();
    } finally {
      setQuitting(false);
    }
  };

  const handleRestartLocalEngine = async () => {
    if (restartingEngine) return;
    setRestartingEngine(true);
    setEngineRestartNotice(null);
    try {
      const res = await restartDesktopLocalServer();
      if (!res.ok) {
        setEngineRestartNotice({ kind: 'err', text: res.error || '로컬 엔진 재시작에 실패했습니다.' });
        return;
      }
      if (res.info) setServerInfo(res.info);
      setEngineRestartNotice({ kind: 'ok', text: '로컬 엔진을 다시 시작했습니다.' });
    } finally {
      setRestartingEngine(false);
    }
  };

  const gpu = serverInfo?.gpu;
  const vramTotalGbNum = gpu && gpu.vramTotalMb > 0 ? gpu.vramTotalMb / 1024 : null;
  const vramUsedGbNum = gpu && gpu.vramTotalMb > 0 ? gpu.vramUsedMb / 1024 : null;
  const vramTotalGb = vramTotalGbNum !== null ? vramTotalGbNum.toFixed(1) : null;
  const vramUsedGb = vramUsedGbNum !== null ? vramUsedGbNum.toFixed(1) : null;
  const vramPct =
    gpu && gpu.vramTotalMb > 0
      ? Math.min(100, Math.max(0, Math.round((gpu.vramUsedMb / gpu.vramTotalMb) * 100)))
      : 0;
  const backendBadge = gpu?.backend ? gpu.backend.toUpperCase() : 'CUDA';
  const gpuLabel = gpu?.deviceName || 'PC GPU';
  const summarySubtitle = [
    `${gpuLabel} (${backendBadge})`,
    vramTotalGb ? `VRAM ${vramUsedGb}/${vramTotalGb}GB` : null,
    serverInfo ? `포트 ${serverInfo.port}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const effectiveHttpHealthy = Boolean(
    serverInfo && (pingOk !== null ? pingOk : serverInfo.httpReachable !== false)
  );
  const statusBadgeText = !serverInfo
    ? '확인 중'
    : !effectiveHttpHealthy
      ? '응답 지연'
      : serverInfo.stateLabel || '실행 중';
  const statusBadgeCls = !serverInfo
    ? 'bg-slate-500/12 text-[var(--kora-text-muted)]'
    : !effectiveHttpHealthy
      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
      : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';

  return (
    <CollapsibleBlock
      title="PC 데스크톱 · 로컬 CUDA 서버"
      subtitle={summarySubtitle}
      defaultOpen={false}
      open={open}
      onOpenChange={onOpenChange}
      headerRight={
        !serverInfo ? (
          <SkeletonPill className="h-5 w-14" label="서버 상태 확인 중" />
        ) : (
          <span
            data-testid="desktop-server-health-badge"
            className={`px-2.5 py-0.5 rounded-full text-[12px] font-semibold whitespace-nowrap ${statusBadgeCls}`}
          >
            {statusBadgeText}
          </span>
        )
      }
    >
      <div className="space-y-3.5 pt-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[12px] text-slate-500 dark:text-slate-400">
            트레이 상주, Windows 시작 실행 및 로컬 CUDA 서버 제어
          </p>
          <button
            type="button"
            onClick={() => void refreshServerInfo()}
            className="kora-btn-glass min-h-[38px] px-3 rounded-xl text-[12px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            상태 갱신
          </button>
        </div>

        {/* 내장 PC CUDA 서버 & GPU/VRAM 실시간 상태 */}
        <div className="kora-glass-tile rounded-xl p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Cpu className="w-4 h-4 text-emerald-500 shrink-0" />
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 min-w-0 max-w-[200px]">
                {loading && !gpu?.deviceName ? (
                  <SkeletonPill className="h-4 w-28" label="GPU 정보 불러오는 중" />
                ) : (
                  <MarqueeText text={gpuLabel} />
                )}
              </span>
              <span className="px-2 py-0.5 rounded-md text-[12px] font-mono font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                {backendBadge}
              </span>
            </div>
            {serverInfo && (
              <span className="text-[12px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                {effectiveHttpHealthy
                  ? `${serverInfo.stateLabel} · 포트 ${serverInfo.port}${pingLatencyMs !== null ? ` · ${pingLatencyMs}ms` : ''}`
                  : `응답 없음 · 포트 ${serverInfo.port}`}
              </span>
            )}
          </div>

          {serverInfo && !effectiveHttpHealthy && (
            <div
              role="alert"
              className="rounded-lg border border-amber-500/45 bg-amber-500/12 px-2.5 py-2 text-[12px] text-amber-800 dark:text-amber-200 space-y-0.5"
            >
              <p className="font-semibold">PC 서버 응답 점검 필요</p>
              <p className="leading-relaxed">
                프로세스는 열려 있으나 상태 응답이 확인되지 않습니다{pingError ? ` (${pingError})` : ''}. 아래의 로컬 엔진 재시작 버튼을 눌러 복구해 주세요.
              </p>
            </div>
          )}

          {vramTotalGbNum !== null && vramUsedGbNum !== null && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[12px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                <span>VRAM 사용량</span>
                <span>
                  <CountUpNumber value={vramUsedGbNum} decimals={1} /> /{' '}
                  <CountUpNumber value={vramTotalGbNum} decimals={1} suffix=" GB" /> ·{' '}
                  <CountUpNumber value={vramPct} suffix="%" />
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--kora-surface-2)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[var(--kora-accent)] to-emerald-400 transition-[width] duration-500 ease-[var(--rona-ease-out)]"
                  style={{ width: `${vramPct}%` }}
                />
              </div>
            </div>
          )}

          {serverInfo?.portConflict && (
            <div
              data-testid="desktop-port-conflict-banner"
              className="rounded-lg border border-amber-500/45 bg-amber-500/12 px-2.5 py-2 text-[12px] text-amber-800 dark:text-amber-200 space-y-1"
            >
              <p className="font-semibold">
                포트 충돌 감지 · 요청 포트 {serverInfo.requestedPort ?? 8787} → 현재 바인딩 포트 {serverInfo.port}
              </p>
              <p className="leading-relaxed">
                {serverInfo.portConflictMessage ||
                  `기본 포트 ${serverInfo.requestedPort ?? 8787}이 다른 프로세스가 사용 중이라 임시 포트 ${serverInfo.port}로 실행 중입니다. 기존 점유 프로세스를 정리한 뒤 로컬 엔진 재시작을 눌러 주세요.`}
              </p>
            </div>
          )}

          {serverInfo && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-white/[0.06] text-[12px]">
              <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-mono truncate">
                <Server className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                <span className="truncate">{serverInfo.lanUrl}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyAddress()}
                  className="kora-btn-glass min-h-[38px] px-3 rounded-xl text-[12px] font-semibold inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200 whitespace-nowrap"
                >
                  {copiedUrl ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  {copiedUrl ? '복사됨' : '폰 연동 주소 복사'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 데스크톱 동작 토글 */}
        <div className="space-y-2">
          <label className="kora-glass-tile flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl cursor-pointer">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                창 닫을 때 작업표시줄 트레이로 최소화
              </div>
              <div className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">
                창을 닫아도 로컬 CUDA 서버와 모바일 RONA 연동이 백그라운드에서 유지됩니다.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.closeToTray}
              disabled={savingKey === 'closeToTray'}
              onChange={(e) => void updateToggle('closeToTray', e.target.checked)}
              className="accent-[var(--kora-accent)] w-4 h-4 shrink-0"
            />
          </label>

          <label className="kora-glass-tile flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl cursor-pointer">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                트레이 최소화 시 창 메모리 해제
              </div>
              <div className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">
                트레이로 내릴 때 화면 렌더러 메모리를 즉시 반환하고, 다시 열 때 창을 새로 복원합니다.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.releaseWindowOnTrayMinimize !== false}
              disabled={savingKey === 'releaseWindowOnTrayMinimize' || !settings.closeToTray}
              onChange={(e) => void updateToggle('releaseWindowOnTrayMinimize', e.target.checked)}
              className="accent-[var(--kora-accent)] w-4 h-4 shrink-0"
            />
          </label>

          <label className="kora-glass-tile flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl cursor-pointer">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Windows 시작 시 자동 실행
              </div>
              <div className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">
                PC 로그인 시 RONA Desktop과 로컬 CUDA 서버를 자동으로 시작합니다.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.launchAtLogin}
              disabled={savingKey === 'launchAtLogin'}
              onChange={(e) => void updateToggle('launchAtLogin', e.target.checked)}
              className="accent-[var(--kora-accent)] w-4 h-4 shrink-0"
            />
          </label>

          <label className="kora-glass-tile flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl cursor-pointer">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                트레이로 최소화 상태로 시작
              </div>
              <div className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">
                실행 시 메인 창을 띄우지 않고 시스템 트레이에서 조용히 대기합니다.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.startMinimizedToTray}
              disabled={savingKey === 'startMinimizedToTray'}
              onChange={(e) => void updateToggle('startMinimizedToTray', e.target.checked)}
              className="accent-[var(--kora-accent)] w-4 h-4 shrink-0"
            />
          </label>
        </div>

        {/* 트레이 최소화 / 재시작 / 종료 버튼 */}
        {!serverInfo && !loading && (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <SkeletonPill className="h-3.5 w-24" label="로컬 엔진 연결 확인 중" />
            </span>
            <button
              type="button"
              disabled={restartingEngine}
              onClick={() => void handleRestartLocalEngine()}
              className="kora-btn-glass min-h-[38px] px-3 rounded-xl text-[12px] font-semibold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${restartingEngine ? 'animate-spin' : ''}`} />
              <span>로컬 엔진 재시작</span>
            </button>
          </div>
        )}
        {engineRestartNotice && (
          <p
            className={`text-[12px] px-1 ${
              engineRestartNotice.kind === 'err'
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {engineRestartNotice.text}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="desktop-restart-local-engine-btn"
              disabled={restartingEngine}
              onClick={() => void handleRestartLocalEngine()}
              className="kora-btn-glass min-h-[40px] px-3.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${restartingEngine ? 'animate-spin' : ''}`} />
              {restartingEngine ? '재시작 중...' : '로컬 엔진 재시작'}
            </button>
            <button
              type="button"
              onClick={() => void bridge.hideToTray()}
              className="kora-btn-glass min-h-[40px] px-3.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <HardDrive className="w-3.5 h-3.5" />
              트레이로 숨기기
            </button>
          </div>

          <button
            type="button"
            disabled={quitting}
            onClick={() => void handleQuitApp()}
            className="min-h-[40px] px-3.5 rounded-xl text-xs font-semibold bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-600 dark:text-rose-300 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
          >
            <Power className="w-3.5 h-3.5" />
            {quitting ? '종료 중...' : '앱 종료'}
          </button>
        </div>
      </div>
    </CollapsibleBlock>
  );
};
