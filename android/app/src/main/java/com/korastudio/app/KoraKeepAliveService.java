package com.korastudio.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;
import java.util.HashMap;
import java.util.Map;

public class KoraKeepAliveService extends Service {
    private static final String TAG = "KoraKeepAliveService";
    private static final String CHANNEL_ID = "kora_keep_alive";
    private static final int NOTIFICATION_ID = 10421;
    private static final int STOP_ACTION_REQ_CODE = 10422;
    public static final String ACTION_STOP_MOBILE_NODE = "com.korastudio.app.ACTION_STOP_MOBILE_NODE";
    public static final String ACTION_REFRESH_NOTIFICATION = "com.korastudio.app.ACTION_REFRESH_NOTIFICATION";

    // Safety timeout applies ONLY to one-shot CPU WakeLock tasks, differentiated by workload class.
    static final long GENERAL_WAKE_LOCK_TIMEOUT_MS = 10L * 60L * 1000L;
    static final long IMAGE_WAKE_LOCK_TIMEOUT_MS = 20L * 60L * 1000L;
    static final long STOP_WHEN_IDLE_DELAY_MS = 1500L;

    private static final Object LOCK = new Object();
    private static final Map<String, Integer> ACTIVE_TASK_COUNTS = new HashMap<>();
    private static int sTotalActiveTasks = 0;
    private static boolean sMobileNodeStandby = false;
    private static String sMobileNodeAddressLabel = "";
    private static Runnable sMobileNodeStopHandler = null;
    private static Runnable sOnImageTasksDrainedOnce = null;
    private static PowerManager.WakeLock sWakeLock = null;
    private static WifiManager.WifiLock sWifiLock = null;
    private static volatile KoraKeepAliveService sInstance = null;
    private static int sLastStartId = -1;
    private static boolean sPendingStopWhenIdle = false;
    private static volatile Handler sWatchdogHandler = null;
    private static final Runnable SAFETY_RELEASE_RUNNABLE = () -> {
        logWarn("Safety timeout reached; releasing one-shot CPU WakeLock", null);
        releaseOneShotTasksOnlyInternal(true);
    };
    private static final Runnable STOP_WHEN_IDLE_RUNNABLE = () -> {
        final KoraKeepAliveService svcToStop;
        final int stopStartId;
        synchronized (LOCK) {
            if (sTotalActiveTasks == 0 && !sMobileNodeStandby) {
                sPendingStopWhenIdle = false;
                svcToStop = sInstance;
                stopStartId = sLastStartId;
            } else {
                svcToStop = null;
                stopStartId = -1;
            }
        }
        if (svcToStop != null) {
            stopServiceCleanly(svcToStop, stopStartId);
        }
    };

    private static Handler getWatchdogHandler() {
        Handler h = sWatchdogHandler;
        if (h != null) return h;
        try {
            Looper looper = Looper.getMainLooper();
            if (looper != null) {
                h = new Handler(looper);
                sWatchdogHandler = h;
                return h;
            }
        } catch (Throwable ignored) {
            // JVM unit test environment without Android Looper
        }
        return null;
    }

    private static void logWarn(String message, Throwable err) {
        try {
            if (err != null) {
                Log.w(TAG, message, err);
            } else {
                Log.w(TAG, message);
            }
        } catch (Throwable ignored) {
            // Ignore in JVM unit tests
        }
    }

    private static void cancelScheduledStopLocked() {
        Handler h = getWatchdogHandler();
        if (h != null) {
            h.removeCallbacks(STOP_WHEN_IDLE_RUNNABLE);
        }
    }

    private static void scheduleStopWhenIdleLocked(long delayMs) {
        Handler h = getWatchdogHandler();
        if (h != null) {
            h.removeCallbacks(STOP_WHEN_IDLE_RUNNABLE);
            h.postDelayed(STOP_WHEN_IDLE_RUNNABLE, Math.max(0L, delayMs));
        }
    }

    private static boolean isTaskTagActiveLocked(String tag) {
        Integer count = ACTIVE_TASK_COUNTS.get(tag);
        return count != null && count > 0;
    }

    private static boolean isImageGenerationTag(String tag) {
        return "sd_generation".equals(tag)
            || "js_image_generation".equals(tag)
            || "sd_convert".equals(tag);
    }

    private static boolean hasImageGenerationTaskLocked() {
        return isTaskTagActiveLocked("sd_generation")
            || isTaskTagActiveLocked("js_image_generation")
            || isTaskTagActiveLocked("sd_convert");
    }

    static boolean hasActiveImageGenerationTask() {
        synchronized (LOCK) {
            return hasImageGenerationTaskLocked();
        }
    }

    private static long resolveWakeLockTimeoutMsLocked() {
        return hasImageGenerationTaskLocked()
            ? IMAGE_WAKE_LOCK_TIMEOUT_MS
            : GENERAL_WAKE_LOCK_TIMEOUT_MS;
    }

    static long resolveActiveWakeLockTimeoutMs() {
        synchronized (LOCK) {
            return resolveWakeLockTimeoutMsLocked();
        }
    }

    static void setOnImageTasksDrainedOnce(Runnable callback) {
        final boolean runImmediately;
        synchronized (LOCK) {
            if (callback == null) {
                sOnImageTasksDrainedOnce = null;
                runImmediately = false;
            } else if (!hasImageGenerationTaskLocked()) {
                sOnImageTasksDrainedOnce = null;
                runImmediately = true;
            } else {
                sOnImageTasksDrainedOnce = callback;
                sPendingStopWhenIdle = true;
                runImmediately = false;
            }
        }
        if (runImmediately) {
            try {
                callback.run();
            } catch (Throwable t) {
                logWarn("Deferred image cleanup callback failed", t);
            }
        }
    }

    private static Runnable consumeImageDrainedCallbackIfReadyLocked() {
        if (!hasImageGenerationTaskLocked() && sOnImageTasksDrainedOnce != null) {
            Runnable cb = sOnImageTasksDrainedOnce;
            sOnImageTasksDrainedOnce = null;
            return cb;
        }
        return null;
    }

    static void purgeNonImageTasksOnAppExitLocked() {
        ACTIVE_TASK_COUNTS.entrySet().removeIf(entry ->
            entry.getValue() == null || entry.getValue() <= 0 || !isImageGenerationTag(entry.getKey())
        );
        int remaining = 0;
        for (Integer count : ACTIVE_TASK_COUNTS.values()) {
            if (count != null && count > 0) {
                remaining += count;
            }
        }
        sTotalActiveTasks = remaining;
    }

    static boolean shouldStopWhenIdle() {
        synchronized (LOCK) {
            return sTotalActiveTasks == 0 && !sMobileNodeStandby;
        }
    }

    static String resolveActiveNotificationText() {
        final boolean standby;
        final String addrLabel;
        final boolean hasImageTask;
        synchronized (LOCK) {
            standby = sMobileNodeStandby;
            addrLabel = sMobileNodeAddressLabel;
            hasImageTask = hasImageGenerationTaskLocked();
        }
        return resolveActiveNotificationText(standby, addrLabel, hasImageTask);
    }

    static String resolveActiveNotificationText(
        boolean mobileNodeStandby,
        String addressLabel,
        boolean hasImageTask
    ) {
        if (mobileNodeStandby) {
            return (addressLabel != null && !addressLabel.isEmpty())
                ? (addressLabel + " · PC 연결 대기 중")
                : "LAN/Tailscale PC 연결 대기 중";
        }
        if (hasImageTask) {
            return "이미지 생성 진행 중 · 다른 앱을 사용해도 계속 생성됩니다";
        }
        return "AI 작업 진행 중 · 완료되면 알림이 자동으로 닫힙니다";
    }

    static void resetStateForTest() {
        synchronized (LOCK) {
            cancelScheduledStopLocked();
            ACTIVE_TASK_COUNTS.clear();
            sTotalActiveTasks = 0;
            sMobileNodeStandby = false;
            sMobileNodeAddressLabel = "";
            sMobileNodeStopHandler = null;
            sOnImageTasksDrainedOnce = null;
            sPendingStopWhenIdle = false;
            sWakeLock = null;
            sWifiLock = null;
            sInstance = null;
            sLastStartId = -1;
        }
    }

    private static String normalizeTag(String tag) {
        if (tag == null) return "default";
        String trimmed = tag.trim();
        return trimmed.isEmpty() ? "default" : trimmed;
    }

    public static boolean isMobileNodeStandbyActive() {
        synchronized (LOCK) {
            return sMobileNodeStandby;
        }
    }

    /** Returns true only when an active inference/download/request workload is currently running (excludes passive standby). */
    public static boolean hasRunningWorkload() {
        synchronized (LOCK) {
            return sTotalActiveTasks > 0;
        }
    }

    /** Purely offline on-device workloads do not require holding a high-power Wi-Fi low-latency lock. */
    private static boolean taskNeedsWifiLock(String key) {
        if (key == null) return false;
        switch (key) {
            case "llama_inference":
            case "litert_inference":
            case "sd_generation":
            case "js_image_generation":
            case "sd_convert":
            case "embedding_gemma":
            case "media_subtitle":
                return false;
            default:
                return true;
        }
    }

    private static boolean hasWifiRequiringTaskLocked() {
        for (Map.Entry<String, Integer> entry : ACTIVE_TASK_COUNTS.entrySet()) {
            Integer cnt = entry.getValue();
            if (cnt != null && cnt > 0 && taskNeedsWifiLock(entry.getKey())) {
                return true;
            }
        }
        return false;
    }

    /**
     * Tailscale 스타일 모바일 노드 상시 대기 모드 제어.
     * - 사용자가 명시적으로 켠 경우에만 동작합니다.
     * - 대기 중에는 CPU WakeLock 및 저지연 WifiLock을 잡지 않고, 실제 PC 요청이 들어온 동안에만 획득·해제하여 배터리를 보호합니다.
     */
    public static void setMobileNodeStandby(
        Context ctx,
        boolean active,
        String addressLabel,
        Runnable onStopRequested
    ) {
        final Context appCtx = ctx != null
            ? (ctx.getApplicationContext() != null ? ctx.getApplicationContext() : ctx)
            : null;
        final boolean shouldStartOrRefresh;
        final KoraKeepAliveService serviceToStop;
        final int stopStartId;
        final KoraKeepAliveService serviceToRefresh;
        synchronized (LOCK) {
            sMobileNodeStandby = active;
            sMobileNodeAddressLabel = active && addressLabel != null ? addressLabel.trim() : "";
            sMobileNodeStopHandler = active ? onStopRequested : null;
            if (active) {
                sPendingStopWhenIdle = false;
                cancelScheduledStopLocked();
                // Battery optimization: never hold permanent 24/7 WIFI_MODE_FULL_LOW_LATENCY in idle standby.
                shouldStartOrRefresh = (appCtx != null);
                serviceToRefresh = sInstance;
                serviceToStop = null;
                stopStartId = -1;
            } else {
                shouldStartOrRefresh = false;
                if (sTotalActiveTasks == 0) {
                    cancelScheduledStopLocked();
                    releaseWifiLockLocked();
                    releaseCpuWakeLockLocked();
                    serviceToStop = sInstance;
                    stopStartId = sLastStartId;
                    serviceToRefresh = null;
                } else {
                    serviceToStop = null;
                    stopStartId = -1;
                    serviceToRefresh = sInstance;
                }
            }
        }
        if (shouldStartOrRefresh && appCtx != null) {
            try {
                Intent i = new Intent(appCtx, KoraKeepAliveService.class);
                i.setAction(ACTION_REFRESH_NOTIFICATION);
                appCtx.startForegroundService(i);
            } catch (Throwable t) {
                Log.w(TAG, "Could not start foreground keep-alive service for mobile node standby", t);
            }
        } else if (serviceToRefresh != null) {
            serviceToRefresh.refreshForegroundNotification();
        } else if (serviceToStop != null) {
            stopServiceCleanly(serviceToStop, stopStartId);
        }
    }

    public static void acquireTask(Context ctx, String tag) {
        final String key = normalizeTag(tag);
        final Context appCtx = ctx != null
            ? (ctx.getApplicationContext() != null ? ctx.getApplicationContext() : ctx)
            : null;
        final boolean shouldEnsureService;
        final KoraKeepAliveService serviceToRefresh;
        synchronized (LOCK) {
            Integer prev = ACTIVE_TASK_COUNTS.get(key);
            int next = (prev != null ? prev : 0) + 1;
            ACTIVE_TASK_COUNTS.put(key, next);
            sTotalActiveTasks += 1;
            sPendingStopWhenIdle = false;
            cancelScheduledStopLocked();
            acquireCpuWakeLockLocked(appCtx);
            if (taskNeedsWifiLock(key)) {
                acquireWifiLockLocked(appCtx);
            }
            shouldEnsureService = (sInstance == null && appCtx != null);
            serviceToRefresh = sInstance;
        }
        if (shouldEnsureService) {
            try {
                appCtx.startForegroundService(new Intent(appCtx, KoraKeepAliveService.class));
            } catch (Throwable t) {
                logWarn("Could not start foreground keep-alive service for tag=" + key, t);
            }
        } else if (serviceToRefresh != null) {
            serviceToRefresh.refreshForegroundNotification();
        }
    }

    public static void releaseTask(String tag) {
        final String key = normalizeTag(tag);
        final KoraKeepAliveService serviceToStop;
        final int stopStartId;
        final KoraKeepAliveService serviceToRefresh;
        final Runnable imageDrainedCallback;
        synchronized (LOCK) {
            Integer prev = ACTIVE_TASK_COUNTS.get(key);
            if (prev == null || prev <= 0) {
                return;
            }
            if (prev == 1) {
                ACTIVE_TASK_COUNTS.remove(key);
            } else {
                ACTIVE_TASK_COUNTS.put(key, prev - 1);
            }
            sTotalActiveTasks = Math.max(0, sTotalActiveTasks - 1);
            if (!hasWifiRequiringTaskLocked()) {
                releaseWifiLockLocked();
            }
            imageDrainedCallback = consumeImageDrainedCallbackIfReadyLocked();
            if (sTotalActiveTasks == 0) {
                releaseCpuWakeLockLocked();
                releaseWifiLockLocked();
                if (!sMobileNodeStandby) {
                    if (sPendingStopWhenIdle) {
                        cancelScheduledStopLocked();
                        serviceToStop = sInstance;
                        stopStartId = sLastStartId;
                        sPendingStopWhenIdle = false;
                    } else {
                        serviceToStop = null;
                        stopStartId = -1;
                        if (sInstance != null) {
                            scheduleStopWhenIdleLocked(STOP_WHEN_IDLE_DELAY_MS);
                        }
                    }
                    serviceToRefresh = null;
                } else {
                    serviceToStop = null;
                    stopStartId = -1;
                    serviceToRefresh = sInstance;
                }
            } else {
                if (isImageGenerationTag(key) && !hasImageGenerationTaskLocked()) {
                    // Step down WakeLock timeout from 20m image cap to 10m general cap.
                    acquireCpuWakeLockLocked(null);
                }
                serviceToStop = null;
                stopStartId = -1;
                serviceToRefresh = sInstance;
            }
        }
        if (serviceToStop != null) {
            stopServiceCleanly(serviceToStop, stopStartId);
        } else if (serviceToRefresh != null) {
            serviceToRefresh.refreshForegroundNotification();
        }
        if (imageDrainedCallback != null) {
            try {
                imageDrainedCallback.run();
            } catch (Throwable t) {
                logWarn("Image drained cleanup callback failed", t);
            }
        }
    }

    public static void setTaskActive(Context ctx, String tag, boolean active) {
        final String key = normalizeTag(tag);
        final Context appCtx = ctx != null
            ? (ctx.getApplicationContext() != null ? ctx.getApplicationContext() : ctx)
            : null;
        final boolean shouldEnsureService;
        final KoraKeepAliveService serviceToStop;
        final int stopStartId;
        final KoraKeepAliveService serviceToRefresh;
        final Runnable imageDrainedCallback;
        synchronized (LOCK) {
            Integer prev = ACTIVE_TASK_COUNTS.get(key);
            int prevCount = prev != null ? prev : 0;
            if (active) {
                if (prevCount == 0) {
                    ACTIVE_TASK_COUNTS.put(key, 1);
                    sTotalActiveTasks += 1;
                }
                sPendingStopWhenIdle = false;
                cancelScheduledStopLocked();
                acquireCpuWakeLockLocked(appCtx);
                if (taskNeedsWifiLock(key)) {
                    acquireWifiLockLocked(appCtx);
                }
                shouldEnsureService = (sInstance == null && appCtx != null);
                serviceToStop = null;
                stopStartId = -1;
                serviceToRefresh = sInstance;
                imageDrainedCallback = null;
            } else {
                shouldEnsureService = false;
                if (prevCount > 0) {
                    ACTIVE_TASK_COUNTS.remove(key);
                    sTotalActiveTasks = Math.max(0, sTotalActiveTasks - prevCount);
                }
                if (!hasWifiRequiringTaskLocked()) {
                    releaseWifiLockLocked();
                }
                imageDrainedCallback = consumeImageDrainedCallbackIfReadyLocked();
                if (sTotalActiveTasks == 0) {
                    releaseCpuWakeLockLocked();
                    releaseWifiLockLocked();
                    if (!sMobileNodeStandby) {
                        if (sPendingStopWhenIdle) {
                            cancelScheduledStopLocked();
                            serviceToStop = sInstance;
                            stopStartId = sLastStartId;
                            sPendingStopWhenIdle = false;
                        } else {
                            serviceToStop = null;
                            stopStartId = -1;
                            if (sInstance != null) {
                                scheduleStopWhenIdleLocked(STOP_WHEN_IDLE_DELAY_MS);
                            }
                        }
                        serviceToRefresh = null;
                    } else {
                        serviceToStop = null;
                        stopStartId = -1;
                        serviceToRefresh = sInstance;
                    }
                } else {
                    if (isImageGenerationTag(key) && !hasImageGenerationTaskLocked()) {
                        acquireCpuWakeLockLocked(null);
                    }
                    serviceToStop = null;
                    stopStartId = -1;
                    serviceToRefresh = sInstance;
                }
            }
        }
        if (shouldEnsureService) {
            try {
                appCtx.startForegroundService(new Intent(appCtx, KoraKeepAliveService.class));
            } catch (Throwable t) {
                logWarn("Could not start foreground keep-alive service for tag=" + key, t);
            }
        } else if (serviceToStop != null) {
            stopServiceCleanly(serviceToStop, stopStartId);
        } else if (serviceToRefresh != null) {
            serviceToRefresh.refreshForegroundNotification();
        }
        if (imageDrainedCallback != null) {
            try {
                imageDrainedCallback.run();
            } catch (Throwable t) {
                logWarn("Image drained cleanup callback failed", t);
            }
        }
    }

    public static boolean hasActiveTasks() {
        synchronized (LOCK) {
            return sTotalActiveTasks > 0 || sMobileNodeStandby;
        }
    }

    public static void releaseAllLocksForShutdown() {
        releaseAllLocksInternal(false);
    }

    private static void releaseOneShotTasksOnlyInternal(boolean stopIfPending) {
        final KoraKeepAliveService serviceToStop;
        final int stopStartId;
        final Runnable imageDrainedCallback;
        synchronized (LOCK) {
            ACTIVE_TASK_COUNTS.clear();
            sTotalActiveTasks = 0;
            releaseCpuWakeLockLocked();
            // Always release one-shot WifiLock even when mobile node standby stays active
            releaseWifiLockLocked();
            imageDrainedCallback = consumeImageDrainedCallbackIfReadyLocked();
            if (!sMobileNodeStandby) {
                cancelScheduledStopLocked();
                serviceToStop = (stopIfPending || sPendingStopWhenIdle) ? sInstance : null;
                stopStartId = serviceToStop != null ? sLastStartId : -1;
                sPendingStopWhenIdle = false;
            } else {
                serviceToStop = null;
                stopStartId = -1;
            }
        }
        if (serviceToStop != null) {
            stopServiceCleanly(serviceToStop, stopStartId);
        }
        if (imageDrainedCallback != null) {
            try {
                imageDrainedCallback.run();
            } catch (Throwable t) {
                logWarn("Image drained cleanup callback failed on safety timeout", t);
            }
        }
    }

    private static void releaseAllLocksInternal(boolean stopIfPending) {
        final KoraKeepAliveService serviceToStop;
        final int stopStartId;
        synchronized (LOCK) {
            cancelScheduledStopLocked();
            ACTIVE_TASK_COUNTS.clear();
            sTotalActiveTasks = 0;
            sMobileNodeStandby = false;
            sMobileNodeAddressLabel = "";
            sMobileNodeStopHandler = null;
            releaseCpuWakeLockLocked();
            releaseWifiLockLocked();
            serviceToStop = (stopIfPending && sPendingStopWhenIdle) ? sInstance : null;
            stopStartId = serviceToStop != null ? sLastStartId : -1;
            sPendingStopWhenIdle = false;
        }
        if (serviceToStop != null) {
            stopServiceCleanly(serviceToStop, stopStartId);
        }
    }

    private static void stopServiceCleanly(KoraKeepAliveService svc, int expectedStartId) {
        synchronized (LOCK) {
            if (svc == null || sInstance != svc || sTotalActiveTasks > 0 || sMobileNodeStandby) {
                return;
            }
            if (expectedStartId > 0 && sLastStartId > expectedStartId) {
                return;
            }
            try {
                svc.stopForeground(STOP_FOREGROUND_REMOVE);
            } catch (Throwable t) {
                Log.w(TAG, "stopForeground failed", t);
            }
            try {
                if (expectedStartId > 0) {
                    svc.stopSelfResult(expectedStartId);
                } else {
                    svc.stopSelf();
                }
            } catch (Throwable t) {
                Log.w(TAG, "stopSelf failed", t);
            }
        }
    }

    private static void acquireCpuWakeLockLocked(Context ctx) {
        Context effCtx = ctx;
        if (effCtx == null && sInstance != null) {
            effCtx = sInstance.getApplicationContext();
        }
        final long timeoutMs = resolveWakeLockTimeoutMsLocked();
        if (effCtx == null) return;
        try {
            PowerManager pm = (PowerManager) effCtx.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                if (sWakeLock == null) {
                    sWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "KoraStudio:KeepAliveWork");
                    sWakeLock.setReferenceCounted(false);
                }
                sWakeLock.acquire(timeoutMs);
            }
        } catch (Throwable t) {
            Log.w(TAG, "Failed to acquire PARTIAL_WAKE_LOCK", t);
        }
        Handler h = getWatchdogHandler();
        if (h != null) {
            h.removeCallbacks(SAFETY_RELEASE_RUNNABLE);
            h.postDelayed(SAFETY_RELEASE_RUNNABLE, timeoutMs);
        }
    }

    private static void releaseCpuWakeLockLocked() {
        Handler h = getWatchdogHandler();
        if (h != null) {
            h.removeCallbacks(SAFETY_RELEASE_RUNNABLE);
        }
        try {
            if (sWakeLock != null && sWakeLock.isHeld()) {
                sWakeLock.release();
            }
        } catch (Throwable t) {
            Log.w(TAG, "Failed to release PARTIAL_WAKE_LOCK", t);
        } finally {
            sWakeLock = null;
        }
    }

    private static void acquireWifiLockLocked(Context ctx) {
        Context effCtx = ctx;
        if (effCtx == null && sInstance != null) {
            effCtx = sInstance.getApplicationContext();
        }
        if (effCtx == null) return;
        try {
            WifiManager wm = (WifiManager) effCtx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                if (sWifiLock == null) {
                    int wifiMode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                        : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                    sWifiLock = wm.createWifiLock(wifiMode, "KoraStudio:KeepAliveWifi");
                    sWifiLock.setReferenceCounted(false);
                }
                if (!sWifiLock.isHeld()) {
                    sWifiLock.acquire();
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "Failed to acquire WifiLock", t);
        }
    }

    private static void releaseWifiLockLocked() {
        try {
            if (sWifiLock != null && sWifiLock.isHeld()) {
                sWifiLock.release();
            }
        } catch (Throwable t) {
            Log.w(TAG, "Failed to release WifiLock", t);
        } finally {
            sWifiLock = null;
        }
    }

    private Notification buildNotification() {
        final boolean standby;
        final String addrLabel;
        final boolean hasImageTask;
        synchronized (LOCK) {
            standby = sMobileNodeStandby;
            addrLabel = sMobileNodeAddressLabel;
            hasImageTask = hasImageGenerationTaskLocked();
        }

        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
        );

        Notification.Builder builder = new Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_kora_notif)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(contentIntent);

        String body = resolveActiveNotificationText(standby, addrLabel, hasImageTask);
        if (standby) {
            Intent stopIntent = new Intent(this, KoraKeepAliveService.class);
            stopIntent.setAction(ACTION_STOP_MOBILE_NODE);
            PendingIntent stopPendingIntent = PendingIntent.getService(
                this,
                STOP_ACTION_REQ_CODE,
                stopIntent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
            );
            Notification.Action stopAction = new Notification.Action.Builder(
                (android.graphics.drawable.Icon) null,
                "대기 중지",
                stopPendingIntent
            ).build();
            builder
                .setContentTitle("RONA 모바일 노드 대기 중")
                .setContentText(body)
                .addAction(stopAction);
        } else {
            builder
                .setContentTitle("RONA")
                .setContentText(body);
        }
        return builder.build();
    }

    private void refreshForegroundNotification() {
        try {
            ensureNotificationChannel();
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                nm.notify(NOTIFICATION_ID, buildNotification());
            }
        } catch (Throwable t) {
            Log.w(TAG, "Could not refresh notification", t);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP_MOBILE_NODE.equals(intent.getAction())) {
            // 상단 알림창의 [대기 중지]를 직접 누른 경우에만 영구 ON 상태를 false로 변경합니다.
            RonaMobileNodeServer.setPersistedEnabled(getApplicationContext(), false);
            final Runnable stopCallback;
            final boolean hasOtherTasks;
            synchronized (LOCK) {
                sInstance = this;
                sLastStartId = startId;
                stopCallback = sMobileNodeStopHandler;
                sMobileNodeStandby = false;
                sMobileNodeAddressLabel = "";
                sMobileNodeStopHandler = null;
                hasOtherTasks = sTotalActiveTasks > 0;
                if (!hasOtherTasks) {
                    releaseWifiLockLocked();
                    releaseCpuWakeLockLocked();
                }
            }
            if (stopCallback != null) {
                Thread stopper = new Thread(() -> {
                    try {
                        stopCallback.run();
                    } catch (Throwable t) {
                        Log.w(TAG, "Mobile node stop callback failed", t);
                    }
                }, "kora-mobile-node-notif-stop");
                stopper.setDaemon(true);
                stopper.start();
            }
            if (!hasOtherTasks) {
                stopServiceCleanly(this, startId);
                return START_NOT_STICKY;
            }
            refreshForegroundNotification();
            return START_NOT_STICKY;
        }

        final boolean idleAtStart;
        synchronized (LOCK) {
            sInstance = this;
            sLastStartId = startId;
            sPendingStopWhenIdle = false;
            if (sTotalActiveTasks > 0) {
                cancelScheduledStopLocked();
                acquireCpuWakeLockLocked(getApplicationContext());
                if (hasWifiRequiringTaskLocked()) {
                    acquireWifiLockLocked(getApplicationContext());
                }
                idleAtStart = false;
            } else if (sMobileNodeStandby) {
                cancelScheduledStopLocked();
                idleAtStart = false;
            } else {
                idleAtStart = true;
            }
        }
        ensureNotificationChannel();
        Notification notification = buildNotification();

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                );
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Throwable t) {
            Log.e(TAG, "startForeground failed; stopping keep-alive service", t);
            releaseAllLocksForShutdown();
            stopSelf();
            return START_NOT_STICKY;
        }
        if (idleAtStart) {
            synchronized (LOCK) {
                if (sTotalActiveTasks == 0 && !sMobileNodeStandby) {
                    scheduleStopWhenIdleLocked(STOP_WHEN_IDLE_DELAY_MS);
                }
            }
        }
        return START_NOT_STICKY;
    }

    private void ensureNotificationChannel() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "백그라운드 실행 유지",
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("로컬 AI 및 모바일 노드 대기가 백그라운드에서 유지되도록 알림을 표시합니다.");
        channel.setShowBadge(false);
        channel.setSound(null, null);
        channel.enableVibration(false);
        nm.createNotificationChannel(channel);
    }

    static boolean handleAppExitTaskCleanupLocked(Context appCtx) {
        sMobileNodeStandby = false;
        sMobileNodeAddressLabel = "";
        sMobileNodeStopHandler = null;
        purgeNonImageTasksOnAppExitLocked();
        if (!hasWifiRequiringTaskLocked()) {
            releaseWifiLockLocked();
        }
        if (hasImageGenerationTaskLocked()) {
            sPendingStopWhenIdle = true;
            cancelScheduledStopLocked();
            acquireCpuWakeLockLocked(appCtx);
            return true;
        }
        cancelScheduledStopLocked();
        releaseCpuWakeLockLocked();
        releaseWifiLockLocked();
        return false;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        final Context appCtx = getApplicationContext();
        // Immediately stop mobile node standby server when app task is removed.
        try {
            KoraOnDevicePlugin.stopMobileNodeForAppExitStatic(appCtx);
        } catch (Throwable t) {
            Log.w(TAG, "stopMobileNodeForAppExitStatic failed in onTaskRemoved", t);
        }
        final boolean keepImageGenAlive;
        synchronized (LOCK) {
            keepImageGenAlive = handleAppExitTaskCleanupLocked(appCtx);
        }
        if (keepImageGenAlive) {
            Log.i(TAG, "Task removed while image generation is active; keeping foreground service until image task finishes");
            refreshForegroundNotification();
            super.onTaskRemoved(rootIntent);
            return;
        }
        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (Throwable t) {
            Log.w(TAG, "stopForeground failed in onTaskRemoved", t);
        } finally {
            releaseAllLocksForShutdown();
        }
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (Throwable t) {
            Log.w(TAG, "stopForeground failed in onDestroy", t);
        } finally {
            synchronized (LOCK) {
                if (sInstance == this) {
                    sInstance = null;
                    sLastStartId = -1;
                }
                if (sTotalActiveTasks == 0 && !sMobileNodeStandby) {
                    cancelScheduledStopLocked();
                    releaseCpuWakeLockLocked();
                    releaseWifiLockLocked();
                }
            }
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
