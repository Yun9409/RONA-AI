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
import { useMiniAppBackHandler } from '../utils/backNavigation';
import { SkeletonRowList, TypewriterText } from './MotionPrimitives';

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

import { DEFAULT_RISU_OTA_MANIFEST_URL, normalizeRisuOtaManifestUrl } from '../utils/componentUpdater';

const DEFAULT_OTA_MANIFEST_URL = DEFAULT_RISU_OTA_MANIFEST_URL;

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
  const supportsOnDemandRisu = isNative || isDesktop;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const iframeLoadedRef = useRef(false);
  const prevActiveRef = useRef<boolean>(isActive);
  const prevLanguageRef = useRef<string | undefined>(settings.language);
  const checkingUpdateRef = useRef(false);
  const [bundleStatus, setBundleStatus] = useState<'checking' | 'ready' | 'missing'>('checking');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [updatePendingReload, setUpdatePendingReload] = useState(false);
  const [updateNoticeError, setUpdateNoticeError] = useState<string | null>(null);
  const [syncPendingReload, setSyncPendingReload] = useState(false);
  const [installingRisu, setInstallingRisu] = useState(false);
  const [installPercent, setInstallPercent] = useState<number>(0);
  const [installMessage, setInstallMessage] = useState<string>('');
  const [installError, setInstallError] = useState<string | null>(null);
  const [exitConfirmToastVisible, setExitConfirmToastVisible] = useState(false);

  const pendingFlushAckRef = useRef<{ requestId: string; onAck: () => void } | null>(null);
  const pendingBackAckRef = useRef<{
    requestId: string;
    timer: number;
    resolve: (handled: boolean) => void;
  } | null>(null);
  const lastRisuExitBackAtRef = useRef<number>(0);
  const risuExitToastTimerRef = useRef<number | null>(null);

  const dismissExitConfirmToast = useCallback(() => {
    lastRisuExitBackAtRef.current = 0;
    if (risuExitToastTimerRef.current !== null) {
      window.clearTimeout(risuExitToastTimerRef.current);
      risuExitToastTimerRef.current = null;
    }
    setExitConfirmToastVisible(false);
  }, []);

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
      if (risuExitToastTimerRef.current !== null) {
        window.clearTimeout(risuExitToastTimerRef.current);
      }
      if (pendingBackAckRef.current) {
        window.clearTimeout(pendingBackAckRef.current.timer);
        pendingBackAckRef.current.resolve(false);
        pendingBackAckRef.current = null;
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
      } else if (data?.type === 'kora:risu-back-result') {
        const pendingBack = pendingBackAckRef.current;
        if (pendingBack && (!data.requestId || data.requestId === pendingBack.requestId)) {
          window.clearTimeout(pendingBack.timer);
          pendingBackAckRef.current = null;
          pendingBack.resolve(Boolean((data as { handled?: boolean }).handled));
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [deliverPendingCardImport]);

  const askIframeHandleBack = useCallback((): Promise<boolean> => {
    const win = iframeRef.current?.contentWindow;
    if (!win || !iframeLoadedRef.current) {
      return Promise.resolve(false);
    }
    if (pendingBackAckRef.current) {
      window.clearTimeout(pendingBackAckRef.current.timer);
      pendingBackAckRef.current.resolve(false);
      pendingBackAckRef.current = null;
    }
    return new Promise<boolean>((resolve) => {
      const requestId = `back-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const timer = window.setTimeout(() => {
        if (pendingBackAckRef.current?.requestId === requestId) {
          pendingBackAckRef.current = null;
          resolve(false);
        }
      }, 220);
      pendingBackAckRef.current = { requestId, timer, resolve };
      try {
        win.postMessage({ type: 'kora:risu-back', requestId }, window.location.origin);
      } catch {
        window.clearTimeout(timer);
        pendingBackAckRef.current = null;
        resolve(false);
      }
    });
  }, []);

  const handleRisuBack = useCallback(async (): Promise<boolean> => {
    const handledInternally = await askIframeHandleBack();
    if (handledInternally) {
      dismissExitConfirmToast();
      return true;
    }
    const now = Date.now();
    if (lastRisuExitBackAtRef.current > 0 && now - lastRisuExitBackAtRef.current <= 2000) {
      dismissExitConfirmToast();
      return false;
    }
    lastRisuExitBackAtRef.current = now;
    setExitConfirmToastVisible(true);
    if (risuExitToastTimerRef.current !== null) {
      window.clearTimeout(risuExitToastTimerRef.current);
    }
    risuExitToastTimerRef.current = window.setTimeout(() => {
      risuExitToastTimerRef.current = null;
      lastRisuExitBackAtRef.current = 0;
      setExitConfirmToastVisible(false);
    }, 2000);
    return true;
  }, [askIframeHandleBack, dismissExitConfirmToast]);

  useMiniAppBackHandler(isActive && bundleStatus === 'ready', handleRisuBack);

  useEffect(() => {
    if (!isActive) {
      dismissExitConfirmToast();
    }
  }, [isActive, dismissExitConfirmToast]);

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
    if (supportsOnDemandRisu) {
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

    if (hasOta && otaSha) {
      return {
        sha: otaSha,
        shortSha: otaShort || otaSha.slice(0, 7),
        commitDate: otaDate,
        commitMessage: otaMsg,
        builtAt: otaBuilt,
      };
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

    return meta;
  }, [supportsOnDemandRisu]);

  const checkSilentRisuOta = useCallback(async () => {
    if (!supportsOnDemandRisu || checkingUpdateRef.current) return;
    checkingUpdateRef.current = true;

    try {
      const meta = await loadLocalRisuMeta();
      const currentSha = meta?.sha || '';
      const currentBuiltAt = meta?.builtAt || '';

      const manifestUrl = normalizeRisuOtaManifestUrl(
        settings.risuOtaManifestUrl || DEFAULT_OTA_MANIFEST_URL
      );

      if (manifestUrl) {
        try {
          const otaRes = await KoraOnDevice.installRisuOtaFromUrl({
            manifestUrl,
            currentSha,
            currentBuiltAt,
            force: false,
          });
          if (!otaRes?.ok) {
            const msg = otaRes?.message || 'RisuAI 업데이트 확인에 실패했습니다.';
            console.error('[RisuFullMiniApp] RisuAI 업데이트 실패:', msg);
            setUpdateNoticeError(msg);
            return;
          }
          setUpdateNoticeError(null);
          if (otaRes.updated) {
            setUpdatePendingReload(true);
            window.dispatchEvent(
              new CustomEvent('rona:risu-ota-changed', {
                detail: {
                  installed: true,
                  sha: otaRes.sha,
                  builtAt: otaRes.builtAt,
                },
              })
            );
          }
        } catch (err) {
          const msg =
            err instanceof Error && err.message
              ? err.message
              : 'RisuAI 업데이트 확인 중 오류가 발생했습니다.';
          console.error('[RisuFullMiniApp] RisuAI 업데이트 확인/적용 실패:', err);
          setUpdateNoticeError(msg);
        }
      }
    } finally {
      checkingUpdateRef.current = false;
    }
  }, [supportsOnDemandRisu, loadLocalRisuMeta, settings.risuOtaManifestUrl]);

  const checkRisuBundleAvailability = useCallback(async () => {
    if (supportsOnDemandRisu) {
      try {
        const status = await KoraOnDevice.getRisuOtaStatus();
        if (status?.hasOtaOverride) {
          setBundleStatus('ready');
          return;
        }
        if (isNative) {
          setBundleStatus('missing');
          return;
        }
      } catch {
        if (isNative) {
          setBundleStatus('missing');
          return;
        }
      }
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
  }, [isNative, supportsOnDemandRisu]);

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
    if (!supportsOnDemandRisu || installingRisu) return;
    setInstallingRisu(true);
    setInstallError(null);
    setInstallPercent(0);
    setInstallMessage('RisuAI 설치 패키지를 준비하는 중입니다...');
    const manifestUrl = normalizeRisuOtaManifestUrl(
      settings.risuOtaManifestUrl || DEFAULT_OTA_MANIFEST_URL
    );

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
  }, [installingRisu, supportsOnDemandRisu, settings.risuOtaManifestUrl]);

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

  // Run silent OTA update check in the background when enabled (both Android & PC Desktop)
  useEffect(() => {
    if (bundleStatus !== 'ready' || !supportsOnDemandRisu || !settings.risuAutoUpdate) return;
    void checkSilentRisuOta();
  }, [bundleStatus, reloadNonce, supportsOnDemandRisu, settings.risuAutoUpdate, checkSilentRisuOta]);

  if (bundleStatus === 'checking') {
    return (
      <div className="kora-studio-canvas flex-1 flex flex-col items-center justify-center p-5">
        <div className="kora-surface max-w-md w-full rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center gap-2.5">
            <div className="kora-skeleton w-10 h-10 rounded-xl shrink-0" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-sm font-semibold text-[var(--kora-text)]">RisuAI</p>
              <p className="text-xs text-[var(--kora-text-muted)]">
                <TypewriterText text="실행 환경을 준비하고 있습니다..." />
              </p>
            </div>
          </div>
          <SkeletonRowList rows={2} />
        </div>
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
            {supportsOnDemandRisu ? (
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                필요할 때 설치해 사용하는 온디맨드 롤플레이 앱입니다. 설치하거나 제거해도 기존 대화와 캐릭터 데이터는 그대로 유지됩니다.
              </p>
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                RisuAI는 RONA 모바일 또는 PC 데스크톱 앱에서 온디맨드 설치로 실행할 수 있습니다. 웹 환경에서는 기본 채팅을 바로 이용하세요.
              </p>
            )}
          </div>

          {installingRisu && (
            <div className="space-y-1.5 text-left">
              <div className="flex items-center justify-between text-[12px] font-medium text-sky-600 dark:text-sky-300">
                <span className="truncate">{installMessage || '다운로드 중...'}</span>
                <span className="tabular-nums shrink-0">{installPercent}%</span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--kora-accent)] transition-all duration-200"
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
            {supportsOnDemandRisu && (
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
            <button
              type="button"
              onClick={onOpenLiteChat}
              className={`${supportsOnDemandRisu ? 'kora-btn-glass text-slate-700 dark:text-slate-200' : 'kora-btn-primary'} w-full min-h-[44px] px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5`}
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
      {(updatePendingReload || syncPendingReload || updateNoticeError) && (
        <div className="absolute top-2.5 right-3 z-20 flex flex-wrap items-center justify-end gap-1.5 max-w-[calc(100%-1.5rem)]">
          {updateNoticeError && (
            <div
              role="alert"
              className="rounded-full border border-rose-500/40 bg-rose-950/90 text-rose-100 backdrop-blur-md px-3 py-1.5 text-[12px] font-medium shadow-lg flex items-center gap-2"
            >
              <span className="truncate max-w-[220px] sm:max-w-[320px]">{updateNoticeError}</span>
              <button
                type="button"
                onClick={() => {
                  setUpdateNoticeError(null);
                  void checkSilentRisuOta();
                }}
                className="underline underline-offset-2 text-rose-200 hover:text-white whitespace-nowrap shrink-0"
              >
                다시 시도
              </button>
              <button
                type="button"
                aria-label="오류 안내 닫기"
                onClick={() => setUpdateNoticeError(null)}
                className="text-rose-200 hover:text-white whitespace-nowrap shrink-0"
              >
                닫기
              </button>
            </div>
          )}
          {syncPendingReload && (
            <button
              type="button"
              onClick={() => {
                setSyncPendingReload(false);
                scheduleDelayedReload();
              }}
              className="kora-btn-primary h-8 px-3 rounded-full text-[12px] font-semibold shadow-lg flex items-center justify-center gap-1.5 whitespace-nowrap"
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
              className="kora-btn-primary h-8 px-3 rounded-full text-[12px] font-semibold shadow-lg flex items-center justify-center gap-1.5 whitespace-nowrap"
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

      {exitConfirmToastVisible && (
        <div
          role="status"
          data-testid="risu-exit-confirm-toast"
          className="pointer-events-none fixed bottom-[max(1.5rem,calc(env(safe-area-inset-bottom,0px)+1rem))] left-1/2 -translate-x-1/2 z-[120] rounded-full border border-white/15 bg-slate-900/92 text-slate-50 px-4 py-2 text-xs font-medium shadow-xl backdrop-blur-md whitespace-nowrap"
        >
          한 번 더 뒤로가면 RisuAI를 닫습니다
        </div>
      )}
    </div>
  );
};
