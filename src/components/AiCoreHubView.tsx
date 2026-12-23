import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Cpu,
  Download,
  FileText,
  FolderOpen,
  HardDriveDownload,
  Image as ImageIcon,
  Languages,
  Loader2,
  Mic,
  MicOff,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import { DEFAULT_MLKIT_GENAI_SETTINGS } from '../data/defaults';
import { TactileSwitch } from './ui/RonaPrimitives';
import type {
  EngineSettings,
  LocalModel,
  MlKitAgentToolId,
  MlKitFeatureAvailabilityStatus,
  MlKitGenAiFeatureId,
  MlKitGenAiSettings,
  MlKitRewriteTone,
} from '../types/studio';
import {
  isNativeAndroidApp,
  KoraOnDevice,
  type AiCoreAvailabilityStatus,
  type MlKitTtsVoiceInfo,
} from '../utils/nativeBridge';
import {
  CURATED_ONDEVICE_PACKAGES,
  type ModelHubLaunchContext,
} from '../utils/modelHubAndComfy';
import {
  enqueueOrStartHubDownload,
  useHubDownloadManager,
} from '../utils/modelHubDownloader';
import { MlKitSlotModelPickerModal } from './AiCoreAndRoutingPanel';
import {
  type ActiveAiCoreRuntimeInfo,
  refreshAiCoreStatus,
  subscribeAiCoreRuntimeInfo,
} from '../utils/onDeviceLifecycle';
import {
  cancelMlKitFeatureDownload,
  checkMlKitFeatureReadyOrExplain,
  clearMlKitFeatureDownloadError,
  cosineSimilarity,
  downloadMlKitFeature,
  embedWithMlKit,
  formatMlKitError,
  listMlKitTtsVoices,
  MLKIT_AGENT_TOOLS,
  proofreadWithMlKit,
  refreshMlKitCapabilities,
  releaseMlKitFeature,
  rewriteWithMlKit,
  speakWithMlKitTts,
  startMlKitSpeechTranslation,
  startMlKitStt,
  stopMlKitSpeechTranslation,
  stopMlKitStt,
  stopMlKitTts,
  subscribeMlKitCapabilities,
  subscribeMlKitDownloadStates,
  subscribeMlKitTtsState,
  summarizeWithMlKit,
  type MlKitCapabilitiesSnapshot,
  type MlKitFeatureDownloadState,
} from '../utils/mlKitGenAiService';

interface AiCoreHubViewProps {
  settings: EngineSettings;
  models: LocalModel[];
  onAddModel?: (model: LocalModel) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenSettings?: () => void;
  onOpenModelHub?: (ctx?: ModelHubLaunchContext) => void;
}

const PREVIEW_FALLBACK_TTS_VOICES: MlKitTtsVoiceInfo[] = [
  { voiceId: 'ko-kr-x-ism-local', displayName: '한국어 여성 1 (ISM)', locale: 'ko-KR', gender: 'female', quality: '오프라인(로컬)', status: 'available' },
  { voiceId: 'ko-kr-x-kod-local', displayName: '한국어 남성 2 (KOD)', locale: 'ko-KR', gender: 'male', quality: '오프라인(로컬)', status: 'available' },
  { voiceId: 'ko-kr-x-koc-local', displayName: '한국어 여성 3 (KOC)', locale: 'ko-KR', gender: 'female', quality: '오프라인(로컬)', status: 'available' },
  { voiceId: 'ko-kr-x-kob-local', displayName: '한국어 남성 4 (KOB)', locale: 'ko-KR', gender: 'male', quality: '오프라인(로컬)', status: 'available' },
  { voiceId: 'ko-kr-x-ism-network', displayName: '한국어 여성 5 (ISM-NET)', locale: 'ko-KR', gender: 'female', quality: '네트워크 고품질', status: 'available' },
  { voiceId: 'ko-kr-x-kod-network', displayName: '한국어 남성 6 (KOD-NET)', locale: 'ko-KR', gender: 'male', quality: '네트워크 고품질', status: 'available' },
  { voiceId: 'ko-kr-x-koc-network', displayName: '한국어 여성 7 (KOC-NET)', locale: 'ko-KR', gender: 'female', quality: '네트워크 고품질', status: 'available' },
  { voiceId: 'ko-kr-x-kob-network', displayName: '한국어 남성 8 (KOB-NET)', locale: 'ko-KR', gender: 'male', quality: '네트워크 고품질', status: 'available' },
];

type PlaygroundTab = 'prompt' | 'text' | 'audio' | 'embedding';

const FEATURE_GROUPS: Array<{
  id: 'generation' | 'audio' | 'vision_text';
  title: string;
  subtitle: string;
  items: Array<{
    id: MlKitGenAiFeatureId;
    title: string;
    usage: string;
  }>;
}> = [
  {
    id: 'generation',
    title: '커스텀 생성 · 에이전트',
    subtitle: 'Gemini Nano 프롬프트 추론과 도구 호출 세션을 관리합니다.',
    items: [
      {
        id: 'prompt',
        title: 'Prompt (커스텀 생성)',
        usage: '1:1 채팅 · 그룹 채팅 · 공방 기본 추론',
      },
      {
        id: 'agent',
        title: 'AgentRunner (에이전트 · 도구)',
        usage: '로어북 · 장기기억 · 장면 태그 자동 도구 호출',
      },
    ],
  },
  {
    id: 'audio',
    title: '음성 · 오디오',
    subtitle: '온디바이스 음성 인식, 실시간 번역, 음성 합성을 제어합니다.',
    items: [
      {
        id: 'speech_recognition',
        title: 'Speech Recognition (음성 인식)',
        usage: '채팅 · 공방 입력창 마이크 음성 입력(STT)',
      },
      {
        id: 'speech_translation',
        title: 'Speech Translation (실시간 음성 번역)',
        usage: '마이크 음성 실시간 다국어 번역',
      },
      {
        id: 'text_to_speech',
        title: 'Text to Speech (음성 합성)',
        usage: '어시스턴트 말풍선 음성 읽기(TTS)',
      },
    ],
  },
  {
    id: 'vision_text',
    title: '텍스트 · 비전 · 임베딩',
    subtitle: '문장 다듬기, 이미지 묘사, 장기기억 요약, 시맨틱 검색을 제공합니다.',
    items: [
      {
        id: 'image_description',
        title: 'Image Description (이미지 설명)',
        usage: '채팅 첨부 이미지 · 공방 아바타 · 갤러리 상세 묘사 추출',
      },
      {
        id: 'summarization',
        title: 'Summarization (대화 · 문서 요약)',
        usage: '채팅 요약 · 장기기억(LTM) 턴 결정화 · 공방 장문 요약',
      },
      {
        id: 'proofreading',
        title: 'Proofreading (맞춤법 · 문장 교정)',
        usage: '1:1 · 그룹 · 공방 입력창 맞춤법 교정',
      },
      {
        id: 'rewriting',
        title: 'Rewriting (어조 · 스타일 변환)',
        usage: '친근함 · 전문적 · 길이 조절 등 6종 톤 변환',
      },
      {
        id: 'embedding',
        title: 'Embedding API (시맨틱 벡터 검색)',
        usage: '통합 갤러리 시맨틱 검색 · 통합 RAG 의미 리랭킹',
      },
    ],
  },
];

const REWRITE_TONES: Array<{ value: MlKitRewriteTone; label: string }> = [
  { value: 'rephrase', label: '자연스럽게' },
  { value: 'friendly', label: '친근하게' },
  { value: 'professional', label: '전문적으로' },
  { value: 'shorten', label: '짧게 요약' },
  { value: 'elaborate', label: '풍부하게' },
  { value: 'emojify', label: '이모지 추가' },
];

const LOCALE_OPTIONS = [
  { value: 'ko-KR', label: '한국어 (ko-KR)' },
  { value: 'en-US', label: 'English (en-US)' },
  { value: 'ja-JP', label: '日本語 (ja-JP)' },
];

function getSystemStatusBadge(
  status: AiCoreAvailabilityStatus | undefined,
  isAndroid: boolean
): { label: string; cls: string } {
  if (!isAndroid) {
    return {
      label: 'Android APK 전용',
      cls: 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-300',
    };
  }
  switch (status) {
    case 'available':
      return {
        label: '사용 가능',
        cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      };
    case 'downloadable':
      return {
        label: '다운로드 필요',
        cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
      };
    case 'downloading':
      return {
        label: '다운로드 중',
        cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
      };
    default:
      return {
        label: '사용할 수 없음',
        cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
      };
  }
}

function getFeatureBadge(
  status: MlKitFeatureAvailabilityStatus | undefined,
  isAndroid: boolean,
  dlState?: MlKitFeatureDownloadState,
  engineMode?: string,
  hasCustomModel?: boolean
): { label: string; cls: string } {
  if (!isAndroid) {
    if (hasCustomModel) {
      return {
        label: '로컬 모델 등록됨',
        cls: 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
      };
    }
    return {
      label: 'Android APK 전용',
      cls: 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-300',
    };
  }
  if (status === 'available') {
    if (engineMode === 'device_ondevice') {
      return {
        label: '사용 가능 (기기 온디바이스)',
        cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      };
    }
    if (engineMode === 'hybrid') {
      return {
        label: '사용 가능 (하이브리드)',
        cls: 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
      };
    }
    return {
      label: '사용 가능',
      cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    };
  }
  if (hasCustomModel) {
    return {
      label: '사용 가능 (로컬 등록)',
      cls: 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
    };
  }
  if (status === 'unavailable') {
    return {
      label: '사용할 수 없음',
      cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
    };
  }
  if (status === 'sdk_unavailable') {
    return {
      label: 'SDK 호환 대기',
      cls: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
    };
  }
  if (dlState?.status === 'downloading') {
    return {
      label: dlState.percent !== null ? `다운로드 중 ${dlState.percent}%` : '다운로드 중',
      cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
    };
  }
  if (dlState?.status === 'error') {
    return {
      label: '다운로드 실패',
      cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
    };
  }
  if (status === 'downloading') {
    return {
      label: '시스템 다운로드 중',
      cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
    };
  }
  if (status === 'downloadable') {
    return {
      label: '다운로드 필요',
      cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    };
  }
  return {
    label: '사용할 수 없음',
    cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  };
}

export const AiCoreHubView: React.FC<AiCoreHubViewProps> = ({
  settings,
  models,
  onAddModel,
  onUpdateSettings,
  onOpenSettings,
  onOpenModelHub,
}) => {
  void onAddModel;
  const isAndroid = isNativeAndroidApp();
  const cfg: MlKitGenAiSettings = settings.mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;
  const hubDlSnap = useHubDownloadManager();

  const [aiCoreInfo, setAiCoreInfo] = useState<ActiveAiCoreRuntimeInfo | null>(null);
  const [capSnap, setCapSnap] = useState<MlKitCapabilitiesSnapshot | null>(null);
  const [downloadStates, setDownloadStates] = useState<
    Partial<Record<MlKitGenAiFeatureId, MlKitFeatureDownloadState>>
  >({});
  const [notice, setNotice] = useState<string | null>(null);
  const [checkingAll, setCheckingAll] = useState(false);
  const [releasingAll, setReleasingAll] = useState(false);
  const [downloadingBase, setDownloadingBase] = useState(false);
  const [slotModalTarget, setSlotModalTarget] = useState<{
    id: MlKitGenAiFeatureId;
    label: string;
  } | null>(null);

  // Playground state
  const [playgroundTab, setPlaygroundTab] = useState<PlaygroundTab>('prompt');
  const [promptInput, setPromptInput] = useState('한국어로 짧은 인사말 2문장을 자연스럽게 써줘.');
  const [promptOutput, setPromptOutput] = useState('');
  const [promptRunning, setPromptRunning] = useState(false);

  const [textInput, setTextInput] = useState(
    '오늘 날씨가 너무 조아서 카페에 잠깐 들렷다가 산책도 햇어요.'
  );
  const [rewriteTone, setRewriteTone] = useState<MlKitRewriteTone>('friendly');
  const [textOutput, setTextOutput] = useState('');
  const [textBusy, setTextBusy] = useState<'proofread' | 'rewrite' | 'summarize' | null>(null);

  const [audioText, setAudioText] = useState('안녕하세요. 온디바이스 AI Core 음성 테스트입니다.');
  const [sttActive, setSttActive] = useState(false);
  const [speechTranslateActive, setSpeechTranslateActive] = useState(false);
  const [ttsState, setTtsState] = useState<{ activeItemId: string | null; speaking: boolean }>({
    activeItemId: null,
    speaking: false,
  });
  const [ttsVoices, setTtsVoices] = useState<MlKitTtsVoiceInfo[]>(
    isAndroid ? [] : PREVIEW_FALLBACK_TTS_VOICES
  );
  const [loadingTtsVoices, setLoadingTtsVoices] = useState(false);

  const ttsRate = typeof cfg.preferredTtsRate === 'number' ? cfg.preferredTtsRate : 1.0;
  const ttsPitch = typeof cfg.preferredTtsPitch === 'number' ? cfg.preferredTtsPitch : 1.0;

  const refreshTtsVoices = async (localeTag?: string) => {
    const loc = localeTag || cfg.preferredSpeechLocale || 'ko-KR';
    if (!isAndroid) {
      setTtsVoices(PREVIEW_FALLBACK_TTS_VOICES);
      return;
    }
    setLoadingTtsVoices(true);
    try {
      const list = await listMlKitTtsVoices(loc);
      if (mountedRef.current) {
        setTtsVoices(list);
      }
    } catch {
      // Non-fatal: keep existing voice list
    } finally {
      if (mountedRef.current) setLoadingTtsVoices(false);
    }
  };

  useEffect(() => {
    void refreshTtsVoices(cfg.preferredSpeechLocale || 'ko-KR');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAndroid, cfg.preferredSpeechLocale]);

  const handlePreviewSelectedTtsVoice = async () => {
    const previewId = 'aicore-tts-card-preview';
    if (ttsState.speaking && ttsState.activeItemId === previewId) {
      await stopMlKitTts();
      return;
    }
    const sampleText = '안녕하세요. 선택한 온디바이스 음성 프로필 미리듣기입니다.';
    if (!isAndroid) {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(sampleText);
          u.lang = cfg.preferredSpeechLocale || 'ko-KR';
          u.rate = ttsRate;
          u.pitch = ttsPitch;
          window.speechSynthesis.speak(u);
          setNotice(
            `브라우저 미리듣기 실행 (음성: ${cfg.preferredTtsVoice || ttsVoices[0]?.voiceId || '기본'}, 속도 ${ttsRate.toFixed(1)}x, 피치 ${ttsPitch.toFixed(1)}x)`
          );
          return;
        } catch {
          // Fallback to notice
        }
      }
      setNotice('실기기 Android APK에서 선택한 ML Kit TTS 음성으로 재생됩니다.');
      return;
    }
    try {
      await speakWithMlKitTts({
        itemId: previewId,
        text: sampleText,
        settings,
        models,
        locale: cfg.preferredSpeechLocale || 'ko-KR',
        voiceName: cfg.preferredTtsVoice || ttsVoices[0]?.voiceId || undefined,
        speechRate: ttsRate,
        pitch: ttsPitch,
      });
    } catch (err) {
      setNotice(`TTS 미리듣기 오류: ${formatMlKitError(err)}`);
    }
  };

  const [embedA, setEmbedA] = useState('비 오는 밤 도서관에서 따뜻한 차를 마신다.');
  const [embedB, setEmbedB] = useState('빗소리가 들리는 조용한 서재의 홍차 한 잔.');
  const [embedResult, setEmbedResult] = useState<{
    score: number;
    dim: number;
    sig: string;
  } | null>(null);
  const [embedRunning, setEmbedRunning] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const unsubAi = subscribeAiCoreRuntimeInfo(setAiCoreInfo);
    const unsubCap = subscribeMlKitCapabilities(setCapSnap);
    const unsubDl = subscribeMlKitDownloadStates(setDownloadStates);
    const unsubTts = subscribeMlKitTtsState(setTtsState);
    if (isAndroid) {
      void refreshAiCoreStatus();
      void refreshMlKitCapabilities();
    }
    return () => {
      mountedRef.current = false;
      unsubAi();
      unsubCap();
      unsubDl();
      unsubTts();
      void stopMlKitStt();
      void stopMlKitSpeechTranslation();
    };
  }, [isAndroid]);

  const updateMlKit = (patch: Partial<MlKitGenAiSettings>) => {
    onUpdateSettings({
      mlKitGenAi: {
        ...cfg,
        ...patch,
      },
    });
  };

  const toggleFeature = (fid: MlKitGenAiFeatureId) => {
    const disabled = new Set(cfg.disabledFeatures || []);
    if (disabled.has(fid)) {
      disabled.delete(fid);
    } else {
      disabled.add(fid);
    }
    updateMlKit({ disabledFeatures: Array.from(disabled) });
  };

  const toggleAgentTool = (toolId: MlKitAgentToolId) => {
    const disabled = new Set(cfg.disabledAgentTools || []);
    if (disabled.has(toolId)) {
      disabled.delete(toolId);
    } else {
      disabled.add(toolId);
    }
    updateMlKit({ disabledAgentTools: Array.from(disabled) });
  };

  const anyActiveDownload = Object.values(downloadStates).some((s) => s?.status === 'downloading');

  const summaryCounts = useMemo(() => {
    const allIds: MlKitGenAiFeatureId[] = [
      'prompt',
      'agent',
      'speech_recognition',
      'speech_translation',
      'text_to_speech',
      'image_description',
      'summarization',
      'proofreading',
      'rewriting',
      'embedding',
    ];
    const disabled = new Set(cfg.disabledFeatures || []);
    const enabledCount = cfg.enabled === false ? 0 : allIds.filter((id) => !disabled.has(id)).length;
    const readyCount = allIds.filter(
      (id) => capSnap?.features?.[id]?.status === 'available'
    ).length;
    const loadedCount = allIds.filter((id) => capSnap?.features?.[id]?.loaded).length;
    return {
      total: allIds.length,
      enabledCount,
      readyCount,
      loadedCount,
    };
  }, [cfg.enabled, cfg.disabledFeatures, capSnap]);

  const handleScanAll = async () => {
    if (!isAndroid || checkingAll) return;
    setCheckingAll(true);
    try {
      await Promise.all([refreshAiCoreStatus(), refreshMlKitCapabilities(true)]);
      if (mountedRef.current) {
        setNotice('단말기 AICore 및 ML Kit 온디바이스 기능 상태를 갱신했습니다.');
      }
    } finally {
      if (mountedRef.current) setCheckingAll(false);
    }
  };

  const handleDownloadBase = async () => {
    if (!isAndroid || downloadingBase) return;
    setDownloadingBase(true);
    try {
      await KoraOnDevice.downloadAiCoreModel();
      await Promise.all([refreshAiCoreStatus(), refreshMlKitCapabilities(true)]);
      setNotice('Gemini Nano (Android AICore) 베이스 모델 준비가 완료되었습니다.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err || 'AICore 다운로드 실패'));
    } finally {
      if (mountedRef.current) setDownloadingBase(false);
    }
  };

  const handleDownloadFeature = async (fid: MlKitGenAiFeatureId) => {
    if (!isAndroid || anyActiveDownload) return;
    clearMlKitFeatureDownloadError(fid);
    try {
      await downloadMlKitFeature(fid);
      setNotice(`온디바이스 기능(${fid}) 모델 다운로드가 완료되었습니다.`);
    } catch (err) {
      setNotice(formatMlKitError(err));
    }
  };

  const handleReleaseAll = async () => {
    if (!isAndroid || releasingAll) return;
    setReleasingAll(true);
    try {
      const released = await releaseMlKitFeature('all');
      await refreshAiCoreStatus();
      setNotice(
        released.length > 0
          ? `활성 AI Core 세션을 해제했습니다 (${released.join(', ')}).`
          : '현재 메모리에 상주 중인 AI Core 세션이 없습니다.'
      );
    } finally {
      if (mountedRef.current) setReleasingAll(false);
    }
  };

  // Playground actions
  const runPlaygroundPrompt = async () => {
    if (!promptInput.trim() || promptRunning) return;
    const gate = await checkMlKitFeatureReadyOrExplain('prompt');
    if (!gate.ready) {
      setNotice(gate.message || 'Prompt 기능을 사용할 수 없습니다.');
      return;
    }
    setPromptRunning(true);
    setPromptOutput('');
    let handle: { remove: () => Promise<void> } | null = null;
    const reqId = `hub-prompt-${Date.now()}`;
    try {
      if (typeof KoraOnDevice.addListener === 'function') {
        handle = await KoraOnDevice.addListener('aiCoreChunk', (ev) => {
          if (ev.requestId === reqId && ev.delta) {
            setPromptOutput((prev) => prev + ev.delta);
          }
        });
      }
      const res = await KoraOnDevice.generateAiCoreStream({
        systemInstruction: 'Respond concisely and helpfully.',
        messages: [{ role: 'user', content: promptInput.trim() }],
        temperature: 0.4,
        maxOutputTokens: 512,
        requestId: reqId,
      });
      if (res.text) {
        setPromptOutput(res.text);
      }
    } catch (err) {
      setNotice(formatMlKitError(err));
    } finally {
      if (handle) {
        await handle.remove().catch(() => {});
      }
      setPromptRunning(false);
    }
  };

  const runPlaygroundText = async (mode: 'proofread' | 'rewrite' | 'summarize') => {
    if (!textInput.trim() || textBusy) return;
    const featureMap = {
      proofread: 'proofreading',
      rewrite: 'rewriting',
      summarize: 'summarization',
    } as const;
    const gate = await checkMlKitFeatureReadyOrExplain(featureMap[mode]);
    if (!gate.ready) {
      setNotice(gate.message || '해당 온디바이스 기능을 사용할 수 없습니다.');
      return;
    }
    setTextBusy(mode);
    try {
      if (mode === 'proofread') {
        const res = await proofreadWithMlKit({ text: textInput.trim(), settings, models });
        setTextOutput(res.text);
      } else if (mode === 'rewrite') {
        const res = await rewriteWithMlKit({
          text: textInput.trim(),
          tone: rewriteTone,
          settings,
          models,
        });
        setTextOutput(res.text);
      } else {
        const summary = await summarizeWithMlKit({
          text: textInput.trim(),
          settings,
          models,
          inputType: 'article',
          outputType: 'three_bullets',
        });
        setTextOutput(summary);
      }
    } catch (err) {
      setNotice(formatMlKitError(err));
    } finally {
      setTextBusy(null);
    }
  };

  const togglePlaygroundStt = async () => {
    if (sttActive) {
      await stopMlKitStt();
      setSttActive(false);
      return;
    }
    if (speechTranslateActive) {
      await stopMlKitSpeechTranslation();
      setSpeechTranslateActive(false);
    }
    const gate = await checkMlKitFeatureReadyOrExplain('speech_recognition');
    if (!gate.ready) {
      setNotice(gate.message || '음성 인식 기능을 사용할 수 없습니다.');
      return;
    }
    setSttActive(true);
    try {
      await startMlKitStt({
        settings,
        models,
        onPartial: (txt) => setAudioText(txt),
        onFinal: (txt) => setAudioText(txt),
        onCompleted: () => setSttActive(false),
        onError: (msg) => {
          setSttActive(false);
          setNotice(msg);
        },
      });
    } catch (err) {
      setSttActive(false);
      setNotice(formatMlKitError(err));
    }
  };

  const togglePlaygroundSpeechTranslate = async () => {
    if (speechTranslateActive) {
      await stopMlKitSpeechTranslation();
      setSpeechTranslateActive(false);
      return;
    }
    if (sttActive) {
      await stopMlKitStt();
      setSttActive(false);
    }
    const gate = await checkMlKitFeatureReadyOrExplain('speech_translation');
    if (!gate.ready) {
      setNotice(gate.message || '실시간 음성 번역 기능을 사용할 수 없습니다.');
      return;
    }
    setSpeechTranslateActive(true);
    try {
      const sourceLocale = cfg.preferredSpeechLocale || 'ko-KR';
      const targetLocale = sourceLocale.toLowerCase().startsWith('en') ? 'ko-KR' : 'en-US';
      await startMlKitSpeechTranslation({
        settings,
        models,
        sourceLocale,
        targetLocale,
        onText: (translated) => setAudioText(translated),
        onCompleted: () => setSpeechTranslateActive(false),
        onError: (msg) => {
          setSpeechTranslateActive(false);
          setNotice(msg);
        },
      });
    } catch (err) {
      setSpeechTranslateActive(false);
      setNotice(formatMlKitError(err));
    }
  };

  const togglePlaygroundTts = async () => {
    const itemId = 'aicore-hub-tts-test';
    if (ttsState.speaking && ttsState.activeItemId === itemId) {
      await stopMlKitTts();
      return;
    }
    const gate = await checkMlKitFeatureReadyOrExplain('text_to_speech');
    if (!gate.ready) {
      setNotice(gate.message || 'TTS 기능을 사용할 수 없습니다.');
      return;
    }
    try {
      await speakWithMlKitTts({
        itemId,
        text: audioText.trim() || '안녕하세요. 온디바이스 음성 합성 테스트입니다.',
        settings,
        models,
      });
    } catch (err) {
      setNotice(formatMlKitError(err));
    }
  };

  const runPlaygroundEmbedding = async () => {
    if (!embedA.trim() || !embedB.trim() || embedRunning) return;
    const gate = await checkMlKitFeatureReadyOrExplain('embedding');
    if (!gate.ready) {
      setNotice(gate.message || '임베딩 기능을 사용할 수 없습니다.');
      return;
    }
    setEmbedRunning(true);
    try {
      const [a, b] = await Promise.all([
        embedWithMlKit({
          text: embedA.trim(),
          taskType: 'semantic_similarity',
          settings,
          models,
          isBackground: false,
        }),
        embedWithMlKit({
          text: embedB.trim(),
          taskType: 'semantic_similarity',
          settings,
          models,
          isBackground: false,
        }),
      ]);
      setEmbedResult({
        score: cosineSimilarity(a.vector, b.vector),
        dim: a.dimension,
        sig: a.modelSignature || b.modelSignature || 'on-device',
      });
    } catch (err) {
      setNotice(formatMlKitError(err));
    } finally {
      setEmbedRunning(false);
    }
  };

  const sysBadge = getSystemStatusBadge(aiCoreInfo?.status, isAndroid);
  const baseModelDisplay =
    capSnap?.baseModelName || aiCoreInfo?.baseModelName || capSnap?.modelName || 'Gemini Nano';
  const tokenLimitDisplay = capSnap?.tokenLimit || aiCoreInfo?.tokenLimit || null;

  const curatedFileSet = useMemo(
    () => new Set(CURATED_ONDEVICE_PACKAGES.map((p) => p.fileName.toLowerCase())),
    []
  );

  const installedAiCoreModels = useMemo(() => {
    const items: Array<{
      id: string;
      name: string;
      meta: string;
      badge: string;
    }> = [];
    const seen = new Set<string>();

    for (const m of models) {
      if (!m.fileName) continue;
      const lowerName = m.fileName.toLowerCase();
      const isAiCoreFormat =
        m.format === 'LITERT' ||
        /\.(litertlm|task|tflite|onnx)$/i.test(lowerName) ||
        curatedFileSet.has(lowerName);
      if (!isAiCoreFormat) continue;
      if (seen.has(lowerName)) continue;
      seen.add(lowerName);
      const sizeText =
        m.sizeMB >= 1024
          ? `${(m.sizeMB / 1024).toFixed(2)} GB`
          : `${Math.max(1, Math.round(m.sizeMB))} MB`;
      const extLabel = lowerName.endsWith('.tflite')
        ? 'TFLite'
        : lowerName.endsWith('.onnx')
          ? 'ONNX'
          : 'LiteRT';
      items.push({
        id: m.id,
        name: m.name || m.fileName,
        meta: `${extLabel} · ${sizeText}`,
        badge: '설치됨',
      });
    }

    const customEntries = Object.entries(cfg.customFeatureModels || {});
    for (const [featureId, slot] of customEntries) {
      if (!slot?.name) continue;
      const key = slot.name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const sizeText =
        slot.sizeBytes && slot.sizeBytes > 0
          ? slot.sizeBytes >= 1024 * 1024 * 1024
            ? `${(slot.sizeBytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
            : `${Math.max(1, Math.round(slot.sizeBytes / (1024 * 1024)))} MB`
          : slot.format || '로컬';
      items.push({
        id: `slot-${featureId}`,
        name: slot.name,
        meta: sizeText,
        badge: '슬롯 연결',
      });
    }

    return items;
  }, [models, curatedFileSet, cfg.customFeatureModels]);

  const recommendedUninstalledPackages = useMemo(() => {
    const installedNames = new Set(
      models.map((m) => (m.fileName || '').toLowerCase()).filter(Boolean)
    );
    return CURATED_ONDEVICE_PACKAGES.filter(
      (pkg) => !installedNames.has(pkg.fileName.toLowerCase())
    ).slice(0, 2);
  }, [models]);

  return (
    <div
      data-testid="aicore-hub-view"
      className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain"
    >
      <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-4 pb-12 space-y-5">
        {/* Hero Overview Card */}
        <section className="kora-surface kora-liquid-t1 rounded-[22px] p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div
                className="w-11 h-11 rounded-[14px] flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'color-mix(in srgb, #0284C7 13%, transparent)',
                  border: '1px solid color-mix(in srgb, #0284C7 24%, transparent)',
                  color: '#0284C7',
                }}
              >
                <Cpu className="w-5 h-5" strokeWidth={1.75} />
              </div>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h2 className="text-[17px] font-semibold tracking-tight text-[var(--kora-text)]">
                    AI Core 온디바이스 허브
                  </h2>
                  <span
                    className={`px-2 py-0.5 rounded-lg text-[11px] font-medium ${sysBadge.cls}`}
                  >
                    {sysBadge.label}
                  </span>
                </div>
                <p className="text-xs text-[var(--kora-text-secondary)] leading-relaxed">
                  Android AICore · ML Kit GenAI 10종 기능과 에이전트 도구를 단일 설정으로 관리하고 즉시 테스트합니다.
                </p>
              </div>
            </div>

            <div className="inline-flex items-center gap-2 min-h-[36px] shrink-0 whitespace-nowrap">
              <TactileSwitch
                size="sm"
                checked={cfg.enabled !== false}
                onChange={(next) => updateMlKit({ enabled: next })}
                ariaLabel="AI Core 사용 전환"
              />
              <span className="text-xs font-medium leading-none text-[var(--kora-text-secondary)]">
                {cfg.enabled !== false ? '켜짐' : '꺼짐'}
              </span>
            </div>
          </div>

          {/* Model Specs & Summary Metrics */}
          <div className="grid grid-cols-3 gap-2">
            <div className="kora-glass-tile rounded-[14px] px-3 py-2.5 min-w-0">
              <p className="text-[11px] font-medium text-[var(--kora-text-muted)]">
                베이스 모델
              </p>
              <p className="text-xs font-semibold text-[var(--kora-text)] truncate mt-0.5">
                {baseModelDisplay}
              </p>
            </div>
            <div className="kora-glass-tile rounded-[14px] px-3 py-2.5 min-w-0">
              <p className="text-[11px] font-medium text-[var(--kora-text-muted)]">
                토큰 한도
              </p>
              <p className="text-xs font-semibold text-[var(--kora-text)] font-mono tabular-nums truncate mt-0.5">
                {tokenLimitDisplay ? tokenLimitDisplay.toLocaleString() : '시스템 자동'}
              </p>
            </div>
            <div className="kora-glass-tile rounded-[14px] px-3 py-2.5 min-w-0">
              <p className="text-[11px] font-medium text-[var(--kora-text-muted)]">
                활성 · 준비
              </p>
              <p className="text-xs font-semibold text-[var(--kora-text)] font-mono tabular-nums truncate mt-0.5">
                {summaryCounts.enabledCount}/{summaryCounts.total} · {summaryCounts.readyCount}개
              </p>
            </div>
          </div>

          {/* Capability Tags */}
          {isAndroid && capSnap?.checked && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium ${
                  capSnap.supportsSystemPrompt
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : 'bg-zinc-500/10 text-zinc-500 dark:text-zinc-400'
                }`}
              >
                SystemPrompt {capSnap.supportsSystemPrompt ? '지원' : '폴백'}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium ${
                  capSnap.supportsFunctionCalling
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : 'bg-zinc-500/10 text-zinc-500 dark:text-zinc-400'
                }`}
              >
                FunctionCalling {capSnap.supportsFunctionCalling ? '네이티브' : '프롬프트 브릿지'}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium ${
                  capSnap.supportsStructuredOutput
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : 'bg-zinc-500/10 text-zinc-500 dark:text-zinc-400'
                }`}
              >
                StructuredOutput {capSnap.supportsStructuredOutput ? '지원' : 'JSON 모드'}
              </span>
            </div>
          )}

          {/* Action Bar */}
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {isAndroid && (
              <button
                type="button"
                onClick={() => void handleScanAll()}
                disabled={checkingAll}
                className="kora-btn-glass kora-press min-h-[38px] px-3 rounded-xl text-xs font-semibold leading-none whitespace-nowrap shrink-0 text-slate-700 dark:text-[#E3E3E3] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${checkingAll ? 'animate-spin' : ''}`} />
                <span>상태 스캔</span>
              </button>
            )}

            {isAndroid && aiCoreInfo?.status === 'downloadable' && (
              <button
                type="button"
                onClick={() => void handleDownloadBase()}
                disabled={downloadingBase}
                className="kora-btn-primary kora-press min-h-[38px] px-3.5 rounded-xl text-xs font-semibold leading-none whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {downloadingBase ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Download className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>Gemini Nano 다운로드</span>
              </button>
            )}

            {settings.activeLlmRuntime === 'aicore' ? (
              <span className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 rounded-xl text-xs font-semibold leading-none whitespace-nowrap shrink-0 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>메인 채팅 모델로 사용 중</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onUpdateSettings({ activeLlmRuntime: 'aicore' });
                  setNotice('메인 대화 엔진을 Android AICore (Gemini Nano)로 전환했습니다.');
                }}
                disabled={isAndroid && aiCoreInfo?.status !== 'available'}
                className="kora-btn-tonal kora-press min-h-[38px] px-3.5 rounded-xl text-xs font-semibold leading-none whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                <HardDriveDownload className="w-3.5 h-3.5 shrink-0" />
                <span>메인 모델로 선택</span>
              </button>
            )}

            {isAndroid && (
              <button
                type="button"
                onClick={() => void handleReleaseAll()}
                disabled={releasingAll}
                className="kora-btn-glass kora-press min-h-[38px] px-3 rounded-xl text-xs font-semibold leading-none whitespace-nowrap shrink-0 text-rose-600 dark:text-rose-300 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>세션 해제</span>
              </button>
            )}

            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="kora-btn-glass kora-press min-h-[38px] px-3 rounded-xl text-xs font-medium leading-none whitespace-nowrap shrink-0 text-slate-600 dark:text-[#C4C7C5] inline-flex items-center justify-center gap-1.5"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>전체 설정</span>
              </button>
            )}
          </div>
        </section>

        {notice && (
          <div className="rounded-2xl border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-800 dark:text-sky-200 flex items-center justify-between gap-3">
            <span className="leading-relaxed min-w-0 flex-1">{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:hover:text-white shrink-0"
            >
              닫기
            </button>
          </div>
        )}

        {/* Feature Groups */}
        {FEATURE_GROUPS.map((group) => (
          <section key={group.id} className="kora-surface-card rounded-[22px] p-4 sm:p-5 space-y-3">
            <div className="space-y-0.5">
              <h3 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-[#E3E3E3]">
                {group.title}
              </h3>
              <p className="text-[11.5px] text-slate-500 dark:text-[#9AA0A6]">
                {group.subtitle}
              </p>
            </div>

            <div className="space-y-2">
              {group.items.map((item) => {
                const cap = capSnap?.features?.[item.id];
                const dlState = downloadStates[item.id];
                const customModel = cfg.customFeatureModels?.[item.id];
                const badge = getFeatureBadge(
                  cap?.status,
                  isAndroid,
                  dlState,
                  cap?.engineMode,
                  Boolean(customModel)
                );
                const enabledItem = !(cfg.disabledFeatures || []).includes(item.id);
                const isDlThis = dlState?.status === 'downloading';
                const canDownloadOrRetry =
                  isAndroid &&
                  (cap?.status === 'downloadable' ||
                    cap?.status === 'downloading' ||
                    dlState?.status === 'error');
                const detailReason =
                  dlState?.status === 'error' && dlState.errorMessage
                    ? dlState.errorMessage
                    : cap?.errorCode && cap?.reason && !cap.reason.includes(cap.errorCode)
                      ? `[${cap.errorCode}] ${cap.reason}`
                      : cap?.reason;

                return (
                  <div
                    key={item.id}
                    data-testid={`aicore-feature-card-${item.id}`}
                    className="kora-glass-tile rounded-[14px] px-3.5 py-3 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[13px] font-semibold leading-snug text-slate-900 dark:text-[#E3E3E3]">
                            {item.title}
                          </span>
                          <span
                            className={`inline-flex items-center text-[10px] font-semibold leading-none px-2 py-1 rounded-full whitespace-nowrap shrink-0 ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                          {cap?.loaded && (
                            <span className="inline-flex items-center text-[10px] font-medium leading-none px-2 py-1 rounded-full whitespace-nowrap shrink-0 bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
                              메모리 로드됨
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-[#9AA0A6] leading-snug">
                          배치: {item.usage}
                        </p>
                        {customModel && (
                          <div className="flex items-center gap-1.5 pt-0.5 min-w-0">
                            <span className="inline-flex items-center gap-1.5 max-w-full px-2.5 py-1 rounded-lg text-[10.5px] font-mono font-medium bg-teal-500/12 text-teal-700 dark:text-teal-300 border border-teal-500/20 truncate">
                              <FolderOpen className="w-3 h-3 shrink-0" />
                              <span className="truncate">로컬: {customModel.name}</span>
                            </span>
                          </div>
                        )}
                        {detailReason && (
                          <p
                            className={`text-[11px] leading-snug ${
                              dlState?.status === 'error'
                                ? 'text-rose-600 dark:text-rose-300'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {detailReason}
                          </p>
                        )}
                      </div>

                      {cap?.status !== 'sdk_unavailable' && (
                        <label className="inline-flex items-center justify-center min-h-[30px] cursor-pointer px-1 shrink-0">
                          <input
                            type="checkbox"
                            checked={cfg.enabled !== false && enabledItem}
                            disabled={cfg.enabled === false}
                            onChange={() => toggleFeature(item.id)}
                            aria-label={`${item.title} 사용 전환`}
                            className="w-4 h-4 accent-[#0284C7] rounded cursor-pointer"
                          />
                        </label>
                      )}
                    </div>

                    {/* Aligned Component Action Row: Download/Retry + Local Model Registration */}
                    <div className="flex flex-wrap items-center gap-2">
                      {isDlThis ? (
                        <button
                          type="button"
                          onClick={() => void cancelMlKitFeatureDownload(item.id)}
                          className="inline-flex items-center justify-center gap-1.5 min-h-[34px] px-3 rounded-xl text-[11px] font-semibold leading-none whitespace-nowrap shrink-0 bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-300"
                        >
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          <span>
                            {dlState?.percent !== null && dlState?.percent !== undefined
                              ? `${dlState.percent}% · 취소`
                              : '취소'}
                          </span>
                        </button>
                      ) : (
                        canDownloadOrRetry && (
                          <button
                            type="button"
                            onClick={() => void handleDownloadFeature(item.id)}
                            disabled={anyActiveDownload}
                            className="inline-flex items-center justify-center gap-1.5 min-h-[34px] px-3 rounded-xl text-[11px] font-semibold leading-none whitespace-nowrap shrink-0 bg-[#0284C7] hover:bg-[#0369A1] text-white disabled:opacity-45"
                          >
                            <Download className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              {dlState?.status === 'error'
                                ? '재시도'
                                : cap?.status === 'downloading'
                                  ? '재확인'
                                  : '다운로드'}
                            </span>
                          </button>
                        )
                      )}

                      <button
                        type="button"
                        data-testid={`aicore-register-model-${item.id}`}
                        onClick={() => setSlotModalTarget({ id: item.id, label: item.title })}
                        className="kora-btn-glass kora-press inline-flex items-center justify-center gap-1.5 min-h-[34px] px-3 rounded-xl text-[11px] font-semibold leading-none whitespace-nowrap shrink-0 text-slate-700 dark:text-slate-200"
                      >
                        <FolderOpen className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                        <span>{customModel ? '모델 교체' : '모델 등록'}</span>
                      </button>

                      {customModel && (
                        <button
                          type="button"
                          onClick={() => {
                            const nextMap = { ...(cfg.customFeatureModels || {}) };
                            delete nextMap[item.id];
                            updateMlKit({ customFeatureModels: nextMap });
                            if (isAndroid && typeof KoraOnDevice.setMlKitFeatureModelSlot === 'function') {
                              void KoraOnDevice.setMlKitFeatureModelSlot({ feature: item.id, path: '' }).catch(() => {});
                            }
                            setNotice(`[${item.title}] 슬롯의 로컬 모델 연결을 해제했습니다.`);
                          }}
                          className="inline-flex items-center justify-center gap-1 min-h-[34px] px-2.5 rounded-xl text-[11px] font-semibold leading-none whitespace-nowrap shrink-0 bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300"
                        >
                          <X className="w-3.5 h-3.5 shrink-0" />
                          <span>연결 해제</span>
                        </button>
                      )}
                    </div>

                    {/* Text to Speech Voice Profile, Rate/Pitch, Preview Controls */}
                    {item.id === 'text_to_speech' && (
                      <div className="pt-2.5 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-700 dark:text-slate-200 min-w-0 truncate">
                            <Volume2 className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                            <span className="truncate">TTS 음성 프로필 · 속도/피치 ({ttsVoices.length}개)</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => void refreshTtsVoices(cfg.preferredSpeechLocale || 'ko-KR')}
                            disabled={loadingTtsVoices}
                            className="min-h-[30px] px-2 rounded-lg text-[11px] font-medium leading-none whitespace-nowrap shrink-0 text-sky-600 dark:text-sky-400 inline-flex items-center gap-1 hover:bg-sky-500/10 disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3 h-3 shrink-0 ${loadingTtsVoices ? 'animate-spin' : ''}`} />
                            <span>새로고침</span>
                          </button>
                        </div>

                        <div className="space-y-1">
                          <label
                            htmlFor="aicore-tts-voice-select"
                            className="block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                          >
                            음성 프로필 선택
                          </label>
                          <select
                            id="aicore-tts-voice-select"
                            value={cfg.preferredTtsVoice || ttsVoices[0]?.voiceId || ''}
                            onChange={(e) => updateMlKit({ preferredTtsVoice: e.target.value })}
                            className="kora-input w-full h-9 px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
                          >
                            {ttsVoices.length === 0 ? (
                              <option value="">기본 기기 음성 (자동 선택)</option>
                            ) : (
                              ttsVoices.map((v) => (
                                <option key={v.voiceId} value={v.voiceId}>
                                  {v.displayName} · {v.locale} · {v.quality}
                                </option>
                              ))
                            )}
                          </select>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <label className="space-y-1 block">
                            <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 dark:text-slate-300">
                              <span>말하기 속도</span>
                              <span className="font-mono tabular-nums text-sky-600 dark:text-sky-300">
                                {ttsRate.toFixed(1)}x
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0.5}
                              max={2.0}
                              step={0.1}
                              value={ttsRate}
                              onChange={(e) =>
                                updateMlKit({ preferredTtsRate: parseFloat(e.target.value) })
                              }
                              aria-label="말하기 속도"
                              className="w-full accent-[#0284C7] cursor-pointer"
                            />
                          </label>

                          <label className="space-y-1 block">
                            <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 dark:text-slate-300">
                              <span>음높이</span>
                              <span className="font-mono tabular-nums text-sky-600 dark:text-sky-300">
                                {ttsPitch.toFixed(1)}x
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0.5}
                              max={2.0}
                              step={0.1}
                              value={ttsPitch}
                              onChange={(e) =>
                                updateMlKit({ preferredTtsPitch: parseFloat(e.target.value) })
                              }
                              aria-label="음높이"
                              className="w-full accent-[#0284C7] cursor-pointer"
                            />
                          </label>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => updateMlKit({ preferredTtsRate: 1.0, preferredTtsPitch: 1.0 })}
                            className="kora-btn-glass min-h-[34px] px-3 rounded-xl text-[11px] font-medium leading-none whitespace-nowrap shrink-0 text-slate-600 dark:text-slate-300 inline-flex items-center justify-center"
                          >
                            속도/피치 초기화
                          </button>
                          <button
                            type="button"
                            onClick={() => void handlePreviewSelectedTtsVoice()}
                            className="kora-btn-primary kora-press min-h-[34px] px-3.5 rounded-xl text-xs font-semibold leading-none whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5"
                          >
                            {ttsState.speaking && ttsState.activeItemId === 'aicore-tts-card-preview' ? (
                              <Square className="w-3.5 h-3.5 fill-current shrink-0" />
                            ) : (
                              <Play className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>
                              {ttsState.speaking && ttsState.activeItemId === 'aicore-tts-card-preview'
                                ? '미리듣기 중지'
                                : '음성 미리듣기'}
                            </span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* AgentRunner Connected Tools Individual Toggles */}
                    {item.id === 'agent' && (
                      <div className="pt-2 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-700 dark:text-slate-200">
                            <Wrench className="w-3.5 h-3.5 text-sky-500" />
                            연결된 Agent 도구 개별 설정
                          </span>
                          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={cfg.enableAgentToolsInChat !== false}
                              disabled={cfg.enabled === false || !enabledItem}
                              onChange={(e) =>
                                updateMlKit({ enableAgentToolsInChat: e.target.checked })
                              }
                              className="w-3.5 h-3.5 accent-[#0284C7] rounded"
                            />
                            <span>채팅 자동 도구 호출</span>
                          </label>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          {MLKIT_AGENT_TOOLS.map((tool) => {
                            const toolOn = !(cfg.disabledAgentTools || []).includes(tool.id);
                            const parentOn =
                              cfg.enabled !== false &&
                              enabledItem &&
                              cfg.enableAgentToolsInChat !== false;
                            return (
                              <label
                                key={tool.id}
                                className={`rounded-xl border border-black/[0.05] dark:border-white/[0.06] bg-white/50 dark:bg-white/[0.03] px-2.5 py-2 flex items-start justify-between gap-2 cursor-pointer ${
                                  !parentOn ? 'opacity-55' : ''
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="text-[11.5px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                                    {tool.label}
                                  </div>
                                  <div className="text-[10.5px] text-slate-500 dark:text-[#9AA0A6] leading-snug mt-0.5">
                                    {tool.description}
                                  </div>
                                  <span className="inline-block mt-1 text-[9.5px] font-medium px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-700 dark:text-sky-300">
                                    {tool.surface}
                                  </span>
                                </div>
                                <input
                                  type="checkbox"
                                  checked={parentOn && toolOn}
                                  disabled={!parentOn}
                                  onChange={() => toggleAgentTool(tool.id)}
                                  className="w-3.5 h-3.5 accent-[#0284C7] rounded mt-0.5 shrink-0"
                                />
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {group.id === 'audio' && (
              <div className="pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] dark:border-white/[0.08]">
                <span className="text-xs font-medium text-slate-600 dark:text-[#C4C7C5]">
                  음성 인식 · 합성 기본 언어
                </span>
                <select
                  value={cfg.preferredSpeechLocale || 'ko-KR'}
                  onChange={(e) => updateMlKit({ preferredSpeechLocale: e.target.value })}
                  className="kora-input h-9 px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
                >
                  {LOCALE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {group.id === 'vision_text' && (
              <div className="pt-2 flex flex-wrap items-center gap-4 border-t border-black/[0.06] dark:border-white/[0.08] text-xs text-slate-700 dark:text-slate-300">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfg.enableSemanticGallerySearch !== false}
                    onChange={(e) =>
                      updateMlKit({ enableSemanticGallerySearch: e.target.checked })
                    }
                    className="w-3.5 h-3.5 accent-[#0284C7] rounded"
                  />
                  <span>통합 갤러리 시맨틱 검색</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfg.enableSemanticRagRerank !== false}
                    onChange={(e) =>
                      updateMlKit({ enableSemanticRagRerank: e.target.checked })
                    }
                    className="w-3.5 h-3.5 accent-[#0284C7] rounded"
                  />
                  <span>통합 RAG 임베딩 리랭킹</span>
                </label>
              </div>
            )}
          </section>
        ))}

        {/* Slim AI Core Local Models & Compact Recommendations */}
        <section className="kora-surface-card rounded-[22px] p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <h3 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-[#E3E3E3] flex items-center gap-1.5">
                <HardDriveDownload className="w-4 h-4 text-sky-500 shrink-0" />
                <span className="truncate">AI Core 온디바이스 모델</span>
              </h3>
              <p className="text-[11.5px] text-slate-500 dark:text-[#9AA0A6] truncate">
                설치된 보조 모델과 필수 추천 모델만 간단히 관리합니다.
              </p>
            </div>
            {onOpenModelHub && (
              <button
                type="button"
                onClick={() => onOpenModelHub({ tab: 'huggingface', hfFilter: 'litert' })}
                className="kora-btn-glass kora-press min-h-[36px] px-3 rounded-xl text-xs font-semibold leading-none whitespace-nowrap shrink-0 text-slate-700 dark:text-slate-200 inline-flex items-center justify-center"
              >
                모델 허브
              </button>
            )}
          </div>

          {installedAiCoreModels.length > 0 ? (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-[#9AA0A6]">
                보유 중인 모델 ({installedAiCoreModels.length})
              </p>
              <div className="space-y-1.5">
                {installedAiCoreModels.map((item) => (
                  <div
                    key={item.id}
                    className="kora-glass-tile rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-900 dark:text-[#E3E3E3] truncate">
                        {item.name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-[#9AA0A6] tabular-nums truncate mt-0.5">
                        {item.meta}
                      </p>
                    </div>
                    <span className="inline-flex items-center px-2 py-1 rounded-full text-[10.5px] font-semibold leading-none whitespace-nowrap shrink-0 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                      {item.badge}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="kora-glass-tile rounded-2xl px-3.5 py-3 text-xs text-slate-500 dark:text-[#9AA0A6]">
              설치된 AI Core 보조 모델이 없습니다.
            </div>
          )}

          {recommendedUninstalledPackages.length > 0 && (
            <div className="space-y-2 pt-1 border-t border-black/[0.06] dark:border-white/[0.08]">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-[#9AA0A6]">
                추천 모델
              </p>
              <div className="space-y-2">
                {recommendedUninstalledPackages.map((pkg) => {
                  const isDownloadingThis =
                    hubDlSnap.activeItem?.id === pkg.id &&
                    Boolean(hubDlSnap.nativeStatus?.active || hubDlSnap.activeItem);
                  const isQueuedThis = hubDlSnap.queue.some((q) => q.id === pkg.id);
                  const percent = isDownloadingThis ? (hubDlSnap.nativeStatus?.percent ?? 0) : null;
                  return (
                    <div
                      key={pkg.id}
                      className="kora-glass-tile rounded-2xl px-3.5 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-semibold text-slate-900 dark:text-[#E3E3E3] truncate">
                            {pkg.name}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-sky-600 dark:text-sky-400 shrink-0">
                            {pkg.sizeLabel}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-[#9AA0A6] truncate">
                          {pkg.subtitle}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isDownloadingThis || isQueuedThis}
                        onClick={() => void enqueueOrStartHubDownload(pkg)}
                        className="kora-btn-primary kora-press min-h-[38px] px-3.5 rounded-xl text-xs font-semibold leading-none whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                      >
                        {isDownloadingThis ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            <span className="tabular-nums">{percent}%</span>
                          </>
                        ) : isQueuedThis ? (
                          <span>대기 중</span>
                        ) : (
                          <>
                            <Download className="w-3.5 h-3.5 shrink-0" />
                            <span>받기</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Interactive Playground */}
        <section className="kora-surface-card rounded-[22px] p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-[#E3E3E3] flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-sky-500" />
                <span>온디바이스 빠른 테스트</span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-[#9AA0A6] mt-0.5">
                설치된 AI Core 기능을 채팅창 밖에서 바로 점검해 보세요.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'prompt', label: 'Prompt', icon: Bot },
                { id: 'text', label: '교정 · 변환 · 요약', icon: Wand2 },
                { id: 'audio', label: '음성', icon: Volume2 },
                { id: 'embedding', label: '임베딩 유사도', icon: Languages },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = playgroundTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPlaygroundTab(tab.id)}
                  className={`kora-press min-h-[36px] px-3 rounded-xl text-xs font-semibold leading-none whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 transition ${
                    active
                      ? 'kora-btn-primary'
                      : 'kora-btn-glass text-slate-700 dark:text-[#C4C7C5]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {playgroundTab === 'prompt' && (
            <div className="space-y-2.5">
              <textarea
                rows={3}
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                placeholder="Gemini Nano에 보낼 짧은 프롬프트를 입력하세요..."
                className="kora-input w-full rounded-2xl p-3 text-xs sm:text-sm text-slate-900 dark:text-[#E3E3E3]"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500 dark:text-[#9AA0A6]">
                  {isAndroid ? 'Android AICore Prompt API 직접 실행' : 'Android 실기기 APK에서 실행 가능'}
                </span>
                <button
                  type="button"
                  onClick={() => void runPlaygroundPrompt()}
                  disabled={promptRunning || !promptInput.trim()}
                  className="kora-btn-primary kora-press min-h-[38px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45"
                >
                  {promptRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  <span>실행</span>
                </button>
              </div>
              {promptOutput && (
                <div className="kora-glass-tile rounded-2xl p-3 text-xs text-slate-800 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                  {promptOutput}
                </div>
              )}
            </div>
          )}

          {playgroundTab === 'text' && (
            <div className="space-y-2.5">
              <textarea
                rows={3}
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder="교정 · 다시 작성 · 요약할 문장을 입력하세요..."
                className="kora-input w-full rounded-2xl p-3 text-xs sm:text-sm text-slate-900 dark:text-[#E3E3E3]"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void runPlaygroundText('proofread')}
                  disabled={textBusy !== null || !textInput.trim()}
                  className="kora-btn-glass kora-press min-h-[36px] px-3 rounded-xl text-xs font-semibold text-slate-800 dark:text-[#E3E3E3] inline-flex items-center gap-1.5 disabled:opacity-45"
                >
                  {textBusy === 'proofread' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>맞춤법 교정</span>
                </button>

                <select
                  value={rewriteTone}
                  onChange={(e) => setRewriteTone(e.target.value as MlKitRewriteTone)}
                  className="kora-input h-9 px-2.5 rounded-xl text-xs font-medium text-slate-800 dark:text-[#E3E3E3]"
                >
                  {REWRITE_TONES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => void runPlaygroundText('rewrite')}
                  disabled={textBusy !== null || !textInput.trim()}
                  className="kora-btn-glass kora-press min-h-[36px] px-3 rounded-xl text-xs font-semibold text-slate-800 dark:text-[#E3E3E3] inline-flex items-center gap-1.5 disabled:opacity-45"
                >
                  {textBusy === 'rewrite' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>다시 작성</span>
                </button>

                <button
                  type="button"
                  onClick={() => void runPlaygroundText('summarize')}
                  disabled={textBusy !== null || !textInput.trim()}
                  className="kora-btn-glass kora-press min-h-[36px] px-3 rounded-xl text-xs font-semibold text-slate-800 dark:text-[#E3E3E3] inline-flex items-center gap-1.5 disabled:opacity-45"
                >
                  {textBusy === 'summarize' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileText className="w-3.5 h-3.5" />
                  )}
                  <span>요약</span>
                </button>
              </div>
              {textOutput && (
                <div className="kora-glass-tile rounded-2xl p-3 text-xs text-slate-800 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                  {textOutput}
                </div>
              )}
            </div>
          )}

          {playgroundTab === 'audio' && (
            <div className="space-y-2.5">
              <textarea
                rows={3}
                value={audioText}
                onChange={(e) => setAudioText(e.target.value)}
                placeholder="음성 인식 결과 또는 TTS로 읽을 문장을 입력하세요..."
                className="kora-input w-full rounded-2xl p-3 text-xs sm:text-sm text-slate-900 dark:text-[#E3E3E3]"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void togglePlaygroundStt()}
                  className={`kora-press min-h-[38px] px-3.5 rounded-xl text-xs font-semibold leading-none whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 ${
                    sttActive
                      ? 'bg-rose-500/20 text-rose-600 dark:text-rose-300 border border-rose-500/35'
                      : 'kora-btn-glass text-slate-800 dark:text-[#E3E3E3]'
                  }`}
                >
                  {sttActive ? <MicOff className="w-3.5 h-3.5 shrink-0" /> : <Mic className="w-3.5 h-3.5 shrink-0" />}
                  <span>{sttActive ? '음성 입력 중지' : 'STT 테스트'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void togglePlaygroundSpeechTranslate()}
                  className={`kora-press min-h-[38px] px-3.5 rounded-xl text-xs font-semibold leading-none whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 ${
                    speechTranslateActive
                      ? 'bg-sky-500/20 text-sky-600 dark:text-sky-300 border border-sky-500/35'
                      : 'kora-btn-glass text-slate-800 dark:text-[#E3E3E3]'
                  }`}
                >
                  <Languages className="w-3.5 h-3.5 shrink-0" />
                  <span>{speechTranslateActive ? '음성 번역 중지' : '음성 번역 테스트'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void togglePlaygroundTts()}
                  className="kora-btn-primary kora-press min-h-[38px] px-3.5 rounded-xl text-xs font-semibold leading-none whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5"
                >
                  {ttsState.speaking && ttsState.activeItemId === 'aicore-hub-tts-test' ? (
                    <Square className="w-3.5 h-3.5 fill-current shrink-0" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>
                    {ttsState.speaking && ttsState.activeItemId === 'aicore-hub-tts-test'
                      ? 'TTS 중지'
                      : 'TTS 테스트'}
                  </span>
                </button>
              </div>
            </div>
          )}

          {playgroundTab === 'embedding' && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <textarea
                  rows={2}
                  value={embedA}
                  onChange={(e) => setEmbedA(e.target.value)}
                  placeholder="비교 문장 A"
                  className="kora-input w-full rounded-2xl p-2.5 text-xs text-slate-900 dark:text-[#E3E3E3]"
                />
                <textarea
                  rows={2}
                  value={embedB}
                  onChange={(e) => setEmbedB(e.target.value)}
                  placeholder="비교 문장 B"
                  className="kora-input w-full rounded-2xl p-2.5 text-xs text-slate-900 dark:text-[#E3E3E3]"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500 dark:text-[#9AA0A6]">
                  코사인 유사도 (0.00 ~ 1.00) 측정
                </span>
                <button
                  type="button"
                  onClick={() => void runPlaygroundEmbedding()}
                  disabled={embedRunning || !embedA.trim() || !embedB.trim()}
                  className="kora-btn-primary kora-press min-h-[38px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45"
                >
                  {embedRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ImageIcon className="w-3.5 h-3.5" />
                  )}
                  <span>유사도 계산</span>
                </button>
              </div>
              {embedResult && (
                <div className="kora-glass-tile rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-900 dark:text-[#E3E3E3] tabular-nums">
                    유사도: {(embedResult.score * 100).toFixed(1)}% ({embedResult.score.toFixed(4)})
                  </span>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-[#9AA0A6]">
                    {embedResult.dim}d · {embedResult.sig}
                  </span>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      <MlKitSlotModelPickerModal
        featureId={slotModalTarget?.id ?? null}
        featureLabel={slotModalTarget?.label ?? ''}
        currentModel={
          slotModalTarget ? cfg.customFeatureModels?.[slotModalTarget.id] ?? null : null
        }
        onRegister={(fid, model) =>
          updateMlKit({
            customFeatureModels: {
              ...(cfg.customFeatureModels || {}),
              [fid]: model,
            },
          })
        }
        onClear={(fid) => {
          const nextMap = { ...(cfg.customFeatureModels || {}) };
          delete nextMap[fid];
          updateMlKit({ customFeatureModels: nextMap });
        }}
        onClose={() => setSlotModalTarget(null)}
        onNotice={(msg) => setNotice(msg)}
      />
    </div>
  );
};
