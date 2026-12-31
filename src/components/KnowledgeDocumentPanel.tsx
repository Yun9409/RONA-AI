import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Download,
  FileText,
  Loader2,
  Power,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { EmbeddingProviderChoice, EngineSettings } from '../types/studio';
import { SkeletonRowList } from './MotionPrimitives';
import {
  deleteKnowledgeDocument,
  ingestKnowledgeDocument,
  KNOWLEDGE_DOCS_CHANGED_EVENT,
  listKnowledgeDocuments,
  type StoredKnowledgeDocument,
} from '../utils/koreanDocumentStore';
import {
  cancelPcEmbeddingInstall,
  fetchPcEmbeddingCatalog,
  fetchPcEmbeddingInstallStatus,
  fetchPcEmbeddingStatus,
  installPcEmbeddingArtifact,
  unloadPcEmbeddingServer,
  type PcEmbeddingCatalogArtifact,
  type PcEmbeddingInstallStatus,
  type PcEmbeddingStatusResponse,
} from '../utils/mobileNodeClient';
import { createBackoffVisibilityPoller } from '../utils/visibilityPolling';
import { resolvePcServerBase } from '../utils/pcServerClient';
import {
  canUsePcEmbeddingServer,
  getEffectiveEmbeddingRouting,
} from '../utils/unifiedEmbeddingRouter';
import type { KnowledgeDocumentScope } from '../utils/unifiedRagEngine';

interface KnowledgeDocumentPanelProps {
  scope: KnowledgeDocumentScope;
  targetId?: string;
  targetLabel?: string;
  settings: EngineSettings;
  onUpdateSettings?: (patch: Partial<EngineSettings>) => void;
  showPcEmbeddingCard?: boolean;
  onNotice?: (msg: string) => void;
}

const SCOPE_TITLE_MAP: Record<KnowledgeDocumentScope, string> = {
  global: '전역 지식 문서 보관함',
  worldview: '세계관 참고 문서',
  character: '캐릭터 참고 문서',
};

const SCOPE_DESC_MAP: Record<KnowledgeDocumentScope, string> = {
  global: 'PDF, TXT, MD 문서를 올려 두면 모든 대화에서 하이브리드 검색과 자율 도구로 자동 참조됩니다.',
  worldview: '이 세계관을 공유하는 캐릭터와 그룹 대화에서만 참조되는 참고 문서입니다.',
  character: '이 캐릭터와의 대화에서만 참조되는 전용 참고 문서입니다.',
};

export const KnowledgeDocumentPanel: React.FC<KnowledgeDocumentPanelProps> = ({
  scope,
  targetId,
  targetLabel,
  settings,
  onUpdateSettings,
  showPcEmbeddingCard = false,
  onNotice,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [docs, setDocs] = useState<StoredKnowledgeDocument[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);

  // PC BGE-M3 제로 VRAM 임베딩 상태
  const [pcStatus, setPcStatus] = useState<PcEmbeddingStatusResponse | null>(null);
  const [pcCatalog, setPcCatalog] = useState<PcEmbeddingCatalogArtifact[]>([]);
  const [installState, setInstallState] = useState<PcEmbeddingInstallStatus | null>(null);
  const [loadingPc, setLoadingPc] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const pcEmbeddingAllowed = canUsePcEmbeddingServer(settings);
  const pcServerBase = resolvePcServerBase(settings);
  const hypaMemoryUrl = pcServerBase ? `${pcServerBase}/v1/embeddings` : '';
  const embRouting = getEffectiveEmbeddingRouting(settings);

  const refreshDocs = useCallback(async () => {
    setLoadingDocs(true);
    try {
      const list = await listKnowledgeDocuments({ scope, targetId });
      setDocs(list);
    } finally {
      setLoadingDocs(false);
    }
  }, [scope, targetId]);

  useEffect(() => {
    void refreshDocs();
  }, [refreshDocs]);

  useEffect(() => {
    const onChanged = () => void refreshDocs();
    window.addEventListener(KNOWLEDGE_DOCS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(KNOWLEDGE_DOCS_CHANGED_EVENT, onChanged);
  }, [refreshDocs]);

  const refreshPcEmbeddingInfo = useCallback(async () => {
    if (!showPcEmbeddingCard || !pcEmbeddingAllowed) {
      setPcStatus(null);
      setPcCatalog([]);
      return;
    }
    setLoadingPc(true);
    try {
      const [st, cat] = await Promise.all([
        fetchPcEmbeddingStatus(settings),
        fetchPcEmbeddingCatalog(settings),
      ]);
      setPcStatus(st);
      setPcCatalog(cat.artifacts || []);
      setInstallState(cat.installStatus || null);
    } catch {
      setPcStatus(null);
    } finally {
      setLoadingPc(false);
    }
  }, [showPcEmbeddingCard, pcEmbeddingAllowed, settings]);

  useEffect(() => {
    void refreshPcEmbeddingInfo();
  }, [refreshPcEmbeddingInfo]);

  useEffect(() => {
    if (!showPcEmbeddingCard || !pcEmbeddingAllowed || !installState?.running) return;
    return createBackoffVisibilityPoller(
      async () => {
        try {
          const next = await fetchPcEmbeddingInstallStatus(settings);
          setInstallState(next);
          if (!next.running) {
            void refreshPcEmbeddingInfo();
          }
          return true;
        } catch {
          return false;
        }
      },
      1000,
      { runOnResume: true }
    );
  }, [showPcEmbeddingCard, pcEmbeddingAllowed, installState?.running, settings, refreshPcEmbeddingInfo]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;

    setUploading(true);
    setErrorMsg('');
    setStatusMsg('');
    let addedCount = 0;
    const warnings: string[] = [];

    try {
      for (const file of files) {
        const ab = await file.arrayBuffer();
        const bytes = new Uint8Array(ab);
        const res = await ingestKnowledgeDocument({
          fileName: file.name,
          mimeType: file.type,
          bytes,
          scope,
          targetId,
          settings,
        });
        if (res.ok) {
          addedCount += 1;
        } else {
          warnings.push(`${file.name}: ${res.warning}`);
        }
      }
      await refreshDocs();
      if (addedCount > 0) {
        const msg = `지식 문서 ${addedCount}건을 색인했습니다.`;
        setStatusMsg(msg);
        onNotice?.(msg);
      }
      if (warnings.length > 0) {
        setErrorMsg(warnings.join(' · '));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '문서 처리 중 오류가 발생했습니다.');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteDoc = async (doc: StoredKnowledgeDocument) => {
    await deleteKnowledgeDocument(doc.docId);
    if (expandedDocId === doc.docId) setExpandedDocId(null);
    await refreshDocs();
    const msg = `${doc.docTitle} 문서를 삭제했습니다.`;
    setStatusMsg(msg);
    onNotice?.(msg);
  };

  const handleInstallArtifact = async (artifactId: string) => {
    setErrorMsg('');
    try {
      const res = await installPcEmbeddingArtifact(settings, [artifactId]);
      if (res.status) setInstallState(res.status);
      if (!res.accepted && res.error) {
        setErrorMsg(res.error);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '임베딩 모델 설치 요청에 실패했습니다.');
    }
  };

  const handleCancelInstall = async () => {
    try {
      const next = await cancelPcEmbeddingInstall(settings);
      setInstallState(next);
    } catch {
      /* ignore */
    }
  };

  const handleUnloadServer = async () => {
    try {
      await unloadPcEmbeddingServer(settings);
      await refreshPcEmbeddingInfo();
      setStatusMsg('PC 임베딩 서브 서버를 언로드했습니다.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '임베딩 서브 서버 종료에 실패했습니다.');
    }
  };

  const handleCopyHypaUrl = async () => {
    if (!hypaMemoryUrl) return;
    try {
      await navigator.clipboard.writeText(hypaMemoryUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      setErrorMsg('클립보드 복사에 실패했습니다.');
    }
  };

  const headingTitle = targetLabel
    ? `${SCOPE_TITLE_MAP[scope]} · ${targetLabel}`
    : SCOPE_TITLE_MAP[scope];

  return (
    <div className="space-y-3" data-testid={`knowledge-doc-panel-${scope}`}>
      {showPcEmbeddingCard && (
        <div className="kora-glass-tile rounded-2xl p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              <Database className="w-4 h-4 text-[var(--kora-accent)] shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-[#E3E3E3]">
                  통합 한국어 시맨틱 임베딩
                </p>
                <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6]">
                  보조 모델 꺼짐 상태에서도 PC BGE-M3 제로 VRAM 또는 모바일 EmbeddingGemma로 동작합니다.
                </p>
              </div>
            </div>
            {pcEmbeddingAllowed && (
              <button
                type="button"
                onClick={() => void refreshPcEmbeddingInfo()}
                disabled={loadingPc}
                className="kora-press h-8 px-2.5 rounded-xl bg-[var(--kora-surface-2)] text-[12px] font-medium text-slate-700 dark:text-[#E3E3E3] inline-flex items-center gap-1"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingPc ? 'animate-spin' : ''}`} />
                <span>상태 갱신</span>
              </button>
            )}
          </div>

          {onUpdateSettings && (
            <select
              aria-label="통합 한국어 시맨틱 임베딩 방식"
              value={embRouting.enabled === false ? 'lexical_only' : embRouting.provider}
              onChange={(e) => {
                const next = e.target.value as EmbeddingProviderChoice;
                onUpdateSettings({
                  embeddingRouting: {
                    ...embRouting,
                    enabled: next !== 'lexical_only',
                    provider: next,
                  },
                });
              }}
              className="kora-input min-h-[40px] w-full px-3 rounded-xl text-xs font-medium text-slate-900 dark:text-[#E3E3E3]"
            >
              <option value="auto_korean_best">자동 최적 · PC BGE-M3 / 모바일 EmbeddingGemma</option>
              <option value="pc_bge_m3">PC BGE-M3 제로 VRAM</option>
              <option value="ondevice_embedding_gemma">모바일 EmbeddingGemma</option>
              <option value="lexical_only">어휘 · 어간 검색만</option>
            </select>
          )}

          {pcEmbeddingAllowed && (
            <div className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-[#E3E3E3]">
                    PC BGE-M3 제로 VRAM 임베딩 모델
                  </p>
                  <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6]">
                    {pcStatus
                      ? `${pcStatus.message} · GPU VRAM 점유 0 MB`
                      : 'PC 서버 임베딩 상태를 확인하고 있습니다.'}
                  </p>
                </div>
                {pcStatus?.running && (
                  <button
                    type="button"
                    onClick={() => void handleUnloadServer()}
                    className="kora-press h-8 px-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 text-[12px] font-semibold inline-flex items-center gap-1"
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>언로드</span>
                  </button>
                )}
              </div>

              {installState?.running && (
                <div className="rounded-xl bg-[var(--kora-accent-soft)] p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="font-medium text-[var(--kora-accent-text)] truncate">
                      {installState.message || '모델 내려받는 중'}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono tabular-nums text-[var(--kora-accent-text)]">
                        {installState.percent}%
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCancelInstall()}
                        className="p-1 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 text-slate-600 dark:text-slate-300"
                        aria-label="다운로드 취소"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[var(--kora-accent)] transition-all duration-200"
                      style={{ width: `${Math.max(2, Math.min(100, installState.percent))}%` }}
                    />
                  </div>
                </div>
              )}

              {pcCatalog.length > 0 && (
                <div className="space-y-2">
                  {pcCatalog.map((art) => (
                    <div
                      key={art.id}
                      className="flex items-center justify-between gap-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-800 dark:text-[#E3E3E3] truncate">
                          {art.name}
                        </p>
                        <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6]">
                          {art.sizeHint} · {art.dimensions}차원 · 컨텍스트 {art.contextLength}
                        </p>
                      </div>
                      {art.installed ? (
                        <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[12px] font-semibold shrink-0 inline-flex items-center gap-1">
                          <Check className="w-3 h-3" />
                          <span>설치됨</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={Boolean(installState?.running)}
                          onClick={() => void handleInstallArtifact(art.id)}
                          className="kora-press h-8 px-3 rounded-xl bg-[var(--kora-accent)] hover:bg-[var(--kora-accent-hover)] disabled:opacity-50 text-[var(--kora-accent-ink)] text-[12px] font-semibold shrink-0 inline-flex items-center gap-1"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>원클릭 설치</span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {hypaMemoryUrl && (
                <div className="rounded-xl bg-[var(--kora-accent-soft)] px-3 py-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[12px] font-semibold text-[var(--kora-accent-text)]">
                      RisuAI HypaMemory 임베딩 연동 주소
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleCopyHypaUrl()}
                      className="kora-press h-7 px-2.5 rounded-lg bg-[var(--kora-accent)] hover:bg-[var(--kora-accent-hover)] text-[var(--kora-accent-ink)] text-[12px] font-semibold inline-flex items-center gap-1 shrink-0"
                    >
                      {copiedUrl ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedUrl ? '복사됨' : '주소 복사'}</span>
                    </button>
                  </div>
                  <p className="font-mono text-[12px] text-slate-700 dark:text-slate-200 break-all select-all">
                    {hypaMemoryUrl}
                  </p>
                  <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6]">
                    RisuAI HypaMemory 커스텀 임베딩 URL에 붙여넣으면 PC BGE-M3를 함께 사용할 수 있습니다.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 한국어 PDF · TXT · MD 문서 업로드 및 목록 */}
      <div className="kora-glass-tile rounded-2xl p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-[var(--kora-accent)] shrink-0" />
              <p className="text-xs font-semibold text-slate-900 dark:text-[#E3E3E3] truncate">
                {headingTitle}
              </p>
              <span className="px-2 py-0.5 rounded-full bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-[12px] font-semibold shrink-0">
                {docs.length}건
              </span>
            </div>
            <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6] mt-0.5">
              {SCOPE_DESC_MAP[scope]}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
              multiple
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="kora-press h-9 px-3.5 rounded-xl bg-[var(--kora-accent)] hover:bg-[var(--kora-accent-hover)] disabled:opacity-60 text-[var(--kora-accent-ink)] text-xs font-semibold inline-flex items-center gap-1.5"
            >
              {uploading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>{uploading ? '문서 분석 중' : 'PDF · TXT · MD 추가'}</span>
            </button>
          </div>
        </div>

        {statusMsg && (
          <p className="text-[12px] font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 rounded-xl px-3 py-2">
            {statusMsg}
          </p>
        )}
        {errorMsg && (
          <p className="text-[12px] font-medium text-rose-700 dark:text-rose-300 bg-rose-500/10 rounded-xl px-3 py-2">
            {errorMsg}
          </p>
        )}

        {loadingDocs ? (
          <SkeletonRowList rows={3} className="py-1" />
        ) : docs.length === 0 ? (
          <div className="rounded-xl bg-black/[0.025] dark:bg-white/[0.03] px-3 py-4 text-center text-[12px] text-slate-500 dark:text-[#9AA0A6]">
            등록된 지식 문서가 없습니다. PDF, TXT, MD 파일을 추가하면 한글 자모 정규화 및 문장 경계 분할 후 자동 색인됩니다.
          </div>
        ) : (
          <div className="space-y-2">
            {docs.map((doc) => {
              const isOpen = expandedDocId === doc.docId;
              return (
                <div
                  key={doc.docId}
                  className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] overflow-hidden"
                >
                  <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setExpandedDocId(isOpen ? null : doc.docId)}
                      className="flex-1 min-w-0 text-left flex items-center gap-2"
                    >
                      <span className="px-1.5 py-0.5 rounded-md bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-[12px] font-bold uppercase shrink-0">
                        {doc.format}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-[#E3E3E3] truncate">
                          {doc.docTitle}
                        </p>
                        <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6]">
                          청크 {doc.chunks.length}개 · {doc.pageCount}쪽 · {doc.totalChars.toLocaleString()}자
                        </p>
                      </div>
                      {isOpen ? (
                        <ChevronUp className="w-4 h-4 text-slate-400 shrink-0 ml-auto" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 ml-auto" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteDoc(doc)}
                      className="kora-press p-2 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 shrink-0"
                      aria-label={`${doc.docTitle} 삭제`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {isOpen && (
                    <div className="border-t border-[var(--kora-border)] px-3 py-2.5 space-y-2 max-h-56 overflow-y-auto bg-black/[0.02] dark:bg-white/[0.02]">
                      {doc.chunks.slice(0, 8).map((chunk) => (
                        <div
                          key={`${doc.docId}-c-${chunk.index}`}
                          className="rounded-lg bg-[var(--kora-surface-2)] p-2 space-y-0.5"
                        >
                          <p className="text-[12px] font-semibold text-[var(--kora-accent-text)]">
                            청크 #{chunk.index + 1} · {chunk.title || doc.docTitle} · {chunk.pageStart}쪽
                          </p>
                          <p className="text-[12px] text-slate-600 dark:text-[#C4C7C5] line-clamp-3 leading-relaxed">
                            {chunk.content}
                          </p>
                        </div>
                      ))}
                      {doc.chunks.length > 8 && (
                        <p className="text-[12px] text-center text-slate-500 dark:text-[#9AA0A6]">
                          외 {doc.chunks.length - 8}개 청크가 색인되어 있습니다.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
