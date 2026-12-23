import React, { useEffect, useState } from 'react';
import { Check, CloudOff, Loader2, RefreshCw } from 'lucide-react';
import type { EngineSettings } from '../types/studio';
import { getDesktopBridge, isDesktopApp } from '../utils/desktopBridgeAdapter';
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
import { CollapsibleBlock } from './CollapsibleBlock';

interface DataSyncSettingsCardProps {
  settings?: Pick<EngineSettings, 'pcServerBaseUrl' | 'pcServerAccessToken'>;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
}

const NAMESPACE_ITEMS: Array<{ id: SyncNamespace; label: string }> = [
  { id: 'characters', label: '캐릭터 · 페르소나' },
  { id: 'chats', label: '채팅' },
  { id: 'ltm', label: '장기기억' },
  { id: 'presets', label: '프리셋 · 에이전트' },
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

export const DataSyncSettingsCard: React.FC<DataSyncSettingsCardProps> = ({
  settings,
  open,
  onOpenChange,
}) => {
  const [prefs, setPrefs] = useState<RonaSyncPrefs>(() => loadRonaSyncPrefs());
  const [state, setState] = useState<RonaSyncRuntimeState>(() => getRonaSyncState());
  const [desktopFallback, setDesktopFallback] = useState<
    Pick<EngineSettings, 'pcServerBaseUrl' | 'pcServerAccessToken'> | undefined
  >(undefined);

  useEffect(() => {
    const unsubPrefs = subscribeRonaSyncPrefs(setPrefs);
    const unsubState = subscribeRonaSyncState(setState);
    return () => {
      unsubPrefs();
      unsubState();
    };
  }, []);

  useEffect(() => {
    if (!isDesktopApp() || settings?.pcServerBaseUrl) return;
    const bridge = getDesktopBridge();
    if (!bridge) return;
    let active = true;
    void bridge
      .getServerInfo()
      .then((info) => {
        if (active && info?.baseUrl) {
          setDesktopFallback({
            pcServerBaseUrl: info.baseUrl,
            pcServerAccessToken: info.authToken,
          });
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [settings?.pcServerBaseUrl]);

  const effectiveSettings = settings?.pcServerBaseUrl ? settings : desktopFallback ?? settings;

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
    await runRonaSyncNow(effectiveSettings, { forceFullPull: true, forcePersonaSync: true });
  };

  const totalCount =
    state.counts.characters +
    state.counts.chats +
    state.counts.ltm +
    state.counts.presets +
    state.counts.galleryMeta;

  const badgeText = !prefs.enabled
    ? '끔'
    : state.syncing
      ? state.progressText || '동기화 중'
      : `켬 · ${prefs.namespaces.length}개`;

  const subtitleText = !prefs.enabled
    ? '꺼짐 · PC 로컬 허브 양방향 병합'
    : state.syncing
      ? state.progressText || '기기 간 데이터 병합 중...'
      : `${state.connected ? '연결됨' : '대기 중'} · 총 ${totalCount}개 항목 · ${formatLastSynced(state.lastSyncedAt)}`;

  return (
    <CollapsibleBlock
      title="실시간 양방향 데이터 동기화 (RONA Sync)"
      subtitle={subtitleText}
      defaultOpen={false}
      open={open}
      onOpenChange={onOpenChange}
      headerRight={
        <span
          className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${
            !prefs.enabled
              ? 'bg-slate-500/12 text-slate-500 dark:text-[#9AA0A6]'
              : state.syncing
                ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                : state.connected
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
          }`}
        >
          {badgeText}
        </span>
      }
    >
      <div className="space-y-3 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 min-w-0 flex-1">
            외부 클라우드 없이 PC 로컬 허브를 통해 기기 간 데이터를 자동 병합합니다.
          </div>
          <div className="flex items-center gap-2 shrink-0">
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
              {state.syncing ? state.progressText || '동기화 중' : state.connected ? '연결됨' : '대기 중'}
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
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-white/[0.06] text-[11px]">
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
    </CollapsibleBlock>
  );
};
