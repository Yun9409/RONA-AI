import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CountUpNumber } from './MotionPrimitives';
import {
  Check,
  ChevronDown,
  Download,
  Edit3,
  Maximize2,
  Minimize2,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Sliders,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {
  CharacterCard,
  ChatSession,
  EngineSettings,
  GroupChatSession,
  HypaEmbeddingMode,
  HypaInjectionFormat,
  HypaMemoryPreset,
  LocalModel,
  LtmCategory,
  LtmEntityRef,
  LtmInteractionLink,
  LtmMemoryNode,
  LtmRelationType,
  LtmSettings,
} from '../types/studio';
import {
  clampHypaPreset,
  computeBulkDeleteMemoryTargets,
  DEFAULT_HYPA_PRESETS,
  exportHypaPresetJson,
  getHypaPresetsList,
  importHypaPresetJson,
  resolveActiveHypaPreset,
  type BulkDeleteMemoryRequest,
  type BulkDeleteMemoryScope,
} from '../utils/hypaMemoryEngine';
import {
  clampLtmTurnInterval,
  inferLtmCategory,
  LTM_CATEGORY_META,
  normalizeImportedLtmNode,
  RELATION_META,
} from '../utils/ltmEngine';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { downloadBlobCrossPlatform } from '../utils/nativeFileDownload';
import { MlKitTextAssistBar, MlKitTtsButton } from './MlKitAssistWidgets';
import { LtmConstellation3DCanvas } from './LtmConstellation3DCanvas';

interface LtmConstellationViewProps {
  memories: LtmMemoryNode[];
  ltmSettings: LtmSettings;
  settings?: EngineSettings;
  models?: LocalModel[];
  characters: CharacterCard[];
  groupSessions?: GroupChatSession[];
  sessionsByChar?: Record<string, ChatSession[]>;
  userName: string;
  initialFilterSessionId?: string | null;
  onUpdateLtmSettings: (patch: Partial<LtmSettings>) => void;
  onAddMemory: (node: LtmMemoryNode) => void;
  onUpdateMemory: (node: LtmMemoryNode) => void;
  onDeleteMemory: (id: string) => void;
  onBulkDeleteMemories?: (req: BulkDeleteMemoryRequest) => void;
  onImportMemories: (nodes: LtmMemoryNode[]) => void;
  onOpenGroupChat: () => void;
  onOpenSoloChat: () => void;
  smoothMotionEnabled?: boolean;
}

type ScopeFilter = 'all' | 'solo' | 'group' | 'char_to_char';
type CategoryFilter = 'all' | LtmCategory;
type ImportanceFilter = 'all' | '3plus' | '4plus' | '5' | 'pinned';

export const LtmConstellationView: React.FC<LtmConstellationViewProps> = ({
  memories,
  ltmSettings,
  settings,
  models,
  characters,
  groupSessions = [],
  sessionsByChar = {},
  userName,
  initialFilterSessionId,
  onUpdateLtmSettings,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
  onBulkDeleteMemories,
  onImportMemories,
  onOpenGroupChat,
  onOpenSoloChat,
  smoothMotionEnabled = true,
}) => {
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [importanceFilter, setImportanceFilter] = useState<ImportanceFilter>('all');
  const [entityFilterId, setEntityFilterId] = useState<string>('all');
  const [sessionFilterId, setSessionFilterId] = useState<string>(
    initialFilterSessionId || 'all'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(
    memories[0]?.id || null
  );
  const [focusedAnchorId, setFocusedAnchorId] = useState<string | null>(null);
  const [showSourceExcerpt, setShowSourceExcerpt] = useState(false);
  const [showAllLabels, setShowAllLabels] = useState(false);
  const [autoOrbit, setAutoOrbit] = useState(true);
  const [canvasResetSignal, setCanvasResetSignal] = useState(0);
  const [fullscreenGraphOpen, setFullscreenGraphOpen] = useState(false);
  useOverlayBackHandler(fullscreenGraphOpen, () => setFullscreenGraphOpen(false));

  // Edit & Manual Add states
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState<LtmCategory>('event');
  const [editSummary, setEditSummary] = useState('');
  const [editDetail, setEditDetail] = useState('');
  const [editEmotion, setEditEmotion] = useState('');
  const [editImportance, setEditImportance] = useState<1 | 2 | 3 | 4 | 5>(3);

  const [addModalOpen, setAddModalOpen] = useState(false);
  useOverlayBackHandler(addModalOpen, () => setAddModalOpen(false));
  const [newTitle, setNewTitle] = useState('');

  // HypaMemory Preset Editor state
  const [hypaPanelOpen, setHypaPanelOpen] = useState(false);
  const [hypaDraft, setHypaDraft] = useState<HypaMemoryPreset>(() =>
    resolveActiveHypaPreset(ltmSettings)
  );
  const [hypaNotice, setHypaNotice] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  );
  const hypaImportInputRef = useRef<HTMLInputElement | null>(null);
  const hypaPresetsList = useMemo(() => getHypaPresetsList(ltmSettings), [ltmSettings]);
  const activeHypaPreset = useMemo(
    () => resolveActiveHypaPreset(ltmSettings),
    [ltmSettings]
  );

  useEffect(() => {
    setHypaDraft(activeHypaPreset);
  }, [activeHypaPreset]);

  const showHypaNotice = (msg: string) => {
    setHypaNotice(msg);
    window.setTimeout(() => setHypaNotice((prev) => (prev === msg ? null : prev)), 2600);
  };

  const showImportNotice = (kind: 'ok' | 'err', text: string) => {
    setImportNotice({ kind, text });
    window.setTimeout(
      () => setImportNotice((prev) => (prev?.text === text ? null : prev)),
      kind === 'err' ? 5000 : 3000
    );
  };

  const handleSaveHypaDraft = () => {
    const saved = clampHypaPreset({ ...hypaDraft, updatedAt: new Date().toISOString() });
    const exists = hypaPresetsList.some((p) => p.id === saved.id);
    const nextList = exists
      ? hypaPresetsList.map((p) => (p.id === saved.id ? saved : p))
      : [...hypaPresetsList, saved];
    onUpdateLtmSettings({
      hypaPresets: nextList,
      activeHypaPresetId: saved.id,
      turnInterval: Math.max(2, Math.min(20, saved.summaryIntervalTurns)),
    });
    showHypaNotice(`"${saved.name}" 하이파 프리셋을 저장했습니다.`);
  };

  const handleCreateHypaPreset = () => {
    const fresh = clampHypaPreset({
      ...DEFAULT_HYPA_PRESETS[0],
      id: `hypa-${Date.now().toString(36)}`,
      name: `하이파 프리셋 ${hypaPresetsList.length + 1}`,
      updatedAt: new Date().toISOString(),
    });
    const nextList = [...hypaPresetsList, fresh];
    onUpdateLtmSettings({
      hypaPresets: nextList,
      activeHypaPresetId: fresh.id,
    });
    setHypaDraft(fresh);
    showHypaNotice(`새 프리셋 "${fresh.name}"을 만들었습니다.`);
  };

  const handleDuplicateHypaPreset = () => {
    const dup = clampHypaPreset({
      ...hypaDraft,
      id: `hypa-${Date.now().toString(36)}`,
      name: `${hypaDraft.name} 사본`,
      updatedAt: new Date().toISOString(),
    });
    onUpdateLtmSettings({
      hypaPresets: [...hypaPresetsList, dup],
      activeHypaPresetId: dup.id,
    });
    setHypaDraft(dup);
    showHypaNotice(`"${dup.name}"으로 복제했습니다.`);
  };

  const handleDeleteHypaPreset = () => {
    if (hypaPresetsList.length <= 1) {
      showHypaNotice('최소 1개의 하이파 프리셋이 필요합니다.');
      return;
    }
    const nextList = hypaPresetsList.filter((p) => p.id !== activeHypaPreset.id);
    onUpdateLtmSettings({
      hypaPresets: nextList,
      activeHypaPresetId: nextList[0].id,
    });
    setHypaDraft(nextList[0]);
    showHypaNotice(`"${activeHypaPreset.name}" 프리셋을 삭제했습니다.`);
  };

  const handleExportHypaPreset = async () => {
    const json = exportHypaPresetJson(hypaDraft);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const safeName = (hypaDraft.name || 'hypa-preset').replace(/[\\/:*?"<>|]+/g, '_');
    await downloadBlobCrossPlatform(blob, `${safeName}.hypa.json`);
    showHypaNotice(`"${hypaDraft.name}" 프리셋을 내보냈습니다.`);
  };

  const handleImportHypaPreset = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.json$/i.test(file.name)) {
      showHypaNotice('지원하지 않는 파일 형식입니다. .json 하이파 프리셋 파일만 선택해 주세요.');
      return;
    }
    try {
      const text = await file.text();
      const imported = importHypaPresetJson(text);
      onUpdateLtmSettings({
        hypaPresets: [...hypaPresetsList, imported],
        activeHypaPresetId: imported.id,
      });
      setHypaDraft(imported);
      showHypaNotice(`"${imported.name}" 프리셋을 가져왔습니다.`);
    } catch (err) {
      showHypaNotice(err instanceof Error ? err.message : '프리셋을 불러오지 못했습니다.');
    }
  };

  // Multi-Scope Bulk Delete Modal state
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  useOverlayBackHandler(bulkDeleteOpen, () => setBulkDeleteOpen(false));
  const [bulkTab, setBulkTab] = useState<'character' | 'group' | 'all'>('character');
  const [bulkGroupSubMode, setBulkGroupSubMode] = useState<'group_all' | 'group_single'>('group_all');
  const [bulkCharId, setBulkCharId] = useState<string>(characters[0]?.id || '');
  const [bulkGroupId, setBulkGroupId] = useState<string>(groupSessions[0]?.id || '');
  const [bulkPreservePinned, setBulkPreservePinned] = useState(true);

  const bulkDeleteCountByCharId = useMemo(() => {
    const map = new Map<string, number>();
    if (!bulkDeleteOpen) return map;
    for (const c of characters) {
      map.set(
        c.id,
        computeBulkDeleteMemoryTargets(memories, sessionsByChar, groupSessions, {
          scope: 'character',
          characterId: c.id,
          preservePinned: false,
        }).matchedIds.length
      );
    }
    return map;
  }, [bulkDeleteOpen, characters, memories, sessionsByChar, groupSessions]);

  const effectiveBulkRequest: BulkDeleteMemoryRequest = useMemo(() => {
    const scope: BulkDeleteMemoryScope =
      bulkTab === 'all' ? 'all' : bulkTab === 'character' ? 'character' : bulkGroupSubMode;
    return {
      scope,
      characterId: bulkCharId || characters[0]?.id,
      groupId: bulkGroupId || groupSessions[0]?.id,
      preservePinned: bulkPreservePinned,
    };
  }, [bulkTab, bulkGroupSubMode, bulkCharId, bulkGroupId, bulkPreservePinned, characters, groupSessions]);

  const bulkTargets = useMemo(
    () =>
      computeBulkDeleteMemoryTargets(
        memories,
        sessionsByChar,
        groupSessions,
        effectiveBulkRequest
      ),
    [memories, sessionsByChar, groupSessions, effectiveBulkRequest]
  );

  const bulkScopeLabel = useMemo(() => {
    if (effectiveBulkRequest.scope === 'all') return '전체 장기 기억 (모든 캐릭터 · 그룹)';
    if (effectiveBulkRequest.scope === 'character') {
      const c = characters.find((x) => x.id === effectiveBulkRequest.characterId);
      return c ? `캐릭터: ${c.name} (1:1 기억)` : '선택 캐릭터';
    }
    if (effectiveBulkRequest.scope === 'group_all') return '그룹 채팅 전체 기억';
    const g = groupSessions.find((x) => x.id === effectiveBulkRequest.groupId);
    return g ? `그룹 방: ${g.name}` : '선택 그룹 방';
  }, [effectiveBulkRequest, characters, groupSessions]);
  const [newCategory, setNewCategory] = useState<LtmCategory>('event');
  const [newSummary, setNewSummary] = useState('');
  const [newDetail, setNewDetail] = useState('');
  const [newEmotion, setNewEmotion] = useState('신뢰');
  const [newImportance, setNewImportance] = useState<1 | 2 | 3 | 4 | 5>(3);
  const [newScope, setNewScope] = useState<'solo' | 'group'>('group');
  const [newFromId, setNewFromId] = useState('user');
  const [newToId, setNewToId] = useState(characters[0]?.id || 'user');
  const [newRelType, setNewRelType] = useState<LtmRelationType>('trust');
  const [newRelLabel, setNewRelLabel] = useState('');
  const importInputRef = useRef<HTMLInputElement>(null);

  const sessionOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; scope: 'solo' | 'group' }>();
    for (const m of memories) {
      if (!map.has(m.sessionId)) {
        map.set(m.sessionId, { id: m.sessionId, name: m.sessionName, scope: m.scope });
      }
    }
    return [...map.values()];
  }, [memories]);

  useEffect(() => {
    if (sessionFilterId !== 'all' && !sessionOptions.some((s) => s.id === sessionFilterId)) {
      setSessionFilterId('all');
    }
  }, [sessionFilterId, sessionOptions]);

  const filteredMemories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return memories.filter((m) => {
      if (scopeFilter === 'solo' && m.scope !== 'solo') return false;
      if (scopeFilter === 'group' && m.scope !== 'group') return false;
      if (
        scopeFilter === 'char_to_char' &&
        !m.interactions.some((l) => l.isCharToChar)
      ) {
        return false;
      }
      if (categoryFilter !== 'all' && inferLtmCategory(m) !== categoryFilter) {
        return false;
      }
      if (importanceFilter === '3plus' && m.importance < 3) return false;
      if (importanceFilter === '4plus' && m.importance < 4) return false;
      if (importanceFilter === '5' && m.importance < 5) return false;
      if (importanceFilter === 'pinned' && !m.pinned) return false;
      if (sessionFilterId !== 'all' && m.sessionId !== sessionFilterId) return false;
      if (entityFilterId !== 'all') {
        const hit =
          m.primaryCharId === entityFilterId ||
          m.participants.some((p) => p.id === entityFilterId) ||
          m.interactions.some(
            (l) => l.fromId === entityFilterId || l.toId === entityFilterId
          );
        if (!hit) return false;
      }
      if (q) {
        const blob = `${m.title} ${m.summary} ${m.detail} ${m.emotion} ${m.keywords.join(' ')} ${m.interactions.map((l) => `${l.fromName} ${l.toName} ${l.label}`).join(' ')}`.toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    });
  }, [memories, scopeFilter, categoryFilter, importanceFilter, sessionFilterId, entityFilterId, searchQuery]);

  const selectedMemory = useMemo(
    () =>
      filteredMemories.find((m) => m.id === selectedMemoryId) ||
      memories.find((m) => m.id === selectedMemoryId) ||
      null,
    [filteredMemories, memories, selectedMemoryId]
  );

  const startEditMemory = (mem: LtmMemoryNode) => {
    setEditingId(mem.id);
    setEditTitle(mem.title);
    setEditCategory(inferLtmCategory(mem));
    setEditSummary(mem.summary);
    setEditDetail(mem.detail);
    setEditEmotion(mem.emotion);
    setEditImportance(mem.importance);
  };

  const handleSaveEdit = () => {
    if (!selectedMemory || editingId !== selectedMemory.id) return;
    onUpdateMemory({
      ...selectedMemory,
      category: editCategory,
      title: editTitle.trim() || selectedMemory.title,
      summary: editSummary.trim() || selectedMemory.summary,
      detail: editDetail.trim() || editSummary.trim() || selectedMemory.detail,
      emotion: editEmotion.trim() || selectedMemory.emotion,
      importance: editImportance,
    });
    setEditingId(null);
  };

  const handleCreateManualMemory = () => {
    if (!newTitle.trim() || !newSummary.trim()) return;

    const resolveEntity = (id: string): LtmEntityRef => {
      if (id === 'user') return { id: 'user', name: userName || '사용자', kind: 'user' };
      const card = characters.find((c) => c.id === id);
      return {
        id,
        name: card?.name || '캐릭터',
        kind: 'char',
      };
    };

    const fromEnt = resolveEntity(newFromId);
    const toEnt = resolveEntity(newToId);
    const participants: LtmEntityRef[] =
      fromEnt.id === toEnt.id ? [fromEnt] : [fromEnt, toEnt];

    const interactions: LtmInteractionLink[] =
      fromEnt.id !== toEnt.id
        ? [
            {
              fromId: fromEnt.id,
              fromName: fromEnt.name,
              toId: toEnt.id,
              toName: toEnt.name,
              relationType: newRelType,
              label: newRelLabel.trim() || `${fromEnt.name} ↔ ${toEnt.name}의 기억`,
              sentiment: newRelType === 'conflict' ? -0.5 : 0.6,
              isCharToChar: fromEnt.kind === 'char' && toEnt.kind === 'char',
            },
          ]
        : [];

    const created: LtmMemoryNode = {
      id: `ltm-manual-${Date.now()}`,
      scope: newScope,
      sessionId: `manual-${newScope}`,
      sessionName: newScope === 'group' ? '수동 그룹 기억' : '수동 1:1 기억',
      primaryCharId: toEnt.kind === 'char' ? toEnt.id : fromEnt.kind === 'char' ? fromEnt.id : undefined,
      turnRange: [memories.length * 4 + 1, memories.length * 4 + 4],
      category: newCategory,
      title: newTitle.trim(),
      summary: newSummary.trim(),
      detail: newDetail.trim() || newSummary.trim(),
      keywords: [newEmotion.trim(), ...participants.map((p) => p.name)].filter(Boolean),
      emotion: newEmotion.trim() || '기억',
      importance: newImportance,
      participants,
      interactions,
      sourceExcerpt: '사용자가 직접 기록한 장기기억입니다.',
      createdAt: new Date().toISOString(),
    };

    onAddMemory(created);
    setSelectedMemoryId(created.id);
    setAddModalOpen(false);
    setNewTitle('');
    setNewSummary('');
    setNewDetail('');
    setNewRelLabel('');
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(memories, null, 2)], {
      type: 'application/json',
    });
    const fileName = `rona-ltm-constellation-${new Date().toISOString().slice(0, 10)}.json`;
    void downloadBlobCrossPlatform(blob, fileName, 'RonaAI').catch((err) => {
      console.error('LTM constellation export failed:', err);
    });
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.json$/i.test(file.name)) {
      showImportNotice('err', '지원하지 않는 파일 형식입니다. .json 기억 백업 파일만 선택해 주세요.');
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        const valid = parsed
          .map((item) => normalizeImportedLtmNode(item))
          .filter((item): item is LtmMemoryNode => Boolean(item));
        if (valid.length > 0) {
          onImportMemories(valid);
          showImportNotice('ok', `기억 ${valid.length}건을 가져왔습니다.`);
        } else {
          showImportNotice('err', '유효한 기억 항목이 없는 JSON 파일입니다.');
        }
      } else {
        showImportNotice('err', '기억 백업 JSON 배열 형식이 아닙니다.');
      }
    } catch {
      showImportNotice('err', 'JSON 파일을 읽지 못했습니다. 파일 형식을 확인해 주세요.');
    }
  };

  const focusStarInView = (memoryId: string) => {
    setSelectedMemoryId(memoryId);
    setFocusedAnchorId(null);
    setEditingId(null);
    setShowSourceExcerpt(false);
  };

  const handleResetAndToggleOrbit = () => {
    setFocusedAnchorId(null);
    setCanvasResetSignal((n) => n + 1);
    setAutoOrbit((v) => !v);
  };

  const renderCategoryPillBar = (darkSurface = false) => (
    <div
      className={`grid grid-cols-5 gap-1.5 w-full ${
        darkSurface
          ? 'px-3 py-2 bg-[#07080D] border-t border-white/[0.07]'
          : ''
      }`}
    >
      <button
        type="button"
        onClick={() => setCategoryFilter('all')}
        className={`min-h-[40px] w-full px-1.5 rounded-full text-[12px] font-semibold flex items-center justify-center whitespace-nowrap min-w-0 transition-colors ${
          categoryFilter === 'all'
            ? darkSurface
              ? 'bg-white/[0.14] border border-white/25 text-white'
              : 'kora-btn-primary'
            : darkSurface
              ? 'bg-white/[0.04] border border-white/[0.08] text-slate-300 hover:bg-white/[0.08]'
              : 'kora-btn-glass text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
        }`}
      >
        <span className="truncate">전체</span>
      </button>
      {(Object.keys(LTM_CATEGORY_META) as LtmCategory[]).map((cat) => {
        const meta = LTM_CATEGORY_META[cat];
        const active = categoryFilter === cat;
        return (
          <button
            key={cat}
            type="button"
            onClick={() => setCategoryFilter((prev) => (prev === cat ? 'all' : cat))}
            className={`min-h-[40px] w-full px-1 rounded-full text-[12px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0 transition-colors ${
              active
                ? darkSurface
                  ? 'bg-white/[0.14] border border-white/30 text-white'
                  : 'bg-[var(--kora-accent-soft)] border border-[var(--kora-accent)] text-[var(--kora-accent-text)]'
                : darkSurface
                  ? 'bg-white/[0.04] border border-white/[0.08] text-slate-300 hover:bg-white/[0.08]'
                  : 'kora-btn-glass text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
            }`}
          >
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: meta.color }}
            />
            <span className="truncate">{meta.label}</span>
          </button>
        );
      })}
    </div>
  );

  const renderGraphHeaderControls = (isFullscreen: boolean) => (
    <div className="flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        onClick={() => setShowAllLabels((v) => !v)}
        aria-pressed={showAllLabels}
        aria-label={showAllLabels ? '스마트 라벨 요약' : '라벨 전체 표시'}
        title={showAllLabels ? '라벨 전체 표시 켜짐' : '라벨 전체 표시'}
        className={`w-10 h-10 rounded-full border text-xs font-semibold flex items-center justify-center transition-colors ${
          showAllLabels
            ? 'border-white/35 bg-white/[0.16] text-white'
            : 'border-white/12 bg-white/[0.04] text-slate-300 hover:bg-white/[0.1]'
        }`}
      >
        T
      </button>
      <button
        type="button"
        onClick={handleResetAndToggleOrbit}
        aria-pressed={autoOrbit}
        aria-label={autoOrbit ? '시점 초기화 및 공전 정지' : '시점 초기화 및 공전 켜기'}
        title={autoOrbit ? '시점 초기화 · 자동 공전 켜짐' : '시점 초기화 · 자동 공전 꺼짐'}
        className={`w-10 h-10 rounded-full border flex items-center justify-center transition-colors ${
          autoOrbit
            ? 'border-white/25 bg-white/[0.12] text-white'
            : 'border-white/12 bg-white/[0.04] text-slate-300 hover:bg-white/[0.1]'
        }`}
      >
        <RotateCcw className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => setFullscreenGraphOpen(!isFullscreen)}
        aria-label={isFullscreen ? '전체화면 닫기' : '전체화면 확대'}
        title={isFullscreen ? '전체화면 닫기' : '전체화면 확대'}
        className="w-10 h-10 rounded-full border border-white/12 bg-white/[0.04] text-slate-200 hover:bg-white/[0.1] flex items-center justify-center transition-colors"
      >
        {isFullscreen ? (
          <Minimize2 className="w-3.5 h-3.5" />
        ) : (
          <Maximize2 className="w-3.5 h-3.5" />
        )}
      </button>
    </div>
  );

  return (
    <div className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain">
      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json,application/octet-stream,*/*"
        onChange={(e) => void handleImportJson(e)}
        className="hidden"
      />

      <div className="max-w-6xl xl:max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-[max(2rem,var(--safe-bottom))] space-y-4">
        {/* Top LTM Settings & Navigation Bar */}
        <section className="rona-glass-card rounded-2xl p-4 space-y-3">
          {importNotice && (
            <div
              role="status"
              className={`rounded-xl px-3.5 py-2 text-xs font-medium border ${
                importNotice.kind === 'err'
                  ? 'bg-rose-500/12 border-rose-500/30 text-rose-600 dark:text-rose-300'
                  : 'bg-emerald-500/12 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {importNotice.text}
            </div>
          )}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-[var(--kora-text)] tracking-tight">
                기억
              </h1>
              <p className="text-xs text-[var(--kora-text-muted)] mt-0.5 tabular-nums">
                기억 <CountUpNumber value={memories.length} suffix="개" /> · {ltmSettings.turnInterval}턴마다 자동 정리
              </p>
            </div>

            <div className="grid grid-cols-3 gap-1.5 w-full sm:w-auto">
              <button
                type="button"
                onClick={onOpenGroupChat}
                className="kora-btn-glass min-h-[40px] w-full px-2.5 sm:px-3 rounded-xl text-[12.5px] font-semibold text-[var(--kora-text)] flex items-center justify-center gap-1.5 whitespace-nowrap min-w-0"
              >
                <Users className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                <span className="truncate">그룹</span>
              </button>
              <button
                type="button"
                onClick={onOpenSoloChat}
                className="kora-btn-glass min-h-[40px] w-full px-2.5 sm:px-3 rounded-xl text-[12.5px] font-semibold text-[var(--kora-text)] flex items-center justify-center whitespace-nowrap min-w-0"
              >
                <span className="truncate">1:1 채팅</span>
              </button>
              <button
                type="button"
                onClick={() => setAddModalOpen((v) => !v)}
                className="kora-btn-primary min-h-[40px] w-full px-2.5 sm:px-3.5 rounded-xl text-[12.5px] font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap min-w-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">기억 추가</span>
              </button>
            </div>
          </div>

          {/* LTM Engine Controls */}
          <div className="pt-2.5 border-t border-slate-200/70 dark:border-white/[0.08] space-y-2.5 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                  요약
                </span>
                <select
                  value={ltmSettings.summarizerEngine ?? 'auto'}
                  onChange={(e) =>
                    onUpdateLtmSettings({
                      summarizerEngine: e.target.value as LtmSettings['summarizerEngine'],
                    })
                  }
                  aria-label="LTM 요약 모델"
                  className="kora-input min-h-[44px] flex-1 min-w-0 px-3 rounded-xl text-[13px] text-slate-800 dark:text-slate-100"
                >
                  <option value="auto">자동 선택</option>
                  <option value="main">메인 모델</option>
                  <option value="aux">보조 모델</option>
                  <option value="mlkit_summarization">기기 요약 엔진</option>
                  <option value="llm">기존 모델</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                  주입 수
                </span>
                <select
                  value={ltmSettings.maxInjectedMemories}
                  onChange={(e) =>
                    onUpdateLtmSettings({
                      maxInjectedMemories: Math.max(1, Math.min(8, Number(e.target.value) || 4)),
                    })
                  }
                  aria-label="주입 LTM 기억 수"
                  className="kora-input min-h-[44px] flex-1 min-w-0 px-3 rounded-xl text-[13px] font-mono text-slate-800 dark:text-slate-100"
                >
                  {[2, 3, 4, 5, 6, 8].map((n) => (
                    <option key={n} value={n}>
                      최대 {n}개
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-200 whitespace-nowrap min-h-[32px]">
                <input
                  type="checkbox"
                  checked={ltmSettings.enabled}
                  onChange={(e) => onUpdateLtmSettings({ enabled: e.target.checked })}
                  className="accent-[#6366F1]"
                />
                <span className="truncate">대화 기억 주입</span>
              </label>

              <label className="flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-200 whitespace-nowrap min-h-[32px]">
                <input
                  type="checkbox"
                  checked={ltmSettings.autoSummarize}
                  onChange={(e) =>
                    onUpdateLtmSettings({ autoSummarize: e.target.checked })
                  }
                  className="accent-[#6366F1]"
                />
                <span className="truncate">자동 추출</span>
              </label>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                  추출 주기
                </span>
                <div className="kora-surface grid grid-cols-6 gap-0.5 p-0.5 rounded-lg flex-1 min-w-0 max-w-xs">
                  {([2, 3, 4, 5, 8, 10] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => onUpdateLtmSettings({ turnInterval: n })}
                      className={`min-h-[38px] min-w-0 overflow-hidden px-1 rounded-md text-[12px] font-semibold tabular-nums flex items-center justify-center whitespace-nowrap transition-colors ${
                        ltmSettings.turnInterval === n
                          ? 'kora-glass-pill text-slate-900 dark:text-white'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {n}턴
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={2}
                  max={20}
                  value={ltmSettings.turnInterval}
                  onChange={(e) =>
                    onUpdateLtmSettings({
                      turnInterval: clampLtmTurnInterval(e.target.value),
                    })
                  }
                  aria-label="LTM 추출 턴 간격 직접 입력"
                  className="kora-input w-14 min-h-[44px] px-2 rounded-xl text-[13px] font-mono text-center text-slate-800 dark:text-slate-100 shrink-0"
                />
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-200 whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={ltmSettings.includeCharToCharInSolo}
                    onChange={(e) =>
                      onUpdateLtmSettings({ includeCharToCharInSolo: e.target.checked })
                    }
                    className="accent-[#6366F1]"
                  />
                  1:1에 캐릭터간 기억 포함
                </label>

                <div className="grid grid-cols-3 gap-1.5 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => importInputRef.current?.click()}
                    className="kora-btn-glass min-h-[42px] w-full min-w-0 overflow-hidden px-3 rounded-xl text-[12.5px] font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5 shrink-0" />
                    불러오기
                  </button>
                  <button
                    type="button"
                    onClick={handleExportJson}
                    disabled={memories.length === 0}
                    className="kora-btn-glass min-h-[42px] w-full px-3 rounded-xl text-[12.5px] font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    내보내기
                  </button>
                  <button
                    type="button"
                    data-testid="ltm-bulk-delete-open-btn"
                    disabled={memories.length === 0 || !onBulkDeleteMemories}
                    onClick={() => {
                      if (!bulkCharId && characters[0]) setBulkCharId(characters[0].id);
                      if (!bulkGroupId && groupSessions[0]) setBulkGroupId(groupSessions[0].id);
                      setBulkPreservePinned(true);
                      setBulkDeleteOpen(true);
                    }}
                    className="min-h-[42px] w-full px-3 rounded-xl border border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-[12.5px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    일괄 삭제
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* HypaMemory (HypaV3-Style) & Hypa Presets Section */}
        <section className="kora-surface rounded-2xl overflow-hidden">
          <input
            ref={hypaImportInputRef}
            type="file"
            accept=".json,application/json,application/octet-stream,*/*"
            onChange={(e) => void handleImportHypaPreset(e)}
            className="hidden"
          />
          <button
            type="button"
            data-testid="hypa-panel-toggle"
            onClick={() => setHypaPanelOpen((v) => !v)}
            className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Sliders className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
              <span className="text-[15px] font-bold text-slate-900 dark:text-white truncate">
                하이파메모리 · 프리셋
              </span>
              <span className="px-2 py-0.5 rounded-full bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-[12px] font-semibold whitespace-nowrap shrink-0">
                {activeHypaPreset.name}
              </span>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                hypaPanelOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {hypaPanelOpen && (
            <div className="px-4 pb-4 pt-2 border-t border-[var(--kora-border)] space-y-3.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold text-slate-900 dark:text-slate-100">
                    하이파메모리 자동 요약 · 하이브리드 주입
                  </p>
                  <p className="text-[12px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    중요 고정 기억과 최근 요약, 유사도 검색 결과를 토큰 예산 안에 조합해 대화에 반영합니다.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={ltmSettings.hypaEnabled !== false}
                  onClick={() =>
                    onUpdateLtmSettings({ hypaEnabled: ltmSettings.hypaEnabled === false })
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                    ltmSettings.hypaEnabled !== false
                      ? 'bg-[var(--kora-accent)]'
                      : 'bg-slate-300/80 dark:bg-white/15'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
                      ltmSettings.hypaEnabled !== false ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="space-y-1 block">
                  <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    활성 프리셋 선택
                  </span>
                  <select
                    value={activeHypaPreset.id}
                    onChange={(e) => {
                      const found = hypaPresetsList.find((p) => p.id === e.target.value);
                      if (found) {
                        onUpdateLtmSettings({ activeHypaPresetId: found.id });
                        setHypaDraft(found);
                      }
                    }}
                    className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[13px] text-slate-900 dark:text-white"
                  >
                    {hypaPresetsList.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 block">
                  <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    프리셋 이름
                  </span>
                  <input
                    type="text"
                    value={hypaDraft.name}
                    onChange={(e) => setHypaDraft((d) => ({ ...d, name: e.target.value }))}
                    className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[13px] text-slate-900 dark:text-white"
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                <button
                  type="button"
                  onClick={handleSaveHypaDraft}
                  className="kora-btn-primary min-h-[42px] px-2.5 rounded-xl text-[13px] font-semibold whitespace-nowrap"
                >
                  저장
                </button>
                <button
                  type="button"
                  onClick={handleCreateHypaPreset}
                  className="kora-btn-glass min-h-[42px] min-w-0 overflow-hidden px-2.5 rounded-xl text-[13px] font-semibold whitespace-nowrap"
                >
                  새 프리셋
                </button>
                <button
                  type="button"
                  onClick={handleDuplicateHypaPreset}
                  className="kora-btn-glass min-h-[42px] min-w-0 overflow-hidden px-2.5 rounded-xl text-[13px] font-semibold whitespace-nowrap"
                >
                  복제
                </button>
                <button
                  type="button"
                  onClick={handleDeleteHypaPreset}
                  className="min-h-[42px] px-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-[13px] font-semibold whitespace-nowrap"
                >
                  삭제
                </button>
                <button
                  type="button"
                  onClick={() => hypaImportInputRef.current?.click()}
                  className="kora-btn-glass min-h-[42px] min-w-0 overflow-hidden px-2.5 rounded-xl text-[13px] font-semibold whitespace-nowrap"
                >
                  가져오기
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportHypaPreset()}
                  className="kora-btn-glass min-h-[42px] min-w-0 overflow-hidden px-2.5 rounded-xl text-[13px] font-semibold whitespace-nowrap"
                >
                  내보내기
                </button>
              </div>

              <label className="space-y-1 block">
                <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                  요약 프롬프트
                </span>
                <textarea
                  rows={3}
                  value={hypaDraft.summaryPrompt}
                  onChange={(e) => setHypaDraft((d) => ({ ...d, summaryPrompt: e.target.value }))}
                  className="kora-input w-full min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-[13px] text-slate-900 dark:text-white"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                  재요약 프롬프트
                </span>
                <textarea
                  rows={3}
                  value={hypaDraft.reSummaryPrompt || ''}
                  onChange={(e) => setHypaDraft((d) => ({ ...d, reSummaryPrompt: e.target.value }))}
                  placeholder="누적 요약이 한도를 넘을 때 다시 압축할 프롬프트"
                  className="kora-input w-full min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-[13px] text-slate-900 dark:text-white"
                />
              </label>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <label className="space-y-1 block">
                  <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    요약 모델
                  </span>
                  <select
                    value={hypaDraft.summaryModelRole || 'aux'}
                    onChange={(e) =>
                      setHypaDraft((d) => ({
                        ...d,
                        summaryModelRole: e.target.value === 'main' ? 'main' : 'aux',
                      }))
                    }
                    className="kora-input w-full min-h-[44px] px-3 py-2.5 rounded-xl text-[13px]"
                  >
                    <option value="main">메인 모델</option>
                    <option value="aux">보조 모델</option>
                  </select>
                </label>

                <label className="space-y-1 block">
                  <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    메모리 토큰 비율
                  </span>
                  <input
                    type="number"
                    min={0.05}
                    max={0.95}
                    step={0.05}
                    value={hypaDraft.memoryTokensRatio ?? 0.25}
                    onChange={(e) =>
                      setHypaDraft((d) => ({
                        ...d,
                        memoryTokensRatio: Math.max(0.05, Math.min(0.95, Number(e.target.value) || 0.25)),
                      }))
                    }
                    className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[13px] font-mono tabular-nums"
                  />
                </label>

                <label className="space-y-1 block">
                  <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    추가 요약 비율
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={2}
                    step={0.05}
                    value={hypaDraft.extraSummarizationRatio ?? 0.2}
                    onChange={(e) =>
                      setHypaDraft((d) => ({
                        ...d,
                        extraSummarizationRatio: Math.max(0, Math.min(2, Number(e.target.value) || 0)),
                      }))
                    }
                    className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[13px] font-mono tabular-nums"
                  />
                </label>

                <label className="space-y-1 block">
                  <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    요약본당 최대 메시지 수
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={hypaDraft.maxChatsPerSummary ?? hypaDraft.summaryIntervalTurns}
                    onChange={(e) =>
                      setHypaDraft((d) => ({
                        ...d,
                        maxChatsPerSummary: Math.max(1, Math.min(60, Number(e.target.value) || 6)),
                      }))
                    }
                    className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[13px] font-mono tabular-nums"
                  />
                </label>

                <label className="space-y-1 block">
                  <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    쿼리 채팅 수
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={hypaDraft.queryChatCount ?? 3}
                    onChange={(e) =>
                      setHypaDraft((d) => ({
                        ...d,
                        queryChatCount: Math.max(1, Math.min(30, Number(e.target.value) || 3)),
                      }))
                    }
                    className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[13px] font-mono tabular-nums"
                  />
                </label>

                <label className="space-y-1 block">
                  <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    청크 구분자 정규식
                  </span>
                  <input
                    type="text"
                    value={hypaDraft.chunkSeparatorRegex || ''}
                    onChange={(e) =>
                      setHypaDraft((d) => ({
                        ...d,
                        chunkSeparatorRegex: e.target.value,
                      }))
                    }
                    placeholder="/(?!)/"
                    className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[13px] font-mono"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <label className="space-y-1 block">
                  <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    요약 주기
                  </span>
                  <input
                    type="number"
                    min={2}
                    max={40}
                    value={hypaDraft.summaryIntervalTurns}
                    onChange={(e) =>
                      setHypaDraft((d) => ({
                        ...d,
                        summaryIntervalTurns: Math.max(2, Math.min(40, Number(e.target.value) || 6)),
                      }))
                    }
                    className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[13px] font-mono tabular-nums"
                  />
                </label>

                <label className="space-y-1 block">
                  <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    최대 주입 토큰
                  </span>
                  <input
                    type="number"
                    min={200}
                    max={16000}
                    step={100}
                    value={hypaDraft.maxInjectTokens}
                    onChange={(e) =>
                      setHypaDraft((d) => ({
                        ...d,
                        maxInjectTokens: Math.max(200, Math.min(16000, Number(e.target.value) || 1200)),
                      }))
                    }
                    className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[13px] font-mono tabular-nums"
                  />
                </label>

                <label className="space-y-1 block">
                  <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    임베딩 방식
                  </span>
                  <select
                    value={hypaDraft.embeddingMode}
                    onChange={(e) =>
                      setHypaDraft((d) => ({
                        ...d,
                        embeddingMode: e.target.value as HypaEmbeddingMode,
                      }))
                    }
                    className="kora-input w-full min-h-[44px] px-3 py-2.5 rounded-xl text-[13px]"
                  >
                    <option value="auto">자동 선택</option>
                    <option value="api">API 임베딩</option>
                    <option value="pc_local">PC 로컬 임베딩</option>
                    <option value="ondevice">기기 직접 임베딩</option>
                    <option value="lexical">키워드 검색</option>
                  </select>
                </label>

                <label className="space-y-1 block">
                  <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    주입 형식
                  </span>
                  <select
                    value={hypaDraft.injectionFormat}
                    onChange={(e) =>
                      setHypaDraft((d) => ({
                        ...d,
                        injectionFormat: e.target.value as HypaInjectionFormat,
                      }))
                    }
                    className="kora-input w-full min-h-[44px] px-3 py-2.5 rounded-xl text-[13px]"
                  >
                    <option value="bracket">대괄호 형식</option>
                    <option value="xml">XML 태그 형식</option>
                    <option value="markdown">마크다운 형식</option>
                    <option value="plain">일반 문장 형식</option>
                  </select>
                </label>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-semibold text-slate-600 dark:text-slate-300">
                    최근 · 유사 · 무작위 메모리 비율
                  </span>
                  <span className="font-mono font-semibold text-[var(--kora-accent-text)] tabular-nums">
                    최근 {Math.round(hypaDraft.recentRatio * 100)}% · 유사 {Math.round(hypaDraft.similarityRatio * 100)}% · 무작위 {Math.round((hypaDraft.randomRatio ?? 0) * 100)}%
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1 block">
                    <span className="text-[12px] text-slate-500 dark:text-slate-400">최근 비율</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(hypaDraft.recentRatio * 100)}
                      onChange={(e) => {
                        const recent = Number(e.target.value) / 100;
                        const rand = Math.min(hypaDraft.randomRatio ?? 0, Math.max(0, 1 - recent));
                        const sim = Math.max(0, 1 - recent - rand);
                        setHypaDraft((d) => ({
                          ...d,
                          recentRatio: Number(recent.toFixed(2)),
                          similarityRatio: Number(sim.toFixed(2)),
                          randomRatio: Number(rand.toFixed(2)),
                        }));
                      }}
                      className="w-full"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[12px] text-slate-500 dark:text-slate-400">무작위 비율</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round((hypaDraft.randomRatio ?? 0) * 100)}
                      onChange={(e) => {
                        const rand = Number(e.target.value) / 100;
                        const recent = Math.min(hypaDraft.recentRatio, Math.max(0, 1 - rand));
                        const sim = Math.max(0, 1 - recent - rand);
                        setHypaDraft((d) => ({
                          ...d,
                          recentRatio: Number(recent.toFixed(2)),
                          similarityRatio: Number(sim.toFixed(2)),
                          randomRatio: Number(rand.toFixed(2)),
                        }));
                      }}
                      className="w-full"
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <label className="flex items-center gap-2 text-[12px] font-medium text-slate-700 dark:text-slate-200 min-h-[38px]">
                  <input
                    type="checkbox"
                    checked={hypaDraft.preserveOrphanedMemory !== false}
                    onChange={(e) =>
                      setHypaDraft((d) => ({ ...d, preserveOrphanedMemory: e.target.checked }))
                    }
                    className="accent-[var(--kora-accent)]"
                  />
                  <span>고아 메모리 보존</span>
                </label>
                <label className="flex items-center gap-2 text-[12px] font-medium text-slate-700 dark:text-slate-200 min-h-[38px]">
                  <input
                    type="checkbox"
                    checked={Boolean(hypaDraft.applyRegexOnRegenerate)}
                    onChange={(e) =>
                      setHypaDraft((d) => ({ ...d, applyRegexOnRegenerate: e.target.checked }))
                    }
                    className="accent-[var(--kora-accent)]"
                  />
                  <span>재생성 시 정규식 스크립트 적용</span>
                </label>
                <label className="flex items-center gap-2 text-[12px] font-medium text-slate-700 dark:text-slate-200 min-h-[38px]">
                  <input
                    type="checkbox"
                    checked={Boolean(hypaDraft.doNotSummarizeUserMessage)}
                    onChange={(e) =>
                      setHypaDraft((d) => ({ ...d, doNotSummarizeUserMessage: e.target.checked }))
                    }
                    className="accent-[var(--kora-accent)]"
                  />
                  <span>유저 메시지 요약하지 않기</span>
                </label>
              </div>

              {hypaNotice && (
                <p className="text-[12px] font-semibold text-emerald-600 dark:text-emerald-300">
                  {hypaNotice}
                </p>
              )}
            </div>
          )}
        </section>

        {/* Manual Memory Creation Form (Collapsible) */}
        {addModalOpen && (
          <section className="kora-surface rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                새 별자리 기억 직접 기록
              </h2>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="기억 제목 (예: 빗속의 약속)"
                className="kora-input h-10 px-3 rounded-xl text-xs sm:text-sm text-slate-900 dark:text-white"
              />
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as LtmCategory)}
                  aria-label="기억 카테고리"
                  className="kora-input h-10 px-2.5 rounded-xl text-xs text-slate-900 dark:text-white"
                >
                  {(Object.keys(LTM_CATEGORY_META) as LtmCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {LTM_CATEGORY_META[cat].label}
                    </option>
                  ))}
                </select>
                <select
                  value={newScope}
                  onChange={(e) => setNewScope(e.target.value as 'solo' | 'group')}
                  className="kora-input h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
                >
                  <option value="group">그룹 채팅</option>
                  <option value="solo">1:1 채팅</option>
                </select>
                <input
                  type="text"
                  value={newEmotion}
                  onChange={(e) => setNewEmotion(e.target.value)}
                  placeholder="감정 (예: 신뢰)"
                  className="kora-input flex-1 min-w-[90px] h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
                />
                <select
                  value={newImportance}
                  onChange={(e) =>
                    setNewImportance(Number(e.target.value) as 1 | 2 | 3 | 4 | 5)
                  }
                  className="kora-input h-10 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                >
                  <option value={1}>중요도 1</option>
                  <option value={2}>중요도 2</option>
                  <option value={3}>중요도 3</option>
                  <option value={4}>중요도 4</option>
                  <option value={5}>중요도 5</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={newFromId}
                onChange={(e) => setNewFromId(e.target.value)}
                className="kora-input h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
              >
                <option value="user">{userName} (사용자)</option>
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={newToId}
                onChange={(e) => setNewToId(e.target.value)}
                className="kora-input h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
              >
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                <option value="user">{userName} (사용자)</option>
              </select>
              <select
                value={newRelType}
                onChange={(e) => setNewRelType(e.target.value as LtmRelationType)}
                className="kora-input h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
              >
                {(Object.keys(RELATION_META) as LtmRelationType[]).map((key) => (
                  <option key={key} value={key}>
                    {RELATION_META[key].label}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="text"
              value={newRelLabel}
              onChange={(e) => setNewRelLabel(e.target.value)}
              placeholder="상호작용 한 줄 설명 (예: 서로의 과거를 털어놓으며 신뢰가 깊어짐)"
              className="kora-input w-full h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
            />
            <textarea
              rows={2}
              value={newSummary}
              onChange={(e) => setNewSummary(e.target.value)}
              placeholder="핵심 요약 (LLM 장기기억에 주입되는 문장)"
              className="kora-input w-full rounded-xl p-3 text-xs sm:text-sm text-slate-900 dark:text-white"
            />
            <textarea
              rows={2}
              value={newDetail}
              onChange={(e) => setNewDetail(e.target.value)}
              placeholder="상세 기록 · 별을 클릭했을 때 펼쳐지는 내용"
              className="kora-input w-full rounded-xl p-3 text-xs sm:text-sm text-slate-900 dark:text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="kora-btn-glass min-h-[40px] px-4 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleCreateManualMemory}
                disabled={!newTitle.trim() || !newSummary.trim()}
                className="kora-btn-primary min-h-[40px] px-4 rounded-xl text-xs font-semibold disabled:opacity-40"
              >
                별자리에 추가
              </button>
            </div>
          </section>
        )}

        {/* Filter Bar: Single-row 4-scope Segmented Control + Entity/Session Select */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="kora-segmented-track grid grid-cols-4 items-center gap-1 p-1 rounded-xl h-9 w-full sm:w-auto sm:min-w-[280px]">
            {(
              [
                { id: 'all', label: '전체' },
                { id: 'solo', label: '1:1' },
                { id: 'group', label: '그룹' },
                { id: 'char_to_char', label: '상호작용' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setScopeFilter(f.id)}
                className={`h-7 min-w-0 overflow-hidden px-2 rounded-[8px] text-[12px] font-semibold flex items-center justify-center whitespace-nowrap transition-colors ${
                  scopeFilter === f.id
                    ? 'kora-segmented-thumb text-[var(--kora-text)]'
                    : 'text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className={`grid ${sessionOptions.length > 0 ? 'grid-cols-2' : 'grid-cols-1'} sm:flex items-center gap-2 w-full sm:w-auto`}>
            <select
              value={entityFilterId}
              onChange={(e) => setEntityFilterId(e.target.value)}
              aria-label="인물 필터"
              className="kora-input h-9 px-2.5 rounded-xl text-xs text-slate-800 dark:text-slate-100 w-full sm:w-auto"
            >
              <option value="all">모든 인물</option>
              <option value="user">{userName} (사용자)</option>
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            {sessionOptions.length > 0 && (
              <select
                value={sessionFilterId}
                onChange={(e) => setSessionFilterId(e.target.value)}
                aria-label="대화방 필터"
                className="kora-input h-9 px-2.5 rounded-xl text-xs text-slate-800 dark:text-slate-100 w-full sm:max-w-[180px]"
              >
                <option value="all">모든 대화방</option>
                {sessionOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    [{s.scope === 'group' ? '그룹' : '1:1'}] {s.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* Importance Symmetric 5-Column Filter Bar */}
        <div className="grid grid-cols-5 gap-1.5 w-full">
          {(
            [
              { id: 'all', label: '전체' },
              { id: '3plus', label: '★3+' },
              { id: '4plus', label: '★4+' },
              { id: '5', label: '★5' },
              { id: 'pinned', label: '고정' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() =>
                setImportanceFilter((prev) => (prev === opt.id ? 'all' : opt.id))
              }
              className={`h-8 w-full px-1.5 rounded-xl text-[12px] font-semibold flex items-center justify-center whitespace-nowrap min-w-0 transition-colors ${
                importanceFilter === opt.id
                  ? 'bg-[var(--kora-accent-soft)] border border-[var(--kora-accent)] text-[var(--kora-accent-text)]'
                  : 'kora-btn-glass text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
              }`}
            >
              <span className="truncate">{opt.label}</span>
            </button>
          ))}
        </div>

        {/* MAIN 3D POINT-LIGHT GRAPH VIEWPORT + SELECTED DETAIL INSPECTOR */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <section className="lg:col-span-8 bg-[#06070B] border border-slate-200/20 dark:border-white/[0.08] rounded-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-2.5 border-b border-white/[0.08] bg-[#07080D] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <p className="text-xs font-semibold text-slate-100 truncate">
                    3D 기억 네트워크
                  </p>
                  <span className="text-[12px] font-mono tabular-nums text-slate-400 shrink-0">
                    {filteredMemories.length}개
                  </span>
                </div>
                <p className="text-[12px] text-slate-400 truncate">
                  드래그 회전 · 핀치 줌 · 광원 탭으로 연결 관계 확인
                </p>
              </div>
              {renderGraphHeaderControls(false)}
            </div>

            <LtmConstellation3DCanvas
              memories={filteredMemories}
              characters={characters}
              userName={userName}
              selectedMemoryId={selectedMemoryId}
              focusedAnchorId={focusedAnchorId}
              turnInterval={ltmSettings.turnInterval}
              smoothMotionEnabled={smoothMotionEnabled}
              showAllLabels={showAllLabels}
              autoOrbit={autoOrbit}
              resetSignal={canvasResetSignal}
              onSelectMemory={(memId) => {
                setSelectedMemoryId(memId);
                setEditingId(null);
                setShowSourceExcerpt(false);
              }}
              onToggleAnchor={(anchorId) => setFocusedAnchorId(anchorId)}
            />

            {/* Integrated Category Filter Pills */}
            {renderCategoryPillBar(true)}
          </section>

          {/* Right Detail Panel for Clicked Star */}
          <section className="lg:col-span-4 kora-surface rounded-2xl p-4 flex flex-col justify-between gap-3">
            {!selectedMemory ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-4 space-y-2">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  별을 선택해 주세요
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  기억 항목을 선택하면 요약과 관계 정보가 표시됩니다.
                </p>
              </div>
            ) : editingId === selectedMemory.id ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    기억 내용 수정
                  </h2>
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                  >
                    취소
                  </button>
                </div>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="kora-input w-full h-9 px-3 rounded-xl text-xs font-semibold text-slate-900 dark:text-white"
                />
                <div className="flex gap-2">
                  <select
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value as LtmCategory)}
                    className="kora-input h-9 px-2.5 rounded-xl text-xs text-slate-900 dark:text-white"
                  >
                    {(Object.keys(LTM_CATEGORY_META) as LtmCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {LTM_CATEGORY_META[cat].label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={editEmotion}
                    onChange={(e) => setEditEmotion(e.target.value)}
                    placeholder="감정"
                    className="kora-input flex-1 min-w-0 h-9 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
                  />
                  <select
                    value={editImportance}
                    onChange={(e) =>
                      setEditImportance(Number(e.target.value) as 1 | 2 | 3 | 4 | 5)
                    }
                    className="kora-input h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                  >
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        중요도 {n}
                      </option>
                    ))}
                  </select>
                </div>
                <textarea
                  rows={3}
                  value={editSummary}
                  onChange={(e) => setEditSummary(e.target.value)}
                  placeholder="핵심 요약"
                  className="kora-input w-full rounded-xl p-2.5 text-xs text-slate-900 dark:text-white leading-relaxed"
                />
                {settings && (
                  <MlKitTextAssistBar
                    value={editSummary}
                    onChange={setEditSummary}
                    settings={settings}
                    models={models}
                    actions={['stt', 'proofread', 'rewrite', 'summarize']}
                    summarizeInputType="conversation"
                    compact
                  />
                )}
                <textarea
                  rows={4}
                  value={editDetail}
                  onChange={(e) => setEditDetail(e.target.value)}
                  placeholder="상세 기록"
                  className="kora-input w-full rounded-xl p-2.5 text-xs text-slate-900 dark:text-white leading-relaxed"
                />
                {settings && (
                  <MlKitTextAssistBar
                    value={editDetail}
                    onChange={setEditDetail}
                    settings={settings}
                    models={models}
                    actions={['stt', 'proofread', 'rewrite', 'summarize']}
                    summarizeInputType="article"
                    compact
                  />
                )}
                <button
                  type="button"
                  onClick={handleSaveEdit}
                  className="kora-btn-primary w-full min-h-[40px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  수정 저장
                </button>
              </div>
            ) : (
              <>
                <div className="space-y-3 overflow-y-auto max-h-[420px] pr-0.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 mb-1">
                        {(() => {
                          const catMeta = LTM_CATEGORY_META[inferLtmCategory(selectedMemory)];
                          return (
                            <span
                              className="px-2 py-0.5 rounded-full text-[12px] font-semibold"
                              style={{ backgroundColor: catMeta.bg, color: catMeta.color }}
                            >
                              {catMeta.label}
                            </span>
                          );
                        })()}
                        <span className="px-2 py-0.5 rounded-full text-[12px] font-mono bg-amber-500/12 text-amber-600 dark:text-amber-300">
                          {'★'.repeat(selectedMemory.importance)}
                          {'☆'.repeat(5 - selectedMemory.importance)}
                        </span>
                      </div>
                      <h2 className="text-base font-bold text-slate-900 dark:text-white leading-snug">
                        {selectedMemory.title}
                      </h2>
                      <p className="text-[12px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                        {selectedMemory.scope === 'group' ? '그룹 채팅' : '1:1 채팅'} ·{' '}
                        {selectedMemory.sessionName} · 턴 {selectedMemory.turnRange[0]}–
                        {selectedMemory.turnRange[1]}
                      </p>
                      <p className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        감정: {selectedMemory.emotion} · {selectedMemory.createdAt}
                      </p>
                    </div>
                    {settings && (
                      <MlKitTtsButton
                        text={`${selectedMemory.title}. ${selectedMemory.summary}${
                          selectedMemory.detail && selectedMemory.detail !== selectedMemory.summary
                            ? `. ${selectedMemory.detail}`
                            : ''
                        }`}
                        itemId={`ltm-${selectedMemory.id}`}
                        settings={settings}
                        models={models}
                        compact
                      />
                    )}
                  </div>

                  {/* Summary */}
                  <div className="pt-2.5 border-t border-slate-200/60 dark:border-white/[0.08] space-y-1">
                    <p className="text-[12px] font-semibold text-slate-500 dark:text-slate-400">
                      핵심 요약 (프롬프트 주입 내용)
                    </p>
                    <p className="text-xs sm:text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
                      {selectedMemory.summary}
                    </p>
                  </div>

                  {/* Detailed Memory */}
                  {selectedMemory.detail && selectedMemory.detail !== selectedMemory.summary && (
                    <div className="pt-2.5 border-t border-slate-200/60 dark:border-white/[0.08] space-y-1">
                      <p className="text-[12px] font-semibold text-slate-500 dark:text-slate-400">
                        상세 기억 내용
                      </p>
                      <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                        {selectedMemory.detail}
                      </p>
                    </div>
                  )}

                  {/* Interactions (User <-> Char AND Char <-> Char) */}
                  <div className="pt-2.5 border-t border-slate-200/60 dark:border-white/[0.08] space-y-2">
                    <p className="text-[12px] font-semibold text-slate-500 dark:text-slate-400">
                      연결된 상호작용 ({selectedMemory.interactions.length})
                    </p>
                    {selectedMemory.interactions.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        기록된 상호작용 링크가 없습니다.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {selectedMemory.interactions.map((link, idx) => {
                          const meta = RELATION_META[link.relationType];
                          return (
                            <div
                              key={`${link.fromId}-${link.toId}-${idx}`}
                              className="p-2.5 rounded-xl bg-white/30 dark:bg-white/[0.04] border border-white/50 dark:border-white/[0.09] space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-semibold text-slate-900 dark:text-white truncate">
                                  {link.fromName} ↔ {link.toName}
                                </span>
                                <span
                                  className="text-[12px] font-semibold shrink-0"
                                  style={{ color: meta.color }}
                                >
                                  {meta.label}
                                  {link.isCharToChar ? ' · 캐릭터간' : ''}
                                </span>
                              </div>
                              <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug">
                                {link.label}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Keywords */}
                  {selectedMemory.keywords.length > 0 && (
                    <div className="pt-2 border-t border-slate-200/60 dark:border-white/[0.08]">
                      <p className="text-[12px] text-slate-500 dark:text-slate-400">
                        키워드: {selectedMemory.keywords.join(' · ')}
                      </p>
                    </div>
                  )}

                  {/* Source Turn Excerpt Toggle */}
                  {selectedMemory.sourceExcerpt && (
                    <div className="pt-2 border-t border-slate-200/60 dark:border-white/[0.08] space-y-1.5">
                      <button
                        type="button"
                        onClick={() => setShowSourceExcerpt((v) => !v)}
                        className="text-[12px] font-semibold text-[#3B9EFF] hover:underline"
                      >
                        {showSourceExcerpt ? '원본 대화 발췌 숨기기' : '원본 3~5턴 대화 발췌 보기'}
                      </button>
                      {showSourceExcerpt && (
                        <pre className="text-[12px] font-mono text-slate-600 dark:text-slate-300 bg-white/25 dark:bg-black/25 p-2.5 rounded-xl whitespace-pre-wrap leading-relaxed max-h-40 overflow-y-auto">
                          {selectedMemory.sourceExcerpt}
                        </pre>
                      )}
                    </div>
                  )}
                </div>

                {/* Action Row */}
                <div className="pt-2.5 border-t border-slate-200/60 dark:border-white/[0.08] flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateMemory({
                        ...selectedMemory,
                        pinned: !selectedMemory.pinned,
                      })
                    }
                    className={`flex-1 min-h-[38px] px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                      selectedMemory.pinned
                        ? 'border border-amber-400/55 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                        : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <Pin className="w-3.5 h-3.5" />
                    {selectedMemory.pinned ? '상시 기억 고정됨' : '상시 고정'}
                  </button>
                  <button
                    type="button"
                    onClick={() => startEditMemory(selectedMemory)}
                    className="kora-btn-glass min-h-[38px] px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    편집
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const nextId =
                        filteredMemories.find((m) => m.id !== selectedMemory.id)?.id ||
                        null;
                      onDeleteMemory(selectedMemory.id);
                      setSelectedMemoryId(nextId);
                    }}
                    className="kora-btn-glass min-h-[38px] min-w-[38px] rounded-xl text-slate-500 hover:text-rose-500 flex items-center justify-center"
                    aria-label="기억 삭제"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </>
            )}
          </section>
        </div>

        {/* BOTTOM SECTION: Accumulated Memory List */}
        <section className="kora-surface rounded-2xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                누적된 장기기억 리스트
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                표시 중 {filteredMemories.length}개 / 전체 {memories.length}개
              </p>
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="기억 제목 · 내용 · 인물 · 키워드 검색..."
                className="kora-input w-full h-9 pl-8 pr-3 rounded-xl text-xs text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {filteredMemories.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
              조건에 맞는 누적 기억이 없습니다.
            </p>
          ) : (
            <div className="divide-y divide-slate-200/60 dark:divide-white/[0.08]">
              {filteredMemories.map((mem) => {
                const isSelected = mem.id === selectedMemoryId;
                const dominantRel = mem.interactions[0]?.relationType || 'neutral';
                const relMeta = RELATION_META[dominantRel];
                const catMeta = LTM_CATEGORY_META[inferLtmCategory(mem)];
                const hasCharToChar = mem.interactions.some((l) => l.isCharToChar);

                return (
                  <div
                    key={mem.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => focusStarInView(mem.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        focusStarInView(mem.id);
                      }
                    }}
                    className={`w-full text-left py-3 px-2.5 rounded-xl transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer ${
                      isSelected
                        ? 'bg-indigo-500/12 dark:bg-indigo-400/14'
                        : 'hover:bg-white/30 dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: relMeta.color }}
                        />
                        <span
                          className="px-1.5 py-0.5 rounded-md text-[12px] font-semibold shrink-0"
                          style={{ backgroundColor: catMeta.bg, color: catMeta.color }}
                        >
                          {catMeta.label}
                        </span>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {mem.title}
                        </h3>
                        {mem.pinned && (
                          <Pin className="w-3 h-3 text-amber-500 shrink-0" />
                        )}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                        {mem.summary}
                      </p>
                      <p className="text-[12px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        {mem.scope === 'group' ? '그룹' : '1:1'} · {mem.sessionName} · 턴{' '}
                        {mem.turnRange[0]}–{mem.turnRange[1]} · {mem.emotion}
                        {hasCharToChar ? ' · 캐릭터간 상호작용 포함' : ''} · {mem.createdAt}
                      </p>
                    </div>

                    <div className="shrink-0 flex sm:flex-col items-center sm:items-end justify-between gap-1.5">
                      <div className="text-right space-y-0.5">
                        <p
                          className="text-xs font-semibold whitespace-nowrap"
                          style={{ color: relMeta.color }}
                        >
                          {relMeta.label}
                        </p>
                        <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          관계 {mem.interactions.length} · {'★'.repeat(mem.importance)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onUpdateMemory({ ...mem, pinned: !mem.pinned });
                          }}
                          className={`h-7 px-2 rounded-lg text-[12px] font-semibold flex items-center gap-1 transition-colors ${
                            mem.pinned
                              ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-400/40'
                              : 'kora-btn-glass text-slate-500 dark:text-slate-400'
                          }`}
                          title={mem.pinned ? '고정 해제' : '상시 고정'}
                        >
                          <Pin className="w-3 h-3" />
                          {mem.pinned ? '고정됨' : '고정'}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteMemory(mem.id);
                            if (selectedMemoryId === mem.id) {
                              setSelectedMemoryId(
                                filteredMemories.find((x) => x.id !== mem.id)?.id || null
                              );
                            }
                          }}
                          className="kora-btn-glass h-7 w-7 rounded-lg text-slate-400 hover:text-rose-500 flex items-center justify-center"
                          title="기억 삭제"
                          aria-label="기억 삭제"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
      {fullscreenGraphOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="장기기억 3D 그래프 전체화면"
            className="fixed inset-0 z-[100] bg-[#050508] flex flex-col"
          >
            <div className="px-4 pt-[max(0.75rem,var(--safe-top))] pb-2.5 border-b border-white/[0.08] bg-[#07080D] flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <p className="text-sm font-semibold text-slate-100 truncate">
                    3D 기억 네트워크
                  </p>
                  <span className="text-[12px] font-mono tabular-nums text-slate-400 shrink-0">
                    {filteredMemories.length}개
                  </span>
                </div>
                {selectedMemory && (
                  <p className="text-[12px] text-slate-400 truncate">
                    선택: {selectedMemory.title}
                  </p>
                )}
              </div>
              {renderGraphHeaderControls(true)}
            </div>

            <LtmConstellation3DCanvas
              memories={filteredMemories}
              characters={characters}
              userName={userName}
              selectedMemoryId={selectedMemoryId}
              focusedAnchorId={focusedAnchorId}
              turnInterval={ltmSettings.turnInterval}
              smoothMotionEnabled={smoothMotionEnabled}
              showAllLabels={showAllLabels}
              autoOrbit={autoOrbit}
              resetSignal={canvasResetSignal}
              fullscreen
              onSelectMemory={(memId) => {
                setSelectedMemoryId(memId);
                setEditingId(null);
                setShowSourceExcerpt(false);
              }}
              onToggleAnchor={(anchorId) => setFocusedAnchorId(anchorId)}
            />

            <div className="pb-[max(0.5rem,var(--safe-bottom))] bg-[#07080D] shrink-0">
              {renderCategoryPillBar(true)}
            </div>
          </div>,
          document.body
        )}

      {/* Multi-Scope Bulk Memory Delete Confirmation Modal */}
      {bulkDeleteOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="장기 기억 일괄 삭제"
            data-testid="ltm-bulk-delete-modal"
            className="fixed inset-0 z-[110] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setBulkDeleteOpen(false)}
          >
            <div
              className="w-full max-w-md rounded-2xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] shadow-2xl p-5 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[16px] font-bold text-[var(--kora-text)]">
                  장기 기억 일괄 삭제
                </h2>
                <button
                  type="button"
                  onClick={() => setBulkDeleteOpen(false)}
                  aria-label="닫기"
                  className="w-9 h-9 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center text-[var(--kora-text-muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-black/[0.04] dark:bg-white/[0.06]">
                {(
                  [
                    { id: 'character', label: '특정 캐릭터' },
                    { id: 'group', label: '그룹 채팅' },
                    { id: 'all', label: '전체 기억' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    data-testid={`bulk-delete-tab-${t.id}`}
                    onClick={() => setBulkTab(t.id)}
                    className={`min-h-[42px] min-w-0 overflow-hidden px-2 rounded-lg text-[13px] font-semibold transition-colors whitespace-nowrap ${
                      bulkTab === t.id
                        ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                        : 'text-[var(--kora-text-secondary)]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {bulkTab === 'character' && (
                <label className="space-y-1 block">
                  <span className="text-[12px] font-semibold text-[var(--kora-text-secondary)]">
                    삭제할 캐릭터 선택 (1:1 기억 · 요약)
                  </span>
                  <select
                    value={bulkCharId}
                    onChange={(e) => setBulkCharId(e.target.value)}
                    className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[13px]"
                  >
                    {characters.map((c) => {
                      const count = bulkDeleteCountByCharId.get(c.id) ?? 0;
                      return (
                        <option key={c.id} value={c.id}>
                          {c.name} ({count}건)
                        </option>
                      );
                    })}
                  </select>
                </label>
              )}

              {bulkTab === 'group' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setBulkGroupSubMode('group_all')}
                      className={`min-h-[42px] min-w-0 overflow-hidden px-3 rounded-xl text-[13px] font-semibold whitespace-nowrap border ${
                        bulkGroupSubMode === 'group_all'
                          ? 'bg-[var(--kora-accent-soft)] border-[var(--kora-accent)] text-[var(--kora-text)]'
                          : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                      }`}
                    >
                      전체 그룹 기억
                    </button>
                    <button
                      type="button"
                      onClick={() => setBulkGroupSubMode('group_single')}
                      className={`min-h-[42px] min-w-0 overflow-hidden px-3 rounded-xl text-[13px] font-semibold whitespace-nowrap border ${
                        bulkGroupSubMode === 'group_single'
                          ? 'bg-[var(--kora-accent-soft)] border-[var(--kora-accent)] text-[var(--kora-text)]'
                          : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                      }`}
                    >
                      특정 그룹 방
                    </button>
                  </div>

                  {bulkGroupSubMode === 'group_single' && (
                    <select
                      value={bulkGroupId}
                      onChange={(e) => setBulkGroupId(e.target.value)}
                      className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-[13px]"
                    >
                      {groupSessions.length === 0 ? (
                        <option value="">등록된 그룹 방 없음</option>
                      ) : (
                        groupSessions.map((g) => {
                          const count = computeBulkDeleteMemoryTargets(
                            memories,
                            sessionsByChar,
                            groupSessions,
                            { scope: 'group_single', groupId: g.id, preservePinned: false }
                          ).matchedIds.length;
                          return (
                            <option key={g.id} value={g.id}>
                              {g.name} ({count}건)
                            </option>
                          );
                        })
                      )}
                    </select>
                  )}
                </div>
              )}

              {bulkTab === 'all' && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-[13px] text-rose-700 dark:text-rose-200 leading-relaxed">
                  모든 캐릭터(1:1)와 그룹 채팅의 장기 기억이 초기화됩니다. 이 작업은 기기 간 동기화에도 반영됩니다.
                </div>
              )}

              <label className="flex items-center gap-2.5 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-2)]/60 px-3.5 py-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bulkPreservePinned}
                  onChange={(e) => setBulkPreservePinned(e.target.checked)}
                  className="accent-[var(--kora-accent)] w-4 h-4 shrink-0"
                />
                <span className="text-[13px] font-semibold text-[var(--kora-text)]">
                  고정(Pin)된 중요 기억은 유지
                </span>
              </label>

              <div className="rounded-xl border border-[var(--kora-border)] bg-black/[0.03] dark:bg-white/[0.04] p-3 text-[13px] space-y-1">
                <p className="font-semibold text-[var(--kora-text)]">
                  대상 범위: {bulkScopeLabel}
                </p>
                <p className="text-[var(--kora-text-secondary)]">
                  삭제 예정 <strong className="text-rose-600 dark:text-rose-400 tabular-nums">{bulkTargets.deleteIds.length}건</strong>
                  {bulkPreservePinned && bulkTargets.preservedPinnedIds.length > 0
                    ? ` · 고정 기억 ${bulkTargets.preservedPinnedIds.length}건 유지`
                    : ''}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setBulkDeleteOpen(false)}
                  className="kora-btn-glass min-h-[44px] min-w-0 overflow-hidden px-4 rounded-xl text-[14px] font-semibold whitespace-nowrap"
                >
                  취소
                </button>
                <button
                  type="button"
                  data-testid="ltm-bulk-delete-confirm-btn"
                  disabled={bulkTargets.deleteIds.length === 0}
                  onClick={() => {
                    onBulkDeleteMemories?.(effectiveBulkRequest);
                    setBulkDeleteOpen(false);
                    if (selectedMemoryId && bulkTargets.deleteIds.includes(selectedMemoryId)) {
                      setSelectedMemoryId(null);
                    }
                  }}
                  className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-[14px] font-semibold whitespace-nowrap disabled:opacity-40"
                >
                  {bulkTargets.deleteIds.length}건 일괄 삭제
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
