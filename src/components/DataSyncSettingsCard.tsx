import React, { useEffect, useState } from 'react';
import { Check, CloudOff, Loader2, RefreshCw, Repeat } from 'lucide-react';
import type { EngineSettings } from '../types/studio';
import {
  getRonaSyncState,
  loadRonaSyncPrefs,
  runRonaSyncNow,
  saveRonaSyncPrefs,
  subscribeRonaSyncPrefs,
  subscribeRonaSyncState,
  type RonaSyncPrefs,
  type RonaSyncRuntimeState,
  type SyncNamespace,
} from '../utils/ronaSyncClient';

interface DataSyncSettingsCardProps {
  settings?: Pick<EngineSettings, 'pcServerBaseUrl' | 'pcServerAccessToken'>;
}

const NAMESPACE_ITEMS: Array<{ id: SyncNamespace; label: string }> = [
  { id: 'characters', label: '캐릭터' },
  { id: 'chats', label: '채팅' },
  { id: 'ltm', label: '장기기억' },
  { id: 'presets', label: '프리셋' },
  { id: 'galleryMeta', label: '갤러리 이미지' },
];

function formatLastSynced(ts: number | null): string {
  if (!ts) return '동기화 기록 없음';
  try {
    return new Date(ts).toLocaleTimeString('ko-KR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '방금 전';
  }
}

export const DataSyncSettingsCard: React.FC<DataSyncSettingsCardProps> = ({ settings }) => {
  const [prefs, setPrefs] = useState<RonaSyncPrefs>(() => loadRonaSyncPrefs());
  const [state, setState] = useState<RonaSyncRuntimeState>(() => getRonaSyncState());

  useEffect(() => {
    const unsubPrefs = subscribeRonaSyncPrefs(setPrefs);
    const unsubState = subscribeRonaSyncState(setState);
    return () => {
      unsubPrefs();
      unsubState();
    };
  }, []);

  const toggleNamespace = (ns: SyncNamespace, checked: boolean) => {
    const next = checked
      ? [...new Set([...prefs.namespaces, ns])]
      : prefs.namespaces.filter((x) => x !== ns);
    saveRonaSyncPrefs({
      namespaces: next,
      ...(ns === 'galleryMeta' ? { syncGalleryBlobs: checked } : {}),
    });
  };

  const handleSyncNow = async () => {
    await runRonaSyncNow(settings);
  };

  const totalCount =
    state.counts.characters +
    state.counts.chats +
    state.counts.ltm +
    state.counts.presets +
    state.counts.galleryMeta;

  return (
    <div className="kora-glass-tile rounded-xl p-3.5 space-y-3 border border-slate-200/75 dark:border-white/[0.08]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#3B9EFF]/15 text-[#3B9EFF] flex items-center justify-center shrink-0">
            <Repeat className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
              실시간 양방향 데이터 동기화 (RONA Sync)
            </div>
            <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
              외부 클라우드 없이 PC 로컬 허브를 통해 기기 간 데이터를 자동 병합합니다.
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`px-2 py-0.5 rounded-md text-[10.5px] font-semibold inline-flex items-center gap-1 ${
              state.syncing
                ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                : state.connected
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                  : 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
            }`}
          >
            {state.syncing ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : state.connected ? (
              <Check className="w-3 h-3" />
            ) : (
              <CloudOff className="w-3 h-3" />
            )}
            {state.syncing ? '동기화 중' : state.connected ? '연결됨' : '대기 중'}
          </span>
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.enabled}
              onChange={(e) => saveRonaSyncPrefs({ enabled: e.target.checked })}
              className="accent-[#3B9EFF] w-4 h-4"
            />
            {prefs.enabled ? '켬' : '끔'}
          </label>
        </div>
      </div>

      {/* 항목별 체크박스 */}
      <div className="flex flex-wrap gap-2">
        {NAMESPACE_ITEMS.map((item) => {
          const checked = prefs.namespaces.includes(item.id);
          return (
            <label
              key={item.id}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                checked
                  ? 'bg-[#3B9EFF]/12 border-[#3B9EFF]/35 text-slate-800 dark:text-slate-100'
                  : 'border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-400'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                disabled={!prefs.enabled}
                onChange={(e) => toggleNamespace(item.id, e.target.checked)}
                className="accent-[#3B9EFF] w-3.5 h-3.5"
              />
              {item.label}
            </label>
          );
        })}
      </div>

      {/* 상태 요약 및 지금 동기화 버튼 */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-white/[0.06] text-[11px]">
        <div className="text-slate-600 dark:text-slate-300 space-y-0.5">
          <div>
            마지막 동기화: <span className="font-mono">{formatLastSynced(state.lastSyncedAt)}</span> · 총{' '}
            <span className="font-mono font-semibold">{totalCount}</span>개 항목
            {state.counts.blobs > 0 ? ` · 이미지 애셋 ${state.counts.blobs}개` : ''}
          </div>
          {state.pendingCount > 0 && (
            <div className="text-amber-600 dark:text-amber-300">
              오프라인 대기 변경 {state.pendingCount}건 (재연결 시 자동 반영)
            </div>
          )}
          {state.lastError && <div className="text-rose-600 dark:text-rose-300">{state.lastError}</div>}
        </div>
        <button
          type="button"
          disabled={state.syncing || !prefs.enabled}
          onClick={() => void handleSyncNow()}
          className="kora-btn-primary h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          {state.syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          지금 동기화
        </button>
      </div>
    </div>
  );
};
