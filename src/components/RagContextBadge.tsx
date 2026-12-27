import React, { useState } from 'react';
import { ChevronRight, Database, GitBranch, Layers, X } from 'lucide-react';
import { useOverlayBackHandler } from '../utils/backNavigation';
import type {
  UnifiedRagHit,
  UnifiedRagResult,
  UnifiedRagRuntimeProfile,
  UnifiedRagSourceType,
} from '../utils/unifiedRagEngine';

interface RagContextBadgeProps {
  result: UnifiedRagResult | null | undefined;
  ragEnabled?: boolean;
  label?: string;
  compact?: boolean;
  onToggleRag?: () => void;
  onOpenLogs?: () => void;
}

const RUNTIME_LABELS: Record<UnifiedRagRuntimeProfile, string> = {
  litert: 'LiteRT-LM',
  llama: 'llama.cpp',
  aicore: 'Gemini Nano',
  api: '원격 API',
};

const SOURCE_LABELS: Record<UnifiedRagSourceType, { label: string; cls: string }> = {
  char_profile: {
    label: '캐릭터',
    cls: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
  },
  char_lore: {
    label: '로어북',
    cls: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
  },
  world_overview: {
    label: '세계관',
    cls: 'bg-teal-500/15 text-teal-600 dark:text-teal-300',
  },
  world_lore: {
    label: '공유 로어',
    cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
  },
  ltm: {
    label: '장기기억',
    cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
  },
  knowledge_doc: {
    label: '문서',
    cls: 'bg-violet-500/15 text-violet-600 dark:text-violet-300',
  },
};

const TIER_META: Record<1 | 2 | 3, { title: string; badge: string }> = {
  1: { title: '1계층 · 핵심 뼈대 · 항상 포함', badge: '핵심' },
  2: { title: '2계층 · 직접 관련 검색', badge: '연관 검색' },
  3: { title: '3계층 · 1-hop 연쇄 확장', badge: '1-hop' },
};

export const RagContextBadge: React.FC<RagContextBadgeProps> = ({
  result,
  ragEnabled = true,
  label = '통합 RAG',
  compact = false,
  onToggleRag,
  onOpenLogs,
}) => {
  const [open, setOpen] = useState(false);
  useOverlayBackHandler(open, () => setOpen(false));

  const hitCount = result?.hits.length ?? 0;
  const tier3Count = result?.tierCounts.tier3 ?? 0;
  const usedTok = result?.totalTokensUsed ?? 0;
  const budgetTok = result?.tokenBudget ?? 0;
  const budgetPct = budgetTok > 0 ? Math.min(100, Math.round((usedTok / budgetTok) * 100)) : 0;
  const emptyReason = result?.emptyReason;
  const isWaitingEmpty =
    ragEnabled &&
    hitCount === 0 &&
    (!result || emptyReason === 'no_scoped_data' || emptyReason === 'no_indexed_data');
  const pillStatusText = !ragEnabled
    ? '꺼짐'
    : isWaitingEmpty
      ? '대기'
      : `${hitCount}건`;

  const retrievalModeLabel =
    result?.retrievalMode === 'hybrid_rrf'
      ? '하이브리드 벡터 · 어간 검색'
      : result?.retrievalMode === 'hybrid_embedding'
        ? '시맨틱 + 키워드'
        : '어근 유사도 + 메인 모델 자율 검색';

  const scopedCount =
    result?.scopedCandidateCount ?? result?.trace?.scopedCandidates ?? 0;
  const totalIndexed =
    result?.totalIndexedCount ?? result?.trace?.totalIndexed ?? 0;

  const groupedByTier: Array<{ tier: 1 | 2 | 3; items: UnifiedRagHit[] }> = (
    [1, 2, 3] as const
  )
    .map((tier) => ({
      tier,
      items: (result?.hits || []).filter((h) => h.tier === tier),
    }))
    .filter((g) => g.items.length > 0);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`kora-press inline-flex items-center gap-1.5 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors ${
          compact ? 'h-8 px-2.5' : 'h-8 px-3'
        } ${
          ragEnabled
            ? 'bg-[var(--kora-surface-1)] hover:bg-[var(--kora-surface-2)] text-slate-700 dark:text-[#E3E3E3]'
            : 'bg-[var(--kora-surface-1)] text-slate-400 dark:text-[#9AA0A6]'
        }`}
        title="이번 턴 통합 RAG 참조 청크 보기"
      >
        <Database
          className={`w-3 h-3 shrink-0 ${
            ragEnabled ? 'text-[var(--kora-accent-text)]' : 'text-slate-400'
          }`}
        />
        <span>
          {label} {pillStatusText}
        </span>
        {ragEnabled && tier3Count > 0 && (
          <span className="px-1.5 py-0.5 rounded-full bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-[12px] font-semibold">
            1-hop +{tier3Count}
          </span>
        )}
        {ragEnabled && usedTok > 0 && !compact && (
          <span className="font-mono text-[12px] text-slate-500 dark:text-[#9AA0A6] tabular-nums">
            ~{usedTok}t
          </span>
        )}
      </button>

      {open && (
        <div
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="kora-sheet w-full sm:max-w-lg max-h-[82dvh] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden pb-[max(1rem,var(--safe-bottom))]"
          >
            <div className="px-5 py-4 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-[#E3E3E3] flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                  <span>통합 계층형 RAG 참조 현황</span>
                </h3>
                <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6] mt-0.5 truncate">
                  {result
                    ? `${retrievalModeLabel} · ${RUNTIME_LABELS[result.runtimeProfile]} · 후보 ${scopedCount}/${totalIndexed}개 · ${result.trace.durationMs}ms`
                    : '아직 실행된 RAG 검색 결과가 없습니다.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="kora-press touch-target -mr-2 rounded-full flex items-center justify-center text-slate-500 dark:text-[#C4C7C5]"
                aria-label="닫기"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-5 pb-3 space-y-2 shrink-0">
              {result && (
                <div className="rounded-2xl bg-[var(--kora-surface-1)] p-3 space-y-2">
                  <div className="flex items-center justify-between text-[12px] gap-2">
                    <span className="text-slate-600 dark:text-[#C4C7C5] font-medium truncate">
                      적응형 토큰 예산 · {RUNTIME_LABELS[result.runtimeProfile]}
                    </span>
                    <span className="font-mono tabular-nums text-[var(--kora-accent-text)] font-semibold shrink-0">
                      ~{usedTok.toLocaleString()} / {budgetTok.toLocaleString()} tok · {budgetPct}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-900/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[var(--kora-accent)] transition-all duration-200"
                      style={{ width: `${budgetPct}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                    <span className="kora-badge">1계층 {result.tierCounts.tier1}</span>
                    <span className="kora-badge">2계층 {result.tierCounts.tier2}</span>
                    <span className="kora-badge-accent">
                      1-hop 확장 {result.tierCounts.tier3}
                    </span>
                    <span className="kora-badge">{retrievalModeLabel}</span>
                  </div>
                </div>
              )}

              {(onToggleRag || onOpenLogs) && (
                <div className="flex items-center gap-2">
                  {onToggleRag && (
                    <button
                      type="button"
                      onClick={onToggleRag}
                      className={`h-8 px-3 rounded-full text-[12px] font-semibold ${
                        ragEnabled
                          ? 'kora-btn-primary'
                          : 'kora-btn-glass text-slate-600 dark:text-[#C4C7C5]'
                      }`}
                    >
                      {ragEnabled ? '통합 RAG ON' : '통합 RAG OFF'}
                    </button>
                  )}
                  {onOpenLogs && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onOpenLogs();
                      }}
                      className="kora-btn-glass h-8 px-3 rounded-full text-[12px] font-semibold text-slate-700 dark:text-[#E3E3E3] inline-flex items-center gap-1"
                    >
                      <span>상세 로그 보기</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto px-5 pb-4 space-y-3">
              {groupedByTier.length === 0 ? (
                <div className="rounded-2xl bg-[var(--kora-surface-1)] p-6 text-center text-xs text-slate-500 dark:text-[#9AA0A6] leading-relaxed">
                  {!ragEnabled
                    ? '통합 RAG가 비활성화되어 있습니다.'
                    : emptyReason === 'no_scoped_data' || emptyReason === 'no_indexed_data'
                      ? '현재 캐릭터에 등록된 로어북이나 누적된 장기기억이 아직 없습니다. 대화가 쌓여 기억이 생성되거나 로어북을 등록하면 자동 반영됩니다.'
                      : emptyReason === 'no_query_match'
                        ? `검색 대상 청크 ${scopedCount}개 중 이번 입력과 직접 겹친 항목이 없습니다. 필요한 경우 메인 모델이 대화 중 스스로 로어북과 기억을 재검색합니다.`
                        : '아직 실행된 통합 RAG 검색 결과가 없습니다.'}
                </div>
              ) : (
                groupedByTier.map((group) => (
                  <div key={group.tier} className="space-y-1.5">
                    <p className="text-[12px] font-semibold text-slate-500 dark:text-[#9AA0A6] px-1">
                      {TIER_META[group.tier].title} · {group.items.length}건
                    </p>
                    <div className="space-y-1.5">
                      {group.items.map((hit) => {
                        const srcMeta = SOURCE_LABELS[hit.chunk.sourceType];
                        return (
                          <div
                            key={hit.chunk.id}
                            className="rounded-2xl bg-[var(--kora-surface-1)] p-3 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[12px] font-semibold shrink-0 ${srcMeta.cls}`}
                                >
                                  {srcMeta.label}
                                </span>
                                <span className="text-xs font-semibold text-slate-900 dark:text-[#E3E3E3] truncate">
                                  {hit.chunk.title}
                                </span>
                              </div>
                              <span className="text-[12px] font-mono text-slate-500 dark:text-[#9AA0A6] shrink-0 tabular-nums">
                                {hit.score}점 · ~{hit.chunk.tokenCost}t
                              </span>
                            </div>

                            {hit.hopFromTitle && (
                              <p className="text-[12px] text-[var(--kora-accent-text)] flex items-center gap-1">
                                <GitBranch className="w-3 h-3 shrink-0" />
                                <span>연쇄 참조 출처 · {hit.hopFromTitle}</span>
                              </p>
                            )}

                            <p className="text-[12px] text-slate-600 dark:text-[#C4C7C5] line-clamp-3 leading-relaxed">
                              {hit.chunk.content}
                            </p>

                            {hit.matchedTerms.length > 0 && (
                              <div className="flex flex-wrap gap-1 pt-0.5">
                                {hit.matchedTerms.map((term, idx) => (
                                  <span
                                    key={`${hit.chunk.id}-t-${idx}`}
                                    className="px-1.5 py-0.5 rounded-md bg-black/5 dark:bg-white/[0.06] text-[12px] text-slate-500 dark:text-[#9AA0A6]"
                                  >
                                    #{term}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
