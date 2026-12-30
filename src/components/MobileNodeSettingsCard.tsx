import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Cpu,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
  Mic,
  RefreshCw,
  Save,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { CharacterCard, EngineSettings } from '../types/studio';
import { isDesktopApp } from '../utils/desktopBridgeAdapter';
import { resolvePcServerBase } from '../utils/pcServerClient';
import {
  fetchMobileNodeModels,
  fetchMobileNodeStatus,
  fetchPcAudioStatus,
  saveMobileNodeConfig,
  updatePcAudioConfig,
  type MobileNodeModelItem,
  type MobileNodeStatusResponse,
  type PcAudioStatusResponse,
} from '../utils/mobileNodeClient';
import { CollapsibleBlock } from './CollapsibleBlock';
import { VoiceStudioLauncherCard } from './OtaSlotInstallCard';
import { speakWithUnifiedTts } from '../utils/unifiedVoiceRouter';

interface MobileNodeSettingsCardProps {
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  activeCharacter?: Pick<CharacterCard, 'id' | 'name' | 'voiceProfile' | 'emotionVoiceSamples'> | null;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
}

export const MobileNodeSettingsCard: React.FC<MobileNodeSettingsCardProps> = ({
  settings,
  onUpdateSettings,
  activeCharacter,
  open,
  onOpenChange,
}) => {
  const [baseUrl, setBaseUrl] = useState('');
  const [token, setToken] = useState('');
  const [label, setLabel] = useState('내 모바일 기기');
  const [enabled, setEnabled] = useState(false);
  const [preferAiCore, setPreferAiCore] = useState(true);
  const [showToken, setShowToken] = useState(false);
  const [nodeStatus, setNodeStatus] = useState<MobileNodeStatusResponse | null>(null);
  const [models, setModels] = useState<MobileNodeModelItem[]>([]);
  const [audioStatus, setAudioStatus] = useState<PcAudioStatusResponse | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadAll = useCallback(async (signal?: AbortSignal) => {
    if (!resolvePcServerBase(settings)) return;
    setStatusError(null);
    try {
      const [st, aud] = await Promise.all([
        fetchMobileNodeStatus(settings, signal).catch((err) => {
          if (!signal?.aborted) {
            setStatusError(err instanceof Error ? err.message : '상태 조회에 실패했습니다.');
          }
          return null;
        }),
        fetchPcAudioStatus(settings, signal).catch((err) => {
          if (!signal?.aborted) {
            setStatusError((prev) => prev || (err instanceof Error ? err.message : '음성 상태 조회에 실패했습니다.'));
          }
          return null;
        }),
      ]);
      if (signal?.aborted) return;
      if (st) {
        setNodeStatus(st);
        if (st.config) {
          setBaseUrl(st.config.baseUrl || '');
          setLabel(st.config.label || '내 모바일 기기');
          setEnabled(Boolean(st.config.enabled));
          setPreferAiCore(st.config.preferMobileAiCore !== false);
        }
      }
      if (aud) setAudioStatus(aud);
    } catch (err) {
      if (!signal?.aborted) {
        setStatusError(err instanceof Error ? err.message : '상태 조회에 실패했습니다.');
      }
    }
  }, [settings.pcServerBaseUrl, settings.pcServerAccessToken]);

  useEffect(() => {
    if (!isDesktopApp()) return;
    const ctrl = new AbortController();
    void loadAll(ctrl.signal);
    return () => ctrl.abort();
  }, [loadAll]);

  if (!isDesktopApp()) return null;

  const handleSaveAndTest = async () => {
    setBusy('save');
    setNotice(null);
    try {
      const res = await saveMobileNodeConfig(settings, {
        enabled: true,
        baseUrl: baseUrl.trim(),
        ...(token.trim() ? { token: token.trim() } : {}),
        label: label.trim() || '내 모바일 기기',
        preferMobileAiCore: preferAiCore,
        auxiliary: { mode: settings.desktopAuxTarget || 'local_cuda' },
      });
      setNodeStatus(res);
      setEnabled(Boolean(res?.config?.enabled));
      if (res.ping?.reachable) {
        setNotice({
          kind: 'ok',
          text: `${res.ping.deviceName || '모바일 노드'} 연결됨 · ${res.ping.latencyMs}ms`,
        });
        const modRes = await fetchMobileNodeModels(settings).catch(() => null);
        if (modRes?.models) setModels(modRes.models);
      } else {
        setNotice({
          kind: 'err',
          text: res.ping?.error || '모바일 노드에 연결하지 못했습니다. 주소와 공유 상태를 확인해 주세요.',
        });
      }
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleRefreshModels = async () => {
    setBusy('models');
    setNotice(null);
    try {
      const modRes = await fetchMobileNodeModels(settings);
      setModels(modRes.models || []);
      setNotice({
        kind: 'ok',
        text: `모바일 모델 ${modRes.models?.length ?? 0}개를 불러왔습니다.`,
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleLlmTarget = (target: 'pc_cuda' | 'mobile_node' | 'cloud_api') => {
    if (target === 'pc_cuda') {
      onUpdateSettings({ desktopLlmTarget: target, pcServerLlmActive: true, activeLlmRuntime: 'api' });
    } else if (target === 'mobile_node') {
      onUpdateSettings({ desktopLlmTarget: target, pcServerLlmActive: false, activeLlmRuntime: 'api' });
    } else {
      onUpdateSettings({ desktopLlmTarget: target, pcServerLlmActive: false, activeLlmRuntime: 'api' });
    }
  };

  const handleImageTarget = (target: 'pc_cuda' | 'mobile_node' | 'remote_sd') => {
    if (target === 'pc_cuda') {
      onUpdateSettings({ desktopImageTarget: target, pcServerImageActive: true, imageBackend: 'custom_api' });
    } else if (target === 'mobile_node') {
      onUpdateSettings({ desktopImageTarget: target, pcServerImageActive: false, imageBackend: 'custom_api' });
    } else {
      onUpdateSettings({ desktopImageTarget: target, pcServerImageActive: false, imageBackend: 'sd' });
    }
  };

  const handleAuxTarget = async (target: 'local_cuda' | 'mobile_node' | 'same_as_main') => {
    onUpdateSettings({ desktopAuxTarget: target });
    try {
      await saveMobileNodeConfig(settings, { auxiliary: { mode: target } });
    } catch {
      /* 로컬 상태는 유지 */
    }
  };

  const handleToggleVoxCpm2FastCache = async () => {
    const nextVal = !Boolean(audioStatus?.voxcpm2?.fastCache);
    setBusy('voxcpm2-cache');
    setNotice(null);
    try {
      const res = await updatePcAudioConfig(settings, { voxcpm2FastCache: nextVal });
      if (res?.status) {
        setAudioStatus(res.status);
      }
      setNotice({
        kind: 'ok',
        text: nextVal
          ? 'PC VoxCPM2 빠른 응답 캐시를 켰습니다.'
          : 'PC VoxCPM2 빠른 응답 캐시를 껐습니다.',
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'PC 음성 캐시 설정 변경에 실패했습니다.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleTestTts = async () => {
    setBusy('tts');
    setNotice(null);
    try {
      await speakWithUnifiedTts({
        itemId: 'pc-audio-test',
        text: '안녕하세요, 한국어 음성 출력이 정상적으로 준비되었습니다.',
        settings,
        character: activeCharacter ?? null,
        isPreviewSample: true,
      });
      setNotice({
        kind: 'ok',
        text: activeCharacter?.name
          ? `${activeCharacter.name} 목소리로 한국어 음성 테스트를 재생했습니다.`
          : '한국어 음성 출력 테스트를 재생했습니다.',
      });
    } catch (err) {
      const reason =
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : '음성 출력을 실행하지 못했습니다. 선택한 목소리와 음성 엔진 상태를 확인해 주세요.';
      setNotice({
        kind: 'err',
        text: reason,
      });
    } finally {
      setBusy(null);
    }
  };

  const ping = nodeStatus?.ping;
  const llmTarget = settings.desktopLlmTarget || 'pc_cuda';
  const imgTarget = settings.desktopImageTarget || 'pc_cuda';
  const auxTarget = settings.desktopAuxTarget || 'local_cuda';
  const llmTargetLabel =
    llmTarget === 'mobile_node' ? '모바일' : llmTarget === 'cloud_api' ? '클라우드' : 'PC CUDA';
  const imgTargetLabel =
    imgTarget === 'mobile_node' ? '모바일' : imgTarget === 'remote_sd' ? '원격 SD' : 'PC CUDA';
  const summarySubtitle = ping?.reachable
    ? `${ping.deviceName || label} · ${ping.latencyMs}ms · LLM ${llmTargetLabel} · 이미지 ${imgTargetLabel}`
    : `LLM ${llmTargetLabel} · 이미지 ${imgTargetLabel}`;

  return (
    <CollapsibleBlock
      title="모바일 노드 연결 · 양방향 실행 타깃"
      subtitle={summarySubtitle}
      defaultOpen={false}
      open={open}
      onOpenChange={onOpenChange}
      headerRight={
        <span
          className={`px-2.5 py-0.5 rounded-full text-[12px] font-semibold whitespace-nowrap ${
            ping?.reachable
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : enabled
                ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                : 'bg-slate-500/12 text-slate-500 dark:text-[#9AA0A6]'
          }`}
        >
          {ping?.reachable ? '연결됨' : enabled ? '대기 중' : '미연결'}
        </span>
      }
    >
      <div className="space-y-4 pt-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[12px] text-slate-500 dark:text-slate-400">
            연결된 Android 기기의 Hexagon SD · 온디바이스 LLM · AI Core와 PC CUDA 자원을 선택해 실행합니다.
          </p>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="kora-btn-glass h-8 px-2.5 rounded-lg text-[12px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            상태 갱신
          </button>
        </div>

      {/* 모바일 노드 연결 입력 */}
      <div className="kora-glass-tile rounded-xl p-3 space-y-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
              모바일 노드 주소
            </label>
            <input
              type="text"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="http://192.168.0.15:18790"
              spellCheck={false}
              className="kora-input w-full h-9 px-3 rounded-lg text-xs font-mono text-slate-800 dark:text-slate-100"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
              Bearer 인증 토큰 {nodeStatus?.config?.hasToken && !token ? '· 저장됨' : ''}
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type={showToken ? 'text' : 'password'}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={nodeStatus?.config?.hasToken ? '변경 시에만 입력' : '모바일 토큰 입력'}
                spellCheck={false}
                className="kora-input flex-1 h-9 px-3 rounded-lg text-xs font-mono text-slate-800 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                className="kora-btn-glass h-9 w-9 rounded-lg inline-flex items-center justify-center shrink-0"
              >
                {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={preferAiCore}
              onChange={(e) => setPreferAiCore(e.target.checked)}
              className="accent-[#3B9EFF] w-4 h-4"
            />
            보조 작업 시 모바일 AI Core 우선 사용
          </label>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleSaveAndTest()}
              className="kora-btn-primary h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {busy === 'save' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              저장 · 연결 테스트
            </button>
            <button
              type="button"
              disabled={busy !== null || !enabled}
              onClick={() => void handleRefreshModels()}
              className="kora-btn-glass h-8 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40"
            >
              {busy === 'models' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              모델 목록
            </button>
          </div>
        </div>

        {ping?.reachable && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/70 dark:border-white/[0.06] text-[12px]">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 font-semibold">
              <Check className="w-3 h-3" />
              {ping.deviceName || label} · {ping.latencyMs}ms
            </span>
            {ping.soc && (
              <span className="px-2 py-0.5 rounded-md bg-slate-500/10 text-slate-600 dark:text-slate-300 font-mono">
                {ping.soc}
              </span>
            )}
            {ping.capabilities?.sd && (
              <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-600 dark:text-sky-300 font-semibold">
                Hexagon SD
              </span>
            )}
            {ping.capabilities?.llm && (
              <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 font-semibold">
                LLM
              </span>
            )}
            {ping.capabilities?.aiCore && (
              <span className="px-2 py-0.5 rounded-md bg-violet-500/15 text-violet-600 dark:text-violet-300 font-semibold">
                AI Core
              </span>
            )}
          </div>
        )}

        {models.length > 0 && (
          <div className="text-[12px] text-slate-500 dark:text-slate-400">
            인식된 모바일 보관함 모델 {models.length}개:{' '}
            {models
              .slice(0, 5)
              .map((m) => m.name)
              .join(', ')}
            {models.length > 5 ? ` 외 ${models.length - 5}개` : ''}
          </div>
        )}

        {notice && (
          <div
            className={`px-3 py-2 rounded-lg text-xs ${
              notice.kind === 'ok'
                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
            }`}
          >
            {notice.text}
          </div>
        )}
      </div>

      {/* 실행 타깃 선택 */}
      <div className="grid grid-cols-1 gap-2.5">
        <div className="kora-glass-tile rounded-xl p-3 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
            <Cpu className="w-3.5 h-3.5 text-[#3B9EFF]" />
            <span>대화 LLM 실행 대상</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                ['pc_cuda', '로컬 CUDA GPU'],
                ['mobile_node', '모바일 노드'],
                ['cloud_api', '클라우드 API'],
              ] as const
            ).map(([id, text]) => (
              <button
                key={id}
                type="button"
                onClick={() => handleLlmTarget(id)}
                className={`h-9 px-2 rounded-lg text-[12px] font-semibold transition-colors ${
                  llmTarget === id ? 'kora-btn-primary' : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                }`}
              >
                {text}
              </button>
            ))}
          </div>
        </div>

        <div className="kora-glass-tile rounded-xl p-3 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
            <ImageIcon className="w-3.5 h-3.5 text-sky-500" />
            <span>이미지 · 업스케일 실행 대상</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                ['pc_cuda', '로컬 CUDA GPU'],
                ['mobile_node', '모바일 노드'],
                ['remote_sd', '원격 SD API'],
              ] as const
            ).map(([id, text]) => (
              <button
                key={id}
                type="button"
                onClick={() => handleImageTarget(id)}
                className={`min-h-[36px] px-2 py-1 rounded-lg text-[12px] font-semibold leading-tight transition-colors ${
                  imgTarget === id ? 'kora-btn-primary' : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                }`}
              >
                {text}
              </button>
            ))}
          </div>
        </div>

        <div className="kora-glass-tile rounded-xl p-3 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
            <Sparkles className="w-3.5 h-3.5 text-violet-500" />
            <span>보조 작업 · 요약 · 장기기억 · 프롬프트 정리</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                ['local_cuda', '로컬 CUDA GPU'],
                ['mobile_node', '모바일 AI Core 우선'],
                ['same_as_main', '메인 LLM 공유'],
              ] as const
            ).map(([id, text]) => (
              <button
                key={id}
                type="button"
                onClick={() => void handleAuxTarget(id)}
                className={`h-9 px-2 rounded-lg text-[12px] font-semibold transition-colors ${
                  auxTarget === id ? 'kora-btn-primary' : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                }`}
              >
                {text}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* PC 한국어 음성 인식 · 음성 합성 · 원클릭 설치 */}
      <div className="kora-glass-tile rounded-xl p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
            <Mic className="w-3.5 h-3.5 text-emerald-500" />
            <span>PC 한국어 음성 인식 · 음성 합성</span>
          </div>
          <button
            type="button"
            disabled={busy === 'tts'}
            onClick={() => void handleTestTts()}
            className="kora-btn-glass h-7 px-2.5 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1 text-slate-700 dark:text-slate-200"
          >
            <Volume2 className="w-3 h-3" />
            음성 테스트
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[12px] text-slate-600 dark:text-slate-300">
          <div className="rounded-lg bg-slate-900/[0.04] dark:bg-white/[0.04] px-2.5 py-2">
            <div className="font-semibold text-slate-800 dark:text-slate-100">
              음성 인식 ·{' '}
              {audioStatus?.stt?.available
                ? audioStatus.stt.provider === 'qwen3_asr_local'
                  ? 'Qwen3-ASR 한국어 준비됨'
                  : audioStatus.stt.provider === 'zipformer_ko_local'
                    ? 'Zipformer 한국어 준비됨'
                    : audioStatus.stt.provider === 'sensevoice_ko_local'
                      ? 'SenseVoice 한국어 준비됨'
                      : 'Whisper 한국어 준비됨'
                : '브라우저 음성 인식 대기'}
            </div>
            <div className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">
              {audioStatus?.stt?.message || statusError || 'PC 서버 응답을 확인하는 중'}
            </div>
          </div>
          <div className="rounded-lg bg-slate-900/[0.04] dark:bg-white/[0.04] px-2.5 py-2">
            <div className="font-semibold text-slate-800 dark:text-slate-100">
              음성 합성 ·{' '}
              {audioStatus?.tts?.provider === 'zonos3_clone'
                ? 'ZONOS3-Mini 보이스 클로닝 준비됨'
                : audioStatus?.tts?.provider === 'supertonic3_ko'
                  ? 'Supertonic-3 한국어 준비됨'
                  : audioStatus?.tts?.provider === 'external_clone_api'
                    ? '외부 보이스 클로닝 서버 연결됨'
                    : audioStatus?.tts?.engine === 'binary'
                      ? '로컬 음성 엔진 준비됨'
                      : audioStatus?.tts?.engine === 'windows_sapi'
                        ? 'Windows 기본 음성 준비됨'
                        : '브라우저 음성 합성 대기'}
            </div>
            <div className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">
              등록된 보이스 {audioStatus?.voiceBankCount ?? 0}개 ·{' '}
              {audioStatus?.tts?.message || statusError || 'PC 서버 응답을 확인하는 중'}
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] px-3 py-2.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-[var(--kora-text)]">
              VoxCPM2 빠른 응답 캐시
            </div>
            <div className="text-[12px] text-[var(--kora-text-muted)] mt-0.5 leading-snug">
              음성 프롬프트 캐시를 켜고 여유 그래픽 메모리가 충분할 때 절약 모드를 해제합니다
            </div>
          </div>
          <button
            type="button"
            disabled={busy === 'voxcpm2-cache'}
            onClick={() => void handleToggleVoxCpm2FastCache()}
            className={`min-h-[42px] px-3.5 rounded-xl text-[13px] font-semibold whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
              audioStatus?.voxcpm2?.fastCache
                ? 'kora-btn-primary'
                : 'kora-btn-glass text-[var(--kora-text)]'
            }`}
          >
            {audioStatus?.voxcpm2?.fastCache ? '켜짐' : '꺼짐'}
          </button>
        </div>
        <VoiceStudioLauncherCard mode="pc" />
      </div>
      </div>
    </CollapsibleBlock>
  );
};
