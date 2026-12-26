import React, { useCallback, useEffect, useState } from 'react';
import { Check, Download, Loader2, RefreshCw, Volume2, X } from 'lucide-react';
import type { EngineSettings } from '../types/studio';
import {
  cancelPcAudioInstall,
  fetchPcAudioCatalog,
  fetchPcAudioInstallStatus,
  startPcAudioInstall,
  type PcAudioCatalogArtifact,
  type PcAudioInstallStatus,
} from '../utils/mobileNodeClient';
import {
  KoraOnDevice,
  cancelSherpaVoiceDownload,
  downloadSherpaVoiceModel,
  getSherpaVoiceStatus,
  isNativeAndroidApp,
  type SherpaVoiceStatusResult,
} from '../utils/nativeBridge';
import { hasPcServerConfigured } from '../utils/pcServerClient';
import { isExternalCloudApiLlm } from '../utils/pcServerRouting';

interface VoiceModelInstallCardProps {
  settings: EngineSettings;
  mode: 'pc' | 'android';
}

export const VoiceModelInstallCard: React.FC<VoiceModelInstallCardProps> = ({ settings, mode }) => {
  const [pcArtifacts, setPcArtifacts] = useState<PcAudioCatalogArtifact[]>([]);
  const [pcInstall, setPcInstall] = useState<PcAudioInstallStatus | null>(null);
  const [sherpaStatus, setSherpaStatus] = useState<SherpaVoiceStatusResult | null>(null);
  const [androidDownloadingId, setAndroidDownloadingId] = useState<string | null>(null);
  const [androidPercent, setAndroidPercent] = useState(0);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const pcAllowed =
    mode === 'pc' && hasPcServerConfigured(settings) && !isExternalCloudApiLlm(settings);
  const androidAllowed = mode === 'android' && isNativeAndroidApp();

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      if (pcAllowed) {
        const cat = await fetchPcAudioCatalog(settings);
        if (cat.ok) {
          setPcArtifacts(cat.artifacts || []);
          setPcInstall(cat.installStatus || null);
        }
      } else if (androidAllowed) {
        const st = await getSherpaVoiceStatus();
        if (st) setSherpaStatus(st);
      }
    } catch {
      /* 조회 실패 시 기존 상태 유지 */
    } finally {
      setLoading(false);
    }
  }, [pcAllowed, androidAllowed, settings.pcServerBaseUrl, settings.pcServerAccessToken]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!pcAllowed || !pcInstall?.running) return;
    const timer = window.setInterval(async () => {
      try {
        const st = await fetchPcAudioInstallStatus(settings);
        setPcInstall(st);
        if (!st.running) {
          void refresh();
        }
      } catch {
        /* 폴링 실패 무시 */
      }
    }, 1200);
    return () => window.clearInterval(timer);
  }, [pcAllowed, pcInstall?.running, settings, refresh]);

  useEffect(() => {
    if (!androidAllowed || typeof KoraOnDevice.addListener !== 'function') return;
    let handle: { remove: () => Promise<void> } | null = null;
    void KoraOnDevice.addListener('sherpaVoiceDownloadProgress', (ev) => {
      setAndroidDownloadingId(ev.modelId);
      setAndroidPercent(ev.percent);
      if (ev.phase === 'completed') {
        setAndroidDownloadingId(null);
      }
    }).then((h) => {
      handle = h;
    });
    return () => {
      void handle?.remove?.();
    };
  }, [androidAllowed]);

  if (mode === 'pc' && !pcAllowed) return null;
  if (mode === 'android' && !androidAllowed) return null;

  const handleInstallPc = async (ids: string[]) => {
    setNotice(null);
    try {
      const res = await startPcAudioInstall(settings, ids);
      if (res.status) setPcInstall(res.status);
      if (!res.accepted && res.error) setNotice(res.error);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '설치 요청에 실패했습니다.');
    }
  };

  const handleInstallAndroid = async (modelId: string) => {
    setNotice(null);
    setAndroidDownloadingId(modelId);
    setAndroidPercent(0);
    try {
      const st = await downloadSherpaVoiceModel(modelId);
      setSherpaStatus(st);
      setNotice('온디바이스 한국어 음성 모델 설치를 완료했습니다.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '모델 설치에 실패했습니다.');
    } finally {
      setAndroidDownloadingId(null);
    }
  };

  if (mode === 'pc') {
    const missingRecommended = pcArtifacts.filter((a) => a.recommended && !a.installed).map((a) => a.id);
    return (
      <div className="rounded-xl border border-slate-200/70 dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.02] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
            <Volume2 className="w-3.5 h-3.5 text-sky-500" />
            <span>PC 추천 한국어 음성 엔진 · 모델 원클릭 설치</span>
          </div>
          <div className="flex items-center gap-1.5">
            {missingRecommended.length > 0 && !pcInstall?.running && (
              <button
                type="button"
                onClick={() => void handleInstallPc(missingRecommended)}
                className="kora-btn-primary h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1"
              >
                <Download className="w-3 h-3" />
                <span>추천 묶음 설치</span>
              </button>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={() => void refresh()}
              className="kora-btn-glass h-7 px-2 rounded-lg text-[11px] font-medium inline-flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              <span>새로고침</span>
            </button>
          </div>
        </div>

        {pcInstall?.running && (
          <div className="rounded-lg bg-sky-500/10 border border-sky-500/25 px-3 py-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] text-sky-700 dark:text-sky-300">
              <span className="truncate font-medium">
                {pcInstall.message || `${pcInstall.artifactName} 설치 중`}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono font-semibold">{pcInstall.percent}%</span>
                <button
                  type="button"
                  onClick={() => void cancelPcAudioInstall(settings).then(setPcInstall)}
                  className="text-rose-500 hover:underline inline-flex items-center gap-0.5"
                >
                  <X className="w-3 h-3" />
                  <span>취소</span>
                </button>
              </div>
            </div>
            <div className="h-1.5 w-full rounded-full bg-sky-950/15 dark:bg-white/10 overflow-hidden">
              <div
                className="h-full bg-sky-500 transition-all"
                style={{ width: `${Math.max(3, Math.min(100, pcInstall.percent))}%` }}
              />
            </div>
          </div>
        )}

        {notice && (
          <div className="text-[11px] text-rose-600 dark:text-rose-300 bg-rose-500/10 rounded-lg px-2.5 py-1.5">
            {notice}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {pcArtifacts.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between gap-2 rounded-lg bg-slate-900/[0.03] dark:bg-white/[0.04] px-2.5 py-2"
            >
              <div className="min-w-0">
                <div className="text-[11.5px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                  {item.name}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                  {item.sizeHint} · {item.description}
                </div>
              </div>
              {item.installed ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10.5px] font-semibold shrink-0">
                  <Check className="w-3 h-3" />
                  <span>설치됨</span>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={Boolean(pcInstall?.running)}
                  onClick={() => void handleInstallPc([item.id])}
                  className="kora-btn-glass h-7 px-2.5 rounded-lg text-[10.5px] font-semibold shrink-0 disabled:opacity-45"
                >
                  설치
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Android 온디바이스 한국어 모델 설치 카드
  const androidModels = sherpaStatus?.models || [];
  return (
    <div className="rounded-xl border border-slate-200/70 dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.02] p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
          <Volume2 className="w-3.5 h-3.5 text-emerald-500" />
          <span>모바일 온디바이스 한국어 음성 모델</span>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void refresh()}
          className="kora-btn-glass h-7 px-2 rounded-lg text-[11px] font-medium inline-flex items-center gap-1"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          <span>새로고침</span>
        </button>
      </div>

      {androidDownloadingId && (
        <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-emerald-700 dark:text-emerald-300">
            <span className="truncate font-medium">{androidDownloadingId} 내려받는 중</span>
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono font-semibold">{androidPercent}%</span>
              <button
                type="button"
                onClick={() => void cancelSherpaVoiceDownload()}
                className="text-rose-500 hover:underline inline-flex items-center gap-0.5"
              >
                <X className="w-3 h-3" />
                <span>취소</span>
              </button>
            </div>
          </div>
          <div className="h-1.5 w-full rounded-full bg-emerald-950/15 dark:bg-white/10 overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all"
              style={{ width: `${Math.max(3, Math.min(100, androidPercent))}%` }}
            />
          </div>
        </div>
      )}

      {notice && (
        <div className="text-[11px] text-sky-700 dark:text-sky-300 bg-sky-500/10 rounded-lg px-2.5 py-1.5">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        {androidModels.map((m) => (
          <div
            key={m.id}
            className="flex items-center justify-between gap-2 rounded-lg bg-slate-900/[0.03] dark:bg-white/[0.04] px-2.5 py-2"
          >
            <div className="min-w-0">
              <div className="text-[11.5px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                {m.name}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                {m.sizeHint} · {m.description}
              </div>
            </div>
            {m.installed ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10.5px] font-semibold shrink-0">
                <Check className="w-3 h-3" />
                <span>설치됨</span>
              </span>
            ) : (
              <button
                type="button"
                disabled={Boolean(androidDownloadingId)}
                onClick={() => void handleInstallAndroid(m.id)}
                className="kora-btn-glass h-7 px-2.5 rounded-lg text-[10.5px] font-semibold shrink-0 disabled:opacity-45 inline-flex items-center gap-1"
              >
                {androidDownloadingId === m.id ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Download className="w-3 h-3" />
                )}
                <span>설치</span>
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
