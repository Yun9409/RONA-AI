import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  ExternalLink,
  HardDrive,
  Monitor,
  Power,
  RefreshCw,
  Server,
} from 'lucide-react';
import {
  getDesktopBridge,
  isDesktopApp,
  type DesktopServerInfo,
  type DesktopSettings,
} from '../utils/desktopBridgeAdapter';
import type { EngineSettings } from '../types/studio';
import { DataSyncSettingsCard } from './DataSyncSettingsCard';

interface DesktopSettingsCardProps {
  settings?: Pick<EngineSettings, 'pcServerBaseUrl' | 'pcServerAccessToken'>;
}

export const DesktopSettingsCard: React.FC<DesktopSettingsCardProps> = ({ settings: appSettings }) => {
  const bridge = getDesktopBridge();
  const [settings, setSettings] = useState<DesktopSettings>({
    closeToTray: true,
    startMinimizedToTray: false,
    launchAtLogin: false,
  });
  const [serverInfo, setServerInfo] = useState<DesktopServerInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [quitting, setQuitting] = useState(false);

  const refreshServerInfo = useCallback(async () => {
    if (!bridge) return;
    try {
      const info = await bridge.getServerInfo();
      setServerInfo(info);
    } catch {
      /* 일시적 조회 실패 무시 */
    }
  }, [bridge]);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    Promise.all([
      bridge.getDesktopSettings().catch(() => null),
      bridge.getServerInfo().catch(() => null),
    ]).then(([ds, info]) => {
      if (!active) return;
      if (ds) setSettings(ds);
      if (info) setServerInfo(info);
      setLoading(false);
    });

    const unsub = bridge.onDesktopSettingsChanged((next) => {
      if (active) setSettings(next);
    });

    const poll = window.setInterval(() => {
      void refreshServerInfo();
    }, 4000);

    return () => {
      active = false;
      unsub();
      window.clearInterval(poll);
    };
  }, [bridge, refreshServerInfo]);

  if (!isDesktopApp() || !bridge) return null;

  const updateToggle = async (
    key: 'closeToTray' | 'launchAtLogin' | 'startMinimizedToTray',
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

  const gpu = serverInfo?.gpu;
  const vramTotalGb = gpu && gpu.vramTotalMb > 0 ? (gpu.vramTotalMb / 1024).toFixed(1) : null;
  const vramUsedGb = gpu && gpu.vramTotalMb > 0 ? (gpu.vramUsedMb / 1024).toFixed(1) : null;
  const vramPct =
    gpu && gpu.vramTotalMb > 0
      ? Math.min(100, Math.max(0, Math.round((gpu.vramUsedMb / gpu.vramTotalMb) * 100)))
      : 0;
  const backendBadge = gpu?.backend ? gpu.backend.toUpperCase() : 'CUDA';

  return (
    <section className="kora-glass-panel rounded-2xl border border-slate-200/80 dark:border-white/[0.09] p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#3B9EFF]/15 text-[#3B9EFF] flex items-center justify-center shrink-0">
            <Monitor className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">PC 데스크톱 설정</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              트레이 상주, Windows 시작 실행 및 내장 CUDA 서버 제어
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void refreshServerInfo()}
          className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1"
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
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
              {gpu?.deviceName || (loading ? 'GPU 감지 중...' : 'PC GPU')}
            </span>
            <span className="px-2 py-0.5 rounded-md text-[10.5px] font-mono font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              {backendBadge}
            </span>
          </div>
          {serverInfo && (
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {serverInfo.stateLabel} · 포트 {serverInfo.port}
            </span>
          )}
        </div>

        {vramTotalGb && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
              <span>VRAM 사용량</span>
              <span>
                {vramUsedGb} / {vramTotalGb} GB ({vramPct}%)
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#3B9EFF] to-emerald-400 transition-all duration-300"
                style={{ width: `${vramPct}%` }}
              />
            </div>
          </div>
        )}

        {serverInfo && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-white/[0.06] text-[11px]">
            <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-mono truncate">
              <Server className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
              <span className="truncate">{serverInfo.lanUrl}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopyAddress()}
                className="kora-btn-glass h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 text-slate-700 dark:text-slate-200"
              >
                {copiedUrl ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                {copiedUrl ? '복사됨' : '폰 연동 주소 복사'}
              </button>
              <button
                type="button"
                onClick={() => void bridge.openExternal(`${serverInfo.baseUrl}/settings`)}
                className="kora-btn-glass h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 text-slate-700 dark:text-slate-200"
              >
                <ExternalLink className="w-3 h-3" />
                서버 설정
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
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              창을 닫아도 내장 CUDA 서버와 모바일 RONA 연동이 백그라운드에서 유지됩니다.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.closeToTray}
            disabled={savingKey === 'closeToTray'}
            onChange={(e) => void updateToggle('closeToTray', e.target.checked)}
            className="accent-[#3B9EFF] w-4 h-4 shrink-0"
          />
        </label>

        <label className="kora-glass-tile flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl cursor-pointer">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              Windows 시작 시 자동 실행
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              PC 로그인 시 RONA Desktop과 내장 CUDA 서버를 자동으로 시작합니다.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.launchAtLogin}
            disabled={savingKey === 'launchAtLogin'}
            onChange={(e) => void updateToggle('launchAtLogin', e.target.checked)}
            className="accent-[#3B9EFF] w-4 h-4 shrink-0"
          />
        </label>

        <label className="kora-glass-tile flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl cursor-pointer">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              트레이로 최소화 상태로 시작
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              실행 시 메인 창을 띄우지 않고 시스템 트레이에서 조용히 대기합니다.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.startMinimizedToTray}
            disabled={savingKey === 'startMinimizedToTray'}
            onChange={(e) => void updateToggle('startMinimizedToTray', e.target.checked)}
            className="accent-[#3B9EFF] w-4 h-4 shrink-0"
          />
        </label>
      </div>

      {/* 실시간 양방향 데이터 동기화 */}
      <DataSyncSettingsCard
        settings={
          appSettings ??
          (serverInfo
            ? { pcServerBaseUrl: serverInfo.baseUrl, pcServerAccessToken: serverInfo.authToken }
            : undefined)
        }
      />

      {/* 트레이 최소화 / 종료 버튼 */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={() => void bridge.hideToTray()}
          className="kora-btn-glass h-9 px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
        >
          <HardDrive className="w-3.5 h-3.5" />
          트레이로 숨기기
        </button>

        <button
          type="button"
          disabled={quitting}
          onClick={() => void handleQuitApp()}
          className="h-9 px-3.5 rounded-xl text-xs font-semibold bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-600 dark:text-rose-300 inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
        >
          <Power className="w-3.5 h-3.5" />
          {quitting ? '종료 중...' : '앱 종료'}
        </button>
      </div>
    </section>
  );
};
