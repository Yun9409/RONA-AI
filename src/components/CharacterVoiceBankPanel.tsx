import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  CloudDownload,
  Loader2,
  Play,
  RefreshCw,
  Scissors,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import {
  DEFAULT_KOREAN_VOICE_TEST_SAMPLE,
  KOREAN_VOICE_TEST_PRESETS,
  type CharacterVoiceProfile,
  type ElevenLabsAccountVoiceItem,
  type ElevenLabsModelChoice,
  type SpeechQuoteFilterChoice,
} from '@rona/core-ai';
import {
  ELEVENLABS_STATIC_MODELS,
  fetchElevenLabsModels,
  getElevenLabsModelCapabilities,
  normalizeElevenLabsModelIdV4,
} from '../utils/elevenLabsV4';
import type {
  CharacterCard,
  CharacterEmotionVoiceSample,
  EngineSettings,
} from '../types/studio';
import { getAvailableEmotionDefinitions } from '../utils/emotionEngine';
import {
  conditionAudioArrayBuffer,
  conditionAudioFileInBrowser,
  deleteLocalVoiceBlob,
  listLocalVoiceBlobs,
  reconcileVoiceBankWithPcServer,
  registerConditionedVoice,
  syncLocalVoiceBlobToPcServer,
  type ConditionedReferenceAudio,
  type LocalVoiceBankRecord,
} from '../utils/elevenLabsAudioConditioner';
import { fetchElevenLabsAccountVoices } from '../utils/elevenLabsVoicesClient';
import {
  deletePcVoiceBankEntry,
  fetchPcVoiceBank,
  getPcVoiceBankAudioUrl,
  pullElevenLabsVoiceToPcServer,
  type PcVoiceBankEntry,
} from '../utils/mobileNodeClient';
import { hasPcServerConfigured } from '../utils/pcServerClient';
import { canAccessPcVoiceStudio } from '../utils/pcServerRouting';
import {
  getEffectiveVoiceRouting,
  speakWithUnifiedTts,
  stopUnifiedTts,
  subscribeUnifiedTtsState,
  type UnifiedTtsState,
} from '../utils/unifiedVoiceRouter';

interface CharacterVoiceBankPanelProps {
  character: CharacterCard;
  settings: EngineSettings;
  onUpdateVoiceProfile: (next: CharacterVoiceProfile | undefined) => void;
  onUpdateEmotionVoiceSamples?: (
    next: Record<string, CharacterEmotionVoiceSample> | undefined
  ) => void;
  onUpdateSettings?: (patch: Partial<EngineSettings>) => void;
  onNotice?: (msg: string) => void;
}

const SPEAKER_OPTIONS = Array.from({ length: 10 }, (_, idx) => ({
  id: idx,
  label: `한국어 화자 ${idx + 1}`,
}));

const PREVIEW_SAMPLE_STORAGE_KEY = 'rona_voice_preview_sample_v1';

const ELEVENLABS_MODEL_OPTIONS: Array<{ value: ElevenLabsModelChoice; label: string }> =
  ELEVENLABS_STATIC_MODELS.map((m) => ({
    value: m.id as ElevenLabsModelChoice,
    label: m.label,
  }));

type ReadingScopeValue = 'normal' | 'double' | 'single' | 'both' | 'all_narration';

const READING_SCOPE_OPTIONS: Array<{ value: ReadingScopeValue; label: string }> = [
  { value: 'normal', label: '지문 제외 일반 읽기' },
  { value: 'double', label: '큰따옴표 대사만 읽기' },
  { value: 'single', label: '작은따옴표 대사만 읽기' },
  { value: 'both', label: '큰따옴표·작은따옴표만 읽기' },
  { value: 'all_narration', label: '행동 지문 포함 전체 읽기' },
];

function toReadingScopeValue(
  readNarration: boolean,
  quoteFilter?: SpeechQuoteFilterChoice
): ReadingScopeValue {
  if (quoteFilter === 'double') return 'double';
  if (quoteFilter === 'single') return 'single';
  if (quoteFilter === 'both') return 'both';
  if (readNarration) return 'all_narration';
  return 'normal';
}

function fromReadingScopeValue(scope: ReadingScopeValue): {
  readNarration: boolean;
  quoteFilter: SpeechQuoteFilterChoice;
} {
  switch (scope) {
    case 'double':
      return { readNarration: false, quoteFilter: 'double' };
    case 'single':
      return { readNarration: false, quoteFilter: 'single' };
    case 'both':
      return { readNarration: false, quoteFilter: 'both' };
    case 'all_narration':
      return { readNarration: true, quoteFilter: 'none' };
    default:
      return { readNarration: false, quoteFilter: 'none' };
  }
}

function formatVoiceCategoryLabel(category: string, isCustom: boolean): string {
  switch (category.toLowerCase()) {
    case 'cloned':
      return '복제 보이스';
    case 'professional':
      return '전문 복제';
    case 'generated':
      return '생성 보이스';
    case 'high_quality':
      return '보유 라이브러리';
    case 'premade':
      return '기본 제공';
    default:
      return isCustom ? '내 보유' : '기본 제공';
  }
}

function loadInitialPreviewSample(routingSample?: string): string {
  const fromRouting = routingSample?.trim();
  if (fromRouting) return fromRouting.slice(0, 600);
  try {
    const saved = window.localStorage.getItem(PREVIEW_SAMPLE_STORAGE_KEY)?.trim();
    if (saved) return saved.slice(0, 600);
  } catch {}
  return DEFAULT_KOREAN_VOICE_TEST_SAMPLE;
}

export const CharacterVoiceBankPanel: React.FC<CharacterVoiceBankPanelProps> = ({
  character,
  settings,
  onUpdateVoiceProfile,
  onUpdateEmotionVoiceSamples,
  onUpdateSettings,
  onNotice,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const emotionSampleFileRef = useRef<HTMLInputElement | null>(null);
  const [emotionSamplesOpen, setEmotionSamplesOpen] = useState(false);
  const [uploadingEmotionKey, setUploadingEmotionKey] = useState<string | null>(null);
  const pendingEmotionUploadKeyRef = useRef<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const rawBufferRef = useRef<{ buffer: ArrayBuffer; fileName: string; mimeType: string } | null>(null);
  const sampleDebounceRef = useRef<number | null>(null);
  const autoLoadedElKeyRef = useRef<string>('');

  const profile: CharacterVoiceProfile = character.voiceProfile ?? { mode: 'inherit' };
  const voiceRouting = getEffectiveVoiceRouting(settings);
  const lastSyncedElKeyRef = useRef<string>(voiceRouting.elevenLabsApiKey?.trim() || '');
  const pcReady = canAccessPcVoiceStudio(settings);

  const [pcVoices, setPcVoices] = useState<PcVoiceBankEntry[]>([]);
  const [localVoices, setLocalVoices] = useState<LocalVoiceBankRecord[]>([]);
  const [loadingBank, setLoadingBank] = useState(false);

  // 발음 테스트 문장 상태
  const [sampleText, setSampleText] = useState<string>(() =>
    loadInitialPreviewSample(voiceRouting.previewSampleText)
  );

  // 파일 가져오기 · 트리밍 스테이징 상태
  const [staged, setStaged] = useState<ConditionedReferenceAudio | null>(null);
  const [stagedName, setStagedName] = useState('');
  const [stagedFileName, setStagedFileName] = useState('');
  const [stagedPromptText, setStagedPromptText] = useState('');
  const [trimStartSec, setTrimStartSec] = useState(0);
  const [trimEndSec, setTrimEndSec] = useState(12);
  const [conditioningBusy, setConditioningBusy] = useState(false);
  const [registerBusy, setRegisterBusy] = useState(false);
  const [stagedPlaying, setStagedPlaying] = useState(false);

  // ElevenLabs 보유 보이스 전체 목록 및 기록 가져오기 상태
  const [pullOpen, setPullOpen] = useState(false);
  const [elApiKey, setElApiKey] = useState(voiceRouting.elevenLabsApiKey || '');
  const [elHistoryId, setElHistoryId] = useState('');
  const [elVoiceId, setElVoiceId] = useState(profile.elevenLabsVoiceId || '');
  const [pullBusy, setPullBusy] = useState(false);
  const [elVoices, setElVoices] = useState<ElevenLabsAccountVoiceItem[]>([]);
  const [elVoicesLoading, setElVoicesLoading] = useState(false);
  const [elVoicesError, setElVoicesError] = useState<string | null>(null);
  const [elFilterTab, setElFilterTab] = useState<'custom' | 'all'>('custom');
  const [elSearchQuery, setElSearchQuery] = useState('');
  const [elPlayingVoiceId, setElPlayingVoiceId] = useState<string | null>(null);
  const [elCloningVoiceId, setElCloningVoiceId] = useState<string | null>(null);

  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [ttsState, setTtsState] = useState<UnifiedTtsState>({
    activeItemId: null,
    speaking: false,
    engineLabel: '',
  });
  const [inlineMsg, setInlineMsg] = useState<string | null>(null);

  const previewItemId = `char-voice-preview-${character.id}`;
  const isPreviewPlaying = ttsState.speaking && ttsState.activeItemId === previewItemId;

  const notify = useCallback(
    (msg: string) => {
      setInlineMsg(msg);
      onNotice?.(msg);
    },
    [onNotice]
  );

  const updateVoiceRoutingPatch = useCallback(
    (patch: Partial<typeof voiceRouting>) => {
      onUpdateSettings?.({
        voiceRouting: {
          ...voiceRouting,
          ...patch,
        },
      });
    },
    [onUpdateSettings, voiceRouting]
  );

  const persistPreviewSample = useCallback(
    (rawText: string) => {
      if (sampleDebounceRef.current !== null) {
        window.clearTimeout(sampleDebounceRef.current);
        sampleDebounceRef.current = null;
      }
      const normalized = rawText.trim().slice(0, 600) || DEFAULT_KOREAN_VOICE_TEST_SAMPLE;
      try {
        window.localStorage.setItem(PREVIEW_SAMPLE_STORAGE_KEY, normalized);
      } catch {}
      updateVoiceRoutingPatch({ previewSampleText: normalized });
    },
    [updateVoiceRoutingPatch]
  );

  const handleSampleTextChange = (nextVal: string) => {
    setSampleText(nextVal);
    try {
      window.localStorage.setItem(PREVIEW_SAMPLE_STORAGE_KEY, nextVal.slice(0, 600));
    } catch {}
    if (sampleDebounceRef.current !== null) {
      window.clearTimeout(sampleDebounceRef.current);
    }
    sampleDebounceRef.current = window.setTimeout(() => {
      sampleDebounceRef.current = null;
      const normalized = nextVal.trim().slice(0, 600) || DEFAULT_KOREAN_VOICE_TEST_SAMPLE;
      updateVoiceRoutingPatch({ previewSampleText: normalized });
    }, 400);
  };

  const handleLoadElevenLabsVoices = useCallback(
    async (opts?: { apiKey?: string; forceRefresh?: boolean; silent?: boolean }) => {
      const key = (opts?.apiKey ?? elApiKey ?? voiceRouting.elevenLabsApiKey).trim();
      if (!key) {
        if (!opts?.silent) setElVoicesError('ElevenLabs API 키를 먼저 입력해 주세요.');
        return;
      }
      setElVoicesLoading(true);
      setElVoicesError(null);
      try {
        if (key !== voiceRouting.elevenLabsApiKey) {
          updateVoiceRoutingPatch({ elevenLabsApiKey: key });
        }
        const res = await fetchElevenLabsAccountVoices(key, { forceRefresh: opts?.forceRefresh === true });
        if (!res.ok) {
          throw new Error(res.error || '보이스 목록을 불러오지 못했습니다.');
        }
        setElVoices(res.voices);
        const hasCustom = res.voices.some((v) => v.isCustom);
        setElFilterTab((prev) => (prev === 'custom' && !hasCustom && res.voices.length > 0 ? 'all' : prev));
        if (!opts?.silent) {
          const customCount = res.voices.filter((v) => v.isCustom).length;
          notify(
            customCount > 0
              ? `보유·복제 보이스 ${customCount}개를 포함해 총 ${res.voices.length}개 보이스를 불러왔습니다.`
              : `총 ${res.voices.length}개 ElevenLabs 보이스를 불러왔습니다.`
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'ElevenLabs 보이스 목록을 불러오지 못했습니다.';
        setElVoicesError(msg);
        if (!opts?.silent) notify(msg);
      } finally {
        setElVoicesLoading(false);
      }
    },
    [elApiKey, notify, updateVoiceRoutingPatch, voiceRouting.elevenLabsApiKey]
  );

  const refreshVoiceBanks = useCallback(async () => {
    setLoadingBank(true);
    try {
      if (pcReady) {
        const reconciled = await reconcileVoiceBankWithPcServer(settings).catch(() => null);
        if (reconciled) {
          setLocalVoices(reconciled.locals);
          setPcVoices(reconciled.pcVoices);
          return;
        }
      }
      const [locals, pcRes] = await Promise.all([
        listLocalVoiceBlobs().catch(() => [] as LocalVoiceBankRecord[]),
        pcReady ? fetchPcVoiceBank(settings).catch(() => null) : Promise.resolve(null),
      ]);
      setLocalVoices(locals);
      if (pcRes?.ok && Array.isArray(pcRes.voices)) {
        setPcVoices(pcRes.voices);
      } else if (!pcReady) {
        setPcVoices([]);
      }
    } finally {
      setLoadingBank(false);
    }
  }, [pcReady, settings.pcServerBaseUrl, settings.pcServerAccessToken]);

  useEffect(() => {
    void refreshVoiceBanks();
  }, [refreshVoiceBanks]);

  useEffect(() => {
    const key = voiceRouting.elevenLabsApiKey?.trim() || '';
    if (!key) {
      lastSyncedElKeyRef.current = '';
      return;
    }
    const syncKeyChanged = lastSyncedElKeyRef.current !== key;
    if (syncKeyChanged) {
      lastSyncedElKeyRef.current = key;
      setElApiKey((prev) => (prev === key ? prev : key));
    } else {
      setElApiKey((prev) => (prev ? prev : key));
    }
    if (autoLoadedElKeyRef.current !== key) {
      autoLoadedElKeyRef.current = key;
      void handleLoadElevenLabsVoices({ apiKey: key, silent: true });
    }
  }, [voiceRouting.elevenLabsApiKey, handleLoadElevenLabsVoices]);

  useEffect(() => {
    return subscribeUnifiedTtsState(setTtsState);
  }, []);

  useEffect(() => {
    return () => {
      if (sampleDebounceRef.current !== null) {
        window.clearTimeout(sampleDebounceRef.current);
        sampleDebounceRef.current = null;
      }
      if (staged?.blobUrl) {
        try {
          URL.revokeObjectURL(staged.blobUrl);
        } catch {}
      }
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
        previewAudioRef.current = null;
      }
    };
  }, [staged?.blobUrl]);

  const patchProfile = (patch: Partial<CharacterVoiceProfile>) => {
    onUpdateVoiceProfile({
      ...profile,
      ...patch,
    });
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setConditioningBusy(true);
    setInlineMsg(null);
    try {
      const rawBuf = await file.arrayBuffer();
      rawBufferRef.current = {
        buffer: rawBuf,
        fileName: file.name,
        mimeType: file.type || '',
      };
      const conditioned = await conditionAudioFileInBrowser(file, {
        fileName: file.name,
        mimeType: file.type || '',
      });
      if (staged?.blobUrl) {
        try {
          URL.revokeObjectURL(staged.blobUrl);
        } catch {}
      }
      setStaged(conditioned);
      setStagedFileName(file.name);
      setStagedName(`${character.name} 보이스`);
      setTrimStartSec(0);
      setTrimEndSec(Math.min(15, Number(conditioned.originalDurationSec.toFixed(1))));
      notify(
        `음성 파일 정제 완료 · ${conditioned.durationSec.toFixed(1)}초 · 44.1kHz 모노 WAV 준비됨`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : '음성 파일을 불러오지 못했습니다.');
    } finally {
      setConditioningBusy(false);
    }
  };

  const handleReconditionTrim = async () => {
    const raw = rawBufferRef.current;
    if (!raw) return;
    setConditioningBusy(true);
    try {
      const safeStart = Math.max(0, trimStartSec);
      const safeEnd = Math.max(safeStart + 0.9, trimEndSec);
      const next = await conditionAudioArrayBuffer(raw.buffer, {
        fileName: raw.fileName,
        mimeType: raw.mimeType,
        trimStartSec: safeStart,
        trimEndSec: safeEnd,
      });
      if (staged?.blobUrl) {
        try {
          URL.revokeObjectURL(staged.blobUrl);
        } catch {}
      }
      setStaged(next);
      notify(`구간 다듬기 완료 · ${next.durationSec.toFixed(1)}초`);
    } catch (err) {
      notify(err instanceof Error ? err.message : '구간 다듬기에 실패했습니다.');
    } finally {
      setConditioningBusy(false);
    }
  };

  const handleToggleStagedPlayback = () => {
    if (!staged?.blobUrl) return;
    if (stagedPlaying && previewAudioRef.current) {
      previewAudioRef.current.pause();
      setStagedPlaying(false);
      return;
    }
    const audio = new Audio(staged.blobUrl);
    previewAudioRef.current = audio;
    audio.onended = () => setStagedPlaying(false);
    audio.onerror = () => setStagedPlaying(false);
    setStagedPlaying(true);
    void audio.play().catch(() => setStagedPlaying(false));
  };

  const handleRegisterStagedVoice = async () => {
    if (!staged) return;
    setRegisterBusy(true);
    try {
      const registered = await registerConditionedVoice({
        settings,
        conditioned: staged,
        name: stagedName.trim() || `${character.name} 보이스`,
        fileName: stagedFileName || 'voice.wav',
        characterId: character.id,
        promptText: stagedPromptText.trim(),
      });
      patchProfile({
        mode: 'cloned_voice',
        voiceBankId: registered.pcEntry?.id,
        localVoiceBlobId: registered.localRecord.id,
        sampleLabel: registered.pcEntry?.name || registered.localRecord.name,
        promptText: registered.pcEntry?.promptText || registered.localRecord.promptText,
      });
      setStaged(null);
      rawBufferRef.current = null;
      await refreshVoiceBanks();
      notify(
        registered.pcEntry
          ? registered.pcEntry.hasEmbedding
            ? 'PC 보이스 뱅크 등록 및 화자 임베딩 캐싱이 완료되었습니다.'
            : 'PC 보이스 뱅크에 등록했습니다.'
          : '기기 로컬 보이스 뱅크에 저장했습니다. PC 연결 시 원클릭 동기화할 수 있습니다.'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : '보이스 등록에 실패했습니다.');
    } finally {
      setRegisterBusy(false);
    }
  };

  const handleEquipElevenLabsVoice = (voice: ElevenLabsAccountVoiceItem) => {
    const apiKey = elApiKey.trim() || voiceRouting.elevenLabsApiKey;
    const modelId = normalizeElevenLabsModelIdV4(profile.elevenLabsModelId || voiceRouting.elevenLabsModelId) as ElevenLabsModelChoice;
    patchProfile({
      mode: 'elevenlabs_direct',
      elevenLabsVoiceId: voice.voiceId,
      elevenLabsModelId: modelId,
      sampleLabel: voice.name,
    });
    const routingPatch: Partial<typeof voiceRouting> = {};
    if (apiKey && apiKey !== voiceRouting.elevenLabsApiKey) {
      routingPatch.elevenLabsApiKey = apiKey;
    }
    if (!voiceRouting.elevenLabsVoiceId) {
      routingPatch.elevenLabsVoiceId = voice.voiceId;
      routingPatch.elevenLabsVoiceName = voice.name;
    }
    if (Object.keys(routingPatch).length > 0) {
      updateVoiceRoutingPatch(routingPatch);
    }
    notify(`${character.name} 캐릭터에 "${voice.name}" 보이스를 장착했습니다.`);
  };

  const handlePreviewElevenLabsVoice = async (voice: ElevenLabsAccountVoiceItem) => {
    if (elPlayingVoiceId === voice.voiceId) {
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
        previewAudioRef.current = null;
      }
      await stopUnifiedTts();
      setElPlayingVoiceId(null);
      return;
    }
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
    }
    setElPlayingVoiceId(voice.voiceId);
    try {
      if (voice.previewUrl) {
        const audio = new Audio(voice.previewUrl);
        previewAudioRef.current = audio;
        audio.onended = () => setElPlayingVoiceId(null);
        audio.onerror = () => setElPlayingVoiceId(null);
        await audio.play();
        return;
      }
      persistPreviewSample(sampleText);
      const apiKey = elApiKey.trim() || voiceRouting.elevenLabsApiKey;
      const effectiveSettings: EngineSettings =
        apiKey && apiKey !== voiceRouting.elevenLabsApiKey
          ? { ...settings, voiceRouting: { ...voiceRouting, elevenLabsApiKey: apiKey } }
          : settings;
      await speakWithUnifiedTts({
        itemId: `char-el-preview-${voice.voiceId}`,
        text: sampleText.trim() || DEFAULT_KOREAN_VOICE_TEST_SAMPLE,
        settings: effectiveSettings,
        character: {
          ...character,
          voiceProfile: {
            ...profile,
            mode: 'elevenlabs_direct',
            elevenLabsVoiceId: voice.voiceId,
            elevenLabsModelId: normalizeElevenLabsModelIdV4(profile.elevenLabsModelId || voiceRouting.elevenLabsModelId) as ElevenLabsModelChoice,
            sampleLabel: voice.name,
          },
        },
        isPreviewSample: true,
      });
      setElPlayingVoiceId(null);
    } catch (err) {
      setElPlayingVoiceId(null);
      notify(err instanceof Error ? err.message : '보이스 미리듣기에 실패했습니다.');
    }
  };

  const handleCloneElevenLabsVoice = async (voice: ElevenLabsAccountVoiceItem) => {
    const apiKey = elApiKey.trim() || voiceRouting.elevenLabsApiKey;
    if (!apiKey) {
      notify('ElevenLabs API 키를 입력해 주세요.');
      return;
    }
    setElCloningVoiceId(voice.voiceId);
    try {
      if (apiKey !== voiceRouting.elevenLabsApiKey) {
        updateVoiceRoutingPatch({ elevenLabsApiKey: apiKey });
      }
      if (pcReady) {
        const res = await pullElevenLabsVoiceToPcServer(settings, {
          apiKey,
          voiceId: voice.voiceId,
          name: voice.name,
          characterId: character.id,
          language: 'ko',
        });
        if (res.ok && res.voice) {
          if (profile.elevenLabsVoiceId === voice.voiceId) {
            patchProfile({
              voiceBankId: res.voice.id,
              sampleLabel: res.voice.name,
              promptText: res.voice.promptText,
              elevenLabsVoiceId: res.voice.elevenLabsVoiceId || voice.voiceId,
            });
          }
          await refreshVoiceBanks();
          notify(`"${voice.name}" 보이스를 PC 복제 뱅크에 저장했습니다.`);
          return;
        }
      }
      const safeId = encodeURIComponent(voice.voiceId);
      let audioBuf: ArrayBuffer | null = null;
      let sampleId = voice.sampleId || '';
      let fallbackPreviewUrl = voice.previewUrl || '';
      if (!sampleId || !fallbackPreviewUrl) {
        const metaRes = await fetch(`https://api.elevenlabs.io/v1/voices/${safeId}`, {
          headers: { 'xi-api-key': apiKey },
        });
        if (metaRes.ok) {
          const meta = (await metaRes.json()) as {
            preview_url?: string;
            samples?: Array<{ sample_id?: string }>;
          };
          if (!sampleId && Array.isArray(meta.samples)) {
            sampleId = meta.samples.find((s) => typeof s?.sample_id === 'string')?.sample_id || '';
          }
          if (!fallbackPreviewUrl && meta.preview_url) {
            fallbackPreviewUrl = meta.preview_url;
          }
        }
      }
      if (sampleId) {
        const sampleRes = await fetch(
          `https://api.elevenlabs.io/v1/voices/${safeId}/samples/${encodeURIComponent(sampleId)}/audio`,
          { headers: { 'xi-api-key': apiKey } }
        );
        if (sampleRes.ok) {
          const buf = await sampleRes.arrayBuffer();
          if (buf.byteLength > 0) audioBuf = buf;
        }
      }
      if (!audioBuf) {
        if (!fallbackPreviewUrl) {
          throw new Error('해당 보이스에 원본 샘플 또는 미리듣기 오디오가 없습니다.');
        }
        const prevRes = await fetch(fallbackPreviewUrl);
        if (!prevRes.ok) throw new Error('미리듣기 오디오를 불러오지 못했습니다.');
        audioBuf = await prevRes.arrayBuffer();
      }
      const conditioned = await conditionAudioArrayBuffer(audioBuf, {
        fileName: `${voice.voiceId}.mp3`,
        mimeType: 'audio/mpeg',
      });
      let registered: Awaited<ReturnType<typeof registerConditionedVoice>>;
      try {
        registered = await registerConditionedVoice({
          settings,
          conditioned,
          name: voice.name,
          fileName: `${voice.voiceId}.wav`,
          characterId: character.id,
          elevenLabsVoiceId: voice.voiceId,
          syncToPcIfConnected: false,
        });
      } finally {
        if (conditioned.blobUrl) {
          try {
            URL.revokeObjectURL(conditioned.blobUrl);
          } catch {}
        }
      }
      if (profile.elevenLabsVoiceId === voice.voiceId) {
        patchProfile({
          localVoiceBlobId: registered.localRecord.id,
          elevenLabsVoiceId: voice.voiceId,
          sampleLabel: voice.name,
        });
      }
      await refreshVoiceBanks();
      notify(`"${voice.name}" 보이스를 로컬 복제 뱅크에 저장했습니다.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : '로컬 복제 저장에 실패했습니다.');
    } finally {
      setElCloningVoiceId(null);
    }
  };

  const handlePullFromElevenLabs = async () => {
    const apiKey = elApiKey.trim();
    const historyItemId = elHistoryId.trim();
    const voiceId = elVoiceId.trim();
    if (!apiKey) {
      notify('ElevenLabs API 키를 입력해 주세요.');
      return;
    }
    if (!historyItemId && !voiceId) {
      notify('기록 ID 또는 보이스 ID를 입력해 주세요.');
      return;
    }
    setPullBusy(true);
    try {
      if (onUpdateSettings && apiKey !== voiceRouting.elevenLabsApiKey) {
        onUpdateSettings({
          voiceRouting: {
            ...voiceRouting,
            elevenLabsApiKey: apiKey,
          },
        });
      }

      if (pcReady) {
        const res = await pullElevenLabsVoiceToPcServer(settings, {
          apiKey,
          historyItemId: historyItemId || undefined,
          voiceId: voiceId || undefined,
          name: `${character.name} 보이스`,
          characterId: character.id,
          language: 'ko',
        });
        if (res.ok && res.voice) {
          patchProfile({
            mode: 'cloned_voice',
            voiceBankId: res.voice.id,
            sampleLabel: res.voice.name,
            promptText: res.voice.promptText,
            elevenLabsVoiceId: res.voice.elevenLabsVoiceId || voiceId || undefined,
          });
          await refreshVoiceBanks();
          notify('ElevenLabs 원본 음성과 대본을 PC 보이스 뱅크에 영구 저장했습니다.');
          return;
        }
      }

      // PC 미연결 또는 외부 클라우드 격리 시 클라이언트에서 직접 가져와 로컬 컨디셔닝 저장
      let audioBuf: ArrayBuffer;
      let promptText = '';
      let fetchedName = `${character.name} 보이스`;
      let resolvedElevenLabsVoiceId = voiceId;
      if (historyItemId) {
        const safeId = encodeURIComponent(historyItemId);
        const metaRes = await fetch(`https://api.elevenlabs.io/v1/history/${safeId}`, {
          headers: { 'xi-api-key': apiKey },
        });
        if (!metaRes.ok) throw new Error('ElevenLabs 기록 정보를 불러오지 못했습니다.');
        const meta = (await metaRes.json()) as { text?: string; voice_name?: string; voice_id?: string };
        promptText = (meta.text || '').trim();
        if (meta.voice_name) fetchedName = meta.voice_name;
        if (meta.voice_id && !resolvedElevenLabsVoiceId) {
          resolvedElevenLabsVoiceId = meta.voice_id.trim();
        }
        const audioRes = await fetch(`https://api.elevenlabs.io/v1/history/${safeId}/audio`, {
          headers: { 'xi-api-key': apiKey },
        });
        if (!audioRes.ok) throw new Error('ElevenLabs 기록 오디오를 불러오지 못했습니다.');
        audioBuf = await audioRes.arrayBuffer();
      } else {
        const safeId = encodeURIComponent(voiceId);
        const metaRes = await fetch(`https://api.elevenlabs.io/v1/voices/${safeId}`, {
          headers: { 'xi-api-key': apiKey },
        });
        if (!metaRes.ok) throw new Error('ElevenLabs 보이스 정보를 불러오지 못했습니다.');
        const meta = (await metaRes.json()) as {
          name?: string;
          preview_url?: string;
          samples?: Array<{ sample_id?: string }>;
        };
        if (meta.name) fetchedName = meta.name;
        const sampleId = Array.isArray(meta.samples)
          ? meta.samples.find((s) => typeof s?.sample_id === 'string')?.sample_id || ''
          : '';
        let sampleBuf: ArrayBuffer | null = null;
        if (sampleId) {
          try {
            const sampleRes = await fetch(
              `https://api.elevenlabs.io/v1/voices/${safeId}/samples/${encodeURIComponent(sampleId)}/audio`,
              { headers: { 'xi-api-key': apiKey } }
            );
            if (sampleRes.ok) {
              const buf = await sampleRes.arrayBuffer();
              if (buf.byteLength > 0) sampleBuf = buf;
            }
          } catch {}
        }
        if (sampleBuf) {
          audioBuf = sampleBuf;
        } else {
          if (!meta.preview_url) throw new Error('해당 보이스에 원본 샘플 또는 미리듣기 오디오가 없습니다.');
          const audioRes = await fetch(meta.preview_url);
          if (!audioRes.ok) throw new Error('보이스 미리듣기 오디오를 불러오지 못했습니다.');
          audioBuf = await audioRes.arrayBuffer();
        }
      }

      const conditioned = await conditionAudioArrayBuffer(audioBuf, {
        fileName: `${historyItemId || voiceId}.mp3`,
        mimeType: 'audio/mpeg',
      });
      let registered: Awaited<ReturnType<typeof registerConditionedVoice>>;
      try {
        registered = await registerConditionedVoice({
          settings,
          conditioned,
          name: fetchedName,
          fileName: `${historyItemId || voiceId}.wav`,
          characterId: character.id,
          promptText,
          elevenLabsVoiceId: resolvedElevenLabsVoiceId || undefined,
          elevenLabsHistoryItemId: historyItemId || undefined,
          syncToPcIfConnected: false,
        });
      } finally {
        if (conditioned.blobUrl) {
          try {
            URL.revokeObjectURL(conditioned.blobUrl);
          } catch {}
        }
      }
      patchProfile({
        mode: 'cloned_voice',
        localVoiceBlobId: registered.localRecord.id,
        sampleLabel: registered.localRecord.name,
        promptText: registered.localRecord.promptText,
        elevenLabsVoiceId: resolvedElevenLabsVoiceId || undefined,
      });
      await refreshVoiceBanks();
      notify('ElevenLabs 음성을 로컬 보이스 뱅크에 영구 저장했습니다.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'ElevenLabs 가져오기에 실패했습니다.');
    } finally {
      setPullBusy(false);
    }
  };

  const handleSyncLocalToPc = async (localId: string) => {
    setSyncingId(localId);
    try {
      const synced = await syncLocalVoiceBlobToPcServer(settings, localId);
      if (profile.localVoiceBlobId === localId) {
        patchProfile({
          mode: 'cloned_voice',
          voiceBankId: synced.pcEntry.id,
          sampleLabel: synced.pcEntry.name,
          promptText: synced.pcEntry.promptText,
        });
      }
      await refreshVoiceBanks();
      notify('로컬 보이스를 PC 서버 보이스 뱅크로 동기화했습니다.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'PC 보이스 동기화에 실패했습니다.');
    } finally {
      setSyncingId(null);
    }
  };

  const handleDeletePcVoice = async (id: string) => {
    try {
      await deletePcVoiceBankEntry(settings, id);
      if (profile.voiceBankId === id) {
        patchProfile({ voiceBankId: undefined });
      }
      await refreshVoiceBanks();
      notify('PC 보이스 항목을 삭제했습니다.');
    } catch (err) {
      notify(err instanceof Error ? err.message : '삭제에 실패했습니다.');
    }
  };

  const handleDeleteLocalVoice = async (id: string) => {
    await deleteLocalVoiceBlob(id);
    if (profile.localVoiceBlobId === id) {
      patchProfile({ localVoiceBlobId: undefined });
    }
    await refreshVoiceBanks();
    notify('로컬 보이스 항목을 삭제했습니다.');
  };

  const handlePreviewKoreanSample = async () => {
    if (isPreviewPlaying) {
      await stopUnifiedTts();
      return;
    }
    persistPreviewSample(sampleText);
    const textToSpeak = sampleText.trim() || DEFAULT_KOREAN_VOICE_TEST_SAMPLE;
    try {
      await speakWithUnifiedTts({
        itemId: previewItemId,
        text: textToSpeak,
        settings,
        character,
        isPreviewSample: true,
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : '한국어 샘플 재생에 실패했습니다.');
    }
  };

  const elCustomCount = useMemo(() => elVoices.filter((v) => v.isCustom).length, [elVoices]);
  const filteredElVoices = useMemo(() => {
    const q = elSearchQuery.trim().toLowerCase();
    return elVoices.filter((v) => {
      if (elFilterTab === 'custom' && !v.isCustom) return false;
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        v.voiceId.toLowerCase().includes(q) ||
        (v.description || '').toLowerCase().includes(q)
      );
    });
  }, [elVoices, elFilterTab, elSearchQuery]);

  const characterReadingScope: 'inherit' | ReadingScopeValue =
    (profile.quoteFilter === undefined || profile.quoteFilter === 'inherit') &&
    profile.readNarration === undefined
      ? 'inherit'
      : toReadingScopeValue(
          profile.readNarration ?? voiceRouting.readNarrationByDefault,
          profile.quoteFilter === 'inherit' ? 'none' : profile.quoteFilter
        );

  return (
    <section className="kora-surface rounded-2xl p-4 space-y-3.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
            <Volume2 className="w-4 h-4 text-sky-500 shrink-0" />
            <span>캐릭터 한국어 음성 · ElevenLabs 보이스 복제</span>
          </h3>
          <p className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">
            보이스 파일을 등록하면 ZONOS3-Mini로 복제 합성하고, 미지정 시 Supertonic-3 한국어 화자로 발화합니다.
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent('rona:navigate-tab', {
                  detail: { tab: 'voice_studio', launchPayload: { tab: 'cloning', characterId: character.id } },
                })
              )
            }
            className="kora-btn-glass h-8 px-2.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0"
          >
            보이스 스튜디오
          </button>
          <button
            type="button"
            onClick={() => void handlePreviewKoreanSample()}
            className={`kora-press h-8 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              isPreviewPlaying
                ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/35'
                : 'kora-btn-primary'
            }`}
          >
            {isPreviewPlaying ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isPreviewPlaying ? '미리듣기 중지' : '한국어 샘플 미리듣기'}</span>
          </button>
        </div>
      </div>

      {inlineMsg && (
        <div className="rounded-xl bg-sky-500/10 border border-sky-500/25 px-3 py-2 text-[12px] text-sky-700 dark:text-sky-300">
          {inlineMsg}
        </div>
      )}

      {/* 0. 발음 테스트 문구 자동 저장 및 프리셋 바 */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
            발음 테스트 문장 · 수정 시 자동 저장
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {KOREAN_VOICE_TEST_PRESETS.map((preset) => {
              const activePreset = sampleText.trim() === preset.text;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setSampleText(preset.text);
                    persistPreviewSample(preset.text);
                  }}
                  className={`h-7 px-2.5 rounded-lg text-[12px] font-semibold transition ${
                    activePreset
                      ? 'bg-sky-500/18 text-sky-700 dark:text-sky-200 border border-sky-500/45'
                      : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
        <textarea
          rows={3}
          value={sampleText}
          onChange={(e) => handleSampleTextChange(e.target.value)}
          onBlur={() => persistPreviewSample(sampleText)}
          placeholder="미리듣기할 한국어 테스트 문장을 입력하세요"
          className="kora-input w-full px-3.5 py-[11px] rounded-xl text-xs leading-[20px] text-slate-900 dark:text-slate-100 resize-y"
        />
      </div>

      {/* 1. ElevenLabs 보유 보이스 전체 목록 · 원탭 장착 */}
      <div className="rounded-xl border border-slate-200/70 dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.02] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-violet-500" />
            <span>ElevenLabs 보유 보이스 전체 목록</span>
          </span>
          {voiceRouting.elevenLabsVoiceName && (
            <span className="text-[12px] px-2 py-0.5 rounded-lg bg-violet-500/12 text-violet-700 dark:text-violet-200 font-semibold">
              전역 기본 · {voiceRouting.elevenLabsVoiceName}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <input
            type="password"
            value={elApiKey}
            onChange={(e) => setElApiKey(e.target.value)}
            placeholder="ElevenLabs API 키 입력"
            className="kora-input sm:col-span-5 min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-[13px] text-slate-900 dark:text-slate-100"
          />
          <select
            aria-label="ElevenLabs 기본 모델"
            value={normalizeElevenLabsModelIdV4(voiceRouting.elevenLabsModelId)}
            onChange={(e) =>
              updateVoiceRoutingPatch({
                elevenLabsModelId: e.target.value as ElevenLabsModelChoice,
              })
            }
            className="kora-input sm:col-span-4 min-h-[44px] px-3 py-[11px] leading-[20px] rounded-xl text-[13px] text-slate-900 dark:text-slate-100"
          >
            {ELEVENLABS_MODEL_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={elVoicesLoading}
            onClick={() => {
              void handleLoadElevenLabsVoices({ forceRefresh: true });
              if (elApiKey.trim()) {
                void fetchElevenLabsModels(elApiKey.trim(), { forceRefresh: true }).then((res) => {
                  if (res.ok && res.models.length > 0 && onNotice) {
                    onNotice(`일레븐랩스 모델 ${res.models.length}개 확인됨`);
                  }
                });
              }
            }}
            className="kora-btn-primary sm:col-span-3 min-h-[44px] px-3 rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            {elVoicesLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
            <span>목록 불러오기</span>
          </button>
        </div>

        {onUpdateSettings &&
          getElevenLabsModelCapabilities(voiceRouting.elevenLabsModelId).supportsAudioTags && (
            <label className="flex items-center justify-between gap-3 pt-1 text-[13px] text-slate-700 dark:text-slate-300 cursor-pointer">
              <span>감정 오디오 태그 자동 연동 ([whispers] · [laughs] 등)</span>
              <input
                type="checkbox"
                checked={settings.elevenLabsAudioTagsEnabled !== false}
                onChange={(e) => onUpdateSettings({ elevenLabsAudioTagsEnabled: e.target.checked })}
                className="accent-sky-500 w-4 h-4 shrink-0"
              />
            </label>
          )}

        {elVoicesError && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[12px] text-rose-700 dark:text-rose-200">
            {elVoicesError}
          </div>
        )}

        {elVoices.length > 0 && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-black/[0.04] dark:bg-white/[0.05]">
                <button
                  type="button"
                  onClick={() => setElFilterTab('custom')}
                  className={`h-7 px-2.5 rounded-md text-[12px] font-semibold transition ${
                    elFilterTab === 'custom'
                      ? 'kora-btn-primary'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  내 보유·복제 · {elCustomCount}
                </button>
                <button
                  type="button"
                  onClick={() => setElFilterTab('all')}
                  className={`h-7 px-2.5 rounded-md text-[12px] font-semibold transition ${
                    elFilterTab === 'all'
                      ? 'kora-btn-primary'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  전체 · {elVoices.length}
                </button>
              </div>
              <div className="relative flex-1 min-w-[160px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={elSearchQuery}
                  onChange={(e) => setElSearchQuery(e.target.value)}
                  placeholder="보이스 이름 검색"
                  className="kora-input w-full min-h-[44px] pl-8 pr-3 py-[11px] leading-[20px] rounded-lg text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {filteredElVoices.length === 0 ? (
              <div className="rounded-lg border border-slate-200/60 dark:border-white/[0.06] p-3 text-center text-[12px] text-slate-500 dark:text-slate-400">
                일치하는 보이스가 없습니다.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-0.5">
                {filteredElVoices.map((v) => {
                  const isEquipped =
                    profile.mode === 'elevenlabs_direct' && profile.elevenLabsVoiceId === v.voiceId;
                  const isPlayingThis = elPlayingVoiceId === v.voiceId;
                  const isCloningThis = elCloningVoiceId === v.voiceId;
                  return (
                    <div
                      key={v.voiceId}
                      className={`rounded-lg border px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
                        isEquipped
                          ? 'border-sky-500/55 bg-sky-500/10'
                          : 'border-slate-200/70 dark:border-white/[0.07] bg-black/[0.02] dark:bg-white/[0.02]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {v.name}
                          </span>
                          <span
                            className={`text-[12px] px-1.5 py-0.5 rounded font-semibold ${
                              v.isCustom
                                ? 'bg-violet-500/15 text-violet-700 dark:text-violet-200'
                                : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {formatVoiceCategoryLabel(v.category, v.isCustom)}
                          </span>
                          {isEquipped && (
                            <span className="text-[12px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-700 dark:text-sky-200 font-semibold">
                              장착됨
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handlePreviewElevenLabsVoice(v)}
                          className="kora-btn-glass h-7 px-2 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1"
                        >
                          {isPlayingThis ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3" />}
                          <span>{isPlayingThis ? '정지' : '미리듣기'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEquipElevenLabsVoice(v)}
                          className={`h-7 px-2 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1 ${
                            isEquipped ? 'kora-btn-glass text-sky-600 dark:text-sky-300' : 'kora-btn-primary'
                          }`}
                        >
                          <Check className="w-3 h-3" />
                          <span>보이스 장착</span>
                        </button>
                        <button
                          type="button"
                          disabled={isCloningThis}
                          onClick={() => void handleCloneElevenLabsVoice(v)}
                          className="kora-btn-glass h-7 px-2 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          {isCloningThis ? <Loader2 className="w-3 h-3 animate-spin" /> : <CloudDownload className="w-3 h-3" />}
                          <span>로컬 복제 저장</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. 외부 음성 파일 가져오기 */}
      <div className="rounded-xl border border-slate-200/70 dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.02] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
            ElevenLabs 음성 파일 가져오기
          </span>
          <div className="flex items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".mp3,.wav,.m4a,.ogg,.pcm,audio/*"
              onChange={(e) => void handleFileSelected(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={conditioningBusy}
              onClick={() => fileInputRef.current?.click()}
              className="kora-btn-glass h-8 px-3 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
            >
              {conditioningBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5 text-sky-500" />
              )}
              <span>파일 선택 · MP3/WAV/M4A/OGG/PCM</span>
            </button>
          </div>
        </div>

        {staged && (
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/[0.05] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap text-[12px] text-slate-600 dark:text-slate-300">
              <span className="font-semibold truncate">{stagedFileName}</span>
              <span>
                정제 길이 {staged.durationSec.toFixed(1)}초 · 원본 {staged.originalDurationSec.toFixed(1)}초 · 게인{' '}
                {staged.gainDb >= 0 ? `+${staged.gainDb.toFixed(1)}` : staged.gainDb.toFixed(1)} dB
              </span>
            </div>

            {/* 파형 바 미리보기 */}
            <div className="h-12 flex items-end gap-[2px] px-2 py-1.5 rounded-lg bg-slate-950/10 dark:bg-black/30">
              {staged.waveformPeaks.map((pk, idx) => (
                <span
                  key={idx}
                  className="flex-1 rounded-full bg-sky-500/80 dark:bg-sky-400/80 min-h-[3px]"
                  style={{ height: `${Math.max(8, Math.min(100, Math.round(pk * 135)))}%` }}
                />
              ))}
            </div>

            {/* 3~15초 최적 구간 슬라이더 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12px]">
              <label className="space-y-1 block">
                <span className="text-slate-600 dark:text-slate-300 font-medium">
                  시작 지점: {trimStartSec.toFixed(1)}초
                </span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0.5, Number((staged.originalDurationSec - 1).toFixed(1)))}
                  step={0.1}
                  value={trimStartSec}
                  onChange={(e) => setTrimStartSec(Number(e.target.value))}
                  className="w-full accent-sky-500"
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-slate-600 dark:text-slate-300 font-medium">
                  종료 지점: {trimEndSec.toFixed(1)}초
                </span>
                <input
                  type="range"
                  min={Math.min(staged.originalDurationSec, trimStartSec + 0.9)}
                  max={Math.min(staged.originalDurationSec, trimStartSec + 15)}
                  step={0.1}
                  value={trimEndSec}
                  onChange={(e) => setTrimEndSec(Number(e.target.value))}
                  className="w-full accent-sky-500"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={stagedName}
                onChange={(e) => setStagedName(e.target.value)}
                placeholder="보이스 표시 이름"
                className="kora-input min-h-[44px] px-3 py-[11px] leading-[20px] rounded-lg text-xs text-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                value={stagedPromptText}
                onChange={(e) => setStagedPromptText(e.target.value)}
                placeholder="샘플 한국어 대본 · 비워두면 자동 받아쓰기"
                className="kora-input min-h-[44px] px-3 py-[11px] leading-[20px] rounded-lg text-xs text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleStagedPlayback}
                  className="kora-btn-glass h-8 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
                >
                  {stagedPlaying ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3" />}
                  <span>{stagedPlaying ? '정지' : '정제본 듣기'}</span>
                </button>
                <button
                  type="button"
                  disabled={conditioningBusy}
                  onClick={() => void handleReconditionTrim()}
                  className="kora-btn-glass h-8 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
                >
                  <Scissors className="w-3 h-3" />
                  <span>구간 다시 다듬기</span>
                </button>
              </div>
              <button
                type="button"
                disabled={registerBusy}
                onClick={() => void handleRegisterStagedVoice()}
                className="kora-btn-primary h-8 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
              >
                {registerBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                <span>캐릭터 보이스로 등록</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 2. ElevenLabs 기록에서 바로 가져오기 (접이식) */}
      <div className="rounded-xl border border-slate-200/70 dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.02] p-3 space-y-2">
        <button
          type="button"
          onClick={() => setPullOpen((v) => !v)}
          className="w-full flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200"
        >
          <span className="inline-flex items-center gap-1.5">
            <CloudDownload className="w-3.5 h-3.5 text-violet-500" />
            <span>ElevenLabs 기록에서 바로 가져오기</span>
          </span>
          {pullOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {pullOpen && (
          <div className="pt-2 space-y-2 border-t border-slate-200/60 dark:border-white/[0.06]">
            <p className="text-[12px] text-slate-500 dark:text-slate-400">
              원본 오디오와 대본을 내 목소리 보관함에 저장해 기기 로컬 엔진으로 바로 합성합니다.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={elHistoryId}
                onChange={(e) => setElHistoryId(e.target.value)}
                placeholder="기록 ID"
                className="kora-input min-h-[44px] px-3 py-[11px] leading-[20px] rounded-lg text-xs text-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                value={elVoiceId}
                onChange={(e) => setElVoiceId(e.target.value)}
                placeholder="보이스 ID"
                className="kora-input min-h-[44px] px-3 py-[11px] leading-[20px] rounded-lg text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={pullBusy}
                onClick={() => void handlePullFromElevenLabs()}
                className="kora-btn-primary h-8 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
              >
                {pullBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudDownload className="w-3.5 h-3.5" />}
                <span>보이스 뱅크에 영구 저장</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 3. 등록된 보이스 뱅크 목록 */}
      {(pcVoices.length > 0 || localVoices.length > 0) && (
        <div className="rounded-xl border border-slate-200/70 dark:border-white/[0.08] p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              등록된 보이스 뱅크
            </span>
            <button
              type="button"
              disabled={loadingBank}
              onClick={() => void refreshVoiceBanks()}
              className="text-[12px] font-medium text-sky-600 dark:text-sky-400 inline-flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${loadingBank ? 'animate-spin' : ''}`} />
              <span>새로고침</span>
            </button>
          </div>
          <div className="space-y-1.5">
            {pcVoices.map((v) => {
              const selected = profile.mode === 'cloned_voice' && profile.voiceBankId === v.id;
              return (
                <div
                  key={`pc-${v.id}`}
                  className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs ${
                    selected
                      ? 'border-sky-500/50 bg-sky-500/10'
                      : 'border-slate-200/70 dark:border-white/[0.07] bg-black/[0.02] dark:bg-white/[0.02]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      patchProfile({
                        mode: 'cloned_voice',
                        voiceBankId: v.id,
                        elevenLabsVoiceId: v.elevenLabsVoiceId || profile.elevenLabsVoiceId,
                        sampleLabel: v.name,
                        promptText: v.promptText,
                      })
                    }
                    className="flex-1 min-w-0 text-left"
                  >
                    <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {v.name} · {v.durationSec.toFixed(1)}초{v.hasEmbedding ? ' · 임베딩 캐시됨' : ''}
                    </div>
                    {v.promptText && (
                      <div className="text-[12px] text-slate-500 dark:text-slate-400 truncate">
                        {v.promptText}
                      </div>
                    )}
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const url = getPcVoiceBankAudioUrl(settings, v.id);
                        if (url) void new Audio(url).play().catch(() => undefined);
                      }}
                      className="kora-btn-glass h-7 w-7 rounded-lg inline-flex items-center justify-center"
                      title="원본 샘플 듣기"
                    >
                      <Play className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeletePcVoice(v.id)}
                      className="kora-btn-glass h-7 w-7 rounded-lg inline-flex items-center justify-center text-rose-500"
                      title="보이스 삭제"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}

            {localVoices
              .filter((lv) => !lv.pcVoiceBankId || !pcVoices.some((pv) => pv.id === lv.pcVoiceBankId))
              .map((lv) => {
                const selected = profile.mode === 'cloned_voice' && profile.localVoiceBlobId === lv.id;
                return (
                  <div
                    key={`local-${lv.id}`}
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs ${
                      selected
                        ? 'border-sky-500/50 bg-sky-500/10'
                        : 'border-slate-200/70 dark:border-white/[0.07] bg-black/[0.02] dark:bg-white/[0.02]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        patchProfile({
                          mode: 'cloned_voice',
                          localVoiceBlobId: lv.id,
                          voiceBankId: lv.pcVoiceBankId,
                          elevenLabsVoiceId: lv.elevenLabsVoiceId || profile.elevenLabsVoiceId,
                          sampleLabel: lv.name,
                          promptText: lv.promptText,
                        })
                      }
                      className="flex-1 min-w-0 text-left"
                    >
                      <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {lv.name} · {lv.durationSec.toFixed(1)}초 · 기기 보관
                      </div>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      {pcReady && (
                        <button
                          type="button"
                          disabled={syncingId === lv.id}
                          onClick={() => void handleSyncLocalToPc(lv.id)}
                          className="kora-btn-glass h-7 px-2 rounded-lg text-[12px] font-semibold text-sky-600 dark:text-sky-300"
                        >
                          {syncingId === lv.id ? '동기화 중' : 'PC 동기화'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDeleteLocalVoice(lv.id)}
                        className="kora-btn-glass h-7 w-7 rounded-lg inline-flex items-center justify-center text-rose-500"
                        title="로컬 보이스 삭제"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* 4. 기본 한국어 프리셋 · 발화 세부 설정 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <label className="space-y-1 block">
          <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
            음성 방식
          </span>
          <select
            aria-label="캐릭터 음성 방식"
            value={profile.mode}
            onChange={(e) =>
              patchProfile({ mode: e.target.value as CharacterVoiceProfile['mode'] })
            }
            className="kora-input w-full min-h-[44px] px-3 py-[11px] leading-[20px] rounded-lg text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="inherit">전역 기본 따르기</option>
            <option value="cloned_voice">등록된 복제 보이스</option>
            <option value="preset_voice">한국어 프리셋 화자</option>
            <option value="elevenlabs_direct">ElevenLabs 직접 합성</option>
          </select>
        </label>

        <label className="space-y-1 block">
          <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
            대사 읽기 범위
          </span>
          <select
            aria-label="이 캐릭터 대사 읽기 범위"
            value={characterReadingScope}
            onChange={(e) => {
              const val = e.target.value as 'inherit' | ReadingScopeValue;
              if (val === 'inherit') {
                patchProfile({ quoteFilter: 'inherit', readNarration: undefined });
              } else {
                const next = fromReadingScopeValue(val);
                patchProfile({ readNarration: next.readNarration, quoteFilter: next.quoteFilter });
              }
            }}
            className="kora-input w-full min-h-[44px] px-3 py-[11px] leading-[20px] rounded-lg text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="inherit">전역 설정 따르기</option>
            {READING_SCOPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1 block">
          <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
            Supertonic-3 한국어 화자
          </span>
          <select
            aria-label="한국어 프리셋 화자 선택"
            value={profile.supertonicSpeakerId ?? voiceRouting.supertonicSpeakerId}
            onChange={(e) =>
              patchProfile({
                mode: profile.mode === 'inherit' ? 'preset_voice' : profile.mode,
                supertonicSpeakerId: Number(e.target.value),
              })
            }
            className="kora-input w-full min-h-[44px] px-3 py-[11px] leading-[20px] rounded-lg text-xs text-slate-900 dark:text-slate-100"
          >
            {SPEAKER_OPTIONS.map((sp) => (
              <option key={sp.id} value={sp.id}>
                {sp.label}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1 block">
          <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
            말하기 속도: {(profile.speed ?? 1.0).toFixed(2)}x
          </span>
          <input
            type="range"
            min={0}
            max={200}
            step={5}
            value={(() => {
              const sp = Math.max(0.5, Math.min(2.0, profile.speed ?? 1.0));
              return sp <= 1.0
                ? Math.round(((sp - 0.5) / 0.5) * 100)
                : Math.round(100 + ((sp - 1.0) / 1.0) * 100);
            })()}
            onChange={(e) => {
              const pos = Number(e.target.value);
              const nextSpeed =
                pos <= 100
                  ? Number((0.5 + (pos / 100) * 0.5).toFixed(2))
                  : Number((1.0 + ((pos - 100) / 100) * 1.0).toFixed(2));
              patchProfile({ speed: nextSpeed });
            }}
            className="w-full h-9 accent-sky-500"
          />
          <div className="flex justify-between text-[12px] text-slate-400 dark:text-slate-500 tabular-nums">
            <span>0.5x 느리게</span>
            <span>1.0x 보통</span>
            <span>2.0x 빠르게</span>
          </div>
        </label>
      </div>

      {profile.mode === 'elevenlabs_direct' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <input
            type="text"
            value={profile.elevenLabsVoiceId || ''}
            onChange={(e) => patchProfile({ elevenLabsVoiceId: e.target.value })}
            placeholder="ElevenLabs 보이스 ID"
            className="kora-input h-9 px-3 rounded-lg text-xs text-slate-900 dark:text-slate-100"
          />
          <select
            aria-label="ElevenLabs 모델 선택"
            value={normalizeElevenLabsModelIdV4(profile.elevenLabsModelId || voiceRouting.elevenLabsModelId)}
            onChange={(e) =>
              patchProfile({ elevenLabsModelId: e.target.value as ElevenLabsModelChoice })
            }
            className="kora-input min-h-[44px] px-3 py-[11px] leading-[20px] rounded-xl text-[13px] text-slate-900 dark:text-slate-100"
          >
            {ELEVENLABS_MODEL_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-700 dark:text-slate-300">
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={profile.autoPlayReplies ?? false}
            onChange={(e) => patchProfile({ autoPlayReplies: e.target.checked })}
            className="accent-sky-500 w-4 h-4"
          />
          <span>이 캐릭터 답변 자동 음성 낭독</span>
        </label>
      </div>

      {/* 5. (선택 옵션) 감정별 추가 목소리 샘플 */}
      {onUpdateEmotionVoiceSamples && (() => {
        const availableEmotions = getAvailableEmotionDefinitions({
          showSensitiveContent: Boolean(settings.showSensitiveContent),
        });
        const emotionMap = character.emotionVoiceSamples || {};
        const registeredCount = Object.values(emotionMap).filter(
          (s) => Boolean(s?.localVoiceBlobId || s?.voiceBankId)
        ).length;

        const handlePickEmotionSampleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          const targetKey = pendingEmotionUploadKeyRef.current;
          pendingEmotionUploadKeyRef.current = null;
          if (!file || !targetKey) return;
          setUploadingEmotionKey(targetKey);
          try {
            const conditioned = await conditionAudioFileInBrowser(file, {
              fileName: file.name,
              mimeType: file.type || '',
            });
            const emoDef = availableEmotions.find((d) => d.key === targetKey);
            const registered = await registerConditionedVoice({
              settings,
              conditioned,
              name: `${character.name} · ${emoDef?.shortLabelKo || targetKey}`,
              fileName: file.name,
              characterId: character.id,
              promptText: '',
            });
            onUpdateEmotionVoiceSamples({
              ...emotionMap,
              [targetKey]: {
                emotionKey: targetKey,
                localVoiceBlobId: registered.localRecord.id,
                voiceBankId: registered.pcEntry?.id,
                sampleLabel: registered.pcEntry?.name || registered.localRecord.name,
                promptText: registered.localRecord.promptText,
                updatedAt: new Date().toISOString(),
              },
            });
            await refreshVoiceBanks();
            notify(`'${emoDef?.labelKo || targetKey}' 감정 음성 샘플을 등록했습니다.`);
          } catch (err) {
            notify(err instanceof Error ? err.message : '감정 음성 샘플 등록에 실패했습니다.');
          } finally {
            setUploadingEmotionKey(null);
          }
        };

        const handleRemoveEmotionSample = (targetKey: string) => {
          const next = { ...emotionMap };
          delete next[targetKey];
          onUpdateEmotionVoiceSamples(Object.keys(next).length > 0 ? next : undefined);
          notify('해당 감정 음성 샘플을 해제했습니다. 기본 목소리로 발화합니다.');
        };

        const handleAssignExistingVoice = (targetKey: string, compositeVal: string) => {
          if (!compositeVal) {
            handleRemoveEmotionSample(targetKey);
            return;
          }
          const [kind, id] = compositeVal.split('::');
          if (kind === 'local') {
            const hit = localVoices.find((v) => v.id === id);
            if (!hit) return;
            onUpdateEmotionVoiceSamples({
              ...emotionMap,
              [targetKey]: {
                emotionKey: targetKey,
                localVoiceBlobId: hit.id,
                voiceBankId: hit.pcVoiceBankId,
                sampleLabel: hit.name,
                promptText: hit.promptText,
                updatedAt: new Date().toISOString(),
              },
            });
          } else if (kind === 'pc') {
            const hit = pcVoices.find((v) => v.id === id);
            if (!hit) return;
            onUpdateEmotionVoiceSamples({
              ...emotionMap,
              [targetKey]: {
                emotionKey: targetKey,
                voiceBankId: hit.id,
                sampleLabel: hit.name,
                promptText: hit.promptText,
                updatedAt: new Date().toISOString(),
              },
            });
          }
        };

        return (
          <div className="pt-2 border-t border-slate-200/70 dark:border-white/[0.08] space-y-2.5">
            <input
              ref={emotionSampleFileRef}
              type="file"
              accept="audio/*,.wav,.mp3,.m4a,.ogg"
              className="hidden"
              onChange={(e) => void handlePickEmotionSampleFile(e)}
            />
            <button
              type="button"
              onClick={() => setEmotionSamplesOpen((v) => !v)}
              className="w-full flex items-center justify-between gap-2 text-left py-1"
            >
              <div className="min-w-0">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  감정별 추가 목소리 샘플{registeredCount > 0 ? ` · ${registeredCount}개 등록` : ''}
                </span>
                <p className="text-[12px] text-slate-500 dark:text-slate-400">
                  등록하지 않아도 기본 목소리 1개로 모든 감정이 자연스럽게 동작합니다.
                </p>
              </div>
              {emotionSamplesOpen ? (
                <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
              )}
            </button>

            {emotionSamplesOpen && (
              <div className="space-y-1.5 max-h-72 overflow-y-auto pr-0.5">
                {availableEmotions.map((emo) => {
                  const assigned = emotionMap[emo.key];
                  const selectedValue = assigned?.localVoiceBlobId
                    ? `local::${assigned.localVoiceBlobId}`
                    : assigned?.voiceBankId
                      ? `pc::${assigned.voiceBankId}`
                      : '';
                  const isBusy = uploadingEmotionKey === emo.key;
                  return (
                    <div
                      key={emo.key}
                      className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/70 dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.025] px-2.5 py-2"
                    >
                      <div className="min-w-[104px] flex-1">
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 block truncate">
                          {emo.labelKo}
                        </span>
                        <span className="text-[12px] font-mono text-slate-400">
                          {emo.key}
                        </span>
                      </div>
                      <select
                        aria-label={`${emo.labelKo} 감정 음성 선택`}
                        value={selectedValue}
                        onChange={(e) => handleAssignExistingVoice(emo.key, e.target.value)}
                        data-compact-input="true"
                        className="kora-input h-8 px-2 rounded-lg text-[12px] text-slate-800 dark:text-slate-100 max-w-[165px]"
                      >
                        <option value="">기본 목소리 사용</option>
                        {localVoices.map((lv) => (
                          <option key={`local-${lv.id}`} value={`local::${lv.id}`}>
                            {lv.name}
                          </option>
                        ))}
                        {pcVoices
                          .filter((pv) => !localVoices.some((lv) => lv.pcVoiceBankId === pv.id))
                          .map((pv) => (
                            <option key={`pc-${pv.id}`} value={`pc::${pv.id}`}>
                              PC · {pv.name}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          pendingEmotionUploadKeyRef.current = emo.key;
                          emotionSampleFileRef.current?.click();
                        }}
                        className="kora-btn-glass h-8 px-2 rounded-lg text-[12px] font-medium text-sky-600 dark:text-sky-300 inline-flex items-center gap-1 shrink-0"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Upload className="w-3 h-3" />
                        )}
                        <span>WAV</span>
                      </button>
                      {assigned && (
                        <button
                          type="button"
                          onClick={() => handleRemoveEmotionSample(emo.key)}
                          aria-label={`${emo.labelKo} 샘플 해제`}
                          className="kora-btn-glass h-8 w-8 rounded-lg inline-flex items-center justify-center text-rose-500 shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}
    </section>
  );
};
