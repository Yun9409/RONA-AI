import React, { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, Mic } from 'lucide-react';
import type { EngineSettings } from '../../types/studio';
import { fetchPcAudioStatus } from '../../utils/mobileNodeClient';
import {
  getQwen3TtsStatus,
  getSherpaVoiceStatus,
  getZonosVoiceStatus,
  isNativeAndroidApp,
} from '../../utils/nativeBridge';
import { canAccessPcVoiceStudio } from '../../utils/pcServerRouting';

interface VoiceSimpleSettingsViewProps {
  settings: EngineSettings;
  onOpenVoiceStudio?: () => void;
  onBack: () => void;
  embeddedInSplitLayout?: boolean;
}

export const VoiceSimpleSettingsView: React.FC<VoiceSimpleSettingsViewProps> = ({
  settings,
  onOpenVoiceStudio,
  onBack,
  embeddedInSplitLayout = false,
}) => {
  const isNative = isNativeAndroidApp();
  const canQueryPc = canAccessPcVoiceStudio(settings);

  const [statusBadges, setStatusBadges] = useState({
    pcQwen3Ready: false,
    androidQwen3Ready: false,
    zonosInstalled: false,
    supertonicInstalled: false,
    asrInstalled: false,
  });

  useEffect(() => {
    let alive = true;
    if (canQueryPc) {
      void fetchPcAudioStatus(settings)
        .then((st) => {
          if (!alive) return;
          const qwen3Meta = (st as unknown as { qwen3Tts?: { baseInstalled?: boolean } })?.qwen3Tts;
          setStatusBadges((prev) => ({
            ...prev,
            pcQwen3Ready: Boolean(
              st?.engines?.tts?.qwen3_tts_clone?.available || qwen3Meta?.baseInstalled
            ),
            supertonicInstalled:
              prev.supertonicInstalled || Boolean(st?.engines?.tts?.supertonic3_ko?.available),
            asrInstalled:
              prev.asrInstalled || Boolean(st?.engines?.stt?.qwen3_asr_local?.available),
          }));
        })
        .catch(() => undefined);
    }
    if (isNative) {
      void getQwen3TtsStatus()
        .then((st) => {
          if (alive) {
            setStatusBadges((prev) => ({
              ...prev,
              androidQwen3Ready: Boolean(
                st?.baseInstalled || st?.voiceDesignInstalled || st?.customVoiceInstalled || st?.ready
              ),
            }));
          }
        })
        .catch(() => undefined);
      void getZonosVoiceStatus()
        .then((st) => {
          if (alive) {
            setStatusBadges((prev) => ({
              ...prev,
              zonosInstalled: Boolean(st?.installed || st?.ready),
            }));
          }
        })
        .catch(() => undefined);
      void getSherpaVoiceStatus()
        .then((st) => {
          if (alive) {
            setStatusBadges((prev) => ({
              ...prev,
              supertonicInstalled: prev.supertonicInstalled || Boolean(st?.ttsReady),
              asrInstalled: prev.asrInstalled || Boolean(st?.sttReady),
            }));
          }
        })
        .catch(() => undefined);
    }
    return () => {
      alive = false;
    };
  }, [isNative, canQueryPc, settings.pcServerBaseUrl, settings.pcServerEnabled]);

  return (
    <div
      data-testid="voice-simple-settings-view"
      className="h-full flex flex-col overflow-hidden bg-[var(--kora-bg)]"
    >
      <header className="sticky top-0 z-20 shrink-0 pt-[var(--safe-top)] bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)]">
        <div
          className={
            embeddedInSplitLayout
              ? 'w-full h-13 px-6 flex items-center justify-between gap-2'
              : 'max-w-2xl md:max-w-none w-full mx-auto h-13 px-4 md:px-8 flex items-center justify-between gap-2'
          }
        >
          <div className="flex items-center gap-2 min-w-0">
            {!embeddedInSplitLayout && (
              <button
                type="button"
                onClick={onBack}
                aria-label="설정으로 돌아가기"
                className="min-h-[42px] min-w-[42px] -ml-1 rounded-xl hover:bg-black/[0.06] dark:hover:bg-white/10 flex items-center justify-center text-[var(--kora-text)] shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <h1 className="text-[15px] font-semibold text-[var(--kora-text)] truncate">
              보이스 스튜디오
            </h1>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div
          className={
            embeddedInSplitLayout
              ? 'max-w-3xl mx-auto px-6 pt-5 pb-10 space-y-4'
              : 'max-w-2xl md:max-w-[960px] mx-auto px-4 md:px-8 pt-5 pb-[max(2.5rem,var(--safe-bottom))] space-y-4'
          }
        >
          <section className="rona-glass-card rounded-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] flex items-center justify-center shrink-0">
                <Mic className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <h2 className="text-[15px] font-semibold text-[var(--kora-text)]">
                  보이스 스튜디오에서 통합 관리
                </h2>
                <p className="text-xs text-[var(--kora-text-muted)] leading-relaxed">
                  목소리 등록과 캐릭터별 배정, 대사 읽기 범위, 자동 낭독, 최소 생성 글자 수와 음성 모델 관리는 보이스 스튜디오 한 곳에서 일관되게 관리합니다.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[
                {
                  name: 'Qwen3-TTS 1.7B',
                  ready: statusBadges.pcQwen3Ready || statusBadges.androidQwen3Ready,
                },
                {
                  name: 'Qwen3-ASR',
                  ready: statusBadges.asrInstalled,
                },
              ].map((badge) => (
                <span
                  key={badge.name}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                    badge.ready
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-[var(--kora-surface-2)] text-[var(--kora-text-muted)]'
                  }`}
                >
                  {badge.name} · {badge.ready ? '준비됨' : '미설치'}
                </span>
              ))}
            </div>

            <div className="pt-1">
              <button
                type="button"
                data-testid="open-voice-studio-shortcut-btn"
                onClick={() => onOpenVoiceStudio?.()}
                className="kora-btn-primary w-full min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <Mic className="w-4 h-4 shrink-0" />
                <span>보이스 스튜디오 열기</span>
                <ChevronRight className="w-4 h-4 shrink-0" />
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
