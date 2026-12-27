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

    // Safety timeout applies ONLY to one-shot CPU WakeLock tasks, NOT mobile node standby WifiLock/notification.
    private static final long SAFETY_LOCK_TIMEOUT_MS = 30L * 60L * 1000L;
    static final long STOP_WHEN_IDLE_DELAY_MS = 1500L;

    private static final Object LOCK = new Object();
    private static final Map<String, Integer> ACTIVE_TASK_COUNTS = new HashMap<>();
    private static int sTotalActiveTasks = 0;
    private static boolean sMobileNodeStandby = false;
    private static String sMobileNodeAddressLabel = "";
    private static Runnable sMobileNodeStopHandler = null;
    private static PowerManager.WakeLock sWakeLock = null;
    private static WifiManager.WifiLock sWifiLock = null;
    private static volatile KoraKeepAliveService sInstance = null;
    private static boolean sPendingStopWhenIdle = false;
    private static volatile Handler sWatchdogHandler = null;
    private static final Runnable SAFETY_RELEASE_RUNNABLE = () -> {
        logWarn("Safety timeout reached; releasing one-shot CPU WakeLock", null);
        releaseOneShotTasksOnlyInternal(true);
    };
    private static final Runnable STOP_WHEN_IDLE_RUNNABLE = () -> {
        final KoraKeepAliveService svcToStop;
        synchronized (LOCK) {
            if (sTotalActiveTasks == 0 && !sMobileNodeStandby) {
                sPendingStopWhenIdle = false;
                svcToStop = sInstance;
            } else {
                svcToStop = null;
            }
        }
        if (svcToStop != null) {
            stopServiceCleanly(svcToStop);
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
            sPendingStopWhenIdle = false;
            sWakeLock = null;
            sWifiLock = null;
            sInstance = null;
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
            } else {
                shouldStartOrRefresh = false;
                if (sTotalActiveTasks == 0) {
                    cancelScheduledStopLocked();
                    releaseWifiLockLocked();
                    releaseCpuWakeLockLocked();
                    serviceToStop = sInstance;
                    serviceToRefresh = null;
                } else {
                    serviceToStop = null;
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
            stopServiceCleanly(serviceToStop);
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
        final KoraKeepAliveService serviceToRefresh;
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
            if (sTotalActiveTasks == 0) {
                releaseCpuWakeLockLocked();
                releaseWifiLockLocked();
                if (!sMobileNodeStandby) {
                    if (sPendingStopWhenIdle) {
                        cancelScheduledStopLocked();
                        serviceToStop = sInstance;
                        sPendingStopWhenIdle = false;
                    } else {
                        serviceToStop = null;
                        if (sInstance != null) {
                            scheduleStopWhenIdleLocked(STOP_WHEN_IDLE_DELAY_MS);
                        }
                    }
                    serviceToRefresh = null;
                } else {
                    serviceToStop = null;
                    serviceToRefresh = sInstance;
                }
            } else {
                serviceToStop = null;
                serviceToRefresh = sInstance;
            }
        }
        if (serviceToStop != null) {
            stopServiceCleanly(serviceToStop);
        } else if (serviceToRefresh != null) {
            serviceToRefresh.refreshForegroundNotification();
        }
    }

    public static void setTaskActive(Context ctx, String tag, boolean active) {
        final String key = normalizeTag(tag);
        final Context appCtx = ctx != null
            ? (ctx.getApplicationContext() != null ? ctx.getApplicationContext() : ctx)
            : null;
        final boolean shouldEnsureService;
        final KoraKeepAliveService serviceToStop;
        final KoraKeepAliveService serviceToRefresh;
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
                serviceToRefresh = sInstance;
            } else {
                shouldEnsureService = false;
                if (prevCount > 0) {
                    ACTIVE_TASK_COUNTS.remove(key);
                    sTotalActiveTasks = Math.max(0, sTotalActiveTasks - prevCount);
                }
                if (!hasWifiRequiringTaskLocked()) {
                    releaseWifiLockLocked();
                }
                if (sTotalActiveTasks == 0) {
                    releaseCpuWakeLockLocked();
                    releaseWifiLockLocked();
                    if (!sMobileNodeStandby) {
                        if (sPendingStopWhenIdle) {
                            cancelScheduledStopLocked();
                            serviceToStop = sInstance;
                            sPendingStopWhenIdle = false;
                        } else {
                            serviceToStop = null;
                            if (sInstance != null) {
                                scheduleStopWhenIdleLocked(STOP_WHEN_IDLE_DELAY_MS);
                            }
                        }
                        serviceToRefresh = null;
                    } else {
                        serviceToStop = null;
                        serviceToRefresh = sInstance;
                    }
                } else {
                    serviceToStop = null;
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
            stopServiceCleanly(serviceToStop);
        } else if (serviceToRefresh != null) {
            serviceToRefresh.refreshForegroundNotification();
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
        synchronized (LOCK) {
            ACTIVE_TASK_COUNTS.clear();
            sTotalActiveTasks = 0;
            releaseCpuWakeLockLocked();
            if (!sMobileNodeStandby) {
                cancelScheduledStopLocked();
                releaseWifiLockLocked();
                serviceToStop = (stopIfPending || sPendingStopWhenIdle) ? sInstance : null;
                sPendingStopWhenIdle = false;
            } else {
                serviceToStop = null;
            }
        }
        if (serviceToStop != null) {
            stopServiceCleanly(serviceToStop);
        }
    }

    private static void releaseAllLocksInternal(boolean stopIfPending) {
        final KoraKeepAliveService serviceToStop;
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
            sPendingStopWhenIdle = false;
        }
        if (serviceToStop != null) {
            stopServiceCleanly(serviceToStop);
        }
    }

    private static void stopServiceCleanly(KoraKeepAliveService svc) {
        try {
            svc.stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (Throwable t) {
            Log.w(TAG, "stopForeground failed", t);
        }
        try {
            svc.stopSelf();
        } catch (Throwable t) {
            Log.w(TAG, "stopSelf failed", t);
        }
    }

    private static void acquireCpuWakeLockLocked(Context ctx) {
        Context effCtx = ctx;
        if (effCtx == null && sInstance != null) {
            effCtx = sInstance.getApplicationContext();
        }
        if (effCtx == null) return;
        try {
            PowerManager pm = (PowerManager) effCtx.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                if (sWakeLock == null) {
                    sWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "KoraStudio:KeepAliveWork");
                    sWakeLock.setReferenceCounted(false);
                }
                sWakeLock.acquire(SAFETY_LOCK_TIMEOUT_MS);
            }
        } catch (Throwable t) {
            Log.w(TAG, "Failed to acquire PARTIAL_WAKE_LOCK", t);
        }
        Handler h = getWatchdogHandler();
        if (h != null) {
            h.removeCallbacks(SAFETY_RELEASE_RUNNABLE);
            h.postDelayed(SAFETY_RELEASE_RUNNABLE, SAFETY_LOCK_TIMEOUT_MS);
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
                stopServiceCleanly(this);
                return START_NOT_STICKY;
            }
            refreshForegroundNotification();
            return START_STICKY;
        }

        final boolean idleAtStart;
        synchronized (LOCK) {
            sInstance = this;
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
        return START_STICKY;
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

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        final boolean standbyNow;
        final boolean activeNow;
        synchronized (LOCK) {
            standbyNow = sMobileNodeStandby;
            activeNow = sTotalActiveTasks > 0;
            if (!standbyNow && activeNow) {
                sPendingStopWhenIdle = true;
            }
        }
        if (standbyNow) {
            Log.i(TAG, "Task removed while mobile node standby is ON; keeping foreground service alive");
            super.onTaskRemoved(rootIntent);
            return;
        }
        if (activeNow) {
            Log.w(TAG, "Task removed while background work is active; deferring stop until tasks finish");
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
            releaseAllLocksForShutdown();
            synchronized (LOCK) {
                if (sInstance == this) {
                    sInstance = null;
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
