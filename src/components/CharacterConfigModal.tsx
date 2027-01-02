import React, { useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Images,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  CharacterCard,
  ChatSession,
  EngineSettings,
  LorebookEntry,
  LorebookSettings,
  RegexScript,
  RisuModule,
} from '../types/studio';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { CollapsibleBlock } from './CollapsibleBlock';
import { CommaTokenInput } from './CommaTokenInput';
import { NumericInput } from './NumericInput';
import { UnifiedGalleryPickerModal } from './UnifiedGalleryPickerModal';
import { CharacterAvatar } from './CharacterAvatar';

interface CharacterConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  card: CharacterCard;
  onUpdateCharacter: (next: CharacterCard) => void;
  session: ChatSession;
  onUpdateSession: (patch: Partial<ChatSession>) => void;
  onSyncFirstGreetingToChat: () => void;
  onSummarizeMemory: () => Promise<void>;
  isSummarizing: boolean;
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  risuModules?: RisuModule[];
}

export const CharacterConfigModal: React.FC<CharacterConfigModalProps> = ({
  isOpen,
  onClose,
  card,
  onUpdateCharacter,
  session,
  onUpdateSession,
  onSyncFirstGreetingToChat,
  onSummarizeMemory,
  isSummarizing,
  settings,
  onUpdateSettings,
  risuModules = [],
}) => {
  useOverlayBackHandler(isOpen, onClose);

  const [blocks, setBlocks] = useState({
    chatSession: true,
    profile: false,
    greetings: false,
    prompts: false,
    display: false,
    lorebook: true,
    regex: false,
    cbsAndBg: false,
  });

  const [loreSearch, setLoreSearch] = useState('');
  const [expandedLoreIds, setExpandedLoreIds] = useState<Record<string, boolean>>({});
  const [expandedRegexIds, setExpandedRegexIds] = useState<Record<string, boolean>>({});
  const [newVarKey, setNewVarKey] = useState('');
  const [newVarVal, setNewVarVal] = useState('');
  const [galleryPickerOpen, setGalleryPickerOpen] = useState(false);
  const avatarFileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const handleAvatarFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUpdateCharacter({ ...card, avatar: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  const allOpen = Object.values(blocks).every(Boolean);
  const toggleAll = () => {
    const next = !allOpen;
    setBlocks({
      chatSession: next,
      profile: next,
      greetings: next,
      prompts: next,
      display: next,
      lorebook: next,
      regex: next,
      cbsAndBg: next,
    });
  };

  const loreSettings: LorebookSettings = {
    scanDepth: card.loreSettings?.scanDepth ?? 6,
    tokenBudget: card.loreSettings?.tokenBudget ?? 2048,
    recursiveScanning: card.loreSettings?.recursiveScanning ?? true,
    fullWordMatching: card.loreSettings?.fullWordMatching ?? false,
  };

  const updateLoreSettings = (patch: Partial<LorebookSettings>) => {
    onUpdateCharacter({
      ...card,
      loreSettings: {
        ...loreSettings,
        ...patch,
      },
    });
  };

  const handleAddLorebookEntry = () => {
    const newEntry: LorebookEntry = {
      id: `lore-${Date.now()}`,
      name: '새 로어북 항목',
      keys: [],
      secondaryKeys: [],
      selective: false,
      caseSensitive: false,
      useRegex: false,
      activationPercent: 100,
      content: '',
      enabled: true,
      insertionOrder: 100,
      constant: false,
      alwaysActive: false,
    };
    onUpdateCharacter({
      ...card,
      lorebook: [newEntry, ...card.lorebook],
    });
    setExpandedLoreIds((prev) => ({ ...prev, [newEntry.id]: true }));
  };

  const handleUpdateLorebookEntry = (entryId: string, patch: Partial<LorebookEntry>) => {
    onUpdateCharacter({
      ...card,
      lorebook: card.lorebook.map((l) => (l.id === entryId ? { ...l, ...patch } : l)),
    });
  };

  const handleDeleteLorebookEntry = (entryId: string) => {
    onUpdateCharacter({
      ...card,
      lorebook: card.lorebook.filter((l) => l.id !== entryId),
    });
  };

  const handleAddRegexScript = () => {
    const created: RegexScript = {
      id: `rx-${Date.now()}`,
      name: `새 정규식 #${card.regexScripts.length + 1}`,
      phase: 'editdisplay',
      pattern: '',
      flags: 'g',
      replacement: '',
      enabled: true,
    };
    onUpdateCharacter({
      ...card,
      regexScripts: [created, ...card.regexScripts],
    });
    setExpandedRegexIds((prev) => ({ ...prev, [created.id]: true }));
  };

  const handleUpdateRegexScript = (id: string, patch: Partial<RegexScript>) => {
    onUpdateCharacter({
      ...card,
      regexScripts: card.regexScripts.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    });
  };

  const handleDeleteRegexScript = (id: string) => {
    onUpdateCharacter({
      ...card,
      regexScripts: card.regexScripts.filter((r) => r.id !== id),
    });
  };

  const mergedScriptState: Record<string, string> = {
    ...card.risuVars,
    ...session.scriptState,
  };

  const handleSetScriptVar = (key: string, val: string) => {
    const k = key.trim();
    if (!k) return;
    onUpdateSession({
      scriptState: {
        ...mergedScriptState,
        [k]: val,
      },
    });
  };

  const handleDeleteScriptVar = (key: string) => {
    const hasSessionOverride = Boolean(
      session.scriptState && Object.prototype.hasOwnProperty.call(session.scriptState, key)
    );
    if (hasSessionOverride) {
      const next = { ...session.scriptState };
      delete next[key];
      onUpdateSession({ scriptState: next });
      return;
    }
    const nextCardVars = { ...card.risuVars };
    delete nextCardVars[key];
    onUpdateCharacter({ ...card, risuVars: nextCardVars });
  };

  const handleResetScriptVarsToDefault = () => {
    const parsed: Record<string, string> = {};
    const raw = card.defaultVariables || '';
    for (const line of raw.split('\n')) {
      const eq = line.indexOf('=');
      if (eq > 0) {
        const k = line.slice(0, eq).trim();
        const v = line.slice(eq + 1).trim();
        if (k) parsed[k] = v;
      }
    }
    onUpdateCharacter({ ...card, risuVars: parsed });
    onUpdateSession({ scriptState: { ...parsed } });
  };

  const numInputClass =
    'kora-input w-full h-9 px-2.5 rounded-lg text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4">
      <div className="kora-glass-modal w-full sm:max-w-3xl max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-2xl overflow-hidden">
        {/* Header */}
        <div className="kora-glass-bar flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-slate-200/60 dark:border-white/[0.08]">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
              {card.name} · RisuAI 캐릭터 & 채팅 상세 설정
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              로어북 {card.lorebook.length}개 · 정규식 {card.regexScripts.length}개 · 대체 인사말 {card.alternateGreetings.length}개 · 에셋 {card.assets.length}개
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleAll}
              className="kora-btn-glass min-h-[38px] px-2.5 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
            >
              {allOpen ? (
                <>
                  <ChevronsDownUp className="w-3.5 h-3.5" />
                  모두 접기
                </>
              ) : (
                <>
                  <ChevronsUpDown className="w-3.5 h-3.5" />
                  모두 펼치기
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="kora-btn-glass min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 shrink-0"
              aria-label="닫기"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Collapsible Blocks */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 pb-[max(1.5rem,var(--safe-bottom))] space-y-3.5">
          {/* Block 1: Current Chat Session — Author's Note & Memory Summary */}
          <CollapsibleBlock
            title="현재 채팅 · 작가의 노트 · 장기기억 요약"
            subtitle={`${session.name} · 작가의 노트 깊이 ${session.authorNoteDepth} · 요약 ${
              session.memorySummary ? `${session.memorySummary.length}자` : '없음'
            }`}
            open={blocks.chatSession}
            onOpenChange={(v) => setBlocks((p) => ({ ...p, chatSession: v }))}
          >
            <div className="space-y-3.5 pt-2">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    현재 채팅방 이름
                  </label>
                  <input
                    type="text"
                    value={session.name}
                    onChange={(e) => onUpdateSession({ name: e.target.value })}
                    className="kora-input w-full h-9 px-3 rounded-lg text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    작가의 노트 깊이
                  </label>
                  <NumericInput
                    value={session.authorNoteDepth}
                    min={0}
                    max={50}
                    fallbackOnEmpty={2}
                    onChange={(v) => onUpdateSession({ authorNoteDepth: v })}
                    className={numInputClass}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  작가의 노트 · 최근 턴 깊이 주입
                </label>
                <textarea
                  rows={3}
                  value={session.authorNote}
                  onChange={(e) => onUpdateSession({ authorNote: e.target.value })}
                  placeholder="예: [현재 분위기: 긴장감 넘치는 심문실. {{char}}는 속마음을 숨기고 있다.]"
                  className="kora-input w-full rounded-xl p-3 text-xs text-slate-900 dark:text-slate-100 leading-relaxed"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    장기 기억 · 대화 요약 메모리
                  </label>
                  <button
                    type="button"
                    disabled={isSummarizing || session.messages.length < 2}
                    onClick={() => void onSummarizeMemory()}
                    className="min-h-[32px] px-2.5 rounded-lg bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] text-[var(--kora-accent-text)] text-xs font-semibold hover:brightness-105 flex items-center justify-center gap-1 disabled:opacity-40 whitespace-nowrap shrink-0 transition-colors"
                  >
                    {isSummarizing ? (
                      <>
                        <RefreshCw className="w-3 h-3 animate-spin" />
                        요약 생성 중...
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3 h-3" />
                        현재 모델로 대화 요약
                      </>
                    )}
                  </button>
                </div>
                <textarea
                  rows={4}
                  value={session.memorySummary}
                  onChange={(e) => onUpdateSession({ memorySummary: e.target.value })}
                  placeholder="지금까지의 주요 사건·관계 변화·약속 등을 기록하거나 우측 [현재 모델로 대화 요약] 버튼으로 자동 요약할 수 있습니다."
                  className="kora-input w-full rounded-xl p-3 text-xs text-slate-900 dark:text-slate-100 leading-relaxed"
                />
              </div>

              <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    첫 인사말 프롬프트 전송 제외
                  </p>
                  <p className="text-[12px] text-slate-500 dark:text-slate-400">
                    채팅창 화면에는 첫 인사말을 유지하되 LLM 컨텍스트 전송 시 제외합니다
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(session.firstMessageDisabled)}
                  onChange={(e) =>
                    onUpdateSession({ firstMessageDisabled: e.target.checked })
                  }
                  className="w-4 h-4 accent-[var(--kora-accent)] shrink-0"
                />
              </label>
            </div>
          </CollapsibleBlock>

          {/* Block 2: Profile / Description / Personality / Scenario / Creator Notes */}
          <CollapsibleBlock
            title="캐릭터 프로필 · 설명 · 성격 · 시나리오"
            subtitle={`${card.name}${card.nickname ? ` ({{char}}=${card.nickname})` : ''}`}
            open={blocks.profile}
            onOpenChange={(v) => setBlocks((p) => ({ ...p, profile: v }))}
          >
            <div className="space-y-3 pt-2">
              <input
                ref={avatarFileInputRef}
                type="file"
                accept="image/*"
                onChange={handleAvatarFileChange}
                className="hidden"
              />
              <div className="kora-glass-tile p-3 rounded-xl flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setGalleryPickerOpen(true)}
                  className="w-16 h-16 rounded-xl overflow-hidden bg-black/25 border border-slate-200/70 dark:border-white/10 flex items-center justify-center shrink-0 hover:border-[var(--kora-accent)] transition-colors"
                  title="통합 갤러리에서 아바타 선택"
                >
                  <CharacterAvatar
                    src={card.avatar}
                    charId={card.id}
                    fallbackLabel={card.name}
                    alt={card.name}
                    position={card.avatarPosition}
                    className="w-full h-full"
                  />
                </button>
                <div className="flex-1 min-w-0 space-y-2">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    캐릭터 아바타 이미지
                  </p>
                  <div className={`grid ${card.avatar ? 'grid-cols-3' : 'grid-cols-2'} gap-1.5`}>
                    <button
                      type="button"
                      onClick={() => setGalleryPickerOpen(true)}
                      className="h-8 w-full px-2 rounded-lg border border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] hover:brightness-105 text-[12px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0 transition-colors"
                    >
                      <Images className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">갤러리</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => avatarFileInputRef.current?.click()}
                      className="kora-btn-glass h-8 w-full px-2 rounded-lg text-[12px] font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                    >
                      <Upload className="w-3 h-3 shrink-0" />
                      <span className="truncate">기기 파일</span>
                    </button>
                    {card.avatar && (
                      <button
                        type="button"
                        onClick={() => onUpdateCharacter({ ...card, avatar: '' })}
                        className="kora-btn-glass h-8 w-full px-2 rounded-lg text-[12px] text-slate-500 hover:text-rose-500 flex items-center justify-center whitespace-nowrap min-w-0"
                      >
                        <span className="truncate">제거</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    캐릭터 이름
                  </label>
                  <input
                    type="text"
                    value={card.name}
                    onChange={(e) =>
                      onUpdateCharacter({ ...card, name: e.target.value })
                    }
                    className="kora-input w-full h-9 px-3 rounded-lg text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    별칭 · {'{{char}}'} 치환명
                  </label>
                  <input
                    type="text"
                    value={card.nickname || ''}
                    onChange={(e) =>
                      onUpdateCharacter({ ...card, nickname: e.target.value })
                    }
                    placeholder="비워두면 캐릭터 이름 사용"
                    className="kora-input w-full h-9 px-3 rounded-lg text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  캐릭터 설명
                </label>
                <textarea
                  rows={6}
                  value={card.description}
                  onChange={(e) =>
                    onUpdateCharacter({ ...card, description: e.target.value })
                  }
                  className="kora-input w-full rounded-xl p-3 text-xs text-slate-900 dark:text-slate-100 leading-relaxed"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  성격
                </label>
                <textarea
                  rows={2}
                  value={card.personality}
                  onChange={(e) =>
                    onUpdateCharacter({ ...card, personality: e.target.value })
                  }
                  className="kora-input w-full rounded-xl p-3 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  시나리오
                </label>
                <textarea
                  rows={3}
                  value={card.scenario}
                  onChange={(e) =>
                    onUpdateCharacter({ ...card, scenario: e.target.value })
                  }
                  className="kora-input w-full rounded-xl p-3 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  제작자 노트 · 참고용
                </label>
                <textarea
                  rows={3}
                  value={card.creatorNotes || ''}
                  onChange={(e) =>
                    onUpdateCharacter({ ...card, creatorNotes: e.target.value })
                  }
                  placeholder="카드 제작자의 플레이 가이드나 안내 메모"
                  className="kora-input w-full rounded-xl p-3 text-xs text-slate-700 dark:text-slate-300"
                />
              </div>
            </div>
          </CollapsibleBlock>

          {/* Block 3: First Message & Alternate Greetings */}
          <CollapsibleBlock
            title={`첫 인사말 · 대체 인사말 (${1 + card.alternateGreetings.length}개)`}
            subtitle="인사말 원문을 수정하거나 대체 오프닝을 추가·삭제합니다"
            open={blocks.greetings}
            onOpenChange={(v) => setBlocks((p) => ({ ...p, greetings: v }))}
          >
            <div className="space-y-3.5 pt-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    기본 첫 인사말
                  </label>
                  <button
                    type="button"
                    onClick={onSyncFirstGreetingToChat}
                    className="kora-btn-glass min-h-[30px] px-2.5 rounded-lg text-[12px] font-medium text-[#1A7FE8] dark:text-[#7CC4FF] whitespace-nowrap shrink-0"
                  >
                    현재 채팅 첫 메시지에 반영
                  </button>
                </div>
                <textarea
                  rows={6}
                  value={card.firstMessage}
                  onChange={(e) =>
                    onUpdateCharacter({ ...card, firstMessage: e.target.value })
                  }
                  className="kora-input w-full rounded-xl p-3 text-xs text-slate-900 dark:text-slate-100 leading-relaxed"
                />
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-200/60 dark:border-white/[0.08]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    대체 인사말 · {card.alternateGreetings.length}개
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateCharacter({
                        ...card,
                        alternateGreetings: [...card.alternateGreetings, ''],
                      })
                    }
                    className="kora-btn-primary min-h-[32px] px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    오프닝 추가
                  </button>
                </div>

                {card.alternateGreetings.map((greet, gIdx) => (
                  <div
                    key={`alt-greet-${gIdx}`}
                    className="kora-glass-tile p-3 rounded-xl space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono font-semibold text-slate-600 dark:text-slate-300">
                        대체 인사말 #{gIdx + 2}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateCharacter({
                            ...card,
                            alternateGreetings: card.alternateGreetings.filter(
                              (_, idx) => idx !== gIdx
                            ),
                          })
                        }
                        className="text-xs text-rose-500 hover:underline flex items-center justify-center gap-1 whitespace-nowrap"
                      >
                        <Trash2 className="w-3 h-3" />
                        삭제
                      </button>
                    </div>
                    <textarea
                      rows={4}
                      value={greet}
                      onChange={(e) => {
                        const next = [...card.alternateGreetings];
                        next[gIdx] = e.target.value;
                        onUpdateCharacter({ ...card, alternateGreetings: next });
                      }}
                      className="kora-input w-full rounded-lg p-2.5 text-xs text-slate-900 dark:text-slate-100 leading-relaxed"
                    />
                  </div>
                ))}
              </div>
            </div>
          </CollapsibleBlock>

          {/* Block 4: System Prompt, Global Note Override, Depth Prompt, Example Dialogue */}
          <CollapsibleBlock
            title="시스템 프롬프트 · 글로벌 노트 · 심층 프롬프트 · 예시 대화"
            subtitle={`시스템 ${card.systemPrompt.length}자 · 심층 깊이 ${card.depthPrompt?.depth ?? 4}`}
            open={blocks.prompts}
            onOpenChange={(v) => setBlocks((p) => ({ ...p, prompts: v }))}
          >
            <div className="space-y-3 pt-2">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  캐릭터 시스템 프롬프트
                </label>
                <textarea
                  rows={4}
                  value={card.systemPrompt}
                  onChange={(e) =>
                    onUpdateCharacter({ ...card, systemPrompt: e.target.value })
                  }
                  className="kora-input w-full rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  대화 후 지시문
                </label>
                <textarea
                  rows={3}
                  value={card.postHistoryInstructions}
                  onChange={(e) =>
                    onUpdateCharacter({
                      ...card,
                      postHistoryInstructions: e.target.value,
                    })
                  }
                  className="kora-input w-full rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  글로벌 노트 덮어쓰기 · {'{{ujb}}'}
                </label>
                <textarea
                  rows={3}
                  value={card.replaceGlobalNote || ''}
                  onChange={(e) =>
                    onUpdateCharacter({ ...card, replaceGlobalNote: e.target.value })
                  }
                  placeholder="입력 시 프리셋의 기본 Global Note 대신 이 지시문이 적용됩니다"
                  className="kora-input w-full rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="kora-glass-tile p-3 rounded-xl space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    심층 프롬프트
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[12px] text-slate-500">깊이:</span>
                    <div className="w-20">
                      <NumericInput
                        value={card.depthPrompt?.depth ?? 4}
                        min={0}
                        max={50}
                        fallbackOnEmpty={4}
                        onChange={(v) =>
                          onUpdateCharacter({
                            ...card,
                            depthPrompt: {
                              depth: v,
                              prompt: card.depthPrompt?.prompt || '',
                            },
                          })
                        }
                        className={numInputClass}
                      />
                    </div>
                  </div>
                </div>
                <textarea
                  rows={3}
                  value={card.depthPrompt?.prompt || ''}
                  onChange={(e) =>
                    onUpdateCharacter({
                      ...card,
                      depthPrompt: {
                        depth: card.depthPrompt?.depth ?? 4,
                        prompt: e.target.value,
                      },
                    })
                  }
                  placeholder="대화 끝에서 지정한 깊이(Depth)에 삽입할 캐릭터 고유 유지 지침"
                  className="kora-input w-full rounded-lg p-2.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  예시 대화
                </label>
                <textarea
                  rows={4}
                  value={card.mesExample}
                  onChange={(e) =>
                    onUpdateCharacter({ ...card, mesExample: e.target.value })
                  }
                  placeholder="<START>&#10;{{user}}: 안녕&#10;{{char}}: 반가워요!"
                  className="kora-input w-full rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  추가 설명
                </label>
                <textarea
                  rows={2}
                  value={card.additionalText || ''}
                  onChange={(e) =>
                    onUpdateCharacter({ ...card, additionalText: e.target.value })
                  }
                  className="kora-input w-full rounded-xl p-3 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          </CollapsibleBlock>

          {/* Block 5: Context Window Turn Limit, Language & Display Options */}
          <CollapsibleBlock
            title="컨텍스트 턴 제한 · 응답 언어 · 표시 옵션"
            subtitle={`히스토리 ${
              (settings.contextMaxHistoryMessages ?? 20) <= 0
                ? '전체'
                : `최근 ${settings.contextMaxHistoryMessages ?? 20}개`
            } · ${card.responseLang} · 리수 UI ${settings.renderRisuCustomUi ? 'ON' : 'OFF'}`}
            open={blocks.display}
            onOpenChange={(v) => setBlocks((p) => ({ ...p, display: v }))}
          >
            <div className="space-y-4 pt-2">
              <div className="kora-glass-tile rounded-xl px-3 py-2.5 space-y-1">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  최근 전송 대화 수 (전역 단일 설정)
                </p>
                <p className="text-[12px] text-slate-500 dark:text-slate-400">
                  전역 단일 설정 적용 중:{' '}
                  <span className="font-semibold text-[var(--kora-accent-text)]">
                    {(settings.contextMaxHistoryMessages ?? 20) <= 0
                      ? '전체 전송'
                      : `최근 ${settings.contextMaxHistoryMessages ?? 20}개 (${Math.round((settings.contextMaxHistoryMessages ?? 20) / 2)}왕복)`}
                  </span>{' '}
                  · 이전 대화는 LTM 자동 회상 (엔진 설정 &gt; 컨텍스트 크기에서 변경)
                </p>
              </div>

              <div>
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2">
                  응답 언어 지시문
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-1.5">
                  {(
                    [
                      '자동 (원문 유지)',
                      '한국어',
                      'English',
                      '日本語',
                      '简体中文',
                      'Français',
                    ] as const
                  ).map((lang) => {
                    const isActive =
                      card.responseLang === lang ||
                      (lang === '자동 (원문 유지)' && String(card.responseLang) === '원문 유지');
                    return (
                    <button
                      key={lang}
                      type="button"
                      onClick={() =>
                        onUpdateCharacter({ ...card, responseLang: lang })
                      }
                      className={`min-h-[38px] px-2 rounded-xl text-xs font-medium whitespace-nowrap transition-colors ${
                        isActive
                          ? 'kora-btn-primary'
                          : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {lang === '자동 (원문 유지)' ? '원문 유지' : lang}
                    </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      리수 커스텀 UI · 에셋 렌더링
                    </p>
                    <p className="text-[12px] text-slate-500 dark:text-slate-400">
                      카드 HTML/CSS 및 에셋 이미지 표시
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.renderRisuCustomUi}
                    onChange={(e) =>
                      onUpdateSettings({ renderRisuCustomUi: e.target.checked })
                    }
                    className="w-4 h-4 accent-[var(--kora-accent)] shrink-0"
                  />
                </label>

                <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      큰 초상화 표시
                    </p>
                    <p className="text-[12px] text-slate-500 dark:text-slate-400">
                      캐릭터 일러스트 에셋 크기 확대
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(card.largePortrait)}
                    onChange={(e) =>
                      onUpdateCharacter({ ...card, largePortrait: e.target.checked })
                    }
                    className="w-4 h-4 accent-[var(--kora-accent)] shrink-0"
                  />
                </label>

                <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      큰따옴표 자동 제거
                    </p>
                    <p className="text-[12px] text-slate-500 dark:text-slate-400">
                      출력 화면에서 &quot; &quot; 따옴표 제거
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(card.removedQuotes)}
                    onChange={(e) =>
                      onUpdateCharacter({ ...card, removedQuotes: e.target.checked })
                    }
                    className="w-4 h-4 accent-[var(--kora-accent)] shrink-0"
                  />
                </label>

                <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      메시지 내 이미지 모두 숨김
                    </p>
                    <p className="text-[12px] text-slate-500 dark:text-slate-400">
                      텍스트 전용 클린 모드
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(card.hideAllImages)}
                    onChange={(e) =>
                      onUpdateCharacter({ ...card, hideAllImages: e.target.checked })
                    }
                    className="w-4 h-4 accent-[var(--kora-accent)] shrink-0"
                  />
                </label>

                <label className="kora-glass-tile flex items-center justify-between gap-3 p-3 rounded-xl cursor-pointer">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      카드 커스텀 스크립트 허용 (격리 실행)
                    </p>
                    <p className="text-[12px] text-slate-500 dark:text-slate-400">
                      신뢰하는 카드의 동적 상태창 스크립트를 격리된 프레임에서만 실행합니다
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(card.allowCardScripts)}
                    onChange={(e) =>
                      onUpdateCharacter({ ...card, allowCardScripts: e.target.checked })
                    }
                    className="w-4 h-4 accent-[var(--kora-accent)] shrink-0"
                  />
                </label>
              </div>
            </div>
          </CollapsibleBlock>

          {/* Block 6: Full PocketRisu Lorebook Settings & Entry Editor */}
          <CollapsibleBlock
            title={`로어북 관리 (${card.lorebook.filter((l) => l.enabled).length}/${card.lorebook.length})`}
            subtitle={`재귀 ${loreSettings.recursiveScanning ? 'ON' : 'OFF'} · 스캔 깊이 ${loreSettings.scanDepth} · 예산 ${loreSettings.tokenBudget}t`}
            open={blocks.lorebook}
            onOpenChange={(v) => setBlocks((p) => ({ ...p, lorebook: v }))}
            headerRight={
              <button
                type="button"
                onClick={handleAddLorebookEntry}
                className="kora-btn-primary min-h-[34px] px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                추가
              </button>
            }
          >
            <div className="space-y-3 pt-2">
              {/* Global Lorebook Engine Settings */}
              <div className="kora-glass-tile p-3 rounded-xl space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="block text-[12px] text-slate-500 dark:text-slate-400 mb-1">
                      스캔 깊이 (턴 수)
                    </label>
                    <NumericInput
                      value={loreSettings.scanDepth}
                      min={1}
                      max={100}
                      fallbackOnEmpty={6}
                      onChange={(v) => updateLoreSettings({ scanDepth: v })}
                      className={numInputClass}
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] text-slate-500 dark:text-slate-400 mb-1">
                      토큰 예산
                    </label>
                    <NumericInput
                      value={loreSettings.tokenBudget}
                      min={128}
                      max={32768}
                      fallbackOnEmpty={2048}
                      onChange={(v) => updateLoreSettings({ tokenBudget: v })}
                      className={numInputClass}
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer pt-4">
                    <input
                      type="checkbox"
                      checked={loreSettings.recursiveScanning}
                      onChange={(e) =>
                        updateLoreSettings({ recursiveScanning: e.target.checked })
                      }
                      className="accent-[var(--kora-accent)]"
                    />
                    <span>재귀 스캔</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer pt-4">
                    <input
                      type="checkbox"
                      checked={loreSettings.fullWordMatching}
                      onChange={(e) =>
                        updateLoreSettings({ fullWordMatching: e.target.checked })
                      }
                      className="accent-[var(--kora-accent)]"
                    />
                    <span>단어 단위 일치</span>
                  </label>
                </div>
              </div>

              {card.lorebook.length > 0 && (
                <input
                  type="text"
                  value={loreSearch}
                  onChange={(e) => setLoreSearch(e.target.value)}
                  placeholder="로어북 이름, 키워드, 2차 키워드, 본문으로 검색..."
                  className="kora-input w-full h-9 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100"
                />
              )}

              {card.lorebook.length === 0 ? (
                <div className="p-5 text-center rounded-xl border border-dashed border-slate-300/70 dark:border-white/10 text-xs text-slate-500 dark:text-slate-400">
                  등록된 로어북 항목이 없습니다. 우측 상단 [+ 추가] 또는 .charx 카드 불러오기로 추가하세요.
                </div>
              ) : (
                card.lorebook
                  .filter((entry) => {
                    const q = loreSearch.trim().toLowerCase();
                    if (!q) return true;
                    return `${entry.name} ${entry.keys.join(' ')} ${(entry.secondaryKeys || []).join(' ')} ${entry.content}`
                      .toLowerCase()
                      .includes(q);
                  })
                  .map((entry) => {
                    const expanded = Boolean(expandedLoreIds[entry.id]);
                    return (
                      <div
                        key={entry.id}
                        className="kora-glass-tile rounded-xl overflow-hidden"
                      >
                        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedLoreIds((prev) => ({
                                ...prev,
                                [entry.id]: !prev[entry.id],
                              }))
                            }
                            className="flex-1 min-w-0 flex items-center gap-2 text-left"
                          >
                            <ChevronDown
                              className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                                expanded ? 'rotate-180' : ''
                              }`}
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {entry.name || '(제목 없음)'}
                              </p>
                              <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {entry.alwaysActive || entry.constant
                                  ? '상시 활성'
                                  : `키: ${entry.keys.join(', ') || '(없음)'}`}{' '}
                                · 순서 {entry.insertionOrder}
                                {entry.selective ? ' · Selective(AND)' : ''}
                              </p>
                            </div>
                          </button>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={entry.enabled}
                            onClick={() =>
                              handleUpdateLorebookEntry(entry.id, {
                                enabled: !entry.enabled,
                              })
                            }
                            className={`relative inline-flex h-5 w-10 shrink-0 items-center rounded-full transition-colors ${
                              entry.enabled
                                ? 'bg-[var(--kora-accent)]'
                                : 'bg-slate-300/80 dark:bg-white/15'
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                                entry.enabled ? 'translate-x-5' : 'translate-x-1'
                              }`}
                            />
                          </button>
                        </div>

                        {expanded && (
                          <div className="px-3 pb-3 pt-2.5 border-t border-slate-200/60 dark:border-white/[0.08] space-y-2.5 bg-white/35 dark:bg-black/20">
                            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                              <div className="sm:col-span-2">
                                <label className="block text-[12px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                  항목 이름
                                </label>
                                <input
                                  type="text"
                                  value={entry.name}
                                  onChange={(e) =>
                                    handleUpdateLorebookEntry(entry.id, {
                                      name: e.target.value,
                                    })
                                  }
                                  className="kora-input w-full h-9 px-2.5 rounded-lg text-xs text-slate-900 dark:text-slate-100"
                                />
                              </div>
                              <div>
                                <label className="block text-[12px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                  삽입 순서
                                </label>
                                <NumericInput
                                  value={entry.insertionOrder}
                                  min={-1000}
                                  max={10000}
                                  fallbackOnEmpty={100}
                                  onChange={(v) =>
                                    handleUpdateLorebookEntry(entry.id, {
                                      insertionOrder: v,
                                    })
                                  }
                                  className={numInputClass}
                                />
                              </div>
                              <div>
                                <label className="block text-[12px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                  발동 확률 (%)
                                </label>
                                <NumericInput
                                  value={entry.activationPercent ?? 100}
                                  min={0}
                                  max={100}
                                  fallbackOnEmpty={100}
                                  onChange={(v) =>
                                    handleUpdateLorebookEntry(entry.id, {
                                      activationPercent: v,
                                    })
                                  }
                                  className={numInputClass}
                                />
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-3 py-1">
                              <label className="flex items-center gap-1.5 text-[12px] text-slate-600 dark:text-slate-300 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(entry.alwaysActive || entry.constant)}
                                  onChange={(e) =>
                                    handleUpdateLorebookEntry(entry.id, {
                                      constant: e.target.checked,
                                      alwaysActive: e.target.checked,
                                    })
                                  }
                                  className="accent-[var(--kora-accent)]"
                                />
                                상시 활성
                              </label>

                              <label className="flex items-center gap-1.5 text-[12px] text-slate-600 dark:text-slate-300 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(entry.selective)}
                                  onChange={(e) =>
                                    handleUpdateLorebookEntry(entry.id, {
                                      selective: e.target.checked,
                                    })
                                  }
                                  className="accent-[var(--kora-accent)]"
                                />
                                2차 키워드 AND 조건
                              </label>

                              <label className="flex items-center gap-1.5 text-[12px] text-slate-600 dark:text-slate-300 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(entry.caseSensitive)}
                                  onChange={(e) =>
                                    handleUpdateLorebookEntry(entry.id, {
                                      caseSensitive: e.target.checked,
                                    })
                                  }
                                  className="accent-[var(--kora-accent)]"
                                />
                                대소문자 구분
                              </label>

                              <label className="flex items-center gap-1.5 text-[12px] text-slate-600 dark:text-slate-300 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(entry.useRegex)}
                                  onChange={(e) =>
                                    handleUpdateLorebookEntry(entry.id, {
                                      useRegex: e.target.checked,
                                    })
                                  }
                                  className="accent-[var(--kora-accent)]"
                                />
                                정규식 키
                              </label>
                            </div>

                            <div>
                              <label className="block text-[12px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                1차 트리거 키워드 · 쉼표 구분
                              </label>
                              <CommaTokenInput
                                values={entry.keys}
                                onCommit={(keys) =>
                                  handleUpdateLorebookEntry(entry.id, { keys })
                                }
                                placeholder="예: 호그와트, 대연회장"
                                className="kora-input w-full h-9 px-2.5 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100"
                              />
                            </div>

                            {entry.selective && (
                              <div>
                                <label className="block text-[12px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                  2차 필수 키워드 (1차 키워드와 함께 등장해야 발동 · 쉼표 구분)
                                </label>
                                <CommaTokenInput
                                  values={entry.secondaryKeys || []}
                                  onCommit={(secondaryKeys) =>
                                    handleUpdateLorebookEntry(entry.id, { secondaryKeys })
                                  }
                                  placeholder="예: 비밀통로, 밤"
                                  className="kora-input w-full h-9 px-2.5 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100"
                                />
                              </div>
                            )}

                            <div>
                              <label className="block text-[12px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                로어북 본문 내용
                              </label>
                              <textarea
                                rows={6}
                                value={entry.content}
                                onChange={(e) =>
                                  handleUpdateLorebookEntry(entry.id, {
                                    content: e.target.value,
                                  })
                                }
                                className="kora-input w-full rounded-lg p-2.5 text-xs text-slate-900 dark:text-slate-100 leading-relaxed"
                              />
                            </div>

                            <div className="flex justify-end">
                              <button
                                type="button"
                                onClick={() => handleDeleteLorebookEntry(entry.id)}
                                className="min-h-[32px] px-2.5 rounded-lg text-xs text-rose-500 hover:bg-rose-500/10 flex items-center justify-center gap-1 whitespace-nowrap"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                이 로어북 삭제
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
              )}
            </div>
          </CollapsibleBlock>

          {/* Block 7: Full Regex Scripts CRUD Editor */}
          <CollapsibleBlock
            title={`정규식 스크립트 편집 (${card.regexScripts.filter((r) => r.enabled).length}/${card.regexScripts.length})`}
            subtitle="입출력·화면 렌더링·프롬프트 전처리 정규식을 추가하거나 수정합니다"
            open={blocks.regex}
            onOpenChange={(v) => setBlocks((p) => ({ ...p, regex: v }))}
            headerRight={
              <button
                type="button"
                onClick={handleAddRegexScript}
                className="kora-btn-primary min-h-[34px] px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                스크립트 추가
              </button>
            }
          >
            <div className="space-y-2.5 pt-2">
              {card.regexScripts.length === 0 ? (
                <div className="p-5 text-center rounded-xl border border-dashed border-slate-300/70 dark:border-white/10 text-xs text-slate-500 dark:text-slate-400">
                  등록된 캐릭터 정규식 스크립트가 없습니다.
                </div>
              ) : (
                card.regexScripts.map((rx) => {
                  const expanded = Boolean(expandedRegexIds[rx.id]);
                  return (
                    <div
                      key={rx.id}
                      className="kora-glass-tile rounded-xl overflow-hidden"
                    >
                      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedRegexIds((prev) => ({
                              ...prev,
                              [rx.id]: !prev[rx.id],
                            }))
                          }
                          className="flex-1 min-w-0 flex items-center gap-2 text-left"
                        >
                          <ChevronDown
                            className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                              expanded ? 'rotate-180' : ''
                            }`}
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {rx.name || '(이름 없음)'}
                            </p>
                            <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              [{rx.phase}] /{rx.pattern}/{rx.flags}
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={rx.enabled}
                          onClick={() =>
                            handleUpdateRegexScript(rx.id, { enabled: !rx.enabled })
                          }
                          className={`relative inline-flex h-5 w-10 shrink-0 items-center rounded-full transition-colors ${
                            rx.enabled
                              ? 'bg-[var(--kora-accent)]'
                              : 'bg-slate-300/80 dark:bg-white/15'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                              rx.enabled ? 'translate-x-5' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      </div>

                      {expanded && (
                        <div className="px-3 pb-3 pt-2.5 border-t border-slate-200/60 dark:border-white/[0.08] space-y-2.5 bg-white/35 dark:bg-black/20">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <div>
                              <label className="block text-[12px] text-slate-500 mb-1">
                                스크립트 이름
                              </label>
                              <input
                                type="text"
                                value={rx.name}
                                onChange={(e) =>
                                  handleUpdateRegexScript(rx.id, { name: e.target.value })
                                }
                                className="kora-input w-full h-9 px-2.5 rounded-lg text-xs text-slate-900 dark:text-slate-100"
                              />
                            </div>
                            <div>
                              <label className="block text-[12px] text-slate-500 mb-1">
                                실행 단계
                              </label>
                              <select
                                aria-label="정규식 실행 단계"
                                value={rx.phase}
                                onChange={(e) =>
                                  handleUpdateRegexScript(rx.id, {
                                    phase: e.target.value as RegexScript['phase'],
                                  })
                                }
                                className="kora-input w-full h-9 px-2 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100"
                              >
                                <option value="editdisplay">화면 표시 · editdisplay</option>
                                <option value="editoutput">모델 응답 · editoutput</option>
                                <option value="editinput">내 입력 · editinput</option>
                                <option value="editprocess">프롬프트 전송 · editprocess</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[12px] text-slate-500 mb-1">
                                정규식 플래그
                              </label>
                              <input
                                type="text"
                                value={rx.flags}
                                onChange={(e) =>
                                  handleUpdateRegexScript(rx.id, { flags: e.target.value })
                                }
                                placeholder="gims"
                                className="kora-input w-full h-9 px-2.5 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100"
                              />
                            </div>
                          </div>

                          <div>
                            <label className="block text-[12px] text-slate-500 mb-1">
                              검색 패턴
                            </label>
                            <textarea
                              rows={2}
                              value={rx.pattern}
                              onChange={(e) =>
                                handleUpdateRegexScript(rx.id, { pattern: e.target.value })
                              }
                              className="kora-input w-full rounded-lg p-2.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                            />
                          </div>

                          <div>
                            <label className="block text-[12px] text-slate-500 mb-1">
                              치환 문자열 · CBS·HTML 지원
                            </label>
                            <textarea
                              rows={4}
                              value={rx.replacement}
                              onChange={(e) =>
                                handleUpdateRegexScript(rx.id, {
                                  replacement: e.target.value,
                                })
                              }
                              className="kora-input w-full rounded-lg p-2.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                            />
                          </div>

                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => handleDeleteRegexScript(rx.id)}
                              className="min-h-[32px] px-2.5 rounded-lg text-xs text-rose-500 hover:bg-rose-500/10 flex items-center justify-center gap-1 whitespace-nowrap"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              이 스크립트 삭제
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </CollapsibleBlock>

          {/* Block 8: CBS Variables (scriptState / defaultVariables) & Background HTML */}
          <CollapsibleBlock
            title="CBS 변수 상태 · 배경 HTML/CSS"
            subtitle={`활성 변수 ${Object.keys(mergedScriptState).length}개 · ${
              card.backgroundHTML ? '커스텀 CSS 있음' : '커스텀 CSS 없음'
            }`}
            open={blocks.cbsAndBg}
            onOpenChange={(v) => setBlocks((p) => ({ ...p, cbsAndBg: v }))}
          >
            <div className="space-y-4 pt-2">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    현재 채팅 실시간 CBS 변수 ({'{{getvar::키}}'} / {'{{setvar::키::값}}'})
                  </span>
                  <button
                    type="button"
                    onClick={handleResetScriptVarsToDefault}
                    className="kora-btn-glass min-h-[30px] px-2.5 rounded-lg text-[12px] text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    카드 기본값으로 복원
                  </button>
                </div>

                {Object.keys(mergedScriptState).length > 0 && (
                  <div className="space-y-1.5">
                    {Object.entries(mergedScriptState).map(([k, v]) => (
                      <div key={k} className="flex items-center gap-2">
                        <span className="kora-glass-tile w-32 sm:w-44 h-9 px-2.5 rounded-lg text-xs font-mono text-slate-700 dark:text-slate-200 flex items-center truncate shrink-0">
                          {k}
                        </span>
                        <input
                          type="text"
                          value={v}
                          onChange={(e) => handleSetScriptVar(k, e.target.value)}
                          className="kora-input flex-1 min-w-0 h-9 px-2.5 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => handleDeleteScriptVar(k)}
                          className="kora-btn-glass h-9 w-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-500 shrink-0"
                          aria-label={`${k} 변수 삭제`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={newVarKey}
                    onChange={(e) => setNewVarKey(e.target.value)}
                    placeholder="새 변수 이름"
                    className="kora-input w-32 sm:w-44 h-9 px-2.5 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100 shrink-0"
                  />
                  <input
                    type="text"
                    value={newVarVal}
                    onChange={(e) => setNewVarVal(e.target.value)}
                    placeholder="초기값"
                    className="kora-input flex-1 min-w-0 h-9 px-2.5 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={!newVarKey.trim()}
                    onClick={() => {
                      handleSetScriptVar(newVarKey, newVarVal);
                      setNewVarKey('');
                      setNewVarVal('');
                    }}
                    className="kora-btn-primary h-9 min-w-0 overflow-hidden px-3 rounded-lg text-xs font-semibold disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    추가
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200/60 dark:border-white/[0.08]">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  카드 기본 변수 선언 · 줄바꿈 `key=value`
                </label>
                <textarea
                  rows={3}
                  value={card.defaultVariables || ''}
                  onChange={(e) =>
                    onUpdateCharacter({ ...card, defaultVariables: e.target.value })
                  }
                  placeholder="affection=0&#10;score=100"
                  className="kora-input w-full rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  백그라운드 HTML / CSS (backgroundHTML)
                </label>
                <textarea
                  rows={5}
                  value={card.backgroundHTML || ''}
                  onChange={(e) =>
                    onUpdateCharacter({ ...card, backgroundHTML: e.target.value })
                  }
                  placeholder="<style>&#10;.chattext { ... }&#10;</style>"
                  className="kora-input w-full rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          </CollapsibleBlock>

          {/* Block 9: Per-character RisuAI Module ON/OFF overrides */}
          {risuModules.length > 0 && (
            <CollapsibleBlock
              title="적용 모듈 (캐릭터별 ON/OFF)"
              subtitle={`등록된 모듈 ${risuModules.length}개 · 전역 설정을 캐릭터별로 재정의`}
              defaultOpen={false}
            >
              <div className="space-y-2.5 pt-2">
                {risuModules.map((mod) => {
                  const isForcedOn = Boolean(card.enabledModuleIds?.includes(mod.id));
                  const isForcedOff = Boolean(card.disabledModuleIds?.includes(mod.id));
                  const mode: 'global' | 'on' | 'off' = isForcedOn
                    ? 'on'
                    : isForcedOff
                      ? 'off'
                      : 'global';
                  const setMode = (nextMode: 'global' | 'on' | 'off') => {
                    const nextOn = (card.enabledModuleIds || []).filter((id) => id !== mod.id);
                    const nextOff = (card.disabledModuleIds || []).filter((id) => id !== mod.id);
                    if (nextMode === 'on') nextOn.push(mod.id);
                    if (nextMode === 'off') nextOff.push(mod.id);
                    onUpdateCharacter({
                      ...card,
                      enabledModuleIds: nextOn,
                      disabledModuleIds: nextOff,
                    });
                  };
                  return (
                    <div
                      key={mod.id}
                      className="kora-glass-tile rounded-xl p-3 space-y-2"
                    >
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {mod.name}
                        </p>
                        <p className="text-[12px] text-slate-500 dark:text-slate-400 truncate">
                          전역: {mod.enabledGlobally ? '켜짐' : '꺼짐'} · 로어북 {mod.lorebook.length} · 정규식 {mod.regexScripts.length}
                        </p>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { id: 'global', label: '전역 따름' },
                            { id: 'on', label: '켜기' },
                            { id: 'off', label: '끄기' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setMode(opt.id)}
                            className={`min-h-[42px] min-w-0 overflow-hidden px-2 rounded-xl text-[12.5px] font-semibold transition-colors whitespace-nowrap ${
                              mode === opt.id
                                ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                                : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </CollapsibleBlock>
          )}
        </div>
      </div>

      <UnifiedGalleryPickerModal
        isOpen={galleryPickerOpen}
        onClose={() => setGalleryPickerOpen(false)}
        onSelect={(item) => onUpdateCharacter({ ...card, avatar: item.dataUrl })}
        title="통합 갤러리에서 캐릭터 아바타 선택"
        currentImageUrl={card.avatar}
      />
    </div>
  );
};
