import React, { useCallback, useEffect, useState } from 'react';
import {
  BatteryCharging,
  Check,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  Shield,
  Wifi,
} from 'lucide-react';
import {
  getMobileNodeStatus,
  isIgnoringBatteryOptimizations,
  isNativeAndroidApp,
  KoraOnDevice,
  openBatteryOptimizationSettings,
  rotateMobileNodeToken,
  startMobileNode,
  stopMobileNode,
  type MobileNodeStatusResult,
} from '../utils/nativeBridge';
import { CollapsibleBlock } from './CollapsibleBlock';

interface MobileNodeShareCardProps {
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
}

export const MobileNodeShareCard: React.FC<MobileNodeShareCardProps> = ({ open, onOpenChange }) => {
  const [status, setStatus] = useState<MobileNodeStatusResult | null>(null);
  const [batteryIgnoring, setBatteryIgnoring] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [copiedField, setCopiedField] = useState<'url' | 'token' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [res, bat] = await Promise.all([
        getMobileNodeStatus(),
        isIgnoringBatteryOptimizations().catch(() => null),
      ]);
      setStatus(res);
      if (bat && bat.ok) setBatteryIgnoring(bat.ignoring);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    void refresh();
    let handle: { remove: () => Promise<void> } | null = null;
    if (typeof KoraOnDevice.addListener === 'function') {
      void KoraOnDevice.addListener('mobileNodeStatusChanged', (next) => {
        setStatus(next);
      }).then((h) => {
        handle = h;
      });
    }
    const onVis = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      void handle?.remove();
    };
  }, [refresh]);

  if (!isNativeAndroidApp()) return null;

  const handleToggle = async (nextOn: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const res = nextOn ? await startMobileNode({ port: status?.port || 18790 }) : await stopMobileNode();
      setStatus(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRotateToken = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await rotateMobileNodeToken();
      setStatus(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async (kind: 'url' | 'token', value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(kind);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      /* 클립보드 권한 없음 무시 */
    }
  };

  const running = Boolean(status?.running);
  const primaryUrl = status?.primaryUrl || '';
  const urls = status?.urls || [];
  const token = status?.token || '';
  const caps = status?.capabilities;
  const summarySubtitle = running
    ? `${primaryUrl || `포트 ${status?.port || 18790}`} · 상단 알림창 대기${batteryIgnoring ? ' · 배터리 제한 없음' : ''}`
    : `상단 알림창 대기 · ${batteryIgnoring ? '배터리 제한 없음' : '배터리 설정 확인'}`;

  return (
    <CollapsibleBlock
      title="모바일 노드 공유"
      subtitle={summarySubtitle}
      defaultOpen={false}
      open={open}
      onOpenChange={onOpenChange}
      headerRight={
        <span
          className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${
            running
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'bg-slate-500/12 text-slate-500 dark:text-[#9AA0A6]'
          }`}
        >
          {running ? '대기 중' : '꺼짐'}
        </span>
      }
    >
      <div className="space-y-3.5 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-slate-500 dark:text-slate-400 flex-1 min-w-0">
            켜두면 화면을 끄거나 최근 앱을 닫아도 상단 알림창에서 상시 대기하며, 알림에서 바로 중지할 수 있습니다.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleToggle(!running)}
            className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 shrink-0 ${
              running
                ? 'bg-emerald-500 text-white hover:bg-emerald-600'
                : 'kora-btn-glass text-slate-700 dark:text-slate-200'
            }`}
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {running ? '공유 실행 중 (끄기)' : '모바일 노드 켜기'}
          </button>
        </div>

      {error && (
        <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-600 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* 지원 기능 배지 */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
            caps?.sd
              ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
              : 'bg-slate-500/10 text-slate-500 dark:text-slate-400'
          }`}
        >
          Hexagon SD {caps?.sd ? '지원' : '미감지'}
        </span>
        <span
          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
            caps?.llm
              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
              : 'bg-slate-500/10 text-slate-500 dark:text-slate-400'
          }`}
        >
          온디바이스 LLM {caps?.llm ? '지원' : '미감지'}
        </span>
        <span
          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
            caps?.aiCore
              ? 'bg-violet-500/15 text-violet-600 dark:text-violet-300'
              : 'bg-slate-500/10 text-slate-500 dark:text-slate-400'
          }`}
        >
          AI Core {caps?.aiCore ? '사용 가능' : '미지원'}
        </span>
        {typeof status?.batteryPercent === 'number' && status.batteryPercent >= 0 && (
          <span className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-slate-500/10 text-slate-600 dark:text-slate-300">
            배터리 {status.batteryPercent}%
          </span>
        )}
        {batteryIgnoring !== null && (
          <span
            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
              batteryIgnoring
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
            }`}
          >
            {batteryIgnoring ? '배터리 제한 없음' : '배터리 절전 제한 활성'}
          </span>
        )}
      </div>

      {/* One UI 절전 방지 설정 */}
      <div className="kora-glass-tile rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <BatteryCharging className="w-4 h-4 text-amber-500 shrink-0" />
          <div className="text-[11px] text-slate-600 dark:text-slate-300">
            화면 OFF·백그라운드 대기 끊김 방지를 위해 배터리 사용량을 &lsquo;제한 없음&rsquo;으로 설정할 수 있습니다.
          </div>
        </div>
        <button
          type="button"
          onClick={() => void openBatteryOptimizationSettings().then(() => void refresh())}
          className="kora-btn-glass h-8 px-3 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200 shrink-0"
        >
          배터리 제한 없음 설정 열기
        </button>
      </div>

      {/* LAN 주소 & 포트 */}
      <div className="kora-glass-tile rounded-xl p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <Wifi className="w-3.5 h-3.5 text-[#3B9EFF]" />
            <span>LAN 접속 주소 (포트 {status?.port || 18790})</span>
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            className="kora-btn-glass h-7 px-2 rounded-lg text-[11px] font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1"
          >
            <RefreshCw className="w-3 h-3" />
            새로고침
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-900/[0.04] dark:bg-white/[0.04] px-3 py-2">
          <span className="text-xs font-mono text-slate-800 dark:text-slate-100 truncate">
            {primaryUrl || 'Wi-Fi 또는 Tailscale 연결 확인 필요'}
          </span>
          <button
            type="button"
            disabled={!primaryUrl}
            onClick={() => void handleCopy('url', primaryUrl)}
            className="kora-btn-glass h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 disabled:opacity-40"
          >
            {copiedField === 'url' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
            {copiedField === 'url' ? '복사됨' : '복사'}
          </button>
        </div>

        {urls.length > 1 && (
          <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 break-all">
            추가 주소: {urls.slice(1).join(' · ')}
          </div>
        )}
      </div>

      {/* Bearer 토큰 보안 관리 */}
      <div className="kora-glass-tile rounded-xl p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <Shield className="w-3.5 h-3.5 text-amber-500" />
            <span>Bearer 인증 토큰</span>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRotateToken()}
            className="kora-btn-glass h-7 px-2.5 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 disabled:opacity-50"
          >
            <RefreshCw className="w-3 h-3" />
            토큰 재발급
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <input
            type={showToken ? 'text' : 'password'}
            readOnly
            value={token}
            className="kora-input flex-1 h-9 px-3 rounded-lg text-xs font-mono text-slate-800 dark:text-slate-100"
          />
          <button
            type="button"
            onClick={() => setShowToken((v) => !v)}
            className="kora-btn-glass h-9 w-9 rounded-lg inline-flex items-center justify-center shrink-0"
            aria-label={showToken ? '토큰 숨기기' : '토큰 보기'}
          >
            {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            disabled={!token}
            onClick={() => void handleCopy('token', token)}
            className="kora-btn-glass h-9 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 disabled:opacity-40"
          >
            {copiedField === 'token' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
            {copiedField === 'token' ? '복사됨' : '복사'}
          </button>
        </div>
      </div>
      </div>
    </CollapsibleBlock>
  );
};
