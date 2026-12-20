import React, { useEffect, useMemo, useState } from 'react';
import {
  Backpack,
  Coins,
  Compass,
  Heart,
  Languages,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Shield,
  Sliders,
  Sparkles,
  Swords,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';

export interface RpgCheatPartyMember {
  id: number;
  name: string;
  level: number;
  hp: number;
  mhp: number;
  mp: number;
  mmp: number;
  atk: number;
  def: number;
  mat: number;
  mdf: number;
  agi: number;
  luk: number;
}

export interface RpgCheatDbItem {
  id: number;
  name: string;
  description?: string;
  owned: number;
}

export interface RpgCheatSwitch {
  id: number;
  name: string;
  value: boolean;
}

export interface RpgCheatVariable {
  id: number;
  name: string;
  value: number | string;
}

export interface RpgCheatMapInfo {
  id: number;
  name: string;
}

export interface RpgCheatSnapshot {
  inGame: boolean;
  inBattle: boolean;
  engine: string;
  mapId: number;
  mapName: string;
  playerX: number;
  playerY: number;
  gold: number;
  moveSpeed: number;
  godMode: boolean;
  through: boolean;
  noEncounter: boolean;
  party: RpgCheatPartyMember[];
  items: RpgCheatDbItem[];
  weapons: RpgCheatDbItem[];
  armors: RpgCheatDbItem[];
  switches: RpgCheatSwitch[];
  variables: RpgCheatVariable[];
  maps: RpgCheatMapInfo[];
}

type CheatTab = 'basic' | 'party' | 'items' | 'flags' | 'teleport';

interface RpgMakerCheatModalProps {
  open: boolean;
  gameTitle: string;
  snapshot: RpgCheatSnapshot | null;
  loading: boolean;
  notice: string | null;
  translations?: Record<string, string>;
  translating?: boolean;
  translateProgress?: string | null;
  onTranslateTexts?: (texts: string[], options?: { forceRetranslate?: boolean }) => void;
  onCancelTranslate?: () => void;
  onClearTranslations?: () => void;
  onClose: () => void;
  onRefresh: () => void;
  onAction: (action: string, payload?: Record<string, unknown>) => void;
}

const STAT_DEFS: Array<{ paramId: number; label: string; key: keyof RpgCheatPartyMember }> = [
  { paramId: 0, label: '최대 HP', key: 'mhp' },
  { paramId: 1, label: '최대 MP', key: 'mmp' },
  { paramId: 2, label: '공격력', key: 'atk' },
  { paramId: 3, label: '방어력', key: 'def' },
  { paramId: 4, label: '마법력', key: 'mat' },
  { paramId: 5, label: '마법방어', key: 'mdf' },
  { paramId: 6, label: '민첩성', key: 'agi' },
  { paramId: 7, label: '행운', key: 'luk' },
];

const DIVIDER_ONLY_RE = /^[-=_*~#─━═■□◆◇★☆・·\s\u3000]+$/;

function hasCleanLabel(raw?: string): boolean {
  const s = (raw || '').trim();
  return s.length > 0 && !DIVIDER_ONLY_RE.test(s);
}

export const RpgMakerCheatModal: React.FC<RpgMakerCheatModalProps> = ({
  open,
  gameTitle,
  snapshot,
  loading,
  notice,
  translations = {},
  translating = false,
  translateProgress = null,
  onTranslateTexts,
  onCancelTranslate,
  onClearTranslations,
  onClose,
  onRefresh,
  onAction,
}) => {
  const [tab, setTab] = useState<CheatTab>('basic');
  const [showTranslated, setShowTranslated] = useState(true);
  const [confirmClearTr, setConfirmClearTr] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(160);
  const [goldInput, setGoldInput] = useState('');
  const [itemCategory, setItemCategory] = useState<'item' | 'weapon' | 'armor'>('item');
  const [itemSearch, setItemSearch] = useState('');
  const [flagKind, setFlagKind] = useState<'switch' | 'variable'>('switch');
  const [flagSearch, setFlagSearch] = useState('');
  const [varEdits, setVarEdits] = useState<Record<number, string>>({});
  const [rawFlagOpen, setRawFlagOpen] = useState(false);
  const [rawFlagId, setRawFlagId] = useState('');
  const [rawVarVal, setRawVarVal] = useState('');
  const [mapSearch, setMapSearch] = useState('');
  const [selectedMapId, setSelectedMapId] = useState<number>(0);
  const [teleportX, setTeleportX] = useState('1');
  const [teleportY, setTeleportY] = useState('1');

  useEffect(() => {
    setVarEdits({});
  }, [open, snapshot]);

  const getTranslated = (raw?: string): string | null => {
    if (!showTranslated || !raw) return null;
    const tr = translations[raw.trim()];
    if (!tr || tr.trim() === raw.trim()) return null;
    return tr;
  };

  const trText = (raw?: string): string => {
    if (!raw) return '';
    return getTranslated(raw) || raw;
  };

  const hasAnyTranslation = Object.keys(translations).length > 0;

  const cleanItems = useMemo(() => {
    const src =
      itemCategory === 'weapon'
        ? snapshot?.weapons || []
        : itemCategory === 'armor'
          ? snapshot?.armors || []
          : snapshot?.items || [];
    const named = src.filter((x) => hasCleanLabel(x.name));
    const q = itemSearch.trim().toLowerCase();
    if (!q) return named;
    return named.filter((x) => {
      const trName = (translations[x.name.trim()] || '').toLowerCase();
      const trDesc = (translations[(x.description || '').trim()] || '').toLowerCase();
      return (
        x.name.toLowerCase().includes(q) ||
        trName.includes(q) ||
        (x.description || '').toLowerCase().includes(q) ||
        trDesc.includes(q) ||
        String(x.id) === q
      );
    });
  }, [snapshot, itemCategory, itemSearch, translations]);

  const cleanSwitches = useMemo(() => {
    const named = (snapshot?.switches || []).filter((x) => hasCleanLabel(x.name));
    const q = flagSearch.trim().toLowerCase();
    if (!q) return named;
    return named.filter((x) => {
      const trName = (translations[x.name.trim()] || '').toLowerCase();
      return x.name.toLowerCase().includes(q) || trName.includes(q) || String(x.id) === q;
    });
  }, [snapshot, flagSearch, translations]);

  const cleanVariables = useMemo(() => {
    const named = (snapshot?.variables || []).filter((x) => hasCleanLabel(x.name));
    const q = flagSearch.trim().toLowerCase();
    if (!q) return named;
    return named.filter((x) => {
      const trName = (translations[x.name.trim()] || '').toLowerCase();
      return x.name.toLowerCase().includes(q) || trName.includes(q) || String(x.id) === q;
    });
  }, [snapshot, flagSearch, translations]);

  const cleanMaps = useMemo(() => {
    const named = (snapshot?.maps || []).filter((m) => hasCleanLabel(m.name));
    const q = mapSearch.trim().toLowerCase();
    if (!q) return named;
    return named.filter((m) => {
      const trName = (translations[m.name.trim()] || '').toLowerCase();
      return m.name.toLowerCase().includes(q) || trName.includes(q) || String(m.id) === q;
    });
  }, [snapshot, mapSearch, translations]);

  if (!open) return null;

  const isTyrano = snapshot?.engine === 'TYRANO';
  const activeTab: CheatTab = isTyrano ? 'flags' : tab;

  const tabs: Array<{ id: CheatTab; label: string; icon: React.ReactNode }> = isTyrano
    ? [{ id: 'flags', label: '게임 변수 · 회상 플래그 (f · sf)', icon: <Sliders className="w-3.5 h-3.5" /> }]
    : [
        { id: 'basic', label: '기본 · 전투', icon: <Shield className="w-3.5 h-3.5" /> },
        { id: 'party', label: '골드 · 파티', icon: <Coins className="w-3.5 h-3.5" /> },
        { id: 'items', label: '아이템', icon: <Backpack className="w-3.5 h-3.5" /> },
        { id: 'flags', label: '스위치 · 변수', icon: <Sliders className="w-3.5 h-3.5" /> },
        { id: 'teleport', label: '맵 이동', icon: <Compass className="w-3.5 h-3.5" /> },
      ];

  const collectCurrentTabTexts = (): string[] => {
    if (!snapshot) return [];
    const texts: string[] = [];
    if (snapshot.mapName) texts.push(snapshot.mapName);

    if (activeTab === 'items') {
      for (const item of cleanItems.slice(0, visibleLimit)) {
        texts.push(item.name);
        if (item.description) texts.push(item.description);
      }
    } else if (activeTab === 'flags') {
      const list = flagKind === 'switch' ? cleanSwitches : cleanVariables;
      for (const entry of list.slice(0, visibleLimit)) {
        texts.push(entry.name);
      }
    } else if (activeTab === 'teleport') {
      for (const m of cleanMaps.slice(0, visibleLimit)) {
        texts.push(m.name);
      }
    } else if (activeTab === 'party') {
      for (const actor of snapshot.party) {
        if (actor.name) texts.push(actor.name);
      }
    } else {
      for (const actor of snapshot.party) {
        if (actor.name) texts.push(actor.name);
      }
      for (const sw of cleanSwitches.slice(0, 40)) texts.push(sw.name);
      for (const item of cleanItems.slice(0, 40)) texts.push(item.name);
    }
    return texts;
  };

  const handleTranslateCurrentTab = (forceRetranslate = false) => {
    if (translating) {
      onCancelTranslate?.();
      return;
    }
    if (!snapshot || !onTranslateTexts) return;
    setConfirmClearTr(false);
    setShowTranslated(true);
    const allTexts = collectCurrentTabTexts();
    if (forceRetranslate) {
      onTranslateTexts(allTexts.slice(0, 160), { forceRetranslate: true });
      return;
    }
    // Filter untranslated first so clicking again always continues into remaining items (#81, #121, ...)
    const pending = allTexts.filter((t) => {
      const trimmed = t.trim();
      if (!trimmed) return false;
      const existing = translations[trimmed];
      return !existing || existing.trim() === trimmed;
    });
    onTranslateTexts(pending.length > 0 ? pending : allTexts, { forceRetranslate: false });
  };

  const effectiveMapId = selectedMapId || snapshot?.mapId || cleanMaps[0]?.id || 0;
  const effectiveMapName =
    cleanMaps.find((m) => m.id === effectiveMapId)?.name ||
    snapshot?.mapName ||
    '';

  return (
    <div className="fixed inset-0 z-[95] bg-black/60 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 pl-[max(0.5rem,var(--safe-left))] pr-[max(0.5rem,var(--safe-right))] pt-[max(0.5rem,var(--safe-top))] pb-[max(0.5rem,var(--safe-bottom))]">
      <div className="kora-glass-dark kora-landscape-modal w-full max-w-2xl max-h-[94dvh] flex flex-col rounded-2xl text-slate-100 overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-3.5 sm:px-4 py-2 sm:py-3 border-b border-white/10 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 truncate">
              <Wrench className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="truncate">{isTyrano ? 'Tyrano 변수 · 플래그 툴' : 'RPG Maker 치트 툴'}</span>
            </h2>
            <p className="text-[11px] text-slate-400 truncate">
              {gameTitle}
              {snapshot?.inGame && snapshot.mapName
                ? ` · 현재 맵: ${trText(snapshot.mapName)} (${snapshot.playerX}, ${snapshot.playerY})`
                : ''}
            </p>
          </div>
          <div className="no-scrollbar flex items-center gap-1 shrink-0 overflow-x-auto">
            {snapshot?.inGame && onTranslateTexts && (
              <button
                type="button"
                onClick={() => handleTranslateCurrentTab(false)}
                className={`min-h-[36px] sm:min-h-[40px] px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  translating
                    ? 'bg-sky-500/30 text-sky-200 border border-sky-400/40'
                    : 'bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-400/30'
                }`}
                title="현재 탭의 미번역 일본어·외국어 항목을 한국어로 번역 (진행 중 누르면 중지)"
              >
                {translating ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Languages className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{translating ? translateProgress || '번역 중...' : '목록 번역'}</span>
              </button>
            )}
            {snapshot?.inGame && onTranslateTexts && !translating && (
              <button
                type="button"
                onClick={() => handleTranslateCurrentTab(true)}
                className="min-h-[36px] sm:min-h-[40px] px-2.5 rounded-xl bg-white/8 hover:bg-white/14 text-slate-200 text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                title="현재 탭 목록을 캐시 무시하고 처음부터 다시 번역"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">재번역</span>
              </button>
            )}
            {snapshot?.inGame && hasAnyTranslation && (
              <button
                type="button"
                onClick={() => setShowTranslated((v) => !v)}
                className={`min-h-[36px] sm:min-h-[40px] px-2.5 rounded-xl text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  showTranslated
                    ? 'bg-white/12 text-white'
                    : 'bg-white/6 text-slate-400 hover:bg-white/12'
                }`}
                title="번역문 / 원문 표시 전환"
              >
                {showTranslated ? '원문' : '번역'}
              </button>
            )}
            {snapshot?.inGame && hasAnyTranslation && onClearTranslations && !translating && (
              confirmClearTr ? (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClearTr(false);
                    onClearTranslations();
                  }}
                  className="min-h-[36px] sm:min-h-[40px] px-2.5 rounded-xl bg-rose-500/30 border border-rose-400/50 text-rose-100 text-[11px] font-bold whitespace-nowrap shrink-0"
                  title="누르면 저장된 번역 목록을 모두 삭제합니다"
                >
                  삭제 확인
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearTr(true)}
                  className="min-h-[36px] min-w-[36px] sm:min-h-[40px] sm:min-w-[40px] rounded-xl bg-white/8 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 flex items-center justify-center shrink-0 transition-colors"
                  aria-label="번역 목록 삭제"
                  title="저장된 치트 번역 목록 삭제"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )
            )}
            <button
              type="button"
              onClick={onRefresh}
              className="min-h-[36px] min-w-[36px] sm:min-h-[40px] sm:min-w-[40px] rounded-xl bg-white/8 hover:bg-white/14 text-slate-200 flex items-center justify-center shrink-0"
              aria-label="게임 상태 새로고침"
              title="게임 상태 새로고침"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[36px] min-w-[36px] sm:min-h-[40px] sm:min-w-[40px] rounded-xl bg-white/8 hover:bg-white/14 text-slate-200 flex items-center justify-center shrink-0"
              aria-label="치트 패널 닫기"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Optional Feedback Notice */}
        {notice && (
          <div className="shrink-0 mx-3.5 mt-2 rounded-xl bg-amber-500/15 border border-amber-400/30 px-3 py-1.5 text-xs text-amber-200">
            {notice}
          </div>
        )}

        {/* Not in game yet (Title Screen) */}
        {!snapshot?.inGame ? (
          <div className="p-5 sm:p-6 overflow-y-auto text-center space-y-3.5">
            <div className="w-11 h-11 rounded-2xl bg-amber-500/15 text-amber-400 mx-auto flex items-center justify-center">
              <Wrench className="w-5 h-5" />
            </div>
            <div className="space-y-1.5 max-w-md mx-auto">
              <p className="text-sm font-semibold text-white">
                게임에 진입한 뒤 치트를 적용할 수 있습니다
              </p>
              <p className="text-xs text-slate-400 leading-relaxed">
                타이틀 화면에서는 파티·아이템·스위치 데이터가 아직 로드되지 않습니다. 새 게임 또는 이어하기로 맵에 들어간 뒤 아래 버튼을 눌러 주세요.
              </p>
            </div>
            <button
              type="button"
              onClick={onRefresh}
              className="min-h-[40px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>게임 상태 다시 확인</span>
            </button>
          </div>
        ) : (
          <>
            {/* 5 Korean Section Tabs */}
            <div className="no-scrollbar shrink-0 px-3 py-1.5 sm:py-2 border-b border-white/10 flex items-center gap-1.5 overflow-x-auto">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`min-h-[34px] sm:min-h-[38px] px-2.5 sm:px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    activeTab === t.id
                      ? 'bg-amber-500/25 text-amber-200 border border-amber-400/35'
                      : 'bg-white/6 text-slate-300 hover:bg-white/12'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              ))}
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-4 space-y-3">
              {/* TAB 1: 기본 · 전투 */}
              {activeTab === 'basic' && (
                <div className="space-y-3">
                  {/* Toggle Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        onAction('setGodMode', { enabled: !snapshot.godMode })
                      }
                      className={`text-left rounded-2xl p-3.5 border transition-colors ${
                        snapshot.godMode
                          ? 'bg-emerald-500/20 border-emerald-400/45'
                          : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white">무적 모드</span>
                        <span
                          className={`text-[11px] font-bold ${
                            snapshot.godMode ? 'text-emerald-300' : 'text-slate-400'
                          }`}
                        >
                          {snapshot.godMode ? '켜짐' : '꺼짐'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300 mt-1.5 leading-relaxed">
                        적용 대상: 아군 파티 전원
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                        받는 HP 피해 무효 · 스킬 MP/TP 소모 없음 · 즉사 방지
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onAction('setThrough', { enabled: !snapshot.through })
                      }
                      className={`text-left rounded-2xl p-3.5 border transition-colors ${
                        snapshot.through
                          ? 'bg-sky-500/20 border-sky-400/45'
                          : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white">벽 통과</span>
                        <span
                          className={`text-[11px] font-bold ${
                            snapshot.through ? 'text-sky-300' : 'text-slate-400'
                          }`}
                        >
                          {snapshot.through ? '켜짐' : '꺼짐'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300 mt-1.5 leading-relaxed">
                        적용 대상: 플레이어 캐릭터
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                        벽 · 장애물 · 막힌 지형을 그대로 통과하여 이동
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onAction('setNoEncounter', { enabled: !snapshot.noEncounter })
                      }
                      className={`text-left rounded-2xl p-3.5 border transition-colors ${
                        snapshot.noEncounter
                          ? 'bg-indigo-500/20 border-indigo-400/45'
                          : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white">적 조우 끄기</span>
                        <span
                          className={`text-[11px] font-bold ${
                            snapshot.noEncounter ? 'text-indigo-300' : 'text-slate-400'
                          }`}
                        >
                          {snapshot.noEncounter ? '켜짐' : '꺼짐'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300 mt-1.5 leading-relaxed">
                        적용 대상: 필드 · 던전
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                        걸어 다닐 때 발생하는 랜덤 전투를 비활성화
                      </p>
                    </button>
                  </div>

                  {/* Move Speed */}
                  <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-white">플레이어 이동 속도</p>
                        <p className="text-[11px] text-slate-400">
                          적용 대상: 맵 이동 속도 (기본값 4단계 · 높을수록 빠름)
                        </p>
                      </div>
                      <span className="text-xs font-bold text-amber-300 tabular-nums">
                        {snapshot.moveSpeed}단계
                      </span>
                    </div>
                    <div className="grid grid-cols-7 gap-1.5">
                      {[1, 2, 3, 4, 5, 6, 7].map((spd) => (
                        <button
                          key={spd}
                          type="button"
                          onClick={() => onAction('setMoveSpeed', { speed: spd })}
                          className={`min-h-[40px] rounded-xl text-xs font-bold tabular-nums transition-colors ${
                            snapshot.moveSpeed === spd
                              ? 'bg-amber-500 text-slate-950'
                              : 'bg-white/8 hover:bg-white/14 text-slate-200'
                          }`}
                        >
                          {spd}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Instant Utility Actions */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => onAction('fullRecover')}
                      className="min-h-[54px] rounded-2xl bg-emerald-500/18 hover:bg-emerald-500/28 border border-emerald-400/30 px-3.5 py-2.5 text-left flex items-center gap-3"
                    >
                      <Heart className="w-5 h-5 text-emerald-300 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white">파티 전원 HP/MP 회복</p>
                        <p className="text-[11px] text-slate-300">
                          아군 전원 HP · MP 100% 회복 및 상태이상 해제
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onAction('forceSave');
                        onClose();
                      }}
                      className="min-h-[54px] rounded-2xl bg-sky-500/18 hover:bg-sky-500/28 border border-sky-400/30 px-3.5 py-2.5 text-left flex items-center gap-3"
                    >
                      <Save className="w-5 h-5 text-sky-300 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white">강제 세이브 화면 열기</p>
                        <p className="text-[11px] text-slate-300">
                          저장이 금지된 이벤트·던전 구역에서도 즉시 저장
                        </p>
                      </div>
                    </button>
                  </div>

                  {/* Battle-Only Actions (Only shown while actively in battle — zero dead controls) */}
                  {snapshot.inBattle && (
                    <div className="rounded-2xl bg-rose-500/12 border border-rose-400/30 p-3.5 space-y-2.5">
                      <div className="flex items-center gap-2 text-xs font-bold text-rose-200">
                        <Swords className="w-4 h-4 text-rose-400" />
                        <span>현재 전투 즉시 조작 (진행 중인 전투에 즉시 적용)</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onAction('battleWin');
                            onClose();
                          }}
                          className="min-h-[44px] rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-bold"
                        >
                          현재 전투 즉시 승리
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onAction('battleEscape');
                            onClose();
                          }}
                          className="min-h-[44px] rounded-xl bg-white/12 hover:bg-white/20 text-white text-xs font-semibold"
                        >
                          현재 전투 즉시 도주
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: 골드 · 파티 */}
              {activeTab === 'party' && (
                <div className="space-y-3.5">
                  {/* Gold */}
                  <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-white">파티 소지금 (골드)</p>
                        <p className="text-[11px] text-slate-400">
                          적용 대상: 현재 파티 보유 소지금
                        </p>
                      </div>
                      <span className="text-base font-bold text-amber-300 tabular-nums">
                        {snapshot.gold.toLocaleString()} G
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { label: '+10,000 G', amount: 10000 },
                        { label: '+100,000 G', amount: 100000 },
                        { label: '+999,999 G', amount: 999999 },
                      ].map((preset) => (
                        <button
                          key={preset.amount}
                          type="button"
                          onClick={() =>
                            onAction('addGold', { amount: preset.amount })
                          }
                          className="min-h-[42px] rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/30 text-xs font-semibold text-amber-200 tabular-nums"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        value={goldInput}
                        onChange={(e) => setGoldInput(e.target.value)}
                        placeholder="원하는 소지금 금액 입력"
                        className="flex-1 min-w-0 min-h-[42px] rounded-xl bg-black/40 border border-white/12 px-3 text-xs text-white placeholder:text-slate-500 tabular-nums"
                      />
                      <button
                        type="button"
                        disabled={!goldInput.trim()}
                        onClick={() => {
                          const val = Number(goldInput);
                          if (Number.isFinite(val) && val >= 0) {
                            onAction('setGold', { amount: Math.floor(val) });
                            setGoldInput('');
                          }
                        }}
                        className="min-h-[42px] px-4 rounded-xl bg-white/12 hover:bg-white/20 disabled:opacity-40 text-xs font-semibold text-white shrink-0"
                      >
                        금액 설정
                      </button>
                    </div>
                  </div>

                  {/* Party Members */}
                  {snapshot.party.length === 0 ? (
                    <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 text-xs text-slate-400 text-center">
                      현재 파티에 합류한 캐릭터가 없습니다.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {snapshot.party.map((actor) => (
                        <div
                          key={actor.id}
                          className="rounded-2xl bg-white/[0.04] border border-white/10 p-3.5 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="text-sm font-bold text-white">
                                {trText(actor.name)}{' '}
                                {getTranslated(actor.name) && (
                                  <span className="text-[11px] font-normal text-slate-400 mr-1">
                                    ({actor.name})
                                  </span>
                                )}
                                <span className="text-amber-300 text-xs tabular-nums">
                                  Lv.{actor.level}
                                </span>
                              </p>
                              <p className="text-[11px] text-slate-400 tabular-nums">
                                HP {actor.hp}/{actor.mhp} · MP {actor.mp}/{actor.mmp} · 적용 대상: {trText(actor.name)} 능력치
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {[
                                { label: 'Lv -1', next: Math.max(1, actor.level - 1) },
                                { label: 'Lv +1', next: actor.level + 1 },
                                { label: 'Lv +10', next: actor.level + 10 },
                                { label: 'Lv 99', next: 99 },
                              ].map((btn) => (
                                <button
                                  key={btn.label}
                                  type="button"
                                  onClick={() =>
                                    onAction('setActorLevel', {
                                      actorId: actor.id,
                                      level: btn.next,
                                    })
                                  }
                                  className="min-h-[36px] px-2.5 rounded-lg bg-white/8 hover:bg-white/16 text-[11px] font-semibold text-slate-100 tabular-nums"
                                >
                                  {btn.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {STAT_DEFS.map((st) => {
                              const currentVal = Number(actor[st.key] || 0);
                              return (
                                <div
                                  key={st.paramId}
                                  className="rounded-xl bg-black/35 border border-white/8 p-2 space-y-1.5"
                                >
                                  <div className="flex items-center justify-between text-[11px]">
                                    <span className="text-slate-400">{st.label}</span>
                                    <span className="font-bold text-white tabular-nums">
                                      {currentVal}
                                    </span>
                                  </div>
                                  <div className="grid grid-cols-2 gap-1">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onAction('addActorParam', {
                                          actorId: actor.id,
                                          paramId: st.paramId,
                                          delta: 10,
                                        })
                                      }
                                      className="min-h-[32px] rounded-lg bg-white/8 hover:bg-white/16 text-[11px] font-semibold text-emerald-300 tabular-nums"
                                    >
                                      +10
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onAction('addActorParam', {
                                          actorId: actor.id,
                                          paramId: st.paramId,
                                          delta: 100,
                                        })
                                      }
                                      className="min-h-[32px] rounded-lg bg-white/8 hover:bg-white/16 text-[11px] font-semibold text-amber-300 tabular-nums"
                                    >
                                      +100
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: 아이템 (빈 슬롯 0개) */}
              {activeTab === 'items' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {(
                        [
                          { id: 'item', label: '소비 아이템', count: snapshot.items.filter((x) => hasCleanLabel(x.name)).length },
                          { id: 'weapon', label: '무기', count: snapshot.weapons.filter((x) => hasCleanLabel(x.name)).length },
                          { id: 'armor', label: '방어구', count: snapshot.armors.filter((x) => hasCleanLabel(x.name)).length },
                        ] as const
                      ).map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setItemCategory(cat.id)}
                          className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold tabular-nums ${
                            itemCategory === cat.id
                              ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/35'
                              : 'bg-white/6 text-slate-300 hover:bg-white/12'
                          }`}
                        >
                          {cat.label} ({cat.count})
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-400">
                      적용 대상: 파티 인벤토리 · 빈 슬롯 자동 제외
                    </p>
                  </div>

                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={itemSearch}
                      onChange={(e) => setItemSearch(e.target.value)}
                      placeholder="아이템 이름 · 설명 · 번호 검색..."
                      className="w-full min-h-[42px] pl-10 pr-3 rounded-xl bg-black/40 border border-white/12 text-xs text-white placeholder:text-slate-500"
                    />
                  </div>

                  {cleanItems.length === 0 ? (
                    <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-5 text-center text-xs text-slate-400">
                      {itemSearch.trim()
                        ? '검색 조건과 일치하는 항목이 없습니다.'
                        : '이 게임 데이터베이스에 등록된 항목이 없습니다.'}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {cleanItems.slice(0, visibleLimit).map((item) => (
                        <div
                          key={`${itemCategory}-${item.id}`}
                          className="rounded-xl bg-white/[0.04] border border-white/8 px-3 py-2.5 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                                #{item.id}
                              </span>
                              <span className="text-xs font-semibold text-white truncate">
                                {trText(item.name)}
                              </span>
                              {getTranslated(item.name) && (
                                <span className="text-[10px] text-slate-400 truncate hidden sm:inline">
                                  ({item.name})
                                </span>
                              )}
                              <span className="text-[11px] text-emerald-300 tabular-nums shrink-0">
                                보유 {item.owned}개
                              </span>
                            </div>
                            {item.description && (
                              <p className="text-[11px] text-slate-300 truncate mt-0.5">
                                {trText(item.description)}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {[1, 10, 99].map((amt) => (
                              <button
                                key={amt}
                                type="button"
                                onClick={() =>
                                  onAction('gainItem', {
                                    category: itemCategory,
                                    itemId: item.id,
                                    amount: amt,
                                  })
                                }
                                className="min-h-[36px] min-w-[38px] px-2 rounded-lg bg-white/10 hover:bg-emerald-500/30 text-[11px] font-semibold text-white tabular-nums"
                              >
                                +{amt}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                      {cleanItems.length > visibleLimit && (
                        <button
                          type="button"
                          onClick={() => setVisibleLimit((n) => n + 160)}
                          className="w-full min-h-[38px] rounded-xl bg-white/8 hover:bg-white/14 text-xs font-semibold text-slate-200"
                        >
                          더 보기 ({visibleLimit}/{cleanItems.length})
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: 스위치 · 변수 (이름 없는 빈 칸 절대 미출력) */}
              {activeTab === 'flags' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setFlagKind('switch')}
                        className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold tabular-nums ${
                          flagKind === 'switch'
                            ? 'bg-sky-500/25 text-sky-200 border border-sky-400/35'
                            : 'bg-white/6 text-slate-300 hover:bg-white/12'
                        }`}
                      >
                        스위치 ({snapshot.switches.filter((x) => hasCleanLabel(x.name)).length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setFlagKind('variable')}
                        className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold tabular-nums ${
                          flagKind === 'variable'
                            ? 'bg-sky-500/25 text-sky-200 border border-sky-400/35'
                            : 'bg-white/6 text-slate-300 hover:bg-white/12'
                        }`}
                      >
                        변수 ({snapshot.variables.filter((x) => hasCleanLabel(x.name)).length})
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      적용 대상: 이벤트 진행 플래그 · 빈 항목 자동 숨김
                    </p>
                  </div>

                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={flagSearch}
                      onChange={(e) => setFlagSearch(e.target.value)}
                      placeholder={
                        flagKind === 'switch'
                          ? '스위치 이름 또는 번호 검색...'
                          : '변수 이름 또는 번호 검색...'
                      }
                      className="w-full min-h-[42px] pl-10 pr-3 rounded-xl bg-black/40 border border-white/12 text-xs text-white placeholder:text-slate-500"
                    />
                  </div>

                  {flagKind === 'switch' ? (
                    cleanSwitches.length === 0 ? (
                      <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-5 text-center text-xs text-slate-400">
                        이름이 지정된 스위치가 없습니다.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {cleanSwitches.slice(0, visibleLimit).map((sw) => (
                          <div
                            key={sw.id}
                            className="rounded-xl bg-white/[0.04] border border-white/8 px-3 py-2 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                                  #{sw.id}
                                </span>
                                <span className="text-xs font-medium text-white truncate">
                                  {trText(sw.name)}
                                </span>
                              </div>
                              {getTranslated(sw.name) && (
                                <p className="text-[10px] text-slate-400 truncate pl-6">
                                  {sw.name}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                onAction('setSwitch', { id: sw.id, value: !sw.value })
                              }
                              className={`min-h-[36px] min-w-[62px] px-3 rounded-lg text-xs font-bold shrink-0 ${
                                sw.value
                                  ? 'bg-emerald-500 text-slate-950'
                                  : 'bg-white/10 text-slate-300 hover:bg-white/16'
                              }`}
                            >
                              {sw.value ? 'ON' : 'OFF'}
                            </button>
                          </div>
                        ))}
                        {cleanSwitches.length > visibleLimit && (
                          <button
                            type="button"
                            onClick={() => setVisibleLimit((n) => n + 160)}
                            className="w-full min-h-[38px] rounded-xl bg-white/8 hover:bg-white/14 text-xs font-semibold text-slate-200"
                          >
                            더 보기 ({visibleLimit}/{cleanSwitches.length})
                          </button>
                        )}
                      </div>
                    )
                  ) : cleanVariables.length === 0 ? (
                    <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-5 text-center text-xs text-slate-400">
                      이름이 지정된 변수가 없습니다.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {cleanVariables.slice(0, visibleLimit).map((vr) => {
                        const draft =
                          varEdits[vr.id] !== undefined
                            ? varEdits[vr.id]
                            : String(vr.value);
                        return (
                          <div
                            key={vr.id}
                            className="rounded-xl bg-white/[0.04] border border-white/8 px-3 py-2 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                                  #{vr.id}
                                </span>
                                <span className="text-xs font-medium text-white truncate">
                                  {trText(vr.name)}
                                </span>
                              </div>
                              {getTranslated(vr.name) && (
                                <p className="text-[10px] text-slate-400 truncate pl-6">
                                  {vr.name}
                                </p>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <input
                                type="text"
                                value={draft}
                                onChange={(e) =>
                                  setVarEdits((prev) => ({
                                    ...prev,
                                    [vr.id]: e.target.value,
                                  }))
                                }
                                className="w-24 min-h-[36px] rounded-lg bg-black/45 border border-white/14 px-2.5 text-xs text-white tabular-nums"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  onAction('setVariable', { id: vr.id, value: draft })
                                }
                                className="min-h-[36px] px-3 rounded-lg bg-sky-500/25 hover:bg-sky-500/35 text-xs font-semibold text-sky-200"
                              >
                                적용
                              </button>
                            </div>
                          </div>
                        );
                      })}
                      {cleanVariables.length > visibleLimit && (
                        <button
                          type="button"
                          onClick={() => setVisibleLimit((n) => n + 160)}
                          className="w-full min-h-[38px] rounded-xl bg-white/8 hover:bg-white/14 text-xs font-semibold text-slate-200"
                        >
                          더 보기 ({visibleLimit}/{cleanVariables.length})
                        </button>
                      )}
                    </div>
                  )}

                  {/* Optional Collapsed Direct-ID Editor for Advanced Users */}
                  <div className="pt-2 border-t border-white/10">
                    <button
                      type="button"
                      onClick={() => setRawFlagOpen((v) => !v)}
                      className="text-[11px] text-slate-400 hover:text-slate-200 flex items-center justify-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>
                        {rawFlagOpen
                          ? '번호 직접 입력 닫기'
                          : '이름 없는 내부 번호를 직접 수정하려면 여기를 누르세요'}
                      </span>
                    </button>
                    {rawFlagOpen && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <input
                          type="number"
                          min={1}
                          value={rawFlagId}
                          onChange={(e) => setRawFlagId(e.target.value)}
                          placeholder={flagKind === 'switch' ? '스위치 번호' : '변수 번호'}
                          className="w-28 min-h-[40px] rounded-xl bg-black/40 border border-white/12 px-3 text-xs text-white tabular-nums"
                        />
                        {flagKind === 'switch' ? (
                          <>
                            <button
                              type="button"
                              disabled={!rawFlagId}
                              onClick={() => {
                                const id = Number(rawFlagId);
                                if (!Number.isFinite(id) || id < 1) return;
                                onAction('setSwitch', {
                                  id: Math.floor(id),
                                  value: true,
                                });
                              }}
                              className="min-h-[40px] px-3.5 rounded-xl bg-emerald-500 text-slate-950 text-xs font-bold disabled:opacity-40"
                            >
                              ON 적용
                            </button>
                            <button
                              type="button"
                              disabled={!rawFlagId}
                              onClick={() => {
                                const id = Number(rawFlagId);
                                if (!Number.isFinite(id) || id < 1) return;
                                onAction('setSwitch', {
                                  id: Math.floor(id),
                                  value: false,
                                });
                              }}
                              className="min-h-[40px] px-3.5 rounded-xl bg-white/12 text-white text-xs font-semibold disabled:opacity-40"
                            >
                              OFF 적용
                            </button>
                          </>
                        ) : (
                          <>
                            <input
                              type="text"
                              value={rawVarVal}
                              onChange={(e) => setRawVarVal(e.target.value)}
                              placeholder="설정할 값"
                              className="flex-1 min-w-[100px] min-h-[40px] rounded-xl bg-black/40 border border-white/12 px-3 text-xs text-white"
                            />
                            <button
                              type="button"
                              disabled={!rawFlagId}
                              onClick={() => {
                                const id = Number(rawFlagId);
                                if (!Number.isFinite(id) || id < 1) return;
                                onAction('setVariable', {
                                  id: Math.floor(id),
                                  value: rawVarVal,
                                });
                              }}
                              className="min-h-[40px] px-3.5 rounded-xl bg-sky-500 text-slate-950 text-xs font-bold disabled:opacity-40"
                            >
                              값 적용
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 5: 맵 이동 */}
              {activeTab === 'teleport' && (
                <div className="space-y-3">
                  <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-3.5 space-y-2.5">
                    <div>
                      <p className="text-xs font-bold text-white">플레이어 강제 맵 이동</p>
                      <p className="text-[11px] text-slate-400">
                        적용 대상: 플레이어 현재 위치 · 현재 맵:{' '}
                        {trText(snapshot.mapName) || `맵 #${snapshot.mapId}`} ({snapshot.playerX},{' '}
                        {snapshot.playerY})
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="sm:col-span-1 rounded-xl bg-black/35 border border-white/10 px-3 py-2">
                        <span className="text-[10px] text-slate-400 block">선택된 목적지</span>
                        <span className="text-xs font-semibold text-amber-300 truncate block">
                          {effectiveMapId
                            ? `#${effectiveMapId} ${trText(effectiveMapName)}`
                            : '맵 선택'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <label className="flex-1">
                          <span className="text-[10px] text-slate-400 block mb-0.5">X 좌표</span>
                          <input
                            type="number"
                            min={0}
                            value={teleportX}
                            onChange={(e) => setTeleportX(e.target.value)}
                            className="w-full min-h-[38px] rounded-xl bg-black/45 border border-white/14 px-2.5 text-xs text-white tabular-nums"
                          />
                        </label>
                        <label className="flex-1">
                          <span className="text-[10px] text-slate-400 block mb-0.5">Y 좌표</span>
                          <input
                            type="number"
                            min={0}
                            value={teleportY}
                            onChange={(e) => setTeleportY(e.target.value)}
                            className="w-full min-h-[38px] rounded-xl bg-black/45 border border-white/14 px-2.5 text-xs text-white tabular-nums"
                          />
                        </label>
                      </div>
                      <button
                        type="button"
                        disabled={!effectiveMapId}
                        onClick={() => {
                          const tx = Number(teleportX);
                          const ty = Number(teleportY);
                          onAction('teleport', {
                            mapId: effectiveMapId,
                            x: Number.isFinite(tx) ? Math.max(0, Math.floor(tx)) : 0,
                            y: Number.isFinite(ty) ? Math.max(0, Math.floor(ty)) : 0,
                          });
                          onClose();
                        }}
                        className="min-h-[44px] rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 text-xs font-bold"
                      >
                        선택한 맵으로 이동
                      </button>
                    </div>
                  </div>

                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={mapSearch}
                      onChange={(e) => setMapSearch(e.target.value)}
                      placeholder="맵 이름 또는 번호 검색..."
                      className="w-full min-h-[42px] pl-10 pr-3 rounded-xl bg-black/40 border border-white/12 text-xs text-white placeholder:text-slate-500"
                    />
                  </div>

                  {cleanMaps.length === 0 ? (
                    <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-5 text-center text-xs text-slate-400">
                      이동 가능한 맵 목록을 찾지 못했습니다.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {cleanMaps.slice(0, visibleLimit).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setSelectedMapId(m.id)}
                            className={`min-h-[42px] px-3 py-1.5 rounded-xl text-left text-xs flex items-center gap-2 border transition-colors ${
                              effectiveMapId === m.id
                                ? 'bg-amber-500/22 border-amber-400/45 text-amber-100 font-semibold'
                                : 'bg-white/[0.04] border-white/8 text-slate-200 hover:bg-white/[0.09]'
                            }`}
                          >
                            <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                              #{m.id}
                            </span>
                            <div className="min-w-0 flex-1">
                              <span className="truncate block">{trText(m.name)}</span>
                              {getTranslated(m.name) && (
                                <span className="text-[10px] text-slate-400 truncate block">
                                  {m.name}
                                </span>
                              )}
                            </div>
                          </button>
                        ))}
                      </div>
                      {cleanMaps.length > visibleLimit && (
                        <button
                          type="button"
                          onClick={() => setVisibleLimit((n) => n + 160)}
                          className="w-full min-h-[38px] rounded-xl bg-white/8 hover:bg-white/14 text-xs font-semibold text-slate-200"
                        >
                          더 보기 ({visibleLimit}/{cleanMaps.length})
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
