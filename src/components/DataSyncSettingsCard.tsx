import React, { useEffect, useState } from 'react';
import { Check, CloudOff, Loader2, RefreshCw, RotateCcw } from 'lucide-react';
import type { EngineSettings } from '../types/studio';
import { resolveLlmProviderKey } from './settings/InferenceEquipView';
import { getDesktopBridge, isDesktopApp } from '../utils/desktopBridgeAdapter';
import {
  getRonaSyncState,
  loadRonaSyncPrefs,
  resetSyncOfflineBackoff,
  rollbackLastPreSyncSnapshot,
  runRonaSyncNow,
  saveRonaSyncPrefs,
  subscribeRonaSyncPrefs,
  subscribeRonaSyncState,
  type RonaSyncMode,
  type RonaSyncPrefs,
  type RonaSyncRuntimeState,
  type SyncNamespace,
} from '../utils/ronaSyncClient';
import { CollapsibleBlock } from './CollapsibleBlock';

interface DataSyncSettingsCardProps {
  settings?: Partial<EngineSettings>;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
}

const PROVIDER_DISPLAY_LABELS: Record<string, string> = {
  gemini: 'Gemini',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  openrouter: 'OpenRouter',
  deepseek: 'DeepSeek',
  xai: 'xAI',
  custom: '커스텀 API',
};

function summarizeSavedApiKeys(settings?: Partial<EngineSettings>): string[] {
  if (!settings) return [];
  const labels: string[] = [];
  const seen = new Set<string>();
  const push = (label: string) => {
    if (!seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  };
  if (settings.providerApiKeys && typeof settings.providerApiKeys === 'object') {
    for (const [k, v] of Object.entries(settings.providerApiKeys)) {
      if (typeof v === 'string' && v.trim()) {
        push(PROVIDER_DISPLAY_LABELS[k] || k);
      }
    }
  }
  if (typeof settings.llmAccessToken === 'string' && settings.llmAccessToken.trim()) {
    const inferred = resolveLlmProviderKey(settings.llmBaseUrl || '');
    push(PROVIDER_DISPLAY_LABELS[inferred] || 'LLM');
  }
  if (settings.voiceRouting?.elevenLabsApiKey?.trim()) push('ElevenLabs');
  if (settings.hfToken?.trim()) push('HF');
  if (settings.civitaiToken?.trim()) push('Civitai');
  if (settings.novelAiAccessToken?.trim()) push('NovelAI');
  if (
    settings.imageAccessToken?.trim() ||
    settings.comfyAccessToken?.trim() ||
    settings.forgeAccessToken?.trim() ||
    settings.customImageAccessToken?.trim() ||
    settings.sdAccessToken?.trim()
  ) {
    push('이미지 API');
  }
  if (settings.embeddingRouting?.customApiKey?.trim()) push('임베딩 API');
  return labels;
}

const NAMESPACE_ITEMS: Array<{ id: SyncNamespace; label: string }> = [
  { id: 'characters', label: '캐릭터 · 페르소나' },
  { id: 'chats', label: '채팅' },
  { id: 'ltm', label: '장기기억' },
  { id: 'presets', label: '프리셋 · 에이전트' },
  { id: 'galleryMeta', label: '갤러리 이미지' },
  { id: 'risuData', label: 'RisuAI 데이터' },
  { id: 'companion', label: '동반자 모델 · 설정' },
];

const SYNC_MODE_ITEMS: Array<{ id: RonaSyncMode; label: string }> = [
  { id: 'auto_2m', label: '2분마다 자동' },
  { id: 'on_change', label: '변경 시만' },
  { id: 'manual', label: '수동 전용' },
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
  const [rollingBack, setRollingBack] = useState(false);
  const [rollbackNotice, setRollbackNotice] = useState<string | null>(null);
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
    if (state.syncing || rollingBack) return;
    setRollbackNotice(null);
    resetSyncOfflineBackoff();
    await runRonaSyncNow(effectiveSettings, { forceFullPull: true, retryFailed: true });
  };

  const handleRollback = async () => {
    if (rollingBack || state.syncing || state.preSyncSnapshotCount === 0) return;
    setRollingBack(true);
    setRollbackNotice(null);
    try {
      const res = await rollbackLastPreSyncSnapshot(effectiveSettings);
      if (res.ok) {
        setRollbackNotice(
          res.error
            ? res.error
            : `직전 상태(${formatLastSynced(res.restoredAt ?? null)})로 복원하고 허브에 반영했습니다.`
        );
      } else {
        setRollbackNotice(res.error || '복원할 스냅샷이 없습니다.');
      }
    } finally {
      setRollingBack(false);
    }
  };

  const risuHubCount = state.counts.risuData ?? 0;
  const companionHubCount = state.counts.companion ?? 0;
  const secretsEnabled = prefs.syncApiTokens !== false;
  const savedApiKeyLabels = summarizeSavedApiKeys(settings);
  const totalCount =
    state.counts.characters +
    state.counts.chats +
    state.counts.ltm +
    state.counts.presets +
    state.counts.galleryMeta +
    risuHubCount +
    companionHubCount;

  const badgeText = !prefs.enabled
    ? '끔'
    : state.syncing
      ? state.progressText || '동기화 중'
      : `켬 · ${prefs.namespaces.length}개`;

  const gallerySummaryText = state.lastGallerySummary
    ? (() => {
        const gs = state.lastGallerySummary;
        const failTotal = gs.failedPush + gs.failedPull;
        if (failTotal > 0) {
          return `갤러리: 송신 ${gs.pushed}건 · 수신 ${gs.pulled}건 (실패 ${failTotal}건${gs.failureReason ? `: ${gs.failureReason}` : ''})`;
        }
        return `갤러리: 송신 ${gs.pushed}건 · 수신 ${gs.pulled}건`;
      })()
    : null;

  const risuSummaryText = state.lastRisuSummary
    ? (() => {
        const rs = state.lastRisuSummary;
        const failTotal = rs.failedPush + rs.failedPull;
        const countTag = `허브 ${risuHubCount}건`;
        if (failTotal > 0) {
          return `RisuAI (${countTag}): 송신 ${rs.pushed}건 · 수신 ${rs.pulled}건 (실패 ${failTotal}건${rs.failureReason ? `: ${rs.failureReason}` : ''})`;
        }
        return `RisuAI (${countTag}): 송신 ${rs.pushed}건 · 수신 ${rs.pulled}건`;
      })()
    : prefs.namespaces.includes('risuData') && risuHubCount > 0
      ? `RisuAI 동기화 항목 ${risuHubCount}건`
      : null;

  const companionSummaryText = state.lastCompanionSummary
    ? (() => {
        const cs = state.lastCompanionSummary;
        const failTotal = cs.failedPush + cs.failedPull;
        const countTag = `허브 ${companionHubCount}건`;
        if (failTotal > 0) {
          return `동반자 (${countTag}): 송신 ${cs.pushed}건 · 수신 ${cs.pulled}건 (실패 ${failTotal}건${cs.failureReason ? `: ${cs.failureReason}` : ''})`;
        }
        return `동반자 (${countTag}): 송신 ${cs.pushed}건 · 수신 ${cs.pulled}건`;
      })()
    : prefs.namespaces.includes('companion') && companionHubCount > 0
      ? `동반자 모델 · 설정 ${companionHubCount}건`
      : null;

  const subtitleText = !prefs.enabled
    ? '꺼짐 · PC 로컬 허브 양방향 병합'
    : state.syncing
      ? state.progressText || '기기 간 데이터 병합 중...'
      : `${state.connected ? '연결됨' : '대기 중'} · 총 ${totalCount}개 항목${companionHubCount > 0 ? ` (동반자 ${companionHubCount}건)` : ''}${risuHubCount > 0 ? ` (RisuAI ${risuHubCount}건)` : ''}${gallerySummaryText ? ` · ${gallerySummaryText}` : ''} · ${formatLastSynced(state.lastSyncedAt)}`;

  return (
    <CollapsibleBlock
      title="실시간 데이터 동기화"
      subtitle={subtitleText}
      defaultOpen={false}
      open={open}
      onOpenChange={onOpenChange}
      headerRight={
        <span
          className={`px-2.5 py-0.5 rounded-full text-[12px] font-semibold whitespace-nowrap ${
            !prefs.enabled
              ? 'bg-slate-500/12 text-slate-500 dark:text-[#9AA0A6]'
              : state.syncing
                ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                : state.connected
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
          }`}
        >
          {badgeText}
        </span>
      }
    >
      <div className="space-y-3 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[12px] text-slate-500 dark:text-slate-400 min-w-0 flex-1">
            외부 클라우드 없이 PC 로컬 허브를 통해 기기 간 데이터를 자동 병합합니다.
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`px-2 py-0.5 rounded-md text-[12px] font-semibold inline-flex items-center gap-1 ${
                state.syncing
                  ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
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
                className="accent-[var(--kora-accent)] w-4 h-4"
              />
              {prefs.enabled ? '켬' : '끔'}
            </label>
          </div>
        </div>

        {/* API 키 · 토큰 안전 동기화 (기본 ON, 빈칸 덮어쓰기 방지) */}
        <div className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-2)]/60 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13.5px] font-semibold text-[var(--kora-text)]">
                API 키 · 토큰 함께 동기화
              </p>
              <p className="text-[12px] text-[var(--kora-text-muted)] leading-relaxed mt-0.5">
                Gemini · OpenAI · Anthropic · OpenRouter, 일레븐랩스, HuggingFace · Civitai 키를 인증된 PC↔모바일 채널로 안전 병합합니다.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              data-testid="sync-api-tokens-toggle"
              aria-checked={secretsEnabled}
              disabled={!prefs.enabled}
              onClick={() => saveRonaSyncPrefs({ syncApiTokens: !secretsEnabled })}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-45 ${
                secretsEnabled ? 'bg-[var(--kora-accent)]' : 'bg-slate-400/40 dark:bg-white/15'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                  secretsEnabled ? 'translate-x-[22px]' : 'translate-x-[2px]'
                }`}
              />
            </button>
          </div>
          <div
            data-testid="sync-saved-api-keys-summary"
            className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--kora-border)]/80"
          >
            {savedApiKeyLabels.length > 0 ? (
              <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 px-2.5 py-1 rounded-lg bg-emerald-500/12 border border-emerald-500/25 text-[12px] font-medium text-emerald-700 dark:text-emerald-300 leading-snug">
                <span className="font-semibold tabular-nums">저장됨 {savedApiKeyLabels.length}건:</span>
                <span>{savedApiKeyLabels.map((lbl) => `${lbl} ✓`).join(' · ')}</span>
              </span>
            ) : (
              <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-slate-500/10 text-[12px] font-medium text-[var(--kora-text-muted)]">
                저장된 API 키 없음
              </span>
            )}
          </div>
        </div>

        {/* 항목별 체크박스 */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {NAMESPACE_ITEMS.map((item) => {
            const checked = prefs.namespaces.includes(item.id);
            return (
              <label
                key={item.id}
                className={`min-h-[42px] inline-flex items-center gap-2 px-3 py-2 rounded-xl text-[12.5px] font-semibold border cursor-pointer transition-colors whitespace-nowrap ${
                  checked
                    ? 'bg-[var(--kora-accent-soft)] border-[var(--kora-accent-border)] text-slate-800 dark:text-slate-100'
                    : 'border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-400'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!prefs.enabled}
                  onChange={(e) => toggleNamespace(item.id, e.target.checked)}
                  className="accent-[var(--kora-accent)] w-4 h-4 shrink-0"
                />
                <span className="truncate">{item.label}</span>
              </label>
            );
          })}
        </div>

        {/* 동기화 주기 선택 */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-[13px] font-semibold text-slate-600 dark:text-slate-300">
            동기화 주기
          </span>
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-slate-200/80 dark:border-white/10 p-1 bg-slate-100/70 dark:bg-white/[0.04]">
            {SYNC_MODE_ITEMS.map((mode) => {
              const active = prefs.syncMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  disabled={!prefs.enabled}
                  onClick={() => saveRonaSyncPrefs({ syncMode: mode.id })}
                  className={`min-h-[42px] min-w-0 overflow-hidden px-3 rounded-lg text-[12.5px] font-semibold transition-colors whitespace-nowrap disabled:opacity-50 ${
                    active
                      ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                >
                  {mode.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 상태 요약 및 지금 동기화 / 직전 동기화 되돌리기 버튼 */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-white/[0.06] text-[12px]">
          <div className="text-slate-600 dark:text-slate-300 space-y-0.5 min-w-0 flex-1">
            <div>
              마지막 동기화: <span className="font-mono">{formatLastSynced(state.lastSyncedAt)}</span> · 총{' '}
              <span className="font-mono font-semibold">{totalCount}</span>개 항목
              {state.counts.blobs > 0 ? ` · 이미지 애셋 ${state.counts.blobs}개` : ''}
            </div>
            {gallerySummaryText && (
              <div
                className={
                  state.lastGallerySummary &&
                  state.lastGallerySummary.failedPush + state.lastGallerySummary.failedPull > 0
                    ? 'text-amber-600 dark:text-amber-300 font-medium'
                    : 'text-emerald-600 dark:text-emerald-400 font-medium'
                }
              >
                {gallerySummaryText}
              </div>
            )}
            {risuSummaryText && (
              <div
                className={
                  state.lastRisuSummary &&
                  state.lastRisuSummary.failedPush + state.lastRisuSummary.failedPull > 0
                    ? 'text-amber-600 dark:text-amber-300 font-medium'
                    : 'text-[var(--kora-accent-text)] font-medium'
                }
              >
                {risuSummaryText}
              </div>
            )}
            {companionSummaryText && (
              <div
                data-testid="sync-companion-summary"
                className={
                  state.lastCompanionSummary &&
                  state.lastCompanionSummary.failedPush + state.lastCompanionSummary.failedPull > 0
                    ? 'text-amber-600 dark:text-amber-300 font-medium'
                    : 'text-[var(--kora-accent-text)] font-medium'
                }
              >
                {companionSummaryText}
              </div>
            )}
            {state.preSyncSnapshotCount > 0 && state.lastPreSyncSnapshotAt && (
              <div className="text-slate-500 dark:text-slate-400">
                자동 백업 스냅샷 {state.preSyncSnapshotCount}개 · 최근{' '}
                <span className="font-mono">{formatLastSynced(state.lastPreSyncSnapshotAt)}</span>
              </div>
            )}
            {state.pendingCount > 0 && (
              <div className="text-amber-600 dark:text-amber-300">
                오프라인 대기 변경 {state.pendingCount}건 (재연결 시 자동 반영)
              </div>
            )}
            {rollbackNotice && (
              <div className="text-emerald-600 dark:text-emerald-300">{rollbackNotice}</div>
            )}
            {state.lastError && <div className="kora-selectable select-text text-rose-600 dark:text-rose-300">{state.lastError}</div>}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 shrink-0 w-full sm:w-auto">
            <button
              type="button"
              disabled={rollingBack || state.syncing || state.preSyncSnapshotCount === 0}
              onClick={() => void handleRollback()}
              title={
                state.lastPreSyncSnapshotAt
                  ? `마지막 스냅샷 시각: ${formatLastSynced(state.lastPreSyncSnapshotAt)}`
                  : '보관된 직전 동기화 스냅샷이 없습니다.'
              }
              className="min-h-[42px] px-3.5 rounded-xl border border-slate-300/80 dark:border-white/15 bg-white/70 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-45 whitespace-nowrap"
            >
              {rollingBack ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <RotateCcw className="w-4 h-4" />
              )}
              <span>
                되돌리기
                {state.lastPreSyncSnapshotAt ? ` (${formatLastSynced(state.lastPreSyncSnapshotAt)})` : ''}
              </span>
            </button>
            <button
              type="button"
              disabled={state.syncing || rollingBack || !prefs.enabled}
              onClick={() => void handleSyncNow()}
              className="kora-btn-primary min-h-[42px] px-3.5 rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
            >
              {state.syncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              <span>지금 동기화</span>
            </button>
          </div>
        </div>
      </div>
    </CollapsibleBlock>
  );
};
