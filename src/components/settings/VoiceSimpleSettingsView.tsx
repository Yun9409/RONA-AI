import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  ChevronRight,
  Mic,
  Plus,
  Sparkles,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type {
  CharacterCard,
  EngineSettings,
  SpeechQuoteFilterChoice,
  VoiceRoutingConfig,
} from '../../types/studio';
import type { ElevenLabsAccountVoiceItem } from '@rona/core-ai';
import { getEffectiveVoiceRouting } from '../../utils/unifiedVoiceRouter';
import {
  conditionAudioFileInBrowser,
  listLocalVoiceBlobs,
  registerConditionedVoice,
  type LocalVoiceBankRecord,
} from '../../utils/elevenLabsAudioConditioner';
import {
  fetchPcAudioStatus,
  fetchPcVoiceBank,
  type PcVoiceBankEntry,
} from '../../utils/mobileNodeClient';
import { fetchElevenLabsAccountVoices } from '../../utils/elevenLabsVoicesClient';
import {
  getSherpaVoiceStatus,
  getZonosVoiceStatus,
  isNativeAndroidApp,
  KoraOnDevice,
} from '../../utils/nativeBridge';
import { canAccessPcVoiceStudio } from '../../utils/pcServerRouting';

interface VoiceSimpleSettingsViewProps {
  settings: EngineSettings;
  activeCharacter?: CharacterCard | null;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onUpdateCharacter?: (card: CharacterCard) => void;
  onOpenVoiceStudio?: () => void;
  onBack: () => void;
  embeddedInSplitLayout?: boolean;
}

const OFFLINE_KO_SPEAKERS = Array.from({ length: 10 }, (_, idx) => ({
  id: idx,
  label: `기본 한국어 목소리 ${idx + 1}`,
}));

interface QuoteScopeOption {
  id: string;
  label: string;
  readNarrationByDefault: boolean;
  quoteFilter: SpeechQuoteFilterChoice;
}

const QUOTE_SCOPE_OPTIONS: ReadonlyArray<QuoteScopeOption> = [
  { id: 'normal', label: '지문 제외 일반 읽기', readNarrationByDefault: false, quoteFilter: 'none' },
  { id: 'double', label: '큰따옴표 대사만', readNarrationByDefault: false, quoteFilter: 'double' },
  { id: 'single', label: '작은따옴표만', readNarrationByDefault: false, quoteFilter: 'single' },
  { id: 'both', label: '큰·작은따옴표만', readNarrationByDefault: false, quoteFilter: 'both' },
  { id: 'all', label: '지문 포함 전체', readNarrationByDefault: true, quoteFilter: 'none' },
];

export const VoiceSimpleSettingsView: React.FC<VoiceSimpleSettingsViewProps> = ({
  settings,
  activeCharacter,
  onUpdateSettings,
  onUpdateCharacter,
  onOpenVoiceStudio,
  onBack,
  embeddedInSplitLayout = false,
}) => {
  const voiceCfg = useMemo(() => getEffectiveVoiceRouting(settings), [settings]);
  const isNative = isNativeAndroidApp();
  const canQueryPc = canAccessPcVoiceStudio(settings);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [localVoices, setLocalVoices] = useState<LocalVoiceBankRecord[]>([]);
  const [pcVoices, setPcVoices] = useState<PcVoiceBankEntry[]>([]);
  const [elVoices, setElVoices] = useState<ElevenLabsAccountVoiceItem[]>([]);
  const [elLoading, setElLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [statusBadges, setStatusBadges] = useState({
    zonosInstalled: false,
    supertonicInstalled: false,
    asrInstalled: false,
    pcZonosReady: false,
  });

  const patchVoice = (patch: Partial<VoiceRoutingConfig>) => {
    onUpdateSettings({
      voiceRouting: {
        ...voiceCfg,
        ...patch,
      },
    });
  };

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 2800);
  };

  useEffect(() => {
    let alive = true;
    void listLocalVoiceBlobs().then((rows) => {
      if (alive) setLocalVoices(rows);
    });
    if (canQueryPc) {
      void fetchPcVoiceBank(settings)
        .then((res) => {
          if (alive && Array.isArray(res.voices)) setPcVoices(res.voices);
        })
        .catch(() => undefined);
      void fetchPcAudioStatus(settings)
        .then((st) => {
          if (!alive) return;
          setStatusBadges((prev) => ({
            ...prev,
            pcZonosReady: Boolean(st?.engines?.tts?.zonos3_clone?.available),
            supertonicInstalled: prev.supertonicInstalled || Boolean(st?.engines?.tts?.supertonic3_ko?.available),
            asrInstalled: prev.asrInstalled || Boolean(st?.engines?.stt?.qwen3_asr_local?.available),
          }));
        })
        .catch(() => undefined);
    }
    if (isNative) {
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

  useEffect(() => {
    if (!pickerOpen) return;
    const apiKey = (voiceCfg.elevenLabsApiKey || '').trim();
    if (!apiKey) return;
    let alive = true;
    setElLoading(true);
    void fetchElevenLabsAccountVoices(apiKey)
      .then((res) => {
        if (alive && res.ok) setElVoices(res.voices);
      })
      .finally(() => {
        if (alive) setElLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [pickerOpen, voiceCfg.elevenLabsApiKey]);

  const activeScopeId = useMemo(() => {
    if (voiceCfg.readNarrationByDefault) return 'all';
    if (voiceCfg.quoteFilter === 'double') return 'double';
    if (voiceCfg.quoteFilter === 'single') return 'single';
    if (voiceCfg.quoteFilter === 'both') return 'both';
    return 'normal';
  }, [voiceCfg.readNarrationByDefault, voiceCfg.quoteFilter]);

  const activeVoiceLabel = useMemo(() => {
    if (
      voiceCfg.ttsProvider === 'ondevice_zonos3_clone' ||
      voiceCfg.ttsProvider === 'pc_zonos3_clone'
    ) {
      const localMatch = localVoices.find(
        (v) =>
          v.id === activeCharacter?.voiceProfile?.localVoiceBlobId ||
          v.pcVoiceBankId === activeCharacter?.voiceProfile?.voiceBankId
      );
      if (localMatch) return `내 목소리 · ${localMatch.name}`;
      const pcMatch = pcVoices.find((v) => v.id === activeCharacter?.voiceProfile?.voiceBankId);
      if (pcMatch) return `내 목소리 · ${pcMatch.name}`;
      return '내 목소리';
    }
    if (voiceCfg.ttsProvider === 'elevenlabs_direct') {
      const id = activeCharacter?.voiceProfile?.elevenLabsVoiceId || voiceCfg.elevenLabsVoiceId;
      const found = elVoices.find((v) => v.voiceId === id);
      return found ? `일레븐랩스 · ${found.name}` : '일레븐랩스 목소리';
    }
    const spk = Number.isFinite(voiceCfg.supertonicSpeakerId)
      ? Math.max(0, Math.min(9, Math.round(voiceCfg.supertonicSpeakerId)))
      : 0;
    return `기본 한국어 목소리 ${spk + 1}`;
  }, [voiceCfg, localVoices, pcVoices, elVoices, activeCharacter]);

  const handleEquipClonedVoice = (params: {
    localId?: string;
    pcVoiceId?: string;
    name: string;
    promptText?: string;
  }) => {
    const provider = statusBadges.pcZonosReady
      ? 'pc_zonos3_clone'
      : 'ondevice_zonos3_clone';
    patchVoice({
      enabled: true,
      ttsProvider: provider,
      autoPlayAssistantReplies: true,
    });
    if (activeCharacter && onUpdateCharacter) {
      onUpdateCharacter({
        ...activeCharacter,
        voiceProfile: {
          ...activeCharacter.voiceProfile,
          mode: 'cloned_voice',
          localVoiceBlobId: params.localId,
          voiceBankId: params.pcVoiceId,
          promptText: params.promptText,
        },
      });
    }
    setPickerOpen(false);
    showToast(`'${params.name}' 목소리로 변경했습니다.`);
  };

  const handleEquipOfflineSpeaker = (speakerId: number) => {
    patchVoice({
      enabled: true,
      ttsProvider: 'ondevice_supertonic3_ko',
      supertonicSpeakerId: speakerId,
    });
    if (activeCharacter && onUpdateCharacter) {
      onUpdateCharacter({
        ...activeCharacter,
        voiceProfile: {
          ...activeCharacter.voiceProfile,
          mode: 'preset_voice',
          supertonicSpeakerId: speakerId,
        },
      });
    }
    setPickerOpen(false);
    showToast(`기본 한국어 목소리 ${speakerId + 1}로 변경했습니다.`);
  };

  const handleEquipElevenLabs = (voice: ElevenLabsAccountVoiceItem) => {
    patchVoice({
      enabled: true,
      ttsProvider: 'elevenlabs_direct',
      elevenLabsVoiceId: voice.voiceId,
      autoPlayAssistantReplies: true,
    });
    if (activeCharacter && onUpdateCharacter) {
      onUpdateCharacter({
        ...activeCharacter,
        voiceProfile: {
          ...activeCharacter.voiceProfile,
          mode: 'elevenlabs_direct',
          elevenLabsVoiceId: voice.voiceId,
        },
      });
    }
    setPickerOpen(false);
    showToast(`일레븐랩스 '${voice.name}' 보이스로 전환했습니다.`);
  };

  const handleUploadWavFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const conditioned = await conditionAudioFileInBrowser(file, {
        fileName: file.name,
        mimeType: file.type,
      });
      const baseName = file.name.replace(/\.[^.]+$/, '') || '내 보이스';
      let savedFilePath: string | undefined;
      if (isNative && KoraOnDevice.saveVoiceWavToVisibleStorage) {
        const saved = await KoraOnDevice.saveVoiceWavToVisibleStorage({
          fileName: `${baseName}.wav`,
          wavBase64: conditioned.wavBase64,
        }).catch(() => null);
        if (saved?.ok && saved.savedFilePath) {
          savedFilePath = saved.savedFilePath;
        }
      }
      const { localRecord, pcEntry } = await registerConditionedVoice({
        settings,
        conditioned,
        name: baseName,
        fileName: `${baseName}.wav`,
        savedFilePath,
        syncToPcIfConnected: canQueryPc,
      });
      const refreshed = await listLocalVoiceBlobs();
      setLocalVoices(refreshed);
      handleEquipClonedVoice({
        localId: localRecord.id,
        pcVoiceId: pcEntry?.id,
        name: localRecord.name,
        promptText: localRecord.promptText,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '음성 파일 등록에 실패했습니다.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <header className="sticky top-0 z-20 shrink-0 pt-[var(--safe-top)] bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)]">
        <div className={`${embeddedInSplitLayout ? 'w-full px-6' : 'max-w-2xl md:max-w-none w-full mx-auto px-4 sm:px-6 md:px-8'} h-13 flex items-center gap-2`}>
          {!embeddedInSplitLayout && (
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] min-w-[44px] -ml-2 rounded-xl flex items-center justify-center text-[var(--kora-text)] hover:bg-[var(--kora-surface-2)]"
            aria-label="설정으로 돌아가기"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          )}
          <h1 className="text-[17px] font-bold text-[var(--kora-text)]">음성 설정</h1>
        </div>
      </header>
      <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div className="max-w-2xl md:max-w-[960px] mx-auto px-4 sm:px-6 md:px-8 pt-4 pb-28 space-y-5">

        {/* 1. Default Voice Slot */}
        <section className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] px-4 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-10 h-10 rounded-xl bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] flex items-center justify-center shrink-0">
              <Volume2 className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-[var(--kora-text-muted)]">기본 목소리</p>
              <p className="text-[15px] font-semibold text-[var(--kora-text)] truncate mt-0.5">
                {activeVoiceLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            aria-label="기본 목소리 교체"
            className="min-h-[44px] min-w-[44px] px-3 rounded-xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-2)] text-[var(--kora-text)] hover:border-[var(--kora-accent)] inline-flex items-center justify-center shrink-0"
          >
            <ArrowLeftRight className="w-4 h-4" />
          </button>
        </section>

        {/* 2. Dialogue Reading Scope */}
        <section className="space-y-2">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">대사 읽기 범위</h2>
          <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)] overflow-hidden">
            {QUOTE_SCOPE_OPTIONS.map((opt) => {
              const selected = activeScopeId === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    patchVoice({
                      readNarrationByDefault: opt.readNarrationByDefault,
                      quoteFilter: opt.quoteFilter,
                    })
                  }
                  className="w-full min-h-[48px] px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.03]"
                >
                  <span
                    className={`text-[14px] ${
                      selected
                        ? 'font-semibold text-[var(--kora-accent-text)]'
                        : 'font-medium text-[var(--kora-text)]'
                    }`}
                  >
                    {opt.label}
                  </span>
                  {selected && <Check className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />}
                </button>
              );
            })}
          </div>
        </section>

        {/* 3 & 4. Auto Read Toggle + Min Chars Before TTS */}
        <section className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)] overflow-hidden">
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(voiceCfg.autoPlayAssistantReplies)}
            onClick={() =>
              patchVoice({
                autoPlayAssistantReplies: !voiceCfg.autoPlayAssistantReplies,
              })
            }
            className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 text-left"
          >
            <span className="text-[14px] font-medium text-[var(--kora-text)]">
              답변 자동 음성 낭독
            </span>
            <span
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                voiceCfg.autoPlayAssistantReplies
                  ? 'bg-[var(--kora-accent)]'
                  : 'bg-slate-300 dark:bg-zinc-700'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                  voiceCfg.autoPlayAssistantReplies ? 'translate-x-[22px]' : 'translate-x-[2px]'
                }`}
              />
            </span>
          </button>

          <div className="min-h-[54px] px-4 py-3 flex items-center justify-between gap-3">
            <label
              htmlFor="rona-min-tts-chars"
              className="text-[14px] font-medium text-[var(--kora-text)]"
            >
              음성 시작 전 최소 생성 글자 수
            </label>
            <input
              id="rona-min-tts-chars"
              type="number"
              min={0}
              max={400}
              step={5}
              value={voiceCfg.minStreamCharsBeforeTts ?? 30}
              onChange={(e) => {
                const parsed = Number.parseInt(e.target.value, 10);
                patchVoice({
                  minStreamCharsBeforeTts: Number.isFinite(parsed)
                    ? Math.max(0, Math.min(400, parsed))
                    : 30,
                });
              }}
              className="kora-input w-24 min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[var(--kora-border-strong)] bg-[var(--kora-bg)] text-right text-sm font-semibold tabular-nums text-[var(--kora-text)]"
            />
          </div>
        </section>

        {/* 5. Open Voice Models & Voice Studio Row */}
        <section>
          <button
            type="button"
            onClick={() => onOpenVoiceStudio?.()}
            className="w-full rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] px-4 py-4 flex items-center justify-between gap-3 text-left hover:border-[var(--kora-accent)] transition-colors"
          >
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-center gap-2">
                <Mic className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                <span className="text-[14px] font-semibold text-[var(--kora-text)]">
                  음성 모델 · 보이스 스튜디오 열기
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  {
                    name: 'ZONOS3-Mini',
                    ready: statusBadges.zonosInstalled || statusBadges.pcZonosReady,
                  },
                  {
                    name: 'Supertonic-3',
                    ready: statusBadges.supertonicInstalled,
                  },
                  {
                    name: 'Qwen3-ASR',
                    ready: statusBadges.asrInstalled,
                  },
                ].map((badge) => (
                  <span
                    key={badge.name}
                    className={`px-2 py-0.5 rounded-md text-[12px] font-semibold ${
                      badge.ready
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'bg-[var(--kora-surface-2)] text-[var(--kora-text-muted)]'
                    }`}
                  >
                    {badge.name} · {badge.ready ? '준비됨' : '미설치'}
                  </span>
                ))}
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
          </button>
        </section>

        {toast && (
          <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold shadow-lg">
            {toast}
          </div>
        )}
        </div>
      </div>

      {/* Voice Picker Sheet */}
      {pickerOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setPickerOpen(false)}
        >
          <div
            className="w-full sm:max-w-lg max-h-[84dvh] rounded-t-3xl sm:rounded-3xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[var(--kora-border)] flex items-center justify-between">
              <h3 className="text-base font-bold text-[var(--kora-text)]">기본 목소리 선택</h3>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[var(--kora-text-secondary)] hover:bg-[var(--kora-surface-2)]"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {/* Cloned Voices */}
              <div className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-semibold text-[var(--kora-text-muted)]">
                    내 목소리
                  </span>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[34px] px-3 rounded-lg bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-xs font-semibold inline-flex items-center gap-1"
                  >
                    {uploading ? <Upload className="w-3.5 h-3.5 animate-pulse" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>{uploading ? '등록 중...' : '음성 파일 추가'}</span>
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*,.wav,.mp3,.m4a,.ogg"
                    className="hidden"
                    onChange={(e) => void handleUploadWavFile(e)}
                  />
                </div>
                {localVoices.length === 0 && pcVoices.length === 0 ? (
                  <p className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3.5 text-xs text-[var(--kora-text-muted)]">
                    저장된 내 목소리가 없습니다. 음성 파일을 추가하거나 보이스 스튜디오에서 등록해 주세요.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {localVoices.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() =>
                          handleEquipClonedVoice({
                            localId: v.id,
                            pcVoiceId: v.pcVoiceBankId,
                            name: v.name,
                            promptText: v.promptText,
                          })
                        }
                        className="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] hover:border-[var(--kora-accent)] flex items-center justify-between gap-2 text-left"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-[var(--kora-text)] truncate">
                            {v.name}
                          </p>
                          <p className="text-[12px] text-[var(--kora-text-muted)] tabular-nums">
                            {v.durationSec ? `${v.durationSec.toFixed(1)}초` : '내 목소리'}
                          </p>
                        </div>
                        <span className="text-[12px] font-semibold text-[var(--kora-accent-text)] shrink-0">
                          장착
                        </span>
                      </button>
                    ))}
                    {pcVoices
                      .filter((pv) => !localVoices.some((lv) => lv.pcVoiceBankId === pv.id))
                      .map((pv) => (
                        <button
                          key={pv.id}
                          type="button"
                          onClick={() =>
                            handleEquipClonedVoice({
                              pcVoiceId: pv.id,
                              name: pv.name,
                              promptText: pv.promptText,
                            })
                          }
                          className="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] hover:border-[var(--kora-accent)] flex items-center justify-between gap-2 text-left"
                        >
                          <span className="text-sm font-semibold text-[var(--kora-text)] truncate">
                            {pv.name}
                          </span>
                          <span className="text-[12px] font-semibold text-[var(--kora-accent-text)] shrink-0">
                            PC 장착
                          </span>
                        </button>
                      ))}
                  </div>
                )}
              </div>

              {/* Offline Speakers 1~10 */}
              <div className="space-y-2">
                <span className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
                  기본 한국어 목소리 10종
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {OFFLINE_KO_SPEAKERS.map((spk) => {
                    const selected =
                      voiceCfg.ttsProvider === 'ondevice_supertonic3_ko' &&
                      voiceCfg.supertonicSpeakerId === spk.id;
                    return (
                      <button
                        key={spk.id}
                        type="button"
                        onClick={() => handleEquipOfflineSpeaker(spk.id)}
                        className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-1.5 ${
                          selected
                            ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                            : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)] text-[var(--kora-text)]'
                        }`}
                      >
                        <span className="truncate">{spk.label}</span>
                        {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* ElevenLabs Account Voices */}
              <div className="space-y-2">
                <span className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
                  일레븐랩스 보유 보이스
                </span>
                {!(voiceCfg.elevenLabsApiKey || '').trim() ? (
                  <p className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3.5 text-xs text-[var(--kora-text-muted)]">
                    보이스 스튜디오에서 일레븐랩스 API 키를 등록하면 보유 보이스를 바로 장착할 수 있습니다.
                  </p>
                ) : elLoading ? (
                  <p className="px-1 text-xs text-[var(--kora-text-muted)]">목록을 불러오는 중입니다...</p>
                ) : elVoices.length === 0 ? (
                  <p className="px-1 text-xs text-[var(--kora-text-muted)]">불러온 보이스가 없습니다.</p>
                ) : (
                  <div className="space-y-1.5">
                    {elVoices.slice(0, 24).map((v) => {
                      const selected =
                        voiceCfg.ttsProvider === 'elevenlabs_direct' &&
                        voiceCfg.elevenLabsVoiceId === v.voiceId;
                      return (
                        <button
                          key={v.voiceId}
                          type="button"
                          onClick={() => handleEquipElevenLabs(v)}
                          className={`w-full min-h-[46px] px-3.5 rounded-xl border flex items-center justify-between gap-2 text-left ${
                            selected
                              ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]'
                              : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)]'
                          }`}
                        >
                          <span className="text-sm font-semibold text-[var(--kora-text)] truncate">
                            {v.name}
                          </span>
                          <Sparkles className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
