import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  Copy,
  Download,
  MoreVertical,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import type { EngineSettings, LocalModel, LorebookCategory, LorebookEntry } from '../types/studio';
import { inferLoreCategory } from '../utils/unifiedRagEngine';
import { CommaTokenInput } from './CommaTokenInput';
import { MlKitTextAssistBar } from './MlKitAssistWidgets';
import { AnchoredPortalPopover } from './AnchoredPortalPopover';

export type LorebookFilterKey = 'all' | LorebookCategory | 'always';

export const LOREBOOK_CATEGORY_META: Record<
  LorebookCategory,
  { label: string; badgeCls: string }
> = {
  character: {
    label: '인물',
    badgeCls: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
  },
  location: {
    label: '장소',
    badgeCls: 'bg-teal-500/15 text-teal-600 dark:text-teal-300',
  },
  faction: {
    label: '세력/집단',
    badgeCls: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
  },
  event: {
    label: '사건/역사',
    badgeCls: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
  },
  rule: {
    label: '규칙/설정',
    badgeCls: 'bg-purple-500/15 text-purple-600 dark:text-purple-300',
  },
  general: {
    label: '일반',
    badgeCls: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
  },
};

const FILTER_OPTIONS: Array<{ id: LorebookFilterKey; label: string }> = [
  { id: 'all', label: '전체' },
  { id: 'character', label: '인물' },
  { id: 'location', label: '장소' },
  { id: 'faction', label: '세력/집단' },
  { id: 'event', label: '사건/역사' },
  { id: 'rule', label: '규칙/설정' },
  { id: 'always', label: '항상 포함' },
];

interface WorkshopLorebookListProps {
  entries: LorebookEntry[];
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onAddEntry: () => void;
  onUpdateEntry: (id: string, patch: Partial<LorebookEntry>) => void;
  onDuplicateEntry?: (entry: LorebookEntry) => void;
  onDeleteEntry: (id: string) => void;
  onImportJson: () => void;
  onExportJson: () => void;
  onAiBatchGenerate?: (topic: string, count: number) => void | Promise<void>;
  onAiEntryAction?: (entry: LorebookEntry, mode: 'edit' | 'regenerate') => void | Promise<void>;
  aiBusyKey?: string | null;
  emptyDescription?: string;
  contentPlaceholder?: string;
  searchPlaceholder?: string;
  aiTopicPlaceholder?: string;
  settings?: EngineSettings;
  models?: LocalModel[];
}

export const WorkshopLorebookList: React.FC<WorkshopLorebookListProps> = ({
  entries,
  searchQuery,
  onSearchChange,
  onAddEntry,
  onUpdateEntry,
  onDuplicateEntry,
  onDeleteEntry,
  onImportJson,
  onExportJson,
  onAiBatchGenerate,
  onAiEntryAction,
  aiBusyKey,
  emptyDescription = '등록된 로어북 항목이 없습니다. 직접 추가하거나 AI로 항목을 만들어 보세요.',
  contentPlaceholder = '키워드가 대화에 등장할 때 AI 컨텍스트에 주입될 설정 내용을 입력하세요.',
  searchPlaceholder = '제목 · 키워드 · 별칭 · 내용 검색...',
  aiTopicPlaceholder = '예: 주요 인물, 배경 지역, 핵심 규칙, 주변 세력...',
  settings,
  models,
}) => {
  const [activeFilter, setActiveFilter] = useState<LorebookFilterKey>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [toolbarMenuOpen, setToolbarMenuOpen] = useState(false);
  const [toolbarMenuAnchorEl, setToolbarMenuAnchorEl] = useState<HTMLElement | null>(null);
  const [cardMenuId, setCardMenuId] = useState<string | null>(null);
  const [cardMenuAnchorEl, setCardMenuAnchorEl] = useState<HTMLElement | null>(null);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiTopic, setAiTopic] = useState('');
  const [aiCount, setAiCount] = useState(3);

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      const cat = inferLoreCategory(entry);
      const isAlways = Boolean(entry.alwaysActive || entry.constant);
      if (activeFilter === 'always' && !isAlways) return false;
      if (
        activeFilter !== 'all' &&
        activeFilter !== 'always' &&
        cat !== activeFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        entry.name.toLowerCase().includes(q) ||
        entry.content.toLowerCase().includes(q) ||
        entry.keys.some((k) => k.toLowerCase().includes(q)) ||
        (entry.aliases || []).some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [entries, searchQuery, activeFilter]);

  const handleRunAiBatch = async () => {
    if (!onAiBatchGenerate) return;
    await onAiBatchGenerate(aiTopic, aiCount);
  };

  return (
    <div className="space-y-3">
      {/* Single-row Top Toolbar */}
      <div className="flex items-center gap-1.5 relative">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            className="kora-input w-full h-10 pl-8 pr-3 rounded-full text-xs text-slate-900 dark:text-[#E3E3E3]"
          />
        </div>

        <button
          type="button"
          onClick={onAddEntry}
          className="kora-btn-primary h-10 px-3.5 rounded-full text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>추가</span>
        </button>

        <div className="relative shrink-0">
          <button
            type="button"
            onClick={(e) => {
              if (toolbarMenuOpen) {
                setToolbarMenuOpen(false);
                setToolbarMenuAnchorEl(null);
              } else {
                setToolbarMenuAnchorEl(e.currentTarget);
                setToolbarMenuOpen(true);
              }
            }}
            className="kora-btn-glass h-10 w-10 rounded-full flex items-center justify-center text-slate-700 dark:text-[#E3E3E3]"
            aria-label="로어북 작업 메뉴"
            aria-expanded={toolbarMenuOpen}
            title="AI 생성 · JSON 가져오기/내보내기"
          >
            <MoreVertical className="w-4 h-4" />
          </button>

          <AnchoredPortalPopover
            open={toolbarMenuOpen}
            anchorEl={toolbarMenuAnchorEl}
            onClose={() => {
              setToolbarMenuOpen(false);
              setToolbarMenuAnchorEl(null);
            }}
            align="end"
            side="bottom"
            role="menu"
            className="kora-sheet w-48 rounded-2xl p-1.5 space-y-0.5 shadow-xl"
          >
                {onAiBatchGenerate && (
                  <button
                    type="button"
                    onClick={() => {
                      setToolbarMenuOpen(false);
                      setToolbarMenuAnchorEl(null);
                      setAiDrawerOpen((v) => !v);
                    }}
                    className="w-full h-9 px-3 rounded-xl hover:bg-black/5 dark:hover:bg-white/[0.06] text-xs font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                    <span>AI로 로어북 생성</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setToolbarMenuOpen(false);
                    setToolbarMenuAnchorEl(null);
                    onImportJson();
                  }}
                  className="w-full h-9 px-3 rounded-xl hover:bg-black/5 dark:hover:bg-white/[0.06] text-xs font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left"
                >
                  <Upload className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                  <span>JSON 가져오기</span>
                </button>
                <button
                  type="button"
                  disabled={entries.length === 0}
                  onClick={() => {
                    setToolbarMenuOpen(false);
                    setToolbarMenuAnchorEl(null);
                    onExportJson();
                  }}
                  className="w-full h-9 px-3 rounded-xl hover:bg-black/5 dark:hover:bg-white/[0.06] text-xs font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left disabled:opacity-40"
                >
                  <Download className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                  <span>JSON 내보내기</span>
                </button>
          </AnchoredPortalPopover>
        </div>
      </div>

      {/* Collapsible Inline AI Quick Generator */}
      {aiDrawerOpen && onAiBatchGenerate && (
        <div className="kora-surface rounded-3xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-900 dark:text-[#E3E3E3] flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[var(--kora-accent-text)]" />
              AI 로어북 항목 추가
            </span>
            <select
              value={aiCount}
              onChange={(e) => setAiCount(Number(e.target.value))}
              aria-label="생성할 로어북 수"
              className="kora-input h-8 px-2.5 rounded-full text-xs"
            >
              <option value={1}>1개</option>
              <option value={3}>3개</option>
              <option value={5}>5개</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={aiTopic}
              onChange={(e) => setAiTopic(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter' && !aiBusyKey) {
                  e.preventDefault();
                  void handleRunAiBatch();
                }
              }}
              placeholder={aiTopicPlaceholder}
              className="kora-input flex-1 min-w-0 h-10 px-3 rounded-2xl text-xs"
            />
            <button
              type="button"
              disabled={Boolean(aiBusyKey)}
              onClick={() => void handleRunAiBatch()}
              className="kora-btn-primary h-10 px-4 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-45"
            >
              생성
            </button>
          </div>
        </div>
      )}

      {/* Horizontal 1-Row Category Filter Chips */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
        {FILTER_OPTIONS.map((opt) => {
          const selected = activeFilter === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setActiveFilter(opt.id)}
              className={`h-8 px-3 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                selected
                  ? 'kora-btn-tonal font-semibold'
                  : 'bg-[var(--kora-surface-1)] text-slate-600 dark:text-[#9AA0A6] hover:bg-[var(--kora-surface-2)]'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Accordion Cards List */}
      {filteredEntries.length === 0 ? (
        <div className="kora-surface rounded-3xl p-8 text-center space-y-2">
          <BookOpen className="w-7 h-7 mx-auto text-slate-400" />
          <p className="text-sm font-semibold text-slate-700 dark:text-[#E3E3E3]">
            {entries.length === 0 ? '로어북 항목이 아직 없습니다' : '조건에 맞는 항목이 없습니다'}
          </p>
          <p className="text-xs text-slate-500 dark:text-[#9AA0A6]">{emptyDescription}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredEntries.map((entry) => {
            const isExpanded = Boolean(expandedIds[entry.id]);
            const cat = inferLoreCategory(entry);
            const catMeta = LOREBOOK_CATEGORY_META[cat];
            const isAlways = Boolean(entry.alwaysActive || entry.constant);
            const previewKeys = (entry.keys || []).slice(0, 3);
            const extraKeyCount = Math.max(0, (entry.keys || []).length - 3);
            const aliasCount = (entry.aliases || []).length;

            return (
              <article
                key={entry.id}
                className={`kora-surface rounded-3xl transition-opacity ${
                  entry.enabled ? '' : 'opacity-60'
                }`}
              >
                {/* Collapsed Slim Header */}
                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={isExpanded}
                  onClick={() => toggleExpanded(entry.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleExpanded(entry.id);
                    }
                  }}
                  className="px-3.5 py-3 flex items-center justify-between gap-2.5 cursor-pointer select-none"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <ChevronDown
                        className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                          isExpanded ? 'rotate-180 text-[var(--kora-accent-text)]' : ''
                        }`}
                      />
                      <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-[#E3E3E3] truncate">
                        {entry.name || '제목 없는 항목'}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[12px] font-semibold shrink-0 ${catMeta.badgeCls}`}
                      >
                        {catMeta.label}
                      </span>
                      {isAlways && (
                        <span className="px-2 py-0.5 rounded-full bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-[12px] font-semibold shrink-0">
                          항상
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 pl-5 overflow-hidden">
                      {previewKeys.length === 0 ? (
                        <span className="text-[12px] text-slate-400 dark:text-[#9AA0A6] truncate">
                          {entry.content
                            ? entry.content.slice(0, 48)
                            : '키워드·내용 미입력'}
                        </span>
                      ) : (
                        <>
                          {previewKeys.map((k, idx) => (
                            <span
                              key={`${k}-${idx}`}
                              className="px-1.5 py-0.5 rounded-md bg-[var(--kora-surface-2)] text-[12px] font-mono text-slate-600 dark:text-[#C4C7C5] truncate max-w-[96px]"
                            >
                              {k}
                            </span>
                          ))}
                          {extraKeyCount > 0 && (
                            <span className="text-[12px] text-slate-400 shrink-0">
                              +{extraKeyCount}
                            </span>
                          )}
                          {aliasCount > 0 && (
                            <span className="text-[12px] text-slate-400 shrink-0">
                              · 별칭 {aliasCount}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Material 3 Active Toggle */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={entry.enabled}
                    aria-label={`${entry.name || '항목'} 활성화 전환`}
                    data-checked={entry.enabled ? 'true' : 'false'}
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateEntry(entry.id, { enabled: !entry.enabled });
                    }}
                    className="kora-toggle shrink-0"
                  >
                    <span
                      className={`inline-block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                        entry.enabled ? 'translate-x-5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                {/* Expanded Detail Editor */}
                {isExpanded && (
                  <div className="px-3.5 pb-3.5 pt-1 border-t border-black/5 dark:border-white/[0.06] space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2">
                      <div className="sm:col-span-2 space-y-1">
                        <label className="block text-[12px] text-slate-500 dark:text-[#9AA0A6]">
                          항목 제목
                        </label>
                        <input
                          type="text"
                          value={entry.name}
                          onChange={(e) =>
                            onUpdateEntry(entry.id, { name: e.target.value })
                          }
                          placeholder="항목 이름"
                          className="kora-input w-full h-9 px-3 rounded-xl text-xs font-semibold text-slate-900 dark:text-[#E3E3E3]"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[12px] text-slate-500 dark:text-[#9AA0A6]">
                          카테고리
                        </label>
                        <select
                          value={cat}
                          onChange={(e) =>
                            onUpdateEntry(entry.id, {
                              category: e.target.value as LorebookCategory,
                            })
                          }
                          className="kora-input w-full h-9 px-2.5 rounded-xl text-xs"
                        >
                          <option value="general">일반</option>
                          <option value="character">인물</option>
                          <option value="location">장소</option>
                          <option value="faction">세력/집단</option>
                          <option value="event">사건/역사</option>
                          <option value="rule">규칙/설정</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label className="block text-[12px] text-slate-500 dark:text-[#9AA0A6]">
                          발동 키워드 · 쉼표 구분
                        </label>
                        <CommaTokenInput
                          values={entry.keys || []}
                          onCommit={(keys) => onUpdateEntry(entry.id, { keys })}
                          placeholder="예: 중앙 광장, 기록관, 협의회"
                          className="kora-input w-full h-9 px-3 rounded-xl text-xs font-mono"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[12px] text-slate-500 dark:text-[#9AA0A6]">
                          별칭 · 동의어 · 쉼표 구분
                        </label>
                        <CommaTokenInput
                          values={entry.aliases || []}
                          onCommit={(aliases) => onUpdateEntry(entry.id, { aliases })}
                          placeholder="예: 광장, 옛 기록실, 본부"
                          className="kora-input w-full h-9 px-3 rounded-xl text-xs font-mono"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-[#C4C7C5] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isAlways}
                          onChange={(e) =>
                            onUpdateEntry(entry.id, {
                              alwaysActive: e.target.checked,
                              constant: e.target.checked,
                            })
                          }
                          className="accent-[var(--kora-accent)]"
                        />
                        <span>항상 포함 (1계층 핵심 유지)</span>
                      </label>

                      <div className="flex items-center gap-1.5">
                        <span className="text-[12px] text-slate-500 dark:text-[#9AA0A6]">
                          순서
                        </span>
                        <input
                          type="number"
                          value={entry.insertionOrder}
                          onChange={(e) =>
                            onUpdateEntry(entry.id, {
                              insertionOrder: Number(e.target.value) || 0,
                            })
                          }
                          className="kora-input w-16 h-8 px-2 rounded-lg text-xs font-mono text-center"
                        />
                      </div>
                    </div>

                    <textarea
                      rows={4}
                      value={entry.content}
                      onChange={(e) =>
                        onUpdateEntry(entry.id, { content: e.target.value })
                      }
                      placeholder={contentPlaceholder}
                      className="kora-input w-full rounded-2xl p-3 text-xs sm:text-sm text-slate-900 dark:text-[#E3E3E3] leading-relaxed"
                    />
                    {settings && (
                      <MlKitTextAssistBar
                        value={entry.content}
                        onChange={(next) => onUpdateEntry(entry.id, { content: next })}
                        settings={settings}
                        models={models}
                        actions={['stt', 'proofread', 'rewrite', 'summarize']}
                        summarizeInputType="article"
                        compact
                      />
                    )}

                    {/* Single-Row Card Action Bar */}
                    <div className="flex items-center justify-between gap-1.5 pt-0.5 relative">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {onAiEntryAction && (
                          <>
                            <button
                              type="button"
                              disabled={Boolean(aiBusyKey)}
                              onClick={() => void onAiEntryAction(entry, 'edit')}
                              className="kora-btn-tonal h-8 px-3 rounded-full text-[12px] font-semibold flex items-center gap-1 whitespace-nowrap disabled:opacity-45"
                            >
                              <Wand2
                                className={`w-3 h-3 shrink-0 ${
                                  aiBusyKey === `lore-${entry.id}-edit` ? 'animate-spin' : ''
                                }`}
                              />
                              <span>AI 수정</span>
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(aiBusyKey)}
                              onClick={() => void onAiEntryAction(entry, 'regenerate')}
                              className="kora-btn-glass h-8 px-3 rounded-full text-[12px] font-medium text-slate-700 dark:text-[#E3E3E3] flex items-center gap-1 whitespace-nowrap disabled:opacity-45"
                            >
                              <RefreshCw
                                className={`w-3 h-3 shrink-0 ${
                                  aiBusyKey === `lore-${entry.id}-regenerate`
                                    ? 'animate-spin'
                                    : ''
                                }`}
                              />
                              <span>재생성</span>
                            </button>
                          </>
                        )}
                      </div>

                      <div className="relative shrink-0">
                        <button
                          type="button"
                          aria-expanded={cardMenuId === entry.id}
                          onClick={(e) => {
                            if (cardMenuId === entry.id) {
                              setCardMenuId(null);
                              setCardMenuAnchorEl(null);
                            } else {
                              setCardMenuAnchorEl(e.currentTarget);
                              setCardMenuId(entry.id);
                            }
                          }}
                          className="kora-btn-glass h-8 w-8 rounded-full flex items-center justify-center text-slate-500 dark:text-[#C4C7C5]"
                          aria-label="항목 더보기"
                        >
                          <MoreVertical className="w-3.5 h-3.5" />
                        </button>

                        <AnchoredPortalPopover
                          open={cardMenuId === entry.id}
                          anchorEl={cardMenuAnchorEl}
                          onClose={() => {
                            setCardMenuId(null);
                            setCardMenuAnchorEl(null);
                          }}
                          align="end"
                          side="top"
                          role="menu"
                          className="kora-sheet w-36 rounded-2xl p-1.5 space-y-0.5 shadow-xl"
                        >
                          {onDuplicateEntry && (
                            <button
                              type="button"
                              onClick={() => {
                                setCardMenuId(null);
                                setCardMenuAnchorEl(null);
                                onDuplicateEntry(entry);
                              }}
                              className="w-full h-8 px-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/[0.06] text-xs text-slate-700 dark:text-[#E3E3E3] flex items-center gap-2"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>복제</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setCardMenuId(null);
                              setCardMenuAnchorEl(null);
                              onDeleteEntry(entry.id);
                            }}
                            className="w-full h-8 px-2.5 rounded-xl hover:bg-rose-500/10 text-xs text-rose-500 flex items-center gap-2"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>삭제</span>
                          </button>
                        </AnchoredPortalPopover>
                      </div>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
