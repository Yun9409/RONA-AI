import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CloudDownload,
  RefreshCw,
  RotateCcw,
  Server,
} from 'lucide-react';
import type { EngineSettings } from '../types/studio';
import {
  applyPcServerRemoteUpdate,
  checkPcServerUpdate,
  fetchPcServerStatus,
  fetchPcServerUpdateStatus,
  hasPcServerConfigured,
  PcServerUpdateError,
  startPcServerRemoteUpdate,
  waitForPcServerReconnect,
  type PcServerStatus,
  type PcServerUpdateState,
} from '../utils/pcServerClient';
import { CollapsibleBlock } from './CollapsibleBlock';
import { SkeletonPill } from './MotionPrimitives';

export type RemoteUpdatePhase =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'verifying'
  | 'applying'
  | 'reconnecting'
  | 'completed'
  | 'error';

export function shouldShowPcServerRemoteUpdateCard(input: {
  configured: boolean;
  connected: boolean;
  flowActive: boolean;
}): boolean {
  if (!input.configured) return false;
  return input.connected || input.flowActive;
}

export function describeRemoteUpdatePhase(
  phase: RemoteUpdatePhase,
  update: PcServerUpdateState | null
): string {
  switch (phase) {
    case 'checking':
      return '최신 버전 확인 중...';
    case 'downloading': {
      const pct = update?.progressPercent ?? 0;
      return pct > 0 ? `다운로드 중 (${pct}%)` : '설치 파일 다운로드 중...';
    }
    case 'verifying':
      return '파일 무결성 확인 중...';
    case 'applying':
      return '업데이트 적용 및 서버 재시작 중...';
    case 'reconnecting':
      return '서버 재접속 대기 중...';
    case 'completed':
      return '업데이트 완료';
    case 'error':
      return '업데이트 중단됨';
    default:
      if (update?.updateAvailable) return '업데이트 가능';
      if (update?.status === 'up_to_date') return '최신';
      return '연결됨';
  }
}

interface PcServerRemoteUpdateCardProps {
  settings: EngineSettings;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
}

const POLL_INTERVAL_MS = 900;
const DOWNLOAD_WAIT_TIMEOUT_MS = 12 * 60 * 1000;

export const PcServerRemoteUpdateCard: React.FC<PcServerRemoteUpdateCardProps> = ({
  settings,
  open: openProp,
  onOpenChange,
}) => {
  const configured = hasPcServerConfigured(settings);
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = openProp !== undefined ? openProp : internalOpen;
  const handleOpenChange = (next: boolean) => {
    if (openProp === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };
  const [connectedStatus, setConnectedStatus] = useState<PcServerStatus | null>(null);
  const [updateState, setUpdateState] = useState<PcServerUpdateState | null>(null);
  const [phase, setPhase] = useState<RemoteUpdatePhase>('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<PcServerUpdateError['code'] | null>(null);
  const [completedVersion, setCompletedVersion] = useState<string | null>(null);

  const flowAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const flowActive =
    phase === 'checking' ||
    phase === 'downloading' ||
    phase === 'verifying' ||
    phase === 'applying' ||
    phase === 'reconnecting';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      flowAbortRef.current?.abort();
    };
  }, []);

  const probeConnection = useCallback(
    async (signal?: AbortSignal) => {
      if (!configured) {
        if (mountedRef.current) {
          setConnectedStatus(null);
          setUpdateState(null);
        }
        return;
      }
      try {
        const status = await fetchPcServerStatus(settings, signal);
        if (!mountedRef.current) return;
        setConnectedStatus(status);
        try {
          const upd = await fetchPcServerUpdateStatus(settings, signal);
          if (!mountedRef.current) return;
          setUpdateState(upd.update);
        } catch {
          // 구버전 서버거나 초기 조회 실패 시에도 연결 상태는 유지
        }
      } catch {
        if (!mountedRef.current) return;
        setConnectedStatus(null);
      }
    },
    [configured, settings.pcServerBaseUrl, settings.pcServerAccessToken]
  );

  useEffect(() => {
    if (!configured) {
      setConnectedStatus(null);
      setUpdateState(null);
      return;
    }
    const ctrl = new AbortController();
    void probeConnection(ctrl.signal);
    return () => ctrl.abort();
  }, [configured, probeConnection]);

  const handleCheckUpdate = useCallback(async () => {
    flowAbortRef.current?.abort();
    const ctrl = new AbortController();
    flowAbortRef.current = ctrl;
    setPhase('checking');
    setErrorMessage(null);
    setErrorCode(null);
    setCompletedVersion(null);
    setStatusMessage('PC 서버의 최신 버전을 확인하고 있습니다...');

    try {
      const res = await checkPcServerUpdate(settings, ctrl.signal);
      if (!mountedRef.current) return;
      setUpdateState(res.update);
      if (res.update.status === 'error') {
        setPhase('error');
        setErrorCode('UNKNOWN');
        setErrorMessage(res.update.error || res.update.message || '업데이트 확인에 실패했습니다.');
        return;
      }
      setPhase('idle');
      setStatusMessage(
        res.update.updateAvailable
          ? `새 버전 v${res.update.latestVersion}으로 업데이트할 수 있습니다.`
          : `현재 최신 버전 v${res.update.currentVersion}을 사용 중입니다.`
      );
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (err instanceof PcServerUpdateError) {
        setErrorCode(err.code);
        setErrorMessage(err.message);
      } else {
        setErrorCode('NETWORK');
        setErrorMessage(err instanceof Error ? err.message : 'PC 서버 업데이트 확인 중 오류가 발생했습니다.');
      }
      setPhase('error');
    }
  }, [settings]);

  const handleStartRemoteUpdate = useCallback(async () => {
    flowAbortRef.current?.abort();
    const ctrl = new AbortController();
    flowAbortRef.current = ctrl;
    setErrorMessage(null);
    setErrorCode(null);
    setCompletedVersion(null);

    const prevVersion = updateState?.currentVersion || connectedStatus?.version || '';
    const targetVersion = updateState?.latestVersion || null;

    try {
      let currentUpdate = updateState;
      if (currentUpdate?.downloadedReady && currentUpdate.status === 'ready') {
        setPhase('applying');
        setStatusMessage('검증된 설치 파일로 업데이트를 적용하고 서버를 재시작합니다...');
        const applied = await applyPcServerRemoteUpdate(settings, ctrl.signal);
        if (!mountedRef.current) return;
        currentUpdate = applied.update;
        setUpdateState(applied.update);
      } else {
        setPhase('downloading');
        setStatusMessage('PC 서버에서 업데이트 설치 파일을 내려받는 중입니다...');
        const started = await startPcServerRemoteUpdate(settings, {
          autoApply: true,
          signal: ctrl.signal,
        });
        if (!mountedRef.current) return;
        currentUpdate = started.update;
        setUpdateState(started.update);

        const startedAt = Date.now();
        for (;;) {
          if (ctrl.signal.aborted) return;
          if (Date.now() - startedAt > DOWNLOAD_WAIT_TIMEOUT_MS) {
            throw new PcServerUpdateError(
              '업데이트 다운로드 시간이 초과되었습니다. 네트워크 상태를 확인한 뒤 다시 시도해 주세요.',
              { code: 'TIMEOUT' }
            );
          }

          await new Promise<void>((r) => setTimeout(r, POLL_INTERVAL_MS));
          if (ctrl.signal.aborted) return;

          let polled;
          try {
            polled = await fetchPcServerUpdateStatus(settings, ctrl.signal);
          } catch (pollErr) {
            if (pollErr instanceof DOMException && pollErr.name === 'AbortError') return;
            if (pollErr instanceof PcServerUpdateError && pollErr.code === 'AUTH') throw pollErr;
            // 적용 단계로 넘어가며 서버가 종료된 경우 재접속 대기로 전환
            break;
          }
          if (!mountedRef.current) return;
          currentUpdate = polled.update;
          setUpdateState(polled.update);

          if (polled.update.status === 'downloading') {
            setPhase('downloading');
            setStatusMessage(
              polled.update.progressPercent > 0
                ? `설치 파일 다운로드 중 (${polled.update.progressPercent}%)`
                : '설치 파일 다운로드 중...'
            );
            continue;
          }
          if (polled.update.status === 'verifying') {
            setPhase('verifying');
            setStatusMessage('다운로드한 설치 파일의 무결성을 확인하는 중입니다...');
            continue;
          }
          if (polled.update.status === 'applying') {
            setPhase('applying');
            setStatusMessage('업데이트를 적용하고 PC 서버를 재시작하는 중입니다...');
            break;
          }
          if (polled.update.status === 'ready') {
            if (polled.activeWork?.busy) {
              throw new PcServerUpdateError(
                polled.activeWork.reason || '진행 중인 작업이 끝난 뒤 적용할 수 있습니다.',
                { status: 409, code: 'BUSY', activeWork: polled.activeWork }
              );
            }
            setPhase('applying');
            setStatusMessage('검증 완료 — 업데이트를 적용하고 서버를 재시작합니다...');
            const applied = await applyPcServerRemoteUpdate(settings, ctrl.signal);
            if (!mountedRef.current) return;
            currentUpdate = applied.update;
            setUpdateState(applied.update);
            break;
          }
          if (polled.update.status === 'up_to_date') {
            setPhase('idle');
            setStatusMessage(`현재 최신 버전 v${polled.update.currentVersion}을 사용 중입니다.`);
            return;
          }
          if (polled.update.status === 'error') {
            const msg = polled.update.error || polled.update.message || '업데이트 진행 중 오류가 발생했습니다.';
            throw new PcServerUpdateError(msg, {
              code: /sha256|무결성|체크섬/i.test(msg) ? 'VERIFICATION' : 'UNKNOWN',
            });
          }
        }
      }

      // 서버 재시작 후 자동 재접속 및 버전 확인
      setPhase('reconnecting');
      setStatusMessage('PC 서버가 재시작되고 있습니다. 다시 연결될 때까지 잠시 기다려 주세요...');

      const reconnected = await waitForPcServerReconnect(settings, {
        previousVersion: prevVersion,
        targetVersion: currentUpdate?.latestVersion || targetVersion,
        timeoutMs: 120000,
        intervalMs: 2000,
        signal: ctrl.signal,
        onTick: (elapsedMs) => {
          if (!mountedRef.current) return;
          const sec = Math.max(1, Math.floor(elapsedMs / 1000));
          setStatusMessage(`PC 서버 재접속 대기 중... (${sec}초 경과)`);
        },
      });
      if (!mountedRef.current) return;

      setConnectedStatus(reconnected.status);
      const nextVersion = reconnected.status.version;
      setCompletedVersion(nextVersion);

      try {
        const refreshed = await fetchPcServerUpdateStatus(settings, ctrl.signal);
        if (mountedRef.current) setUpdateState(refreshed.update);
      } catch {
        // 재접속 직후 상태 조회는 선택적
      }

      if (reconnected.versionChanged) {
        setPhase('completed');
        setStatusMessage(`PC 서버가 v${nextVersion} 버전으로 업데이트되어 다시 연결되었습니다.`);
      } else {
        setPhase('error');
        setErrorCode('UNKNOWN');
        setErrorMessage(
          `PC 서버에 다시 연결되었지만 버전이 변경되지 않았습니다(현재 v${nextVersion}). PC 화면에서 설치 상태를 확인한 뒤 다시 시도해 주세요.`
        );
      }
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (err instanceof PcServerUpdateError) {
        setErrorCode(err.code);
        setErrorMessage(err.message);
      } else {
        setErrorCode('NETWORK');
        setErrorMessage(err instanceof Error ? err.message : 'PC 서버 원격 업데이트 중 오류가 발생했습니다.');
      }
      setPhase('error');
    }
  }, [connectedStatus?.version, settings, updateState]);

  if (
    !shouldShowPcServerRemoteUpdateCard({
      configured,
      connected: Boolean(connectedStatus),
      flowActive,
    })
  ) {
    return null;
  }

  const currentVersion = connectedStatus?.version || updateState?.currentVersion || '';
  const latestVersion = updateState?.latestVersion || null;
  const updateAvailable = Boolean(updateState?.updateAvailable);
  const downloadedReady = Boolean(updateState?.downloadedReady && updateState?.status === 'ready');
  const badgeText = describeRemoteUpdatePhase(phase, updateState);
  const progressPct =
    phase === 'downloading'
      ? Math.max(4, Math.min(99, updateState?.progressPercent ?? 0))
      : phase === 'verifying'
        ? 99
        : phase === 'applying' || phase === 'reconnecting'
          ? 100
          : null;

  return (
    <CollapsibleBlock
      title="PC 서버 원격 업데이트"
      subtitle={
        currentVersion
          ? `v${currentVersion}${connectedStatus?.gpu?.deviceName ? ` · ${connectedStatus.gpu.deviceName}` : ''}`
          : 'PC 서버 연결됨'
      }
      defaultOpen={false}
      open={isOpen}
      onOpenChange={handleOpenChange}
      headerRight={
        <span
          className={`px-2.5 py-0.5 rounded-full text-[12px] font-semibold shrink-0 whitespace-nowrap ${
            phase === 'error'
              ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
              : updateAvailable || flowActive
                ? 'bg-[#29B6F6]/15 text-[#0EA5E9] dark:bg-[#F472B6]/15 dark:text-[#F472B6]'
                : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
          }`}
        >
          {badgeText}
        </span>
      }
    >
      <div className="space-y-3.5 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-900/[0.04] dark:bg-white/[0.04] px-3.5 py-2.5 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <Server className="w-4 h-4 text-[#29B6F6] dark:text-[#F472B6] shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate flex items-center gap-1.5">
                {currentVersion ? (
                  <span className="tabular-nums">현재 v{currentVersion}</span>
                ) : (
                  <SkeletonPill className="h-4 w-16" label="현재 버전 확인 중" />
                )}
                {latestVersion ? <span className="tabular-nums">· 최신 v{latestVersion}</span> : null}
              </p>
              <p className="text-[12px] text-slate-500 dark:text-slate-400 break-words">
                설정, 프리셋, CUDA 런타임, 출력 이미지와 로그는 그대로 유지됩니다.
              </p>
            </div>
          </div>
          <span
            className={`px-2.5 py-1 rounded-full text-[12px] font-semibold shrink-0 whitespace-nowrap ${
              phase === 'error'
                ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                : updateAvailable || flowActive
                  ? 'bg-[#29B6F6]/15 text-[#0EA5E9] dark:bg-[#F472B6]/15 dark:text-[#F472B6]'
                  : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {badgeText}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <button
            type="button"
            disabled={flowActive}
            onClick={() => void handleCheckUpdate()}
            className="kora-btn-glass flex-1 min-h-[44px] px-4 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <RefreshCw
              className={`w-4 h-4 shrink-0 ${phase === 'checking' ? 'animate-spin' : ''}`}
            />
            <span className="truncate">
              {phase === 'checking' ? '최신 버전 확인 중...' : '업데이트 확인'}
            </span>
          </button>

          {(updateAvailable || downloadedReady) && (
            <button
              type="button"
              disabled={flowActive || (updateState ? !updateState.platformSupported : false)}
              onClick={() => void handleStartRemoteUpdate()}
              className="kora-btn-primary flex-1 min-h-[44px] px-4 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {flowActive ? (
                <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <CloudDownload className="w-4 h-4 shrink-0" />
              )}
              <span className="truncate">
                {downloadedReady
                  ? '업데이트 적용'
                  : latestVersion
                    ? `업데이트 (v${latestVersion})`
                    : '업데이트'}
              </span>
            </button>
          )}
        </div>

        {flowActive && progressPct !== null && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[12px] text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="min-w-0 truncate">{statusMessage || badgeText}</span>
              <span className="font-mono font-semibold text-[#29B6F6] dark:text-[#F472B6] shrink-0">
                {phase === 'applying' || phase === 'reconnecting' ? '재시작 중' : `${progressPct}%`}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-white/[0.08] overflow-hidden">
              <div
                className={`h-full bg-[#29B6F6] dark:bg-[#F472B6] transition-all duration-300 ${
                  phase === 'reconnecting' ? 'animate-pulse' : ''
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}

        {statusMessage && !flowActive && phase !== 'error' && (
          <div className="px-3.5 py-2.5 rounded-xl border bg-emerald-500/10 border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2 min-w-0">
            <Check className="w-4 h-4 shrink-0" />
            <span className="min-w-0 flex-1 break-words">
              {completedVersion
                ? `PC 서버가 v${completedVersion} 버전으로 업데이트되어 정상 연결되었습니다.`
                : statusMessage}
            </span>
          </div>
        )}

        {errorMessage && (
          <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-300 space-y-2 min-w-0">
            <div className="flex items-start gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="min-w-0 flex-1 break-words leading-relaxed">{errorMessage}</span>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={flowActive}
                onClick={() =>
                  void (errorCode === 'BUSY' || updateAvailable || downloadedReady
                    ? handleStartRemoteUpdate()
                    : handleCheckUpdate())
                }
                className="min-h-[36px] px-3 rounded-lg border border-rose-500/35 bg-white/70 dark:bg-black/25 text-rose-700 dark:text-rose-200 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>다시 시도</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </CollapsibleBlock>
  );
};
