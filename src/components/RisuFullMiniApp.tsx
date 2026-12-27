import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CloudDownload, Loader2, MessageSquare, RefreshCw } from 'lucide-react';
import type { EngineSettings } from '../types/studio';
import { isDesktopApp, isNativeAndroidApp, KoraOnDevice } from '../utils/nativeBridge';
import { clearRonaModuleUserRemoved } from '../sdk/ronaExtensionStore';
import {
  detectAndRecordRisuLocalChanges,
  isRisuRemoteDbPendingReload,
  setRisuRemoteDbPendingReload,
} from '../utils/risuSyncStorage';
import { scheduleAutoSyncPush } from '../utils/ronaSyncClient';
import { registerGlobalFlushHook } from '../utils/studioPersistenceIdb';
import { createVisibilityAwareInterval } from '../utils/visibilityPolling';

export interface PendingRisuCardImport {
  fileName: string;
  bytes: Uint8Array;
  mimeType: string;
  nonce: number;
}

interface RisuFullMiniAppProps {
  isActive?: boolean;
  settings: EngineSettings;
  onUpdateSettings?: (patch: Partial<EngineSettings>) => void;
  onOpenLiteChat: () => void;
  pendingCardImport?: PendingRisuCardImport | null;
  onConsumePendingCardImport?: () => void;
}

interface RisuMeta {
  sha: string;
  shortSha: string;
  commitDate: string;
  commitMessage: string;
  builtAt: string;
}

const DEFAULT_OTA_MANIFEST_URL =
  'https://github.com/Yun9409/rona-mod-risu-bridge/releases/download/risu-latest/risu-version.json';

function getCardImportKey(card: PendingRisuCardImport | null): string {
  if (!card) return '';
  return typeof card.nonce === 'number'
    ? String(card.nonce)
    : `${card.fileName}:${card.bytes.byteLength}`;
}

export const RisuFullMiniApp: React.FC<RisuFullMiniAppProps> = ({
  isActive = true,
  settings,
  onOpenLiteChat,
  pendingCardImport,
  onConsumePendingCardImport,
}) => {
  const isNative = isNativeAndroidApp();
  const isDesktop = isDesktopApp();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const iframeLoadedRef = useRef(false);
  const prevActiveRef = useRef<boolean>(isActive);
  const prevLanguageRef = useRef<string | undefined>(settings.language);
  const checkingUpdateRef = useRef(false);
  const [bundleStatus, setBundleStatus] = useState<'checking' | 'ready' | 'missing'>('checking');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [updatePendingReload, setUpdatePendingReload] = useState(false);
  const [syncPendingReload, setSyncPendingReload] = useState(false);
  const [installingRisu, setInstallingRisu] = useState(false);
  const [installPercent, setInstallPercent] = useState<number>(0);
  const [installMessage, setInstallMessage] = useState<string>('');
  const [installError, setInstallError] = useState<string | null>(null);

  const pendingFlushAckRef = useRef<{ requestId: string; onAck: () => void } | null>(null);

  const notifyLocalRisuChangesAfterFlush = useCallback(() => {
    if (isRisuRemoteDbPendingReload()) return;
    void detectAndRecordRisuLocalChanges()
      .then((res) => {
        if (res.changed) {
          scheduleAutoSyncPush();
        }
      })
      .catch(() => undefined);
  }, []);

  const flushRisuIframe = useCallback(
    (onDone?: () => void) => {
      if (isRisuRemoteDbPendingReload()) {
        onDone?.();
        return;
      }
      try {
        const win = iframeRef.current?.contentWindow as
          | (Window & { __koraFlushRisuDb?: () => Promise<unknown> | void })
          | null
          | undefined;
        if (!win) {
          onDone?.();
          return;
        }
        const requestId = `flush-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const doneWrapper = () => {
          notifyLocalRisuChangesAfterFlush();
          onDone?.();
        };
        pendingFlushAckRef.current = { requestId, onAck: doneWrapper };
        if (typeof win.__koraFlushRisuDb === 'function') {
          Promise.resolve(win.__koraFlushRisuDb()).finally(() => {
            if (pendingFlushAckRef.current?.requestId === requestId) {
              const cb = pendingFlushAckRef.current.onAck;
              pendingFlushAckRef.current = null;
              cb();
            }
          });
          return;
        }
        win.postMessage({ type: 'kora:flush-risu-db', requestId }, window.location.origin);
      } catch {
        onDone?.();
      }
    },
    [notifyLocalRisuChangesAfterFlush]
  );

  const syncRisuLanguage = useCallback(() => {
    const lang = settings.language || 'ko';
    try {
      window.localStorage.setItem('kora_app_language', lang);
    } catch {
      // Ignore
    }
    try {
      const win = iframeRef.current?.contentWindow as
        | (Window & { __koraSetRisuLanguage?: (l: string) => boolean })
        | null
        | undefined;
      if (!win) return;
      if (typeof win.__koraSetRisuLanguage === 'function') {
        win.__koraSetRisuLanguage(lang);
        return;
      }
      win.postMessage(
        { type: 'kora:set-language', language: lang },
        window.location.origin
      );
    } catch {
      // Ignore cross-frame timing errors during reload
    }
  }, [settings.language]);

  const reloadTimerRef = useRef<number | null>(null);
  const cardImportTimerRef = useRef<number | null>(null);
  const lastSentCardKeyRef = useRef<string | null>(null);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  useEffect(() => {
    return () => {
      setRisuRemoteDbPendingReload(false);
      if (reloadTimerRef.current !== null) {
        window.clearTimeout(reloadTimerRef.current);
      }
      if (cardImportTimerRef.current !== null) {
        window.clearTimeout(cardImportTimerRef.current);
      }
    };
  }, []);

  const scheduleDelayedReload = useCallback(() => {
    let reloaded = false;
    const triggerReload = () => {
      if (reloaded) return;
      reloaded = true;
      if (reloadTimerRef.current !== null) {
        window.clearTimeout(reloadTimerRef.current);
        reloadTimerRef.current = null;
      }
      pendingFlushAckRef.current = null;
      iframeLoadedRef.current = false;
      setReloadNonce((n) => n + 1);
    };
    if (isRisuRemoteDbPendingReload()) {
      triggerReload();
      return;
    }
    if (reloadTimerRef.current !== null) {
      window.clearTimeout(reloadTimerRef.current);
    }
    reloadTimerRef.current = window.setTimeout(triggerReload, 800);
    flushRisuIframe(triggerReload);
  }, [flushRisuIframe]);

  useEffect(() => {
    const prevLang = prevLanguageRef.current || 'ko';
    const nextLang = settings.language || 'ko';
    prevLanguageRef.current = nextLang;
    syncRisuLanguage();
    if (prevLang !== nextLang) {
      scheduleDelayedReload();
    }
  }, [scheduleDelayedReload, settings.language, syncRisuLanguage]);

  useEffect(() => {
    return registerGlobalFlushHook(() => flushRisuIframe());
  }, [flushRisuIframe]);

  const pendingCardImportRef = useRef<PendingRisuCardImport | null>(pendingCardImport || null);
  pendingCardImportRef.current = pendingCardImport || null;
  const onConsumePendingCardImportRef = useRef(onConsumePendingCardImport);
  onConsumePendingCardImportRef.current = onConsumePendingCardImport;

  const deliverPendingCardImport = useCallback(() => {
    const current = pendingCardImportRef.current;
    if (!isActiveRef.current || !current || !iframeLoadedRef.current) return;
    const importKey = getCardImportKey(current);
    if (lastSentCardKeyRef.current === importKey) return;
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    if (cardImportTimerRef.current !== null) {
      window.clearTimeout(cardImportTimerRef.current);
      cardImportTimerRef.current = null;
    }
    try {
      lastSentCardKeyRef.current = importKey;
      win.postMessage(
        {
          type: 'kora:import-card',
          importId: importKey,
          fileName: current.fileName,
          bytes: current.bytes,
          mimeType: current.mimeType,
        },
        window.location.origin
      );
    } catch {
      lastSentCardKeyRef.current = null;
      // Ignore cross-frame timing errors
    }
  }, []);

  useEffect(() => {
    lastSentCardKeyRef.current = null;
  }, [pendingCardImport, reloadNonce]);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const expectedWin = iframeRef.current?.contentWindow;
      if (
        !ev ||
        ev.origin !== window.location.origin ||
        !expectedWin ||
        ev.source !== expectedWin
      ) {
        return;
      }
      const data = ev.data as { type?: string; ok?: boolean; requestId?: string; importId?: string } | undefined;
      if (data?.type === 'kora:risu-ready') {
        deliverPendingCardImport();
      } else if (data?.type === 'kora:import-card-ack') {
        const currentKey = getCardImportKey(pendingCardImportRef.current);
        if (data.importId && currentKey && data.importId !== currentKey) {
          return;
        }
        if (data.ok) {
          if (cardImportTimerRef.current !== null) {
            window.clearTimeout(cardImportTimerRef.current);
            cardImportTimerRef.current = null;
          }
          lastSentCardKeyRef.current = null;
          if (pendingCardImportRef.current) {
            onConsumePendingCardImportRef.current?.();
          }
        } else {
          lastSentCardKeyRef.current = null;
        }
      } else if (data?.type === 'kora:flush-risu-ack') {
        const pending = pendingFlushAckRef.current;
        if (pending && (!data.requestId || data.requestId === pending.requestId)) {
          pendingFlushAckRef.current = null;
          pending.onAck();
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [deliverPendingCardImport]);

  useEffect(() => {
    if (bundleStatus === 'ready') {
      deliverPendingCardImport();
    }
  }, [bundleStatus, deliverPendingCardImport, pendingCardImport, isActive]);

  const handleIframeLoad = useCallback(() => {
    setRisuRemoteDbPendingReload(false);
    setSyncPendingReload(false);
    iframeLoadedRef.current = true;
    lastSentCardKeyRef.current = null;
    syncRisuLanguage();
    if (cardImportTimerRef.current !== null) {
      window.clearTimeout(cardImportTimerRef.current);
      cardImportTimerRef.current = null;
    }
    if (pendingCardImportRef.current) {
      cardImportTimerRef.current = window.setTimeout(() => {
        cardImportTimerRef.current = null;
        deliverPendingCardImport();
      }, 400);
    }
  }, [deliverPendingCardImport, syncRisuLanguage]);

  useEffect(() => {
    const wasActive = prevActiveRef.current;
    prevActiveRef.current = isActive;
    if (wasActive && !isActive) {
      if (isRisuRemoteDbPendingReload()) {
        pendingFlushAckRef.current = null;
        iframeLoadedRef.current = false;
        setSyncPendingReload(false);
        setReloadNonce((n) => n + 1);
      } else {
        flushRisuIframe();
      }
    }
  }, [flushRisuIframe, isActive]);

  useEffect(() => {
    if (!isActive || bundleStatus !== 'ready') return;
    const onHiddenOrLeave = () => {
      if (document.visibilityState === 'hidden') {
        flushRisuIframe(() => {
          notifyLocalRisuChangesAfterFlush();
        });
      }
    };
    const onPageHide = () => {
      flushRisuIframe(() => {
        notifyLocalRisuChangesAfterFlush();
      });
    };
    document.addEventListener('visibilitychange', onHiddenOrLeave);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHiddenOrLeave);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [bundleStatus, flushRisuIframe, isActive, notifyLocalRisuChangesAfterFlush]);

  const loadLocalRisuMeta = useCallback(async (): Promise<RisuMeta | null> => {
    let otaSha = '';
    let otaShort = '';
    let otaDate = '';
    let otaMsg = '';
    let otaBuilt = '';
    let hasOta = false;
    if (isNative) {
      try {
        const ota = await KoraOnDevice.getRisuOtaStatus();
        hasOta = Boolean(ota?.hasOtaOverride);
        otaSha = ota?.sha || '';
        otaShort = ota?.shortSha || '';
        otaDate = ota?.commitDate || '';
        otaMsg = ota?.commitMessage || '';
        otaBuilt = ota?.builtAt || '';
      } catch {
        // Ignore
      }
    }

    let meta: RisuMeta | null = null;
    try {
      const res = await fetch(`/risu/kora-risu-meta.json?t=${Date.now()}`, {
        method: 'GET',
      });
      if (res.ok) {
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('json') || ct.includes('text')) {
          const parsed = (await res.json()) as Partial<RisuMeta>;
          if (parsed && parsed.sha) {
            meta = {
              sha: parsed.sha,
              shortSha: parsed.shortSha || parsed.sha.slice(0, 7),
              commitDate: parsed.commitDate || '',
              commitMessage: parsed.commitMessage || '',
              builtAt: parsed.builtAt || '',
            };
          }
        }
      }
    } catch {
      // Optional metadata file
    }

    if (!meta && hasOta && otaSha) {
      meta = {
        sha: otaSha,
        shortSha: otaShort || otaSha.slice(0, 7),
        commitDate: otaDate,
        commitMessage: otaMsg,
        builtAt: otaBuilt,
      };
    }

    return meta;
  }, [isNative]);

  const checkSilentRisuOta = useCallback(async () => {
    if (!isNative || checkingUpdateRef.current) return;
    checkingUpdateRef.current = true;

    try {
      const meta = await loadLocalRisuMeta();
      const currentSha = meta?.sha || '';
      const currentBuiltAt = meta?.builtAt || '';

      const manifestUrl = (
        settings.risuOtaManifestUrl || DEFAULT_OTA_MANIFEST_URL
      ).trim();

      if (manifestUrl) {
        try {
          const otaRes = await KoraOnDevice.installRisuOtaFromUrl({
            manifestUrl,
            currentSha,
            currentBuiltAt,
            force: false,
          });
          if (otaRes.updated) {
            setUpdatePendingReload(true);
          }
        } catch {
          // Ignore silent OTA fetch errors
        }
      }
    } finally {
      checkingUpdateRef.current = false;
    }
  }, [isNative, loadLocalRisuMeta, settings.risuOtaManifestUrl]);

  const checkRisuBundleAvailability = useCallback(async () => {
    if (isNative) {
      try {
        const status = await KoraOnDevice.getRisuOtaStatus();
        setBundleStatus(status?.hasOtaOverride ? 'ready' : 'missing');
      } catch {
        setBundleStatus('missing');
      }
      return;
    }
    try {
      const res = await fetch(`/risu/index.html?probe=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
      });
      const ct = res.headers.get('content-type') || '';
      const text = await res.text();
      const isRealRisu =
        res.ok &&
        ct.includes('text/html') &&
        (text.includes('kora-risu-bridge.js') ||
          text.includes('Loading Risuai') ||
          text.includes('/risu/assets/'));
      setBundleStatus(isRealRisu ? 'ready' : 'missing');
    } catch {
      setBundleStatus('missing');
    }
  }, [isNative]);

  useEffect(() => {
    void checkRisuBundleAvailability();
  }, [checkRisuBundleAvailability, reloadNonce]);

  useEffect(() => {
    const onOtaChanged = () => {
      void checkRisuBundleAvailability();
    };
    window.addEventListener('rona:risu-ota-changed', onOtaChanged);
    return () => window.removeEventListener('rona:risu-ota-changed', onOtaChanged);
  }, [checkRisuBundleAvailability]);

  const handleInstallRisuOnDemand = useCallback(async () => {
    if (!isNative || installingRisu) return;
    setInstallingRisu(true);
    setInstallError(null);
    setInstallPercent(0);
    setInstallMessage('RisuAI 설치 패키지를 준비하는 중입니다...');
    const manifestUrl = (settings.risuOtaManifestUrl || DEFAULT_OTA_MANIFEST_URL).trim();

    const stopPoll = createVisibilityAwareInterval(
      () => {
        void KoraOnDevice.getComponentUpdateProgress()
          .then((p) => {
            if (!p?.active) return;
            if (typeof p.percent === 'number' && p.percent >= 0) {
              setInstallPercent(Math.min(99, Math.round(p.percent)));
            }
            if (p.message) {
              setInstallMessage(p.message);
            }
          })
          .catch(() => undefined);
      },
      350,
      { runOnResume: true }
    );

    try {
      const res = await KoraOnDevice.installRisuOtaFromUrl({
        manifestUrl,
        force: true,
      });
      if (!res?.ok) {
        throw new Error(res?.message || 'RisuAI 설치에 실패했습니다.');
      }
      clearRonaModuleUserRemoved('pack-risu');
      clearRonaModuleUserRemoved('rona-mod-risu-bridge');
      setInstallPercent(100);
      setInstallMessage('설치가 완료되었습니다.');
      setBundleStatus('ready');
      setReloadNonce((n) => n + 1);
      window.dispatchEvent(new CustomEvent('rona:risu-ota-changed', { detail: { installed: true } }));
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : 'RisuAI 설치에 실패했습니다.');
    } finally {
      stopPoll();
      setInstallingRisu(false);
    }
  }, [installingRisu, isNative, settings.risuOtaManifestUrl]);

  useEffect(() => {
    const onRisuSyncUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ pulledCount?: number; dbUpdated?: boolean }>).detail;
      if (!detail?.dbUpdated) return;
      setRisuRemoteDbPendingReload(true);
      if (!isActiveRef.current) {
        // Reload dormant iframe immediately without flushing stale memory
        pendingFlushAckRef.current = null;
        iframeLoadedRef.current = false;
        setSyncPendingReload(false);
        setReloadNonce((n) => n + 1);
      } else {
        let hasUnsentDraft = false;
        try {
          const doc = iframeRef.current?.contentDocument;
          if (doc) {
            const textareas = Array.from(doc.querySelectorAll('textarea'));
            hasUnsentDraft = textareas.some(
              (ta) => !ta.readOnly && !ta.disabled && ta.value.trim().length > 0
            );
          }
        } catch {
          hasUnsentDraft = false;
        }
        if (!hasUnsentDraft) {
          pendingFlushAckRef.current = null;
          iframeLoadedRef.current = false;
          setSyncPendingReload(false);
          setReloadNonce((n) => n + 1);
        } else {
          setSyncPendingReload(true);
        }
      }
    };
    window.addEventListener('kora:risu-sync-updated', onRisuSyncUpdated);
    return () => window.removeEventListener('kora:risu-sync-updated', onRisuSyncUpdated);
  }, []);

  // Run silent OTA update check in the background when enabled
  useEffect(() => {
    if (bundleStatus !== 'ready' || !isNative || !settings.risuAutoUpdate) return;
    void checkSilentRisuOta();
  }, [bundleStatus, reloadNonce, isNative, settings.risuAutoUpdate, checkSilentRisuOta]);

  if (bundleStatus === 'checking') {
    return (
      <div className="kora-studio-canvas flex-1 flex flex-col items-center justify-center gap-3 text-slate-600 dark:text-slate-300 p-6">
        <RefreshCw className="w-5 h-5 text-[#3B9EFF] animate-spin" />
        <p className="text-sm font-medium">RisuAI 불러오는 중...</p>
      </div>
    );
  }

  if (bundleStatus === 'missing') {
    return (
      <div className="kora-studio-canvas flex-1 flex items-center justify-center p-5">
        <div className="kora-surface max-w-md w-full rounded-[22px] p-6 space-y-4 text-center">
          <img
            src="/icons/risuai-logo.png"
            alt="RisuAI"
            className="w-14 h-14 mx-auto rounded-2xl object-cover shadow-sm"
          />
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              RisuAI
            </h2>
            {isNative ? (
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                필요할 때 설치해 사용하는 온디맨드 롤플레이 모듈입니다. 설치하거나 삭제해도 기존 대화와 캐릭터 데이터는 그대로 유지됩니다.
              </p>
            ) : isDesktop ? (
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                데스크톱 앱에서 RisuAI 번들을 찾지 못했습니다. 다시 시도하거나 최신 버전으로 업데이트해 주세요.
              </p>
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                RisuAI는 안드로이드 앱에서 온디맨드 설치로 실행할 수 있습니다. 웹 환경에서는 기본 채팅을 바로 이용하세요.
              </p>
            )}
          </div>

          {installingRisu && (
            <div className="space-y-1.5 text-left">
              <div className="flex items-center justify-between text-[11px] font-medium text-sky-600 dark:text-sky-300">
                <span className="truncate">{installMessage || '다운로드 중...'}</span>
                <span className="tabular-nums shrink-0">{installPercent}%</span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#29B6F6] transition-all duration-200"
                  style={{ width: `${Math.max(4, installPercent)}%` }}
                />
              </div>
            </div>
          )}

          {installError && (
            <p className="text-xs text-rose-600 dark:text-rose-300 font-medium">
              {installError}
            </p>
          )}

          <div className="space-y-2 pt-1">
            {isNative && (
              <button
                type="button"
                disabled={installingRisu}
                onClick={() => void handleInstallRisuOnDemand()}
                className="kora-btn-primary w-full min-h-[44px] px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                {installingRisu ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CloudDownload className="w-4 h-4" />
                )}
                <span>
                  {installingRisu
                    ? `설치 중 · ${installPercent}%`
                    : 'RisuAI 설치 · 54.6 MB'}
                </span>
              </button>
            )}
            {isDesktop && (
              <button
                type="button"
                onClick={() => {
                  setBundleStatus('checking');
                  setReloadNonce((n) => n + 1);
                }}
                className="kora-btn-primary w-full min-h-[44px] px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                다시 시도
              </button>
            )}
            <button
              type="button"
              onClick={onOpenLiteChat}
              className={`${isNative || isDesktop ? 'kora-btn-glass text-slate-700 dark:text-slate-200' : 'kora-btn-primary'} w-full min-h-[44px] px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              기본 채팅 열기
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="kora-studio-canvas relative flex-1 flex flex-col min-h-0 w-full overflow-hidden">
      {(updatePendingReload || syncPendingReload) && (
        <div className="absolute top-2.5 right-3 z-20 flex items-center gap-1.5">
          {syncPendingReload && (
            <button
              type="button"
              onClick={() => {
                setSyncPendingReload(false);
                scheduleDelayedReload();
              }}
              className="kora-btn-primary h-8 px-3 rounded-full text-[11px] font-semibold shadow-lg flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className="w-3 h-3" />
              동기화 데이터 반영
            </button>
          )}
          {updatePendingReload && (
            <button
              type="button"
              onClick={() => {
                setUpdatePendingReload(false);
                scheduleDelayedReload();
              }}
              className="kora-btn-primary h-8 px-3 rounded-full text-[11px] font-semibold shadow-lg flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className="w-3 h-3" />
              새 버전 적용
            </button>
          )}
        </div>
      )}

      {/* Full-Viewport Embedded RisuAI */}
      <iframe
        ref={iframeRef}
        key={reloadNonce}
        src={`/risu/index.html?v=${reloadNonce}`}
        onLoad={handleIframeLoad}
        title="RisuAI"
        allow="clipboard-read; clipboard-write; microphone"
        className="flex-1 w-full h-full border-0 bg-[#1c1c1e]"
      />
    </div>
  );
};
